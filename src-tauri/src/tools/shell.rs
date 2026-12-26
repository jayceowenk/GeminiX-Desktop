use super::*;
use process_wrap::tokio::*;
use std::process::Stdio;
use tokio::io::{AsyncRead, AsyncReadExt};
fn guard(cmd: &str, extra: &str) -> Result<()> {
    let lower = cmd.to_ascii_lowercase();
    for word in ["rm ", "format", "reg ", "remove-item", "del ", "rmdir"]
        .into_iter()
        .chain(extra.lines().map(str::trim))
    {
        ensure!(
            word.is_empty() || !lower.contains(&word.to_ascii_lowercase()),
            "Denied command"
        )
    }
    ensure!(
        matches!(
            cmd,
            "pwd"
                | "ls"
                | "ls -la"
                | "dir"
                | "Get-Location"
                | "Get-ChildItem"
                | "git log -10 --oneline"
                | "npm run build"
                | "npm test"
                | "npm run typecheck"
                | "cargo build"
                | "cargo test"
                | "cargo check"
        ),
        "Command outside reviewed set"
    );
    Ok(())
}
async fn drain(
    mut stream: impl AsyncRead + Unpin,
    ch: &Option<Channel<String>>,
    label: &str,
) -> Result<String> {
    let mut buf = [0; 2048];
    let mut head = Vec::new();
    let mut tail = std::collections::VecDeque::new();
    let mut total = 0;
    loop {
        let n = stream.read(&mut buf).await?;
        if n == 0 {
            break;
        }
        if total < 65536 {
            if let Some(c) = ch {
                c.send(format!("{label}{}", String::from_utf8_lossy(&buf[..n])))?
            }
        }
        total += n;
        let split = (8192usize - head.len()).min(n);
        head.extend_from_slice(&buf[..split]);
        tail.extend(&buf[split..n]);
        if tail.len() > 8192 {
            tail.drain(..tail.len() - 8192);
        }
    }
    if total == 0 {
        return Ok(String::new());
    }
    Ok(format!(
        "{label}{}{}{}",
        String::from_utf8_lossy(&head),
        if total > 16384 {
            "\n[output truncated]\n"
        } else {
            ""
        },
        String::from_utf8_lossy(tail.make_contiguous())
    ))
}
pub async fn run(
    cwd: PathBuf,
    a: &Value,
    cfg: Value,
    ch: Option<Channel<String>>,
    stop: tokio::sync::oneshot::Receiver<()>,
) -> Result<String> {
    let cmd = s(a, "command");
    guard(cmd, s(&cfg, "deny"))?;
    let build = cmd.starts_with("npm ") || cmd.starts_with("cargo ");
    let mut c = if build {
        ensure!(
            s(a, "tool") == "run_command",
            "Build requires desktop approval"
        );
        let mut words = cmd.split_ascii_whitespace();
        let tool = words.next().unwrap();
        let bin = if cfg!(windows) && tool == "npm" {
            "npm.cmd"
        } else if cfg!(windows) {
            "cargo.exe"
        } else {
            tool
        };
        let path = std::env::var_os("PATH").context("Missing PATH")?;
        let exe = std::env::split_paths(&path)
            .filter(|p| p.is_absolute())
            .map(|p| p.join(bin))
            .find(|p| p.is_file())
            .context("Install the requested tool and restart GeminiX")?;
        let mut c = tokio::process::Command::new(exe);
        c.args(words);
        c
    } else if cmd.starts_with("git ") {
        let git = cwd.join(".git");
        ensure!(
            git.is_dir() && dunce::canonicalize(&git)? == git,
            "Expected repository root"
        );
        let mut c = tokio::process::Command::new(if cfg!(windows) {
            r"C:\Program Files\Git\cmd\git.exe"
        } else {
            "/usr/bin/git"
        });
        c.args(["--no-pager", "log", "-10", "--oneline"]);
        c
    } else {
        #[cfg(windows)]
        let mut c = if s(a, "shell") == "cmd" {
            ensure!(cmd == "dir");
            let mut c = tokio::process::Command::new(r"C:\Windows\System32\cmd.exe");
            c.args(["/d", "/c"]);
            c
        } else {
            ensure!(matches!(
                cmd,
                "Get-Location" | "Get-ChildItem" | "pwd" | "dir" | "ls"
            ));
            let mut c = tokio::process::Command::new(
                r"C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe",
            );
            c.args(["-NoProfile", "-NonInteractive", "-Command"]);
            c
        };
        #[cfg(unix)]
        let mut c = {
            ensure!(matches!(cmd, "pwd" | "ls" | "ls -la"));
            let mut c = tokio::process::Command::new(if s(a, "shell") == "zsh" {
                "/bin/zsh"
            } else {
                "/bin/bash"
            });
            c.arg("-c");
            c
        };
        c.arg(cmd);
        c
    };
    c.env_clear()
        .env("PATH", "/usr/bin:/bin")
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env(
            "GIT_CONFIG_GLOBAL",
            if cfg!(windows) { "NUL" } else { "/dev/null" },
        )
        .env("GIT_ALLOW_PROTOCOL", "")
        .current_dir(cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(windows)]
    c.env("SystemRoot", r"C:\Windows")
        .env("PATH", r"C:\Windows\System32;C:\Windows")
        .env("TEMP", std::env::temp_dir())
        .env("TMP", std::env::temp_dir());
    if build {
        for k in [
            "PATH",
            "HOME",
            "USERPROFILE",
            "APPDATA",
            "LOCALAPPDATA",
            "CARGO_HOME",
            "RUSTUP_HOME",
            "SystemDrive",
            "ComSpec",
            "PATHEXT",
        ] {
            if let Some(v) = std::env::var_os(k) {
                c.env(k, v);
            }
        }
    }
    let mut wrap = CommandWrap::from(c);
    wrap.wrap(KillOnDrop);
    #[cfg(windows)]
    {
        // JobObject replaces raw Tokio flags when it suspends the process.
        let mut flags = CreationFlags(Default::default());
        flags.0 .0 = 0x08000000; // CREATE_NO_WINDOW
        wrap.wrap(flags).wrap(JobObject);
    }
    #[cfg(unix)]
    wrap.wrap(ProcessGroup::leader());
    let mut child = wrap.spawn()?;
    let stdout = child.stdout().take().unwrap();
    let stderr = child.stderr().take().unwrap();
    let duration =
        std::time::Duration::from_secs(cfg["timeout"].as_u64().unwrap_or(30).clamp(1, 120));
    tokio::select! {
    _ = stop=>{child.start_kill()?;child.inner_mut().wait().await?;bail!("Cancelled")},
    _ = tokio::time::sleep(duration)=>{child.start_kill()?;child.inner_mut().wait().await?;bail!("Timed out")},
    result=async{
        // Nested Windows jobs can miss completion-port notifications. Wait for
        // the shell and both pipes, retaining the outer kill-on-drop job.
        #[cfg(windows)]
        let exit = child.inner_mut().wait();
        #[cfg(unix)]
        let exit = child.wait();
        tokio::join!(exit,drain(stdout,&ch,""),drain(stderr,&ch,"stderr: "))
    }=>Ok(format!("{}{}\n{}",result.1?,result.2?,result.0?))
    }
}
#[test]
fn denylist() {
    for cmd in [
        "rm -rf /",
        "FORMAT C:",
        "reg delete HKLM",
        "pwd; cat ../x",
        "ls",
    ] {
        assert!(guard(cmd, "ls").is_err())
    }
    assert!(guard("pwd", "").is_ok())
}

