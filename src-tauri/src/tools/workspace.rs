use super::*;
use rusqlite::params;
use sha2::{Digest, Sha256};
use std::io::{Read, Write};

fn root(db: &Store, a: &Value) -> Result<PathBuf> {
    let name = s(a, "root");
    ensure!(
        db.get("active") == name && db.roots()?.iter().any(|p| p == name),
        "Choose an active workspace"
    );
    let base = dunce::canonicalize(name)?;
    ensure!(base == Path::new(name), "Workspace changed");
    Ok(base)
}
pub fn inspect(base: &Path, a: &Value) -> Result<String> {
    let t = s(a, "tool");
    let start = resolve(base, s(a, "path"), false)?;
    if t == "read_file" {
        ensure!(start.is_file(), "Expected a file");
        let mut buf = vec![];
        fs::File::open(start)?
            .take(2 * 1024 * 1024 + 1)
            .read_to_end(&mut buf)?;
        ensure!(!buf.contains(&0), "Binary file");
        let first = a["start_line"].as_u64().unwrap_or(1).max(1);
        let last = a["end_line"].as_u64().unwrap_or(first.saturating_add(399));
        ensure!(last >= first, "Invalid range");
        let mut out = String::new();
        for (i, line) in String::from_utf8_lossy(&buf).lines().enumerate() {
            let n = i as u64 + 1;
            if n < first {
                continue;
            }
            if n > last || n - first >= 500 || out.len() > 30000 {
                out.push_str("[truncated]");
                break;
            }
            out.push_str(&format!(
                "{n} | {}\n",
                line.chars().take(2000).collect::<String>()
            ))
        }
        if buf.len() > 2 * 1024 * 1024 {
            out.push_str("[first 2 MiB only]")
        }
        return Ok(out);
    }
    let mut walk = ignore::WalkBuilder::new(start);
    walk.require_git(false)
        .git_global(false)
        .parents(false)
        .hidden(false)
        .follow_links(false)
        .max_filesize(Some(LIMIT))
        .filter_entry(|e| {
            !matches!(
                e.file_name().to_str(),
                Some(".git" | "node_modules" | "target" | "dist" | "build" | ".gradle")
            )
        });
    if t == "list_dir" {
        walk.max_depth(Some(a["depth"].as_u64().unwrap_or(1).clamp(1, 8) as usize));
    }
    let glob = if t == "glob_files" {
        Some(globset::Glob::new(s(a, "pattern"))?.compile_matcher())
    } else {
        None
    };
    let re = if t == "grep_search" && a["regex"] == true {
        Some(
            regex::RegexBuilder::new(s(a, "query"))
                .size_limit(1 << 20)
                .build()?,
        )
    } else {
        None
    };
    let mut hits = vec![];
    for item in walk.build().flatten().take(20000) {
        if hits.len() >= 200 {
            break;
        }
        let rel = item
            .path()
            .strip_prefix(base)?
            .to_string_lossy()
            .replace('\\', "/");
        if rel.is_empty() || resolve(base, &rel, false).is_err() {
            continue;
        }
        if item.file_type().is_some_and(|m| m.is_dir()) {
            if t == "list_dir" && item.depth() > 0 {
                hits.push(format!("{rel}/"))
            }
            continue;
        }
        if !item.file_type().is_some_and(|m| m.is_file())
            || matches!(
                item.path().extension().and_then(|e| e.to_str()),
                Some(
                    "dll"
                        | "exe"
                        | "so"
                        | "o"
                        | "a"
                        | "bin"
                        | "class"
                        | "jar"
                        | "wasm"
                        | "png"
                        | "jpg"
                        | "zip"
                        | "pdf"
                )
            )
        {
            continue;
        }
        if t == "grep_search" {
            if let Ok(body) = read(item.path()) {
                if body.contains('\0') {
                    continue;
                }
                for (n, line) in body.lines().enumerate() {
                    if re
                        .as_ref()
                        .map_or_else(|| line.contains(s(a, "query")), |r| r.is_match(line))
                    {
                        hits.push(format!(
                            "{rel}:{}: {}",
                            n + 1,
                            line.chars().take(200).collect::<String>()
                        ));
                        if hits.len() >= 200 {
                            break;
                        }
                    }
                }
            }
        } else if glob.as_ref().is_none_or(|g| g.is_match(&rel)) {
            hits.push(rel)
        }
    }
    Ok(hits.join("\n"))
}
fn patch(old: &str, a: &Value) -> Result<String> {
    if let Some(edits) = a["edits"].as_array() {
        let mut next = old.to_owned();
        for edit in edits {
            let from = s(edit, "old");
            ensure!(
                !from.is_empty() && next.matches(from).count() == 1,
                "Edit context missing or ambiguous"
            );
            next = next.replacen(from, edit["new"].as_str().context("Missing new text")?, 1);
        }
        return Ok(next);
    }
    let patch = diffy::Patch::from_str(s(a, "unified_diff"))?;
    for hunk in patch.hunks() {
        let context: String = hunk
            .lines()
            .iter()
            .filter_map(|line| match line {
                diffy::Line::Context(t) | diffy::Line::Delete(t) => Some(*t),
                _ => None,
            })
            .collect();
        ensure!(
            !context.is_empty()
                && old.matches(&context).count() == 1
                && old
                    .split_inclusive('\n')
                    .skip(hunk.old_range().start().saturating_sub(1))
                    .collect::<String>()
                    .starts_with(&context),
            "Patch context ambiguous, moved or missing"
        )
    }
    Ok(diffy::apply(old, &patch)?)
}
fn hash(text: &str) -> String {
    format!("{:x}", Sha256::digest(text))
}
fn state(base: &Path, path: &str) -> Result<(PathBuf, Option<String>)> {
    if let Ok(p) = resolve(base, path, false) {
        let text = read(&p)?;
        ensure!(!text.contains('\0'), "Binary file");
        Ok((p, Some(text)))
    } else {
        Ok((resolve(base, path, true)?, None))
    }
}
fn atomic(path: &Path, text: &str, exists: bool) -> Result<()> {
    let mut f = tempfile::NamedTempFile::new_in(path.parent().context("Parent")?)?;
    f.write_all(text.as_bytes())?;
    if exists {
        f.as_file()
            .set_permissions(path.metadata()?.permissions())?
    }
    f.as_file().sync_all()?;
    if exists {
        f.persist(path)?;
    } else {
        f.persist_noclobber(path)?;
    }
    Ok(())
}
fn digest_file(path: &Path) -> Result<String> {
    ensure!(path.is_file(), "Select a file");
    let mut hash = Sha256::new();
    std::io::copy(&mut fs::File::open(path)?, &mut hash)?;
    Ok(format!("{:x}", hash.finalize()))
}
fn transfer(from: &Path, to: &Path) -> Result<()> {
    fs::hard_link(from, to)?;
    if let Err(e) = fs::remove_file(from) {
        let _ = fs::remove_file(to);
        return Err(e.into());
    }
    Ok(())
}
fn move_file(db: &Store, base: &Path, a: &Value, preview: bool) -> Result<String> {
    let (source, destination) = (s(a, "path"), s(a, "to"));
    let from = resolve(base, source, false)?;
    let to = resolve(base, destination, true)?;
    let digest = digest_file(&from)?;
    let proof = hash(&json!([base, source, destination, digest]).to_string());
    if preview {
        return Ok(
            json!({"proof":proof,"diff":format!("rename from {source}\nrename to {destination}")})
                .to_string(),
        );
    }
    ensure!(s(a, "proof") == proof, "Move changed after preview");
    let mut conn = db.0.lock().unwrap();
    let tx = conn.transaction()?;
    let id = uuid::Uuid::new_v4().to_string();
    tx.execute(
        "INSERT INTO move_snapshots VALUES(?,?,?,?,?)",
        params![id, s(a, "root"), source, destination, digest],
    )?;
    transfer(&from, &to)?;
    tx.commit()?;
    Ok(json!({"undo":id,"moved":destination}).to_string())
}
pub fn edit(db: &Store, a: &Value, preview: bool) -> Result<String> {
    ensure!(
        db.get("settings")["writes"] == true && db.get("settings")["accepted"] == true,
        "Enable writes in Settings"
    );
    let base = root(db, a)?;
    if s(a, "tool") == "move" {
        return move_file(db, &base, a, preview);
    }
    let path = s(a, "path");
    let (p, old) = state(&base, path)?;
    let before = old.as_deref().unwrap_or("");
    let next = if s(a, "tool") == "write_file" {
        a["content"].as_str().context("Missing content")?.to_owned()
    } else {
        patch(before, a)?
    };
    ensure!(
        next.len() <= LIMIT as usize && old.as_ref() != Some(&next),
        "No change or over 512 KiB"
    );
    let proof = hash(&json!([base, path, old, next]).to_string());
    let diff = diffy::create_patch(before, &next).to_string();
    if preview {
        return Ok(json!({"proof":proof,"diff":diff}).to_string());
    }
    ensure!(s(a, "proof") == proof, "File or edit changed after preview");
    let id = uuid::Uuid::new_v4().to_string();
    let mut conn = db.0.lock().unwrap();
    let tx = conn.transaction()?;
    tx.execute(
        "INSERT INTO snapshots VALUES(?,?,?,?,?)",
        params![id, s(a, "root"), path, old, hash(&next)],
    )?;
    ensure!(state(&base, path)?.1 == old, "File changed");
    atomic(&p, &next, old.is_some())?;
    tx.commit()?;
    Ok(json!({"undo":id,"path":path}).to_string())
}
pub fn undo(db: &Store, a: &Value) -> Result<String> {
    let base = root(db, a)?;
    let mut conn = db.0.lock().unwrap();
    let tx = conn.transaction()?;
    let id = s(a, "id");
    use rusqlite::OptionalExtension;
    let moved: Option<(String, String)> = tx
        .query_row(
            "SELECT destination,digest FROM move_snapshots WHERE id=? AND root=? AND source=?",
            params![id, s(a, "root"), s(a, "path")],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    if let Some((dest, digest)) = moved {
        let from = resolve(&base, &dest, false)?;
        let to = resolve(&base, s(a, "path"), true)?;
        ensure!(
            digest_file(&from)? == digest,
            "Refusing to undo a later change"
        );
        transfer(&from, &to)?;
        tx.execute("DELETE FROM move_snapshots WHERE id=?", [id])?;
        tx.commit()?;
        return Ok("Move reverted".into());
    }
    let (old, digest): (Option<String>, String) = tx.query_row(
        "SELECT original,digest FROM snapshots WHERE id=? AND root=? AND path=?",
        params![id, s(a, "root"), s(a, "path")],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let p = resolve(&base, s(a, "path"), false)?;
    ensure!(
        hash(&read(&p)?) == digest,
        "Refusing to undo a later change"
    );
    if let Some(text) = old {
        atomic(&p, &text, true)?
    } else {
        fs::remove_file(p)?
    }
    tx.execute("DELETE FROM snapshots WHERE id=?", [id])?;
    tx.commit()?;
    Ok("Reverted".into())
}
#[test]
fn preview_commit_undo() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let base = dunce::canonicalize(dir.path())?;
    let db = Store::open(Path::new(":memory:"))?;
    db.0.lock()
        .unwrap()
        .execute("INSERT INTO roots VALUES(?)", [base.to_str().unwrap()])?;
    db.0.lock().unwrap().execute(
        "INSERT INTO state VALUES('active',?),('settings',?)",
        [
            json!(base).to_string(),
            json!({"accepted":true,"writes":true}).to_string(),
        ],
    )?;
    let mut a = json!({"tool":"write_file","root":base,"path":"a.txt","content":"a\n"});
    a["proof"] = serde_json::from_str::<Value>(&edit(&db, &a, true)?)?["proof"].clone();
    assert!(!base.join("a.txt").exists());
    let result: Value = serde_json::from_str(&edit(&db, &a, false)?)?;
    assert!(edit(&db, &a, false).is_err());
    assert_eq!(
        patch(
            "a\n",
            &json!({"unified_diff":"--- a\n+++ b\n@@ -1 +1 @@\n-a\n+b\n"})
        )?,
        "b\n"
    );
    assert!(patch("aaa", &json!({"edits":[{"old":"a","new":"b"}]})).is_err());
    a["id"] = result["undo"].clone();
    let mut mv = json!({"tool":"move","root":base,"path":"a.txt","to":"b.txt"});
    mv["proof"] = serde_json::from_str::<Value>(&edit(&db, &mv, true)?)?["proof"].clone();
    mv["id"] = serde_json::from_str::<Value>(&edit(&db, &mv, false)?)?["undo"].clone();
    assert!(base.join("b.txt").exists());
    undo(&db, &mv)?;
    assert!(!base.join("b.txt").exists());
    fs::write(base.join("a.txt"), "x")?;
    assert!(undo(&db, &a).is_err());
    fs::write(base.join("a.txt"), "a\n")?;
    undo(&db, &a)?;
    assert!(!base.join("a.txt").exists());
    Ok(())
}
