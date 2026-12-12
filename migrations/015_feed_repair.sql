-- Feed repair. Safe to run again: every statement checks what exists.
-- feed_repairs: one row per feed that the repair search or the admin touched
-- (src/lib/server/feed-repair.ts).
-- url: the address the admin approved. NULL keeps the address in sources-data.json.
-- replaces: the sources-data.json address that url replaced. When the file
-- gives the feed another address, the file wins and url is not used.
-- hold: 'kept' stops the search for this feed; 'off' also stops fetching it.
CREATE TABLE IF NOT EXISTS feed_repairs (
  source_name TEXT PRIMARY KEY,
  url TEXT,
  replaces TEXT,
  approved_at TIMESTAMPTZ,
  hold TEXT CHECK (hold IN ('kept', 'off')),
  searched_at TIMESTAMPTZ,
  search_note TEXT
);

-- feed_candidates: addresses that a search found working, with the evidence.
-- A rejected address is kept so that no later search offers it again.
CREATE TABLE IF NOT EXISTS feed_candidates (
  source_name TEXT NOT NULL,
  url TEXT NOT NULL,
  method TEXT NOT NULL CHECK (method IN ('link', 'path', 'google')),
  rejected BOOLEAN NOT NULL DEFAULT false,
  checked_at TIMESTAMPTZ NOT NULL,
  items_7d INT NOT NULL,
  newest_item_at TIMESTAMPTZ NOT NULL,
  sample_titles JSONB NOT NULL,
  PRIMARY KEY (source_name, url)
);