#[tokio::test]
async fn run_scoped_command() {
    let d = tempfile::tempdir().unwrap();
    let (_tx, rx) = tokio::sync::oneshot::channel();
    let output = run(
        dunce::canonicalize(d.path()).unwrap(),
        &json!({"command":"pwd"}),
        json!({}),
        None,
        rx,
    )
    .await
    .unwrap();
    assert!(
        output.contains(d.path().file_name().unwrap().to_str().unwrap()),
        "{output}"
    );
}
#[cfg(test)]
mod process_tests {
    use super::*;
    use tokio::time::{sleep, timeout, Duration};
    fn project(js: &str) -> Result<(tempfile::TempDir, PathBuf)> {
        let d = tempfile::tempdir()?;
        let cwd = dunce::canonicalize(d.path())?;
        fs::write(
            cwd.join("package.json"),
            json!({"name":"test-fixture","private":true,"scripts":{"test":"node run.cjs"}})
                .to_string(),
        )?;
        fs::write(cwd.join("run.cjs"), js)?;
        Ok((d, cwd))
    }
    fn request() -> Value {
        json!({"command":"npm test","tool":"run_command"})
    }
    #[tokio::test]
    async fn streams_and_reports_exit() -> Result<()> {
        let (_d, cwd) =
            project("console.log('hello'); console.error('diagnostic'); process.exitCode=7;")?;
        let (_tx, rx) = tokio::sync::oneshot::channel();
        let lines = Arc::new(Mutex::new(String::new()));
        let sink = lines.clone();
        let channel = Channel::new(move |v| {
            if let tauri::ipc::InvokeResponseBody::Json(s) = v {
                sink.lock().unwrap().push_str(&s);
            }
            Ok(())
        });
        let output = run(cwd, &request(), json!({}), Some(channel), rx).await?;
        assert!(
            output.contains("hello")
                && output.contains("diagnostic")
                && output.trim_end().ends_with('7'),
            "{output}"
        );
        assert!(lines.lock().unwrap().contains("stderr: diagnostic"));
        Ok(())
    }
    #[tokio::test]
    async fn timeout_stops_job() -> Result<()> {
        let (_d, cwd) = project("setTimeout(()=>{},30000)")?;
        let (_tx, rx) = tokio::sync::oneshot::channel();
        let result = timeout(
            Duration::from_secs(10),
            run(cwd, &request(), json!({"timeout":1}), None, rx),
        )
        .await?;
        assert_eq!(result.unwrap_err().to_string(), "Timed out");
        Ok(())
    }
    #[tokio::test]
    async fn cancel_kills_descendant() -> Result<()> {
        let (_d, cwd) = project(
            "require('child_process').spawn(process.execPath,['child.cjs'],{stdio:'inherit'})",
        )?;
        fs::write(
            cwd.join("child.cjs"),
            "console.log('ready');setTimeout(()=>require('fs').writeFileSync('leak','x'),1500)",
        )?;
        let (tx, rx) = tokio::sync::oneshot::channel();
        let stop = Mutex::new(Some(tx));
        let channel = Channel::new(move |v| {
            if let tauri::ipc::InvokeResponseBody::Json(line) = v {
                if line.contains("ready") {
                    if let Some(tx) = stop.lock().unwrap().take() {
                        let _ = tx.send(());
                    }
                }
            }
            Ok(())
        });
        let result = timeout(
            Duration::from_secs(20),
            run(cwd.clone(), &request(), json!({}), Some(channel), rx),
        )
        .await?;
        assert_eq!(result.unwrap_err().to_string(), "Cancelled");
        sleep(Duration::from_millis(1850)).await;
        assert!(!cwd.join("leak").exists());
        Ok(())
    }
    #[tokio::test]
    async fn output_limits() -> Result<()> {
        let text = "first".to_owned() + &"a".repeat(80000) + "last";
        let result = drain(text.as_bytes(), &None, "").await?;
        assert!(
            result.starts_with("first")
                && result.ends_with("last")
                && result.contains("truncated")
                && result.len() < 16500
        );
        Ok(())
    }
}
