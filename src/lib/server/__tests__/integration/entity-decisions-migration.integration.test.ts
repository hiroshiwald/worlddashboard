import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { Pool } from "pg";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { makePgSql, freshSchema, applyMigrations, splitStatements, MIGRATIONS_DIR } from "../helpers/pg-sql";
import type { Sql } from "../../db";

// Migration 013 (docs/entities-spec.md section 2): levels from the old
// columns, the new tables, the event type and the data fixes of 2.4.
const TEST_SCHEMA = "wd_test_entity_decisions_migration";
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const pool = TEST_DATABASE_URL
  ? new Pool({ connectionString: TEST_DATABASE_URL, options: `-c search_path=${TEST_SCHEMA}` })
  : null;
const sql: Sql | null = pool ? makePgSql(pool) : null;

const before013 = (f: string) => f < "013";
const only013 = (f: string) => f.startsWith("013");

async function insertEntity(name: string, cols: { status?: string; followed?: boolean; aliases?: string[]; wikiTitle?: string }): Promise<void> {
  await sql!`
    INSERT INTO entities (canonical_name, type, status, followed, aliases, wiki_title)
    VALUES (${name}, 'other', ${cols.status ?? "tracked"}, ${cols.followed ?? false}, ${cols.aliases ?? []}::text[], ${cols.wikiTitle ?? null})
  `;
}

async function statements013(): Promise<string[]> {
  return splitStatements(await readFile(path.join(MIGRATIONS_DIR, "013_entity_decisions.sql"), "utf8"));
}

async function lastStatement(): Promise<string> {
  const statements = await statements013();
  return statements[statements.length - 1];
}

async function entity(name: string) {
  const [row] = await sql!`SELECT attention, aliases, not_aliases, wiki_title FROM entities WHERE canonical_name = ${name}`;
  return row;
}

