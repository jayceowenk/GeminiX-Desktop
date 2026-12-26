use crate::*;
use rusqlite::params;
pub fn threads(db: &Store, op: &str, v: &Value) -> Result<Value> {
    let root = s(v, "root");
    ensure!(db.get("active") == root, "Workspace changed");
    let conn = db.0.lock().unwrap();
    let id = s(v, "id");
    if op == "save_thread" {
        ensure!(!id.is_empty() && v["turns"].is_array());
        conn.execute(
            "INSERT OR REPLACE INTO threads VALUES(?,?,?,?,unixepoch('subsec')*1000)",
            params![root, id, s(v, "title"), v["turns"].to_string()],
        )?;
    }
    if op == "thread" {
        let body: String = conn.query_row(
            "SELECT body FROM threads WHERE root=? AND id=?",
            params![root, id],
            |r| r.get(0),
        )?;
        return Ok(serde_json::from_str(&body)?);
    }
    let mut query =
        conn.prepare("SELECT id,title FROM threads WHERE root=? ORDER BY touched DESC")?;
    let rows = query.query_map([root], |r| {
        Ok(json!({"id":r.get::<_,String>(0)?,"title":r.get::<_,String>(1)?}))
    })?;
    Ok(Value::Array(rows.collect::<rusqlite::Result<_>>()?))
}
pub fn memory(db: &Store, a: &Value) -> Result<Value> {
    let root = s(a, "root");
    ensure!(
        !root.is_empty() && db.get("active") == root && db.roots()?.contains(&root.to_owned()),
        "Select an active workspace"
    );
    let conn = db.0.lock().unwrap();
    match s(a, "tool") {
        "save_memory" => {
            let body = s(a, "content").trim();
            ensure!(
                !body.is_empty() && body.len() <= 4096,
                "Memory must be 1 to 4096 bytes"
            );
            let id = uuid::Uuid::new_v4().to_string();
            conn.execute(
                "INSERT INTO memories VALUES(?,?,?)",
                params![root, id, body],
            )?;
            Ok(json!({"saved":id}))
        }
        "delete_memory" => {
            ensure!(
                conn.execute(
                    "DELETE FROM memories WHERE root=? AND id=?",
                    params![root, s(a, "id")]
                )? == 1,
                "Memory missing"
            );
            Ok(json!("Deleted"))
        }
        "list_memories" | "search_memory" => {
            let mut query =
                conn.prepare("SELECT id,body FROM memories WHERE root=? ORDER BY rowid DESC")?;
            let words = s(a, "query").to_lowercase();
            let mut results = vec![];
            for row in query.query_map([root], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            })? {
                let (id, body) = row?;
                let lower = body.to_lowercase();
                let score = words
                    .split_whitespace()
                    .take(64)
                    .filter(|w| lower.contains(w))
                    .count();
                if words.is_empty() || score > 0 || a["suggest"] == true {
                    results.push((score, json!({"id":id,"body":body})))
                }
            }
            results.sort_by_key(|x| std::cmp::Reverse(x.0));
            Ok(Value::Array(
                results
                    .into_iter()
                    .take(if a["suggest"] == true { 4 } else { usize::MAX })
                    .map(|x| x.1)
                    .collect(),
            ))
        }
        _ => bail!("Unknown memory tool"),
    }
}
#[test]
fn reopen() -> Result<()> {
    let d = tempfile::tempdir()?;
    let p = d.path().join("state.db");
    let db = Store::open(&p)?;
    db.0.lock().unwrap().execute_batch(
        "INSERT INTO roots VALUES('a'),('b'); INSERT INTO state VALUES('active','\"a\"');",
    )?;
    let thread = json!({"root":"a","id":"t","turns":[{"text":"persisted"}]});
    threads(&db, "save_thread", &thread)?;
    memory(
        &db,
        &json!({"root":"a","tool":"save_memory","content":"use Rust"}),
    )?;
    drop(db);
    let db = Store::open(&p)?;
    assert_eq!(threads(&db, "thread", &thread)?[0]["text"], "persisted");
    assert_eq!(
        memory(
            &db,
            &json!({"tool":"search_memory","query":"rust","root":"a"})
        )?[0]["body"],
        "use Rust"
    );
    db.0.lock().unwrap().execute(
        "UPDATE state SET data=? WHERE name='active'",
        [json!("b").to_string()],
    )?;
    assert!(threads(&db, "thread", &thread).is_err());
    assert_eq!(
        memory(&db, &json!({"root":"b","tool":"list_memories"}))?,
        json!([])
    );
    Ok(())
}
