-- AI scope (AI-RADAR-PLAN.md 11.1). Safe to run again: every statement checks what exists.
-- is_ai: true when the article is about AI (src/lib/ai/is-ai.ts). NULL means not tagged yet.
-- Ingest writes it on insert and tags a bounded batch of NULL rows per run
-- (src/lib/ai/tagging.ts), so the stored articles tag themselves.
-- After a change to the AI term list, run "UPDATE articles SET is_ai = NULL" to retag.
ALTER TABLE articles ADD COLUMN IF NOT EXISTS is_ai BOOLEAN;

-- The AI filter reads "is_ai IS TRUE", newest first.
CREATE INDEX IF NOT EXISTS articles_ai_first_seen_at_idx ON articles (first_seen_at) WHERE is_ai IS TRUE;