describe.skipIf(!TEST_DATABASE_URL)("migration 013 entity decisions (real Postgres)", () => {
  beforeEach(async () => {
    await freshSchema(pool!, TEST_SCHEMA, before013);
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("sets watch where followed, then ignore where dismissed, and leaves the rest null", async () => {
    await insertEntity("Followed", { followed: true });
    await insertEntity("Dismissed", { status: "dismissed" });
    await insertEntity("Both", { status: "dismissed", followed: true });
    await insertEntity("Plain", {});
    await applyMigrations(pool!, only013);

    expect((await entity("Followed")).attention).toBe("watch");
    expect((await entity("Dismissed")).attention).toBe("ignore");
    expect((await entity("Both")).attention).toBe("ignore");
    const [both] = await sql!`SELECT followed FROM entities WHERE canonical_name = 'Both'`;
    expect(both.followed).toBe(false);
    expect((await entity("Plain")).attention).toBeNull();
  });

  it("moves all aliases of Fed, EU and Iran- to not_aliases and clears their wiki_title", async () => {
    await insertEntity("Fed", { aliases: ["Russia", "Russian Federation"], wikiTitle: "Russia" });
    await insertEntity("EU", { aliases: ["United States"], wikiTitle: "United States" });
    await insertEntity("Iran-", { aliases: ["Iran"], wikiTitle: "Iran" });
    await insertEntity("Iran –", { aliases: ["Persia"], wikiTitle: "Iran" });
    await insertEntity("Iran", { aliases: ["Persia"], wikiTitle: "Iran" });
    await applyMigrations(pool!, only013);

    expect(await entity("Fed")).toEqual({ attention: null, aliases: [], not_aliases: ["Russia", "Russian Federation"], wiki_title: null });
    expect((await entity("EU")).not_aliases).toEqual(["United States"]);
    expect((await entity("Iran-")).aliases).toEqual([]);
    expect((await entity("Iran –")).not_aliases).toEqual(["Persia"]);
    expect(await entity("Iran")).toMatchObject({ aliases: ["Persia"], wiki_title: "Iran" });
  });

  it("moves Gaza, West Bank and Hamas off Palestine and Brussels off Belgium, keeping other aliases", async () => {
    await insertEntity("Palestine", { aliases: ["Gaza", "State of Palestine", "west bank", "HAMAS"] });
    await insertEntity("Belgium", { aliases: ["Brussels", "Kingdom of Belgium"] });
    await applyMigrations(pool!, only013);

    const palestine = await entity("Palestine");
    expect(palestine.aliases).toEqual(["State of Palestine"]);
    expect(palestine.not_aliases).toEqual(["Gaza", "West Bank", "Hamas"]);
    const belgium = await entity("Belgium");
    expect(belgium.aliases).toEqual(["Kingdom of Belgium"]);
    expect(belgium.not_aliases).toEqual(["Brussels"]);
  });

  it("keeps levels and merges on a second run and adds no not_alias twice after an Undo of a No", async () => {
    await insertEntity("Palestine", { aliases: ["Gaza", "State of Palestine", "Hamas"] });
    await insertEntity("Watched", { followed: true });
    await insertEntity("Member", {});
    await applyMigrations(pool!, only013);
    await sql!`UPDATE entities SET attention = 'priority' WHERE canonical_name = 'Watched'`;
    await sql!`
      UPDATE entities SET status = 'dismissed', merged_into = (SELECT id FROM entities WHERE canonical_name = 'Watched')
      WHERE canonical_name = 'Member'
    `;
    // The Undo of a No takes the other name out of not_aliases.
    await sql!`UPDATE entities SET not_aliases = ARRAY['Gaza', 'West Bank'] WHERE canonical_name = 'Palestine'`;

    await applyMigrations(pool!, only013);

    expect((await entity("Watched")).attention).toBe("priority");
    expect((await entity("Member")).attention).toBeNull();
    expect((await entity("Palestine")).not_aliases).toEqual(["Gaza", "West Bank", "Hamas"]);
  });

  it("completes on a second run a first run whose level updates failed", async () => {
    await insertEntity("Followed", { followed: true });
    await insertEntity("Both", { status: "dismissed", followed: true });
    await applyMigrations(pool!, only013);
    await sql!`ALTER TABLE entities DROP COLUMN attention`;
    await sql!`UPDATE entities SET followed = true WHERE canonical_name = 'Both'`;

    await applyMigrations(pool!, only013);

    expect((await entity("Followed")).attention).toBe("watch");
    expect((await entity("Both")).attention).toBe("ignore");
    const [both] = await sql!`SELECT followed FROM entities WHERE canonical_name = 'Both'`;
    expect(both.followed).toBe(false);
  });

  it("fails in its last statement, naming the row, when a data update did not run", async () => {
    await insertEntity("Watched", { followed: true });
    await applyMigrations(pool!, only013);
    await sql!`UPDATE entities SET attention = NULL WHERE canonical_name = 'Watched'`;

    await expect(pool!.query(await lastStatement())).rejects.toThrow("Not finished, click Run again. Name Watched");
  });

  it("fails in its last statement when a table or the event type check is missing", async () => {
    await insertEntity("Plain", {});
    await applyMigrations(pool!, only013);
    await sql!`ALTER TABLE entities DROP CONSTRAINT entities_type_check`;
    await expect(pool!.query(await lastStatement())).rejects.toThrow("Not finished, click Run again. Name Plain");
    await sql!`DROP TABLE merged_links`;
    await expect(pool!.query(await lastStatement())).rejects.toThrow('relation "merged_links" does not exist');
  });

  it("fails in its last statement when a new entity_candidates column is missing, though entities has one of that name", async () => {
    await insertEntity("Plain", {});
    await applyMigrations(pool!, only013);
    await sql!`ALTER TABLE entity_candidates DROP COLUMN fame`;

    await expect(pool!.query(await lastStatement())).rejects.toThrow('column c.fame does not exist');
  });

  it("gives ignore to a dismissed and followed name when a half run skipped the ignore update", async () => {
    await insertEntity("Both", { status: "dismissed", followed: true });
    const statements = await statements013();
    const check = statements[statements.length - 1];
    for (const statement of statements.filter((s) => s !== check && !s.startsWith("UPDATE entities SET attention = 'ignore'"))) {
      await pool!.query(statement);
    }
    await expect(pool!.query(check)).rejects.toThrow("Not finished, click Run again. Name Both");
    expect((await entity("Both")).attention).toBeNull();

    await applyMigrations(pool!, only013);

    expect((await entity("Both")).attention).toBe("ignore");
  });

  it("moves an alias that came back to Fed without a second copy in not_aliases", async () => {
    await insertEntity("Fed", { aliases: ["ECB"], wikiTitle: "Russia" });
    await applyMigrations(pool!, only013);
    await sql!`UPDATE entities SET aliases = ARRAY['ecb'], wiki_title = 'Russia' WHERE canonical_name = 'Fed'`;

    await applyMigrations(pool!, only013);

    expect(await entity("Fed")).toMatchObject({ aliases: [], not_aliases: ["ECB"], wiki_title: null });
  });

  it("accepts the event type and cascades candidate_articles and merged_links deletes", async () => {
    await applyMigrations(pool!, only013);
    await sql!`INSERT INTO entities (canonical_name, type) VALUES ('Airshow China', 'event')`;
    const [article] = await sql!`
      INSERT INTO articles (content_hash, title_signature, title, link, source_name, source_category, source_tier)
      VALUES ('h1', 's1', 'T', 'https://a.example/1', 'Source A', 'world', '1') RETURNING id
    `;
    await sql!`
      INSERT INTO entity_candidates (name_norm, display_name, type_hint, first_seen_at, last_seen_at, mention_count, source_names, day_count, sample_titles)
      VALUES ('kestrel basin', 'Kestrel Basin', 'region', now(), now(), 1, '{}', 1, '{}')
    `;
    await sql!`INSERT INTO candidate_articles (name_norm, article_id) VALUES ('kestrel basin', ${article.id})`;
    const [airshow] = await sql!`SELECT id, fame FROM entities WHERE canonical_name = 'Airshow China'`;
    await sql!`INSERT INTO merged_links (entity_id, article_id, added) VALUES (${airshow.id}, ${article.id}, true)`;

    const [candidate] = await sql!`SELECT fame FROM entity_candidates WHERE name_norm = 'kestrel basin'`;
    expect(candidate.fame).toBe("unknown");
    await sql!`DELETE FROM entity_candidates WHERE name_norm = 'kestrel basin'`;
    expect(await sql!`SELECT * FROM candidate_articles`).toEqual([]);
    await sql!`DELETE FROM articles WHERE id = ${article.id}`;
    expect(await sql!`SELECT * FROM merged_links`).toEqual([]);
  });
});
