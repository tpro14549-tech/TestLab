CREATE TABLE IF NOT EXISTS bookmarks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  platform TEXT NOT NULL,
  url TEXT NOT NULL,
  title TEXT NOT NULL,
  author TEXT DEFAULT '',
  collection TEXT DEFAULT 'Uncategorized',
  tags TEXT DEFAULT '[]',
  caption TEXT DEFAULT '',
  thumbnail_url TEXT DEFAULT '',
  r2_thumb_key TEXT DEFAULT '',
  saved_at TEXT DEFAULT '',
  synced_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(platform, url)
);

CREATE INDEX IF NOT EXISTS idx_platform_synced
  ON bookmarks(platform, synced_at DESC);
