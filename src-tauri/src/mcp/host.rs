use crate::*;
use rmcp::{
    model::CallToolRequestParams,
    transport::{StreamableHttpClientTransport, TokioChildProcess},
    ServiceExt,
};
use std::{
    collections::{HashMap, HashSet},
    path::PathBuf,
    time::Duration,
};
type Client = rmcp::service::RunningService<rmcp::RoleClient, ()>;
struct Connection {
    endpoint: String,
    args: Vec<String>,
    client: Client,
    tools: HashSet<String>,
}
#[derive(serde::Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
struct Profile {
    name: String,
    endpoint: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    args: Vec<String>,
    enabled: bool,
}
fn parse(data: Value) -> Result<Vec<Profile>> {
    let profiles: Vec<Profile> = serde_json::from_value(data)?;
    let mut names = HashSet::new();
    ensure!(profiles.len() <= 32);
    for p in &profiles {
        ensure!(
            (1..=24).contains(&p.name.len())
                && p.name.bytes().all(|b| b.is_ascii_alphanumeric())
                && names.insert(p.name.clone()),
            "Use unique profile names with 1 to 24 letters or numbers"
        );
        ensure!(
            p.args.len() <= 32 && p.args.iter().all(|v| v.len() <= 4096 && !v.contains('\0')),
            "Invalid server arguments"
        );
        if p.endpoint.starts_with("https://") {
            ensure!(p.args.is_empty(), "Arguments only apply to stdio");
            let u = tauri::Url::parse(&p.endpoint)?;
            ensure!(
                u.username().is_empty()
                    && u.password().is_none()
                    && u.query().is_none()
                    && u.fragment().is_none(),
                "Use a URL without credentials, query or fragment"
            );
        } else {
            ensure!(
                Path::new(&p.endpoint).is_absolute(),
                "Choose an absolute executable path or HTTPS endpoint"
            );
        }
    }
    Ok(profiles)
}
pub struct Host {
    file: PathBuf,
    peers: tokio::sync::Mutex<HashMap<String, Connection>>,
}
impl Host {
    pub async fn disconnect(&self) {
        self.peers.lock().await.clear()
    }
    pub fn new(dir: &Path) -> Self {
        Self {
            file: dir.join("mcp.json"),
            peers: Default::default(),
        }
    }
    fn read(&self) -> Result<Vec<Profile>> {
        if !self.file.try_exists()? {
            return Ok(vec![]);
        }
        parse(serde_json::from_slice(&std::fs::read(&self.file)?)?)
    }
    pub async fn profiles(&self, data: Value) -> Result<Value> {
        let mut peers = self.peers.lock().await;
        let profiles = if data.is_null() {
            self.read()?
        } else {
            let list = parse(data)?;
            let mut temp = tempfile::NamedTempFile::new_in(self.file.parent().unwrap())?;
            serde_json::to_writer_pretty(&mut temp, &list)?;
            temp.as_file().sync_all()?;
            temp.persist(&self.file)?;
            list
        };
        peers.retain(|n, p| {
            !p.client.is_closed()
                && profiles.iter().any(|x| {
                    x.enabled && x.name == *n && x.endpoint == p.endpoint && x.args == p.args
                })
        });
        Ok(
            json!({"profiles":profiles,"connected":peers.iter().map(|(name,p)|(name,p.tools.len())).collect::<HashMap<_,_>>()}),
        )
    }
    pub async fn execute(
        &self,
        db: &Store,
        a: &Value,
        stop: tokio::sync::oneshot::Receiver<()>,
    ) -> Result<String> {
        let cfg = db.get("settings");
        ensure!(
            cfg["accepted"] == true && cfg["mcp"] == true,
            "Enable external MCP in Settings"
        );
        let task = async {
            let mut peers = self.peers.lock().await;
            let name = s(a, "server");
            let endpoint = s(a, "endpoint");
            let argv: Vec<String> =
                serde_json::from_value(a.get("args").cloned().unwrap_or(json!([])))?;
            ensure!(
                self.read()?.iter().any(|x| x.enabled
                    && x.name == name
                    && x.endpoint == endpoint
                    && x.args == argv),
                "Server disabled or configuration changed"
            );
            let method = s(a, "method");
            if method.is_empty() {
                peers.remove(name);
                let client = if endpoint.starts_with("https://") {
                    ().serve(StreamableHttpClientTransport::from_uri(endpoint.to_owned()))
                        .await?
                } else {
                    let mut cmd = tokio::process::Command::new(dunce::canonicalize(endpoint)?);
                    cmd.args(&argv).env_clear().kill_on_drop(true);
                    #[cfg(windows)]
                    if let Some(root) = std::env::var_os("SystemRoot") {
                        // Windows resolves system cryptography providers using this directory.
                        cmd.env("SystemRoot", root);
                    }
                    ().serve(TokioChildProcess::new(cmd)?).await?
                };
                let list = client.list_all_tools().await?;
                let encoded = serde_json::to_string(&list)?;
                ensure!(
                    encoded.len() <= 256000 && list.len() <= 100,
                    "Too many tools or schema too large"
                );
                let tools = list.iter().map(|t| t.name.to_string()).collect();
                peers.insert(
                    name.into(),
                    Connection {
                        args: argv,
                        client,
                        tools,
                        endpoint: endpoint.into(),
                    },
                );
                return Ok(encoded);
            }
            let p = peers.get(name).context("Reconnect this server")?;
            ensure!(
                p.endpoint == endpoint && p.args == argv && p.tools.contains(method),
                "Unknown remote tool"
            );
            let args = serde_json::from_str(s(a, "content"))?;
            let output = serde_json::to_string(
                &p.client
                    .call_tool(CallToolRequestParams {
                        name: method.to_owned().into(),
                        arguments: Some(args),
                        meta: None,
                        task: None,
                    })
                    .await?,
            )?;
            ensure!(output.len() <= 512000, "MCP result too large");
            Ok::<_, anyhow::Error>(output)
        };
        tokio::select! {v=tokio::time::timeout(Duration::from_secs(45),task)=>v?,_=stop=>bail!("Cancelled")}
    }
}
#[tokio::test]
async fn profiles_are_persistent_and_validated() {
    let dir = tempfile::tempdir().unwrap();
    let p = json!([{"name":"Docs","endpoint":"https://example.org/mcp","enabled":false}]);
    let host = Host::new(dir.path());
    host.profiles(p.clone()).await.unwrap();
    assert!(host
        .profiles(
            json!([{"name":"Docs","endpoint":"https://user:password@example.org","enabled":true}])
        )
        .await
        .is_err());
    assert_eq!(
        Host::new(dir.path()).profiles(Value::Null).await.unwrap()["profiles"],
        p
    );
}
#[tokio::test]
async fn real_stdio_discovery_call_and_revocation() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let host = Host::new(dir.path());
    let db = Store::open(Path::new(":memory:"))?;
    db.0.lock().unwrap().execute(
        "INSERT INTO state VALUES('settings',?)",
        [json!({"accepted":true,"mcp":true}).to_string()],
    )?;
    let node = std::env::split_paths(&std::env::var_os("PATH").unwrap())
        .filter(|p| p.is_absolute())
        .map(|p| p.join(if cfg!(windows) { "node.exe" } else { "node" }))
        .find(|p| p.is_file())
        .context("Node is required for integration tests")?;
    let script = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/echo.cjs");
    let profiles = json!([{"name":"fixture","endpoint":node,"enabled":true,"args":[script]}]);
    host.profiles(profiles).await?;
    let mut action = json!({"server":"fixture","endpoint":node,"args":[script]});
    let (_tx, rx) = tokio::sync::oneshot::channel();
    let list = host.execute(&db, &action, rx).await?;
    assert_eq!(serde_json::from_str::<Value>(&list)?[0]["name"], "echo");
    action["method"] = json!("echo");
    action["content"] = json!(json!({"text":"hello"}).to_string());
    let (_tx, rx) = tokio::sync::oneshot::channel();
    let result = host.execute(&db, &action, rx).await?;
    assert_eq!(
        serde_json::from_str::<Value>(&result)?["content"][0]["text"],
        "hello"
    );
    assert_eq!(host.profiles(Value::Null).await?["connected"]["fixture"], 1);
    host.profiles(json!([])).await?;
    let (_tx, rx) = tokio::sync::oneshot::channel();
    assert!(host.execute(&db, &action, rx).await.is_err());
    Ok(())
}
