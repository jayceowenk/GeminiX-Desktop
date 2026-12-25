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
    let mut out = String::new();
    loop {
        let n = stream.read(&mut buf).await?;
        if n == 0 {
            break;
        }
        if out.len() < 65536 {
            let line = format!("{label}{}", String::from_utf8_lossy(&buf[..n]));
            if let Some(c) = ch {
                c.send(line.clone())?
            }
            out.push_str(&line)
        }
    }
    Ok(out)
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
    let mut c = if cmd.starts_with("git ") {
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
    _ = stop=>{Box::into_pin(child.kill()).await?;bail!("Cancelled")},
    _ = tokio::time::sleep(duration)=>{Box::into_pin(child.kill()).await?;bail!("Timed out")},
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
