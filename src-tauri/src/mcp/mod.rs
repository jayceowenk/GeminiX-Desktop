use crate::*;
use axum::{
    extract::State,
    http::{HeaderMap, StatusCode},
    response::{
        sse::{Event, Sse},
        IntoResponse, Response,
    },
    routing::post,
    Json, Router,
};
use rmcp::{
    model::CallToolRequestParams,
    transport::{StreamableHttpClientTransport, TokioChildProcess},
    ServiceExt,
};
use sha2::{Digest, Sha256};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use uuid::Uuid;
pub struct Running {
    active: Arc<AtomicBool>,
    task: tauri::async_runtime::JoinHandle<()>,
}
impl Drop for Running {
    fn drop(&mut self) {
        self.active.store(false, Ordering::Release);
        self.task.abort();
    }
}
pub async fn client(a: &Value) -> Result<String> {
    let endpoint = s(a, "server");
    let task = async {
        let peer = if endpoint.starts_with("https://") {
            let url = tauri::Url::parse(endpoint)?;
            ensure!(url.username().is_empty() && url.password().is_none() && url.query().is_none());
            ().serve(StreamableHttpClientTransport::from_uri(endpoint.to_owned()))
                .await?
        } else {
            ensure!(
                Path::new(endpoint).is_absolute(),
                "Expected absolute executable or HTTPS"
            );
            let mut cmd = tokio::process::Command::new(dunce::canonicalize(endpoint)?);
            cmd.env_clear().kill_on_drop(true);
            ().serve(TokioChildProcess::new(cmd)?).await?
        };
        let method = s(a, "method");
        let result = if method.is_empty() {
            serde_json::to_string(&peer.list_all_tools().await?)?
        } else {
            let args = serde_json::from_str(s(a, "content"))?;
            serde_json::to_string(
                &peer
                    .call_tool(CallToolRequestParams {
                        name: method.to_owned().into(),
                        arguments: Some(args),
                        meta: None,
                        task: None,
                    })
                    .await?,
            )?
        };
        peer.cancel().await?;
        Ok::<_, anyhow::Error>(result)
    };
    tokio::time::timeout(Duration::from_secs(45), task).await?
}
fn hash(x: &str) -> String {
    format!("{:x}", Sha256::digest(x))
}
struct Auth {
    code: Option<String>,
    token: Option<String>,
    since: Instant,
    window: Instant,
    count: u32,
}
impl Auth {
    fn new(code: &str) -> Self {
        Self {
            code: Some(hash(code)),
            token: None,
            since: Instant::now(),
            window: Instant::now(),
            count: 0,
        }
    }
    fn check(&mut self, code: Option<&str>, bearer: &str) -> Result<Option<String>> {
        if self.window.elapsed().as_secs() >= 60 {
            self.count = 0;
            self.window = Instant::now()
        }
        self.count += 1;
        ensure!(self.count <= 30);
        if let Some(c) = code {
            ensure!(self.since.elapsed().as_secs() < 120 && self.code.as_ref() == Some(&hash(c)));
            self.code = None;
            return Ok(Some(self.rotate()));
        }
        ensure!(
            self.since.elapsed().as_secs() < 3600 && self.token.as_ref() == Some(&hash(bearer))
        );
        Ok(None)
    }
    fn rotate(&mut self) -> String {
        let t = Uuid::new_v4().simple().to_string();
        self.token = Some(hash(&t));
        self.since = Instant::now();
        t
    }
}
#[derive(Clone)]
struct Bridge {
    active: Arc<AtomicBool>,
    db: Arc<Store>,
    auth: Arc<Mutex<Auth>>,
    cfg: Value,
    host: String,
}
fn allowed(cfg: &Value) -> Vec<&'static str> {
    ["list", "search", "read", "create", "patch", "move", "shell"]
        .into_iter()
        .filter(|k| {
            cfg[*k] == true && (cfg["readonly"] == false || tools::capability(k) == "files")
        })
        .collect()
}
fn discover(cfg: &Value) -> Value {
    json!({"tools":allowed(cfg).iter().map(|k|json!({"name":k,"inputSchema":{"type":"object","properties":{"path":{"type":"string"},"query":{"type":"string"},"content":{"type":"string"},"command":{"type":"string"},"to":{"type":"string"}}}})).collect::<Vec<_>>()})
}
fn authenticate(
    b: &Bridge,
    h: &HeaderMap,
    code: Option<&str>,
    refresh: bool,
) -> Result<Option<String>> {
    ensure!(
        !h.contains_key("origin") && h.get("host").and_then(|x| x.to_str().ok()) == Some(&b.host)
    );
    let token = h
        .get("authorization")
        .and_then(|x| x.to_str().ok()?.strip_prefix("Bearer "))
        .unwrap_or_default();
    let mut auth = b.auth.lock().unwrap();
    ensure!(b.active.load(Ordering::Acquire));
    let mut out = auth.check(code, token)?;
    if refresh {
        out = Some(auth.rotate())
    }
    if out.is_some() {
        credential("bridge")?.set_password(auth.token.as_ref().unwrap())?
    }
    Ok(out)
}
async fn pair(State(b): State<Bridge>, h: HeaderMap, Json(v): Json<Value>) -> Response {
    match authenticate(&b, &h, Some(s(&v, "code")), false) {
        Ok(Some(t)) => Json(json!({"token":t,"expiresIn":3600})).into_response(),
        _ => StatusCode::UNAUTHORIZED.into_response(),
    }
}
async fn rpc(State(b): State<Bridge>, h: HeaderMap, Json(v): Json<Value>) -> Response {
    let method = s(&v, "method");
    let Ok(token) = authenticate(&b, &h, None, method == "bridge/rotate") else {
        return StatusCode::UNAUTHORIZED.into_response();
    };
    let result = match method {
        "initialize" => json!({
        "protocolVersion":"2025-06-18",
        "capabilities":{"tools":{}},
        "serverInfo":{"name":"GeminiX","version":"0.1.0"}
        }),
        "notifications/initialized" => return StatusCode::ACCEPTED.into_response(),
        "bridge/rotate" => json!({"token":token}),
        "tools/list" => discover(&b.cfg),
        "tools/call" => {
            let name = s(&v["params"], "name");
            let mut a = v["params"]["arguments"].clone();
            if !a.is_object() {
                a = json!({})
            }
            a["tool"] = json!(name);
            a["root"] = b.cfg["root"].clone();
            a["source"] = json!("Mobile");
            let start = Instant::now();
            let approved = allowed(&b.cfg).contains(&name)
                && b.db.get("settings")["bridge"] == true
                && (b.cfg["readonly"] != false || tools::ask(&a));
            let answer = if !approved {
                Err(anyhow::anyhow!("Denied"))
            } else {
                if !b.active.load(Ordering::Acquire) {
                    return StatusCode::UNAUTHORIZED.into_response();
                }
                let (_tx, rx) = tokio::sync::oneshot::channel();
                tools::run(&b.db, &a, None, rx).await
            };
            let decision = if !approved {
                "mobile denied"
            } else if answer.is_ok() {
                "mobile allowed"
            } else {
                "mobile allowed, failed"
            };
            if b.db.log(&a, decision, start.elapsed().as_millis()).is_err() {
                return StatusCode::INTERNAL_SERVER_ERROR.into_response();
            }
            json!({
            "isError":answer.is_err(),
            "content":[{"type":"text","text":answer.unwrap_or_else(|e|e.to_string())}]
            })
        }
        _ => {
            return Json(json!({
            "jsonrpc":"2.0","id":v["id"],
            "error":{"code":-32601,"message":"Unknown method"}
            }))
            .into_response()
        }
    };
    let response = json!({"jsonrpc":"2.0","id":v["id"],"result":result});
    if h.get("accept").is_some_and(|x| x == "text/event-stream") {
        Sse::new(futures::stream::once(async move {
            Ok::<_, std::convert::Infallible>(Event::default().data(response.to_string()))
        }))
        .into_response()
    } else {
        Json(response).into_response()
    }
}
fn uri(host: &str, port: u16, code: &str) -> String {
    format!("geminix://pair?host={host}&port={port}&code={code}")
}
pub async fn start(db: Arc<Store>, cfg: Value) -> Result<(String, Running)> {
    ensure!(
        db.get("settings")["bridge"] == true && db.roots()?.contains(&s(&cfg, "root").to_owned()),
        "Enable bridge and choose a workspace"
    );
    let lan = cfg["lan"] == true;
    if lan {
        ensure!(tools::ask(
            &json!({"warning":"Plain HTTP on all interfaces. Use trusted networks only.","policy":cfg})
        ))
    }
    let host = if lan {
        local_ip_address::local_ip()?.to_string()
    } else {
        "127.0.0.1".into()
    };
    let listener =
        tokio::net::TcpListener::bind((if lan { "0.0.0.0" } else { "127.0.0.1" }, 0)).await?;
    let port = listener.local_addr()?.port();
    let code = Uuid::new_v4().simple().to_string();
    let active = Arc::new(AtomicBool::new(true));
    let b = Bridge {
        active: active.clone(),
        db,
        cfg,
        host: format!("{host}:{port}"),
        auth: Arc::new(Mutex::new(Auth::new(&code))),
    };
    let router = Router::new()
        .route("/pair", post(pair))
        .route("/mcp", post(rpc))
        .with_state(b);
    Ok((
        uri(&host, port, &code),
        Running {
            active,
            task: tauri::async_runtime::spawn(async move {
                let _ = axum::serve(listener, router).await;
            }),
        },
    ))
}
#[test]
fn pairing() {
    assert_eq!(
        uri("127.0.0.1", 12, "abc"),
        "geminix://pair?host=127.0.0.1&port=12&code=abc"
    );
    let mut a = Auth::new("abc");
    assert!(a.check(Some("bad"), "").is_err());
    let t = a.check(Some("abc"), "").unwrap().unwrap();
    assert!(a.check(Some("abc"), "").is_err());
    assert!(a.check(None, "bad").is_err());
    assert!(a.check(None, &t).is_ok());
    a.rotate();
    assert!(a.check(None, &t).is_err())
}
#[test]
fn discovery() {
    let list = discover(&json!({"read":true,"shell":true,"readonly":true}));
    assert_eq!(list["tools"].as_array().unwrap().len(), 1);
    assert_eq!(list["tools"][0]["name"], "read")
}

