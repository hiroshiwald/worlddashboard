import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { Pool } from "pg";
import { makePgSql, freshSchema } from "../helpers/pg-sql";
import { decideCandidate, loadCandidate } from "../../candidate-actions";
import { setLevel, wakeSnoozed } from "../../names";
import type { Sql } from "../../db";

// The owner's decisions on real Postgres (docs/entities-spec.md 3.1, 3.8).
const TEST_SCHEMA = "wd_test_names";
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const pool = TEST_DATABASE_URL
  ? new Pool({ connectionString: TEST_DATABASE_URL, options: `-c search_path=${TEST_SCHEMA}` })
  : null;
const sql: Sql | null = pool ? makePgSql(pool) : null;

const NOW = new Date("2026-12-10T12:00:00Z");
let articleSeq = 0;

async function insertArticle(sourceName: string, publishedAt: string): Promise<number> {
  articleSeq += 1;
  const [row] = await sql!`
    INSERT INTO articles (content_hash, title_signature, title, link, published_at, source_name, source_category, source_tier)
    VALUES (${`h${articleSeq}`}, ${`s${articleSeq}`}, ${`Title ${articleSeq}`}, ${`https://x.example/${articleSeq}`},
            ${publishedAt}, ${sourceName}, 'world', '1')
    RETURNING id
  `;
  return Number(row.id);
}

async function insertCandidate(norm: string, display: string, articleIds: number[]): Promise<void> {
  await sql!`
    INSERT INTO entity_candidates (name_norm, display_name, type_hint, first_seen_at, last_seen_at, mention_count, source_names, day_count, sample_titles)
    VALUES (${norm}, ${display}, 'company', '2026-12-01T00:00:00Z', '2026-12-09T00:00:00Z', ${articleIds.length}, '{}', 1, '{}')
  `;
  for (const id of articleIds) {
    await sql!`INSERT INTO candidate_articles (name_norm, article_id) VALUES (${norm}, ${id})`;
  }
}

async function insertEntity(name: string): Promise<number> {
  const [row] = await sql!`INSERT INTO entities (canonical_name, type) VALUES (${name}, 'company') RETURNING id`;
  return Number(row.id);
}

async function entityRow(id: number) {
  const [row] = await sql!`SELECT attention, status, followed, snooze_at, returned_at FROM entities WHERE id = ${id}`;
  return row;
}

async function decide(norm: string, attention: Parameters<typeof decideCandidate>[2]): Promise<number | null> {
  const candidate = await loadCandidate(sql!, norm);
  return decideCandidate(sql!, candidate!, attention, NOW);
}

describe.skipIf(!TEST_DATABASE_URL)("names integration (real Postgres)", () => {
  beforeEach(async () => {
    await freshSchema(pool!, TEST_SCHEMA);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ search: [] }) }));
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await pool?.end();
  });

  describe("decideCandidate", () => {
    it("Ignore on a new name gives ignore, dismissed and not followed", async () => {
      await insertCandidate("kestrel basin", "Kestrel Basin", []);
      const id = await decide("kestrel basin", "ignore");
      expect(await entityRow(id!)).toMatchObject({ attention: "ignore", status: "dismissed", followed: false });
      expect(await sql!`SELECT * FROM entity_candidates`).toEqual([]);
    });

    it("Ignore on a name that exists as a followed entity gives ignore and not followed", async () => {
      const existing = await insertEntity("Kestrel Basin");
      await sql!`UPDATE entities SET attention = 'watch', followed = true WHERE id = ${existing}`;
      await insertCandidate("kestrel basin", "Kestrel Basin", []);
      const id = await decide("kestrel basin", "ignore");
      expect(id).toBe(existing);
      expect(await entityRow(existing)).toMatchObject({ attention: "ignore", status: "dismissed", followed: false });
    });

    it("Watch copies 12 links to article_entities and deletes the candidate's links", async () => {
      const ids: number[] = [];
      for (let i = 0; i < 12; i += 1) ids.push(await insertArticle(`Outlet ${i}`, "2026-12-08T00:00:00Z"));
      await insertCandidate("kestrel basin", "Kestrel Basin", ids);
      const id = await decide("kestrel basin", "watch");

      expect(await entityRow(id!)).toMatchObject({ attention: "watch", status: "tracked", followed: true });
      const links = await sql!`SELECT article_id FROM article_entities WHERE entity_id = ${id}`;
      expect(links.map((l) => Number(l.article_id)).sort((a, b) => a - b)).toEqual(ids);
      expect(await sql!`SELECT * FROM candidate_articles`).toEqual([]);
    });

    it("a null level gives an entity with no level and runs the fame check", async () => {
      await insertCandidate("kestrel basin", "Kestrel Basin", []);
      const id = await decide("kestrel basin", null);
      const [row] = await sql!`SELECT attention, fame FROM entities WHERE id = ${id}`;
      expect(row).toEqual({ attention: null, fame: "not_famous" });
    });
  });

  describe("setLevel", () => {
    it("Snooze sets snooze_at to now and clears returned_at; other levels keep both", async () => {
      const id = await insertEntity("Kestrel Basin");
      await sql!`UPDATE entities SET returned_at = '2026-12-01T00:00:00Z' WHERE id = ${id}`;
      await setLevel(sql!, id, "snooze", NOW);
      expect(await entityRow(id)).toMatchObject({ attention: "snooze", snooze_at: NOW, returned_at: null, followed: false });
      await setLevel(sql!, id, "priority", new Date("2026-12-11T00:00:00Z"));
      expect(await entityRow(id)).toMatchObject({ attention: "priority", snooze_at: NOW, followed: true });
    });

    it("writes dismissed and not followed for a merged entity at any level", async () => {
      const main = await insertEntity("Main Co");
      const member = await insertEntity("Member Co");
      await sql!`UPDATE entities SET merged_into = ${main} WHERE id = ${member}`;
      await setLevel(sql!, member, "watch", NOW);
      expect(await entityRow(member)).toMatchObject({ attention: "watch", status: "dismissed", followed: false });
    });

    it("returns false for an unknown id", async () => {
      expect(await setLevel(sql!, 999, "watch", NOW)).toBe(false);
    });
  });

  describe("wakeSnoozed", () => {
    async function snoozed(name: string, at: string): Promise<number> {
      const id = await insertEntity(name);
      await setLevel(sql!, id, "snooze", new Date(at));
      return id;
    }

    async function link(entityId: number, sourceName: string, publishedAt: string): Promise<void> {
      const articleId = await insertArticle(sourceName, publishedAt);
      await sql!`INSERT INTO article_entities (article_id, entity_id) VALUES (${articleId}, ${entityId})`;
    }

    it("wakes a name after 7 days and sets returned_at", async () => {
      const old = await snoozed("Old Snooze", "2026-12-03T12:00:00Z");
      const fresh = await snoozed("Fresh Snooze", "2026-12-03T12:00:01Z");
      expect(await wakeSnoozed(sql!, NOW)).toBe(1);
      expect(await entityRow(old)).toMatchObject({ attention: null, returned_at: NOW, status: "tracked" });
      expect((await entityRow(fresh)).attention).toBe("snooze");
    });

    it("wakes a name at 3 new outlets, and an outlet seen before the snooze is not new", async () => {
      const id = await snoozed("Kestrel Basin", "2026-12-08T00:00:00Z");
      await link(id, "Outlet A", "2026-12-01T00:00:00Z");
      await link(id, "Outlet A", "2026-12-09T00:00:00Z");
      await link(id, "Outlet B", "2026-12-09T00:00:00Z");
      await link(id, "Outlet C", "2026-12-09T00:00:00Z");
      expect(await wakeSnoozed(sql!, NOW)).toBe(0);

      await link(id, "Outlet D", "2026-12-10T00:00:00Z");
      expect(await wakeSnoozed(sql!, NOW)).toBe(1);
      expect(await entityRow(id)).toMatchObject({ attention: null, returned_at: NOW });
    });
  });
});
