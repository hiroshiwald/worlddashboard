import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { Pool } from "pg";
import { makePgSql, freshSchema } from "../helpers/pg-sql";
import { decideCandidate, loadCandidate } from "../../candidate-actions";
import { combineEntities, separateEntities, setLevel, wakeSnoozed } from "../../names";
import { loadEntityFacts } from "../../entity-facts";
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

    it("returns null for an unknown id", async () => {
      expect(await setLevel(sql!, 999, "watch", NOW)).toBeNull();
    });

    it("returns the snooze dates from before, and an Undo puts them back", async () => {
      const id = await insertEntity("Kestrel Basin");
      const old = new Date("2026-11-20T00:00:00Z");
      const back = new Date("2026-11-27T00:00:00Z");
      await sql!`UPDATE entities SET snooze_at = ${old}, returned_at = ${back} WHERE id = ${id}`;
      const before = await setLevel(sql!, id, "snooze", NOW);
      expect(before).toEqual({ snoozeAt: old.toISOString(), returnedAt: back.toISOString() });
      expect(await entityRow(id)).toMatchObject({ snooze_at: NOW, returned_at: null });
      await setLevel(sql!, id, null, new Date("2026-12-11T00:00:00Z"), before);
      expect(await entityRow(id)).toMatchObject({ attention: null, snooze_at: old, returned_at: back });
    });

    it("an Undo to Snooze keeps the first snooze date, so the 7 days do not start again", async () => {
      const id = await insertEntity("Kestrel Basin");
      await setLevel(sql!, id, "snooze", NOW);
      const before = await setLevel(sql!, id, "watch", new Date("2026-12-11T00:00:00Z"));
      await setLevel(sql!, id, "snooze", new Date("2026-12-12T00:00:00Z"), before);
      expect(await entityRow(id)).toMatchObject({ attention: "snooze", snooze_at: NOW, returned_at: null });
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

  describe("combine and separate", () => {
    async function articles(count: number): Promise<number[]> {
      const ids: number[] = [];
      for (let i = 0; i < count; i += 1) ids.push(await insertArticle(`Outlet ${i}`, "2026-12-09T00:00:00Z"));
      return ids;
    }

    async function linkAll(entityId: number, articleIds: number[]): Promise<void> {
      for (const id of articleIds) {
        await sql!`INSERT INTO article_entities (article_id, entity_id) VALUES (${id}, ${entityId})`;
      }
    }

    async function links(entityId: number): Promise<number[]> {
      const rows = await sql!`SELECT article_id FROM article_entities WHERE entity_id = ${entityId} ORDER BY article_id`;
      return rows.map((row) => Number(row.article_id));
    }

    async function names(id: number) {
      const [row] = await sql!`SELECT aliases, not_aliases, merged_into FROM entities WHERE id = ${id}`;
      return row;
    }

    it("a main with 4 links and members with 3 links each (3 and 2 shared) ends with 5", async () => {
      const [a1, a2, a3, a4, a5] = await articles(5);
      const main = await insertEntity("United Fidelity Bank");
      const m1 = await insertEntity("UFB");
      const m2 = await insertEntity("United Fidelity");
      await linkAll(main, [a1, a2, a3, a4]);
      await linkAll(m1, [a1, a2, a3]);
      await linkAll(m2, [a1, a2, a5]);

      await sql!`UPDATE entities SET snooze_at = '2026-11-20T00:00:00Z', returned_at = '2026-11-27T00:00:00Z' WHERE id = ${main}`;
      expect(await combineEntities(sql!, main, [m1, m2], NOW)).toEqual({
        ok: true, previousLevel: null, level: null,
        previousDates: { snoozeAt: "2026-11-20T00:00:00.000Z", returnedAt: "2026-11-27T00:00:00.000Z" },
      });
      expect(await links(main)).toEqual([a1, a2, a3, a4, a5]);
      expect(await links(m1)).toEqual([]);
      expect(await entityRow(m2)).toMatchObject({ status: "dismissed", followed: false });
      expect(Number((await names(m2)).merged_into)).toBe(main);
      const added = await sql!`SELECT entity_id, article_id FROM merged_links WHERE added`;
      expect(added.map((row) => [Number(row.entity_id), Number(row.article_id)])).toEqual([[m2, a5]]);
    });

    it("a main with no level and a watch member ends watch, and its growth counts the member", async () => {
      const main = await insertEntity("United Fidelity Bank");
      const member = await insertEntity("United Fidelity");
      await sql!`UPDATE entities SET attention = 'watch', followed = true WHERE id = ${member}`;
      await sql!`INSERT INTO entity_mentions_hourly (entity_id, bucket, mentions, source_count)
                 VALUES (${main}, '2026-12-10T10:00:00Z', 2, 1), (${member}, '2026-12-10T09:00:00Z', 5, 1)`;

      expect(await combineEntities(sql!, main, [member], NOW)).toEqual({
        ok: true, previousLevel: null, level: "watch", previousDates: { snoozeAt: null, returnedAt: null },
      });
      expect(await entityRow(main)).toMatchObject({ attention: "watch", status: "tracked", followed: true });
      expect((await entityRow(member)).attention).toBe("watch");
      const facts = await loadEntityFacts(sql!, [String(main)], NOW, false);
      expect(facts.get(String(main))!.recent72h).toBe(7);
    });

    it("refuses a merged id, a member that is a main, and an unknown id", async () => {
      const main = await insertEntity("Main");
      const member = await insertEntity("Member");
      const other = await insertEntity("Other");
      await combineEntities(sql!, main, [member], NOW);
      expect(await combineEntities(sql!, other, [member], NOW)).toEqual({ ok: false, status: 409, error: "Separate Member first." });
      expect(await combineEntities(sql!, other, [main], NOW)).toEqual({
        ok: false, status: 409, error: "Separate the names of Main first.",
      });
      expect(await combineEntities(sql!, other, [999999], NOW)).toMatchObject({ ok: false, status: 404 });
      expect(await separateEntities(sql!, 999999, other, false)).toMatchObject({ ok: false, status: 404 });
    });

    it("Separate of United Fidelity restores its 3 links and the main's 4, and stores a No", async () => {
      const [a1, a2, a3, a4, a5] = await articles(5);
      const main = await insertEntity("United Fidelity Bank");
      const member = await insertEntity("United Fidelity");
      await sql!`UPDATE entities SET attention = 'watch' WHERE id = ${member}`;
      await linkAll(main, [a1, a2, a3, a4]);
      await linkAll(member, [a1, a2, a5]);
      await combineEntities(sql!, main, [member], NOW);

      expect(await separateEntities(sql!, member, main, false)).toEqual({ ok: true });
      expect(await links(member)).toEqual([a1, a2, a5]);
      expect(await links(main)).toEqual([a1, a2, a3, a4]);
      expect(await entityRow(member)).toMatchObject({ attention: "watch", status: "tracked", followed: true });
      expect(await names(member)).toMatchObject({ merged_into: null, not_aliases: ["United Fidelity Bank"] });
      expect((await names(main)).not_aliases).toEqual(["United Fidelity"]);
      expect(await sql!`SELECT * FROM merged_links`).toEqual([]);
    });

    it("Separate keeps on the main a link that another member also added", async () => {
      const [a1, a2] = await articles(2);
      const main = await insertEntity("United Fidelity Bank");
      const m1 = await insertEntity("United Fidelity");
      const m2 = await insertEntity("UFB");
      await linkAll(main, [a1]);
      await linkAll(m1, [a2]);
      await linkAll(m2, [a2]);
      await combineEntities(sql!, main, [m1, m2], NOW);

      await separateEntities(sql!, m1, main, false);
      expect(await links(main)).toEqual([a1, a2]);
      expect(await links(m1)).toEqual([a2]);
    });

    it("two Combines into one main, separated first-combined first, give back the main's own links", async () => {
      const [a1, a2] = await articles(2);
      const main = await insertEntity("United Fidelity Bank");
      const m1 = await insertEntity("United Fidelity");
      const m3 = await insertEntity("UFB");
      await linkAll(main, [a1]);
      await linkAll(m1, [a2]);
      await linkAll(m3, [a2]);
      await combineEntities(sql!, main, [m1], NOW);
      await combineEntities(sql!, main, [m3], NOW);

      await separateEntities(sql!, m1, main, false);
      expect(await links(main)).toEqual([a1, a2]);
      await separateEntities(sql!, m3, main, false);
      expect(await links(main)).toEqual([a1]);
      expect(await links(m1)).toEqual([a2]);
      expect(await links(m3)).toEqual([a2]);
    });

    it("No keeps a name already in not_aliases once", async () => {
      const a = await insertEntity("Fidelity Bank");
      const b = await insertEntity("United Fidelity");
      await sql!`UPDATE entities SET not_aliases = ARRAY['united fidelity'] WHERE id = ${a}`;
      await separateEntities(sql!, b, a, false);
      expect((await names(a)).not_aliases).toEqual(["united fidelity"]);
    });

    it("No changes only aliases and not_aliases", async () => {
      const [a1] = await articles(1);
      const a = await insertEntity("Fidelity Bank");
      const b = await insertEntity("United Fidelity");
      await sql!`UPDATE entities SET aliases = ARRAY['united fidelity', 'FB'], attention = 'watch' WHERE id = ${a}`;
      await linkAll(b, [a1]);
      const before = await sql!`SELECT * FROM entities ORDER BY id`;

      await separateEntities(sql!, b, a, false);
      const after = await sql!`SELECT * FROM entities ORDER BY id`;
      const strip = (rows: typeof before) => rows.map(({ aliases: _a, not_aliases: _n, ...rest }) => rest);
      expect(strip(after)).toEqual(strip(before));
      expect(await names(a)).toMatchObject({ aliases: ["FB"], not_aliases: ["United Fidelity"] });
      expect((await names(b)).not_aliases).toEqual(["Fidelity Bank"]);
      expect(await links(b)).toEqual([a1]);
    });

    it("Undo of a combine or a No restores not_aliases", async () => {
      const [a1] = await articles(1);
      const main = await insertEntity("United Fidelity Bank");
      const member = await insertEntity("United Fidelity");
      await sql!`UPDATE entities SET not_aliases = ARRAY['Other'] WHERE id = ${main}`;
      await linkAll(member, [a1]);

      await combineEntities(sql!, main, [member], NOW);
      await separateEntities(sql!, member, main, true);
      expect(await names(member)).toMatchObject({ merged_into: null, not_aliases: [] });
      expect((await names(main)).not_aliases).toEqual(["Other"]);
      expect(await links(member)).toEqual([a1]);

      await separateEntities(sql!, member, main, false);
      await separateEntities(sql!, member, main, true);
      expect((await names(member)).not_aliases).toEqual([]);
      expect((await names(main)).not_aliases).toEqual(["Other"]);
    });
  });
});
