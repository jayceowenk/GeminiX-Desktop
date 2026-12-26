use crate::*;
use rusqlite::{params, Connection};
pub struct Store(pub Mutex<Connection>);
impl Store {
    pub fn open(path: &Path) -> Result<Self> {
        let db = Connection::open(path)?;
        db.execute_batch("PRAGMA recursive_triggers=ON;")?;
        if db.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0))? == 0 {
            db.execute_batch(include_str!("../migrations/001.sql"))?
        }
        db.execute_batch("CREATE TABLE IF NOT EXISTS snapshots(id TEXT PRIMARY KEY,root TEXT,path TEXT,original TEXT,digest TEXT);")?;
        if db.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0))? == 1 {
            db.execute_batch(include_str!("../migrations/002.sql"))?
        }
        if db.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0))? == 2 {
            db.execute_batch(include_str!("../migrations/003.sql"))?
        }
        Ok(Self(Mutex::new(db)))
    }
    pub fn get(&self, name: &str) -> Value {
        self.0
            .lock()
            .unwrap()
            .query_row("SELECT data FROM state WHERE name=?", [name], |r| {
                r.get::<_, String>(0)
            })
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default()
    }
    pub fn roots(&self) -> Result<Vec<String>> {
        let db = self.0.lock().unwrap();
        let mut q = db.prepare("SELECT path FROM roots ORDER BY rowid")?;
        let rows = q.query_map([], |r| r.get(0))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }
    pub fn log(&self, a: &Value, d: &str, ms: u128) -> Result<()> {
        let target = ["root", "path", "to", "command", "url", "server", "method"]
            .iter()
            .filter_map(|k| a[*k].as_str())
            .collect::<Vec<_>>()
            .join(" ");
        self.0.lock().unwrap().execute(
            "INSERT INTO audit(tool,target,decision,ms) VALUES(?,?,?,?)",
            params![s(a, "tool"), target, d, ms as i64],
        )?;
        Ok(())
    }
    pub fn audit(&self) -> Result<Value> {
        let db = self.0.lock().unwrap();
        let mut q=db.prepare("SELECT json_object('id',id,'utc',utc,'tool',tool,'target',target,'decision',decision,'ms',ms) FROM audit ORDER BY id DESC")?;
        let rows = q.query_map([], |r| r.get::<_, String>(0))?;
        let mut out = vec![];
        for row in rows {
            out.push(serde_json::from_str::<Value>(&row?)?)
        }
        Ok(json!(out))
    }
}
#[test]
fn append_only() {
    let db = Store::open(Path::new(":memory:")).unwrap();
    db.log(&json!({"tool":"list"}), "ok", 1).unwrap();
    assert!(db
        .0
        .lock()
        .unwrap()
        .execute("DELETE FROM audit", [])
        .is_err())
}
