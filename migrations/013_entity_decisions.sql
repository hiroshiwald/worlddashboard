-- Entities tab decisions (docs/entities-spec.md section 2).
-- attention is the owner's level for a name. status and followed stay as
-- derived columns for the other tabs, written only through levelColumns
-- (src/lib/server/names.ts). merged_into marks an entity combined into its
-- main entity. not_aliases holds names the owner said are not this entity.
-- Plain statements only: scripts/migrate.mjs splits this file on every
-- semicolon, so no comment or string below may contain one.
-- Safe to run again: the owner pastes this file in the Neon SQL Editor,
-- and the editor may stop or go on after a failed statement. Each statement
-- skips what an earlier run did, so a second run completes a half run. The
-- last statement fails if a data update did not run.
-- entity_candidates comes before entities: the Emerging query reads them
-- in that order, so the two never wait for each other.

-- Candidate fame check (spec 2.3). Same verdicts as entities.fame.
ALTER TABLE entity_candidates ADD COLUMN IF NOT EXISTS wiki_title TEXT;
ALTER TABLE entity_candidates ADD COLUMN IF NOT EXISTS fame TEXT NOT NULL DEFAULT 'unknown'
  CHECK (fame IN ('unknown', 'not_famous', 'famous'));
ALTER TABLE entity_candidates ADD COLUMN IF NOT EXISTS fame_checked_at TIMESTAMPTZ;
ALTER TABLE entity_candidates ADD COLUMN IF NOT EXISTS wiki_pageviews_monthly INT;

-- One row per article that named a candidate. Deleting the candidate or
-- the article deletes the link. No backfill: links start with this release.
CREATE TABLE IF NOT EXISTS candidate_articles (
  name_norm TEXT NOT NULL REFERENCES entity_candidates(name_norm) ON DELETE CASCADE,
  article_id BIGINT NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  PRIMARY KEY (name_norm, article_id)
);
CREATE INDEX IF NOT EXISTS candidate_articles_article_idx ON candidate_articles (article_id);

ALTER TABLE entities ADD COLUMN IF NOT EXISTS attention TEXT
  CHECK (attention IN ('priority', 'watch', 'snooze', 'ignore'));
ALTER TABLE entities ADD COLUMN IF NOT EXISTS snooze_at TIMESTAMPTZ;
ALTER TABLE entities ADD COLUMN IF NOT EXISTS returned_at TIMESTAMPTZ;
ALTER TABLE entities ADD COLUMN IF NOT EXISTS merged_into BIGINT REFERENCES entities(id) ON DELETE SET NULL;
ALTER TABLE entities ADD COLUMN IF NOT EXISTS not_aliases TEXT[] NOT NULL DEFAULT '{}';

-- Ignore first, so a dismissed and followed name gets ignore. A name with
-- a level or a main entity keeps it.
UPDATE entities SET attention = 'ignore' WHERE status = 'dismissed' AND attention IS NULL AND merged_into IS NULL;
UPDATE entities SET attention = 'watch' WHERE followed = true AND attention IS NULL AND merged_into IS NULL;
UPDATE entities SET followed = false WHERE attention = 'ignore';

-- Data fixes (spec 2.4). The Wikidata fame check copied other entities'
-- names onto these three, so all their aliases become not_aliases.
-- "Iran-" matches any dash, with or without a space before it.
UPDATE entities
SET not_aliases = not_aliases || aliases, aliases = '{}', wiki_title = NULL
WHERE (canonical_name IN ('Fed', 'EU') OR canonical_name ~ '^Iran\s*[-–—]$');

-- Hamas is a name of its own (owner decision, Dec 10). Names already in
-- not_aliases are not added again.
UPDATE entities
SET aliases = ARRAY(SELECT a FROM unnest(aliases) AS a WHERE lower(a) NOT IN ('gaza', 'west bank', 'hamas')),
    not_aliases = not_aliases || ARRAY(
      SELECT n FROM unnest(ARRAY['Gaza', 'West Bank', 'Hamas']) AS n
      WHERE lower(n) NOT IN (SELECT lower(x) FROM unnest(not_aliases) AS x))
WHERE canonical_name = 'Palestine';

UPDATE entities
SET aliases = ARRAY(SELECT a FROM unnest(aliases) AS a WHERE lower(a) <> 'brussels'),
    not_aliases = not_aliases || ARRAY(
      SELECT n FROM unnest(ARRAY['Brussels']) AS n
      WHERE lower(n) NOT IN (SELECT lower(x) FROM unnest(not_aliases) AS x))
WHERE canonical_name = 'Belgium';

ALTER TABLE entities DROP CONSTRAINT IF EXISTS entities_type_check;
ALTER TABLE entities ADD CONSTRAINT entities_type_check CHECK (type IN (
  'person', 'company', 'organization', 'government_body', 'armed_group',
  'political_party', 'country', 'region', 'city', 'product', 'technology',
  'financial_asset', 'disease', 'infrastructure', 'event', 'other'
));

-- One row per article link a combined member had when it was combined.
-- added is true when the main entity lacked that article, so Separate can
-- take exactly those links back off the main.
CREATE TABLE IF NOT EXISTS merged_links (
  entity_id BIGINT NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
  article_id BIGINT NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  added BOOLEAN NOT NULL,
  PRIMARY KEY (entity_id, article_id)
);

-- Check: fails with "Not finished, click Run again" and the first name that
-- a data update above missed. The text joins a column, so PostgreSQL casts
-- it only for a returned row, never when the run is complete.
SELECT CAST('Not finished, click Run again. Name ' || canonical_name AS INT)
FROM entities
WHERE (merged_into IS NULL AND attention IS NULL AND (followed OR status = 'dismissed'))
   OR (attention = 'ignore' AND followed)
   OR ((canonical_name IN ('Fed', 'EU') OR canonical_name ~ '^Iran\s*[-–—]$') AND cardinality(aliases) > 0)
   OR (canonical_name = 'Palestine' AND EXISTS (SELECT 1 FROM unnest(aliases) AS a WHERE lower(a) IN ('gaza', 'west bank', 'hamas')))
   OR (canonical_name = 'Belgium' AND EXISTS (SELECT 1 FROM unnest(aliases) AS a WHERE lower(a) = 'brussels'))
LIMIT 1;
