BEGIN;
CREATE TABLE IF NOT EXISTS threads(root TEXT,id TEXT,title TEXT,body TEXT,touched INTEGER,PRIMARY KEY(root,id));
CREATE TABLE IF NOT EXISTS memories(root TEXT,id TEXT,body TEXT,PRIMARY KEY(root,id));
INSERT OR IGNORE INTO threads SELECT '', 'legacy','Imported history',data,0 FROM state WHERE name='history' AND json_array_length(data)>0;
PRAGMA user_version=2;
COMMIT;
