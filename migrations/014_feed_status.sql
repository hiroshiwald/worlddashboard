-- Status tab. Safe to run again: every statement checks what exists.
-- feed_checks_daily: one row per feed per UTC day, updated by each ingest run
-- (src/lib/server/feed-status.ts). Rows older than 30 days are deleted there.
CREATE TABLE IF NOT EXISTS feed_checks_daily (
  source_name TEXT NOT NULL,
  day DATE NOT NULL,
  checks INT NOT NULL,
  failures INT NOT NULL,
  last_checked_at TIMESTAMPTZ NOT NULL,
  last_ok_at TIMESTAMPTZ,
  last_error TEXT,
  PRIMARY KEY (source_name, day)
);

-- The first time a visitor opened the article from the dashboard.
ALTER TABLE articles ADD COLUMN IF NOT EXISTS read_at TIMESTAMPTZ;

-- POST /api/read finds the article by its link. A hash index holds a hash of
-- each link, so a long link cannot exceed the btree row size and fail ingest.
CREATE INDEX IF NOT EXISTS articles_link_hash_idx ON articles USING hash (link);
-- An earlier draft of this file made a btree index on link. Remove it.
DROP INDEX IF EXISTS articles_link_idx;