#[tokio::test]
async fn rpc_auth_and_discovery() {
    let mut auth = Auth::new("test");
    let token = auth.check(Some("test"), "").unwrap().unwrap();
    let b = Bridge {
        db: Arc::new(Store::open(Path::new(":memory:")).unwrap()),
        active: Arc::new(AtomicBool::new(true)),
        auth: Arc::new(Mutex::new(auth)),
        cfg: json!({"read":true,"shell":true,"readonly":true}),
        host: "localhost:1234".into(),
    };
    let mut h = HeaderMap::new();
    h.insert("host", "localhost:1234".parse().unwrap());
    let req = json!({"jsonrpc":"2.0","id":42,"method":"tools/list"});
    let check = |headers| rpc(State(b.clone()), headers, Json(req.clone()));
    assert_eq!(check(h.clone()).await.status(), StatusCode::UNAUTHORIZED);
    h.insert("authorization", format!("Bearer {token}").parse().unwrap());
    let response = check(h.clone()).await;
    let body = axum::body::to_bytes(response.into_body(), 8192)
        .await
        .unwrap();
    let v: Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(v["id"], 42);
    assert_eq!(v["result"]["tools"][0]["name"], "read");
    h.insert("origin", "https://example.org".parse().unwrap());
    assert_eq!(check(h.clone()).await.status(), StatusCode::UNAUTHORIZED);
    h.remove("origin");
    b.active.store(false, Ordering::Release);
    assert_eq!(check(h).await.status(), StatusCode::UNAUTHORIZED)
}
#[test]
fn expiration_and_rate() {
    let mut a = Auth::new("a");
    a.since -= Duration::from_secs(121);
    assert!(a.check(Some("a"), "").is_err());
    let mut b = Auth::new("b");
    for _ in 0..30 {
        assert!(b.check(None, "").is_err())
    }
    assert!(b.check(Some("b"), "").is_err())
}
