import { Client } from "pg";

// Migration 012 runs CREATE EXTENSION pg_trgm. Run inside a test file's own
// schema, it installs the extension there, and every other test schema then
// misses gin_trgm_ops. Install it once in pg_catalog, which every schema sees.
// A copy that an earlier run left in a test schema is dropped first: the
// test database is disposable (freshSchema drops schemas too).
export default async function setup(): Promise<void> {
  const url = process.env.TEST_DATABASE_URL;
  if (url === undefined || url === "") return; // integration tests skip
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    const found = await client.query(
      "SELECT extnamespace::regnamespace::text AS schema FROM pg_extension WHERE extname = 'pg_trgm'",
    );
    if (found.rows.length > 0 && found.rows[0].schema !== "pg_catalog") {
      await client.query("DROP EXTENSION pg_trgm CASCADE");
    }
    await client.query("CREATE EXTENSION IF NOT EXISTS pg_trgm SCHEMA pg_catalog");
  } finally {
    await client.end();
  }
}
