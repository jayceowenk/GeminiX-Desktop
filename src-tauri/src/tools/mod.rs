use crate::*;
use std::fs;
use std::path::{Component, PathBuf};
use tauri::ipc::Channel;
mod shell;
pub mod workspace;
const LIMIT: u64 = 512 * 1024;
fn resolve(root: &Path, name: &str, new: bool) -> Result<PathBuf> {
    ensure!(
        !name.contains([':', '\\', '\0'])
            && Path::new(name)
                .components()
                .all(|c| matches!(c, Component::Normal(_) | Component::CurDir)),
        "Invalid relative path"
    );
    let mut p = root.to_owned();
    for part in Path::new(name).components() {
        if let Component::Normal(segment) = part {
            let part = segment.to_string_lossy();
            ensure!(!part.ends_with([' ', '.']), "Ambiguous path");
            #[cfg(windows)]
            {
                let stem = part
                    .split('.')
                    .next()
                    .unwrap_or_default()
                    .to_ascii_uppercase();
                ensure!(
                    !matches!(
                        stem.as_str(),
                        "NUL" | "CON" | "PRN" | "AUX" | "CONIN$" | "CONOUT$"
                    ) && !((stem.starts_with("LPT") || stem.starts_with("COM")) && stem.len() == 4),
                    "Reserved device"
                );
            }
            p.push(segment);
            if let Ok(meta) = fs::symlink_metadata(&p) {
                ensure!(!meta.is_symlink(), "Symbolic links are disabled");
                #[cfg(windows)]
                {
                    use std::os::windows::fs::MetadataExt;
                    ensure!(
                        meta.file_attributes() & 1024 == 0,
                        "Reparse points are disabled"
                    );
                }
            }
        }
    }
    let real = if new {
        ensure!(fs::symlink_metadata(&p).is_err(), "Destination exists");
        dunce::canonicalize(p.parent().context("Missing parent")?)?
            .join(p.file_name().context("Missing filename")?)
    } else {
        dunce::canonicalize(&p)?
    };
    ensure!(real.starts_with(root), "Outside workspace");
    Ok(real)
}
fn read(p: &Path) -> Result<String> {
    let m = p.metadata()?;
    ensure!(
        m.is_file() && m.len() <= LIMIT,
        "Expected a text file under 512 KiB"
    );
    Ok(fs::read_to_string(p)?)
}
fn files(root: &Path, a: &Value) -> Result<String> {
    let t = s(a, "tool");
    let p = resolve(root, s(a, "path"), t == "create")?;
    match t {
        "read" => read(&p),
        "list" => Ok(fs::read_dir(p)?
            .take(500)
            .flatten()
            .map(|d| d.file_name().to_string_lossy().into_owned())
            .collect::<Vec<_>>()
            .join("\n")),
        "search" => {
            let mut hits = vec![];
            for item in ignore::WalkBuilder::new(p)
                .require_git(false)
                .git_global(false)
                .parents(false)
                .max_filesize(Some(LIMIT))
                .build()
                .flatten()
                .take(20000)
            {
                if item.file_type().is_some_and(|x| x.is_file()) {
                    let path = dunce::canonicalize(item.path())?;
                    if path.starts_with(root)
                        && read(&path).is_ok_and(|x| x.contains(s(a, "query")))
                    {
                        hits.push(path.strip_prefix(root)?.display().to_string());
                        if hits.len() == 100 {
                            break;
                        }
                    }
                }
            }
            Ok(hits.join("\n"))
        }
        "create" => {
            use std::io::Write;
            let data = s(a, "content");
            ensure!(data.len() <= LIMIT as usize);
            fs::OpenOptions::new()
                .create_new(true)
                .write(true)
                .open(p)?
                .write_all(data.as_bytes())?;
            Ok("Created".into())
        }
        "patch" => {
            let old = read(&p)?;
            let next = diffy::apply(&old, &diffy::Patch::from_str(s(a, "content"))?)?;
            ensure!(next.len() <= LIMIT as usize);
            let mut f = tempfile::NamedTempFile::new_in(p.parent().context("Parent")?)?;
            use std::io::Write;
            f.write_all(next.as_bytes())?;
            f.as_file().set_permissions(p.metadata()?.permissions())?;
            ensure!(read(&p)? == old, "File changed");
            f.persist(p)?;
            Ok("Applied".into())
        }
        "move" => {
            let dest = resolve(root, s(a, "to"), true)?;
            ensure!(p.is_file());
            fs::hard_link(&p, dest)?;
            fs::remove_file(p)?;
            Ok("Moved".into())
        }
        "open" => {
            ensure!(
                p.is_dir()
                    || matches!(
                        p.extension().and_then(|x| x.to_str()),
                        Some("txt" | "md" | "png" | "jpg" | "pdf")
                    )
            );
            open::that(p)?;
            Ok("Opened".into())
        }
        _ => bail!("Unknown tool"),
    }
}
#[cfg(target_os = "linux")]
async fn capture(_window: bool) -> Result<String> {
    use ashpd::desktop::screenshot::Screenshot;
    use base64::Engine;
    let response = Screenshot::request()
        .interactive(true)
        .modal(true)
        .send()
        .await?
        .response()?;
    let path = response
        .uri()
        .to_file_path()
        .map_err(|_| anyhow::anyhow!("Expected a local screenshot"))?;
    let meta = tokio::fs::symlink_metadata(&path).await?;
    ensure!(
        meta.is_file() && meta.len() <= 16 * 1024 * 1024,
        "Invalid screenshot size"
    );
    let png = tokio::fs::read(path).await?;
    ensure!(
        png.starts_with(b"\x89PNG\r\n\x1a\n"),
        "Expected a PNG screenshot"
    );
    Ok(base64::engine::general_purpose::STANDARD.encode(png))
}
#[cfg(not(target_os = "linux"))]
async fn capture(window: bool) -> Result<String> {
    use base64::Engine;
    #[cfg(target_os = "macos")]
    if window {
        let d = tempfile::tempdir()?;
        let file = d.path().join("selection.png");
        let status = tokio::process::Command::new("/usr/sbin/screencapture")
            .arg("-iW")
            .arg(&file)
            .kill_on_drop(true)
            .status()
            .await?;
        ensure!(
            status.success() && file.is_file(),
            "Window selection cancelled"
        );
        return Ok(base64::engine::general_purpose::STANDARD.encode(tokio::fs::read(file).await?));
    }
    let screen = screenshots::Screen::from_point(0, 0)?;
    #[cfg(windows)]
    let img = if window {
        use windows_sys::Win32::{
            Foundation::RECT,
            UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowRect},
        };
        tokio::time::sleep(std::time::Duration::from_secs(3)).await;
        let mut r = RECT::default();
        // Only retrieve the bounds of the current foreground window.
        ensure!(
            unsafe { GetWindowRect(GetForegroundWindow(), &mut r) } != 0,
            "No foreground window"
        );
        let d = screen.display_info;
        let right = r.right.min((d.width as f32 * d.scale_factor) as i32);
        let bottom = r.bottom.min((d.height as f32 * d.scale_factor) as i32);
        let (x, y) = (r.left.max(0), r.top.max(0));
        ensure!(
            right > x && bottom > y,
            "Move the window to your primary screen"
        );
        screen.capture_area_ignore_area_check(x, y, (right - x) as u32, (bottom - y) as u32)?
    } else {
        screen.capture()?
    };
    #[cfg(not(windows))]
    let img = screen.capture()?;
    let mut buf = std::io::Cursor::new(Vec::new());
    img.write_to(&mut buf, screenshots::image::ImageFormat::Png)?;
    Ok(base64::engine::general_purpose::STANDARD.encode(buf.into_inner()))
}
pub fn capability(t: &str) -> &'static str {
    match t {
        "list_dir" | "glob_files" | "grep_search" | "read_file" | "read" | "search" | "list" => {
            "files"
        }
        "write_file" | "apply_patch" | "undo" | "create" | "move" | "patch" => "writes",
        "run_command" | "shell" => "terminal",
        "clipboard" | "copy" => "clipboard",
        "screen" => "screen",
        "open" | "url" => "launch",
        "save_memory" | "delete_memory" | "list_memories" | "search_memory" => "memory",
        "external" => "mcp",
        _ => "invalid",
    }
}
pub fn ask(a: &Value) -> bool {
    rfd::MessageDialog::new()
        .set_title("GeminiX | Confirm local access")
        .set_description(serde_json::to_string_pretty(a).unwrap())
        .set_buttons(rfd::MessageButtons::OkCancel)
        .show()
        == rfd::MessageDialogResult::Ok
}
pub async fn run(
    db: &Store,
    a: &Value,
    ch: Option<Channel<String>>,
    stop: tokio::sync::oneshot::Receiver<()>,
) -> Result<String> {
    let t = s(a, "tool");
    let cfg = db.get("settings");
    ensure!(
        cfg["accepted"] == true && cfg[capability(t)] == true,
        "Enable this capability in Settings"
    );
    match t {
        "save_memory" | "delete_memory" | "list_memories" | "search_memory" => {
            return Ok(project::memory(db, a)?.to_string())
        }
        "screen" => return capture(a["window"] == true).await,
        "clipboard" => return Ok(arboard::Clipboard::new()?.get_text()?),
        "copy" => {
            arboard::Clipboard::new()?.set_text(s(a, "content"))?;
            return Ok("Copied".into());
        }
        "url" => {
            let u = tauri::Url::parse(s(a, "url"))?;
            ensure!(u.scheme() == "https");
            open::that(u.as_str())?;
            return Ok("Opened".into());
        }

        _ => (),
    }
    let root = s(a, "root");
    ensure!(
        db.get("active") == root && db.roots()?.iter().any(|p| p == root),
        "Choose an approved workspace"
    );
    let canonical = dunce::canonicalize(root)?;
    ensure!(canonical == Path::new(root), "Root changed");
    if matches!(t, "list_dir" | "glob_files" | "grep_search" | "read_file") {
        return workspace::inspect(&canonical, a);
    }
    if matches!(t, "write_file" | "apply_patch") || (t == "move" && a["source"] != "Mobile") {
        return workspace::edit(db, a, false);
    }
    if t == "undo" {
        return workspace::undo(db, a);
    }
    if matches!(t, "run_command" | "shell") {
        let cwd = resolve(&canonical, s(a, "path"), false)?;
        shell::run(cwd, a, cfg, ch, stop).await
    } else {
        files(&canonical, a)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn traversal() {
        let d = tempfile::tempdir().unwrap();
        let r = dunce::canonicalize(d.path()).unwrap();
        for bad in [
            "../secret",
            "/etc/passwd",
            "C:/Windows",
            "..\\x",
            "a:stream",
        ] {
            assert!(resolve(&r, bad, true).is_err())
        }
        assert!(resolve(&r, "safe", true).is_ok())
    }
    #[test]
    fn escape() {
        let d = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let link = d.path().join("link");
        #[cfg(unix)]
        std::os::unix::fs::symlink(outside.path(), link).unwrap();
        #[cfg(windows)]
        assert!(std::process::Command::new("cmd")
            .args(["/d", "/c", "mklink", "/J"])
            .arg(link)
            .arg(outside.path())
            .status()
            .unwrap()
            .success());
        assert!(resolve(&dunce::canonicalize(d.path()).unwrap(), "link/x", true).is_err())
    }
}

#[test]
fn scoped_edits_and_search() {
    let d = tempfile::tempdir().unwrap();
    let root = dunce::canonicalize(d.path()).unwrap();
    let a = json!({"tool":"create","path":"note.txt","content":"alpha\n"});
    files(&root, &a).unwrap();
    assert!(files(&root, &a).is_err());
    files(&root,&json!({"tool":"patch","path":"note.txt","content":"--- a/note.txt\n+++ b/note.txt\n@@ -1 +1 @@\n-alpha\n+beta\n"})).unwrap();
    assert_eq!(read(&root.join("note.txt")).unwrap(), "beta\n");
    fs::write(root.join(".gitignore"), "ignore.txt\n").unwrap();
    fs::write(root.join("ignore.txt"), "beta").unwrap();
    assert_eq!(
        files(&root, &json!({"tool":"search","path":".","query":"beta"})).unwrap(),
        "note.txt"
    );
    files(
        &root,
        &json!({"tool":"move","path":"note.txt","to":"next.txt"}),
    )
    .unwrap();
    assert!(!root.join("note.txt").exists());
}
