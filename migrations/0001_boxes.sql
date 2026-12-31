-- ja: 「みんなの箱」に載せた箱。曲 ID と名前の組が同じ箱は1つだけ載せる。
CREATE TABLE boxes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ids TEXT NOT NULL,
  owner TEXT NOT NULL,
  -- ja: 取り下げ用トークンの SHA-256。トークン自体は載せた人のブラウザにだけある。
  token_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  hidden INTEGER NOT NULL DEFAULT 0,
  UNIQUE (ids, owner)
);

-- ja: 新しく載せた記録。IP ごとの1日の上限を数える。箱を下ろしても消さず、1日たったら消す。
CREATE TABLE posts (ip_hash TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX posts_ip ON posts (ip_hash, created_at);

-- ja: 通報。同じ IP からの通報は1箱につき1件と数える。
CREATE TABLE reports (
  box_id INTEGER NOT NULL REFERENCES boxes (id) ON DELETE CASCADE,
  ip_hash TEXT NOT NULL,
  PRIMARY KEY (box_id, ip_hash)
);

-- ja: IP の HMAC の鍵。手で秘密を設定しなくて済むよう、作成時に乱数で決める。
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
INSERT INTO meta VALUES ('ip_salt', hex(randomblob(32)));
