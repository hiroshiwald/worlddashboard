import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { Pool } from "pg";
import { makePgSql, freshSchema } from "../helpers/pg-sql";
import { trackMadeProducts } from "../../maker-tracking";
import type { Sql } from "../../db";

// Which products ingest tracks for a tracked maker, on real Postgres.
const TEST_SCHEMA = "wd_test_maker_tracking";
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const pool = TEST_DATABASE_URL
  ? new Pool({ connectionString: TEST_DATABASE_URL, options: `-c search_path=${TEST_SCHEMA}` })
  : null;
const sql: Sql | null = pool ? makePgSql(pool) : null;
const NOW = new Date("2026-12-16T02:00:00Z");

async function insertEntity(name: string, type: string, attention: string | null = null): Promise<number> {
  const followed = attention === "watch" || attention === "priority";
  const status = attention === "ignore" ? "dismissed" : "tracked";
  const [row] = await sql!`
    INSERT INTO entities (canonical_name, type, attention, followed, status)
    VALUES (${name}, ${type}, ${attention}, ${followed}, ${status}) RETURNING id`;
  return Number(row.id);
}

async function insertCandidate(norm: string, display: string, typeHint = "product"): Promise<void> {
  await sql!`
    INSERT INTO entity_candidates (name_norm, display_name, type_hint, first_seen_at, last_seen_at, mention_count, source_names, day_count, sample_titles)
    VALUES (${norm}, ${display}, ${typeHint}, ${NOW}, ${NOW}, 1, '{}', 1, '{}')`;
}

async function entityByName(name: string) {
  const rows = await sql!`SELECT id, attention, followed, tracked_via FROM entities WHERE canonical_name = ${name}`;
  if (rows.length === 0) return null;
  const row = rows[0];
  return { id: Number(row.id), attention: row.attention, followed: row.followed, trackedVia: row.tracked_via === null ? null : Number(row.tracked_via) };
}

describe.skipIf(!TEST_DATABASE_URL)("trackMadeProducts (real Postgres)", () => {
  const ids: Record<string, number> = {};
  let result: Awaited<ReturnType<typeof trackMadeProducts>>;

  beforeAll(async () => {
    await freshSchema(pool!, TEST_SCHEMA);
    ids.openai = await insertEntity("OpenAI", "company", "watch");
    ids.acme = await insertEntity("Acme AI", "company");
    ids.ignored = await insertEntity("Codex Pro", "product", "ignore");
    ids.known = await insertEntity("Sora 3", "product");
    ids.country = await insertEntity("Skydive Country", "country");
    ids.woken = await insertEntity("Atlas 2", "product");
    await sql!`UPDATE entities SET snooze_at = ${NOW}, returned_at = ${NOW} WHERE id = ${ids.woken}`;
    await insertCandidate("skydive", "Skydive");
    await insertCandidate("rocket", "Rocket");
    await insertCandidate("frontier", "Frontier", "company");
    const index = new Map([
      ["openai", ids.openai], ["acme ai", ids.acme], ["codex pro", ids.ignored],
      ["sora 3", ids.known], ["skydive country", ids.country], ["atlas 2", ids.woken],
    ]);
    result = await trackMadeProducts(sql!, [
      { productNorm: "skydive", makerNorm: "openai" },
      { productNorm: "skydive", makerNorm: "openai" },
      { productNorm: "sora 3", makerNorm: "openai" },
      { productNorm: "codex pro", makerNorm: "openai" },
      { productNorm: "skydive country", makerNorm: "openai" },
      { productNorm: "rocket", makerNorm: "acme ai" },
      { productNorm: "missing", makerNorm: "openai" },
      { productNorm: "atlas 2", makerNorm: "openai" },
      { productNorm: "frontier", makerNorm: "openai" },
    ], index, NOW);
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("makes a candidate an entity and tracks it via its maker", async () => {
    const skydive = await entityByName("Skydive");
    expect(skydive).toMatchObject({ attention: "watch", followed: true, trackedVia: ids.openai });
    const left = await sql!`SELECT 1 FROM entity_candidates WHERE name_norm = 'skydive'`;
    expect(left).toHaveLength(0);
    expect(result.created).toEqual([{ id: skydive!.id, canonicalName: "Skydive" }]);
  });

  it("tracks a known product with no level", async () => {
    expect(await entityByName("Sora 3")).toMatchObject({ attention: "watch", trackedVia: ids.openai });
    expect(result.tracked).toBe(2);
  });

  it("never changes a level the owner set", async () => {
    expect(await entityByName("Codex Pro")).toMatchObject({ attention: "ignore", followed: false, trackedVia: null });
  });

  it("never tracks a name that is not a product or technology", async () => {
    expect(await entityByName("Skydive Country")).toMatchObject({ attention: null, trackedVia: null });
  });

  it("never tracks a product whose snooze ended", async () => {
    expect(await entityByName("Atlas 2")).toMatchObject({ attention: null, trackedVia: null });
  });

  it("leaves a candidate stored as another type in the review queue", async () => {
    expect(await entityByName("Frontier")).toBeNull();
    const kept = await sql!`SELECT 1 FROM entity_candidates WHERE name_norm = 'frontier'`;
    expect(kept).toHaveLength(1);
  });

  it("does nothing for a maker the owner does not track", async () => {
    expect(await entityByName("Rocket")).toBeNull();
    const kept = await sql!`SELECT 1 FROM entity_candidates WHERE name_norm = 'rocket'`;
    expect(kept).toHaveLength(1);
  });

  it("tracks a product once: after Stop tracking it stays stopped", async () => {
    await sql!`UPDATE entities SET attention = 'ignore', followed = false, status = 'dismissed' WHERE canonical_name = 'Sora 3'`;
    await sql!`UPDATE entities SET attention = NULL, followed = false, status = 'tracked' WHERE canonical_name = 'Sora 3'`;
    const again = await trackMadeProducts(sql!, [{ productNorm: "sora 3", makerNorm: "openai" }], new Map([["openai", ids.openai], ["sora 3", ids.known]]), NOW);
    expect(again.tracked).toBe(0);
  });
});
