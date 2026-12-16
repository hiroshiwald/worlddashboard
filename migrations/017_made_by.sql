-- Names of new AI products (DEVLOG 2026-12-16). Safe to run again.

-- made_by: a product or technology and the company, lab or person that built
-- it ("Skydive" made_by "OpenAI"). Same list as migration 005 plus made_by.
ALTER TABLE entity_relations DROP CONSTRAINT IF EXISTS entity_relations_relation_check;
ALTER TABLE entity_relations ADD CONSTRAINT entity_relations_relation_check CHECK (relation IN (
  'acquisition', 'investment', 'appointment', 'partnership', 'funding',
  'sanction', 'legal_action', 'conflict', 'regulation', 'supply',
  'membership', 'statement_about', 'made_by', 'other'
));

-- The tracked maker that made ingest track this product. Ingest tracks a
-- product only while it has no level and no tracked_via, so a product the
-- owner stops tracking stays stopped.
ALTER TABLE entities ADD COLUMN IF NOT EXISTS tracked_via BIGINT REFERENCES entities(id) ON DELETE SET NULL;

-- Opening text of a first-party post whose feed sends no summary, read for
-- the LLM only. NULL: not read yet. Empty: read, nothing usable.
ALTER TABLE articles ADD COLUMN IF NOT EXISTS page_excerpt TEXT;
