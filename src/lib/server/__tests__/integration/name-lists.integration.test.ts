import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { Pool } from "pg";
import { makePgSql, freshSchema } from "../helpers/pg-sql";
import { combineEntities } from "../../names";
import { loadNames, searchNames } from "../../name-lists";
import type { Sql } from "../../db";

// The lists and the search of the Entities tab (docs/entities-spec.md 4.1, 4.2).
const TEST_SCHEMA = "wd_test_name_lists";
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const pool = TEST_DATABASE_URL
  ? new Pool({ connectionString: TEST_DATABASE_URL, options: `-c search_path=${TEST_SCHEMA}` })
  : null;
const sql: Sql | null = pool ? makePgSql(pool) : null;

const NOW = new Date("2026-12-10T12:00:00Z");
let seq = 0;

async function article(outlet: string, at: string, title: string): Promise<number> {
  seq += 1;
  const [row] = await sql!`
    INSERT INTO articles (content_hash, title_signature, title, link, published_at, source_name, source_category, source_tier)
    VALUES (${`h${seq}`}, ${`s${seq}`}, ${title}, ${`https://x.example/${seq}`}, ${at}, ${outlet}, 'world', '1')
    RETURNING id`;
  return Number(row.id);
}

async function entity(name: string, extra: { attention?: string; fame?: string; wiki?: string; snoozeAt?: string; returnedAt?: string } = {}) {
  const [row] = await sql!`
    INSERT INTO entities (canonical_name, type, attention, fame, wiki_title, snooze_at, returned_at, first_seen_at)
    VALUES (${name}, 'company', ${extra.attention ?? null}, ${extra.fame ?? "not_famous"}, ${extra.wiki ?? null},
            ${extra.snoozeAt ?? null}, ${extra.returnedAt ?? null}, '2026-12-01T00:00:00Z')
    RETURNING id`;
  return Number(row.id);
}

async function candidate(norm: string, name: string, sources: string[], extra: { fame?: string; wiki?: string } = {}) {
  await sql!`
    INSERT INTO entity_candidates (name_norm, display_name, type_hint, first_seen_at, last_seen_at, mention_count,
                                   source_names, day_count, sample_titles, fame, wiki_title)
    VALUES (${norm}, ${name}, 'company', '2026-12-05T00:00:00Z', '2026-12-09T00:00:00Z', 3, ${sources}, 2, '{}',
            ${extra.fame ?? "not_famous"}, ${extra.wiki ?? null})`;
}

async function linkEntity(id: number, articleIds: number[]) {
  for (const a of articleIds) await sql!`INSERT INTO article_entities (article_id, entity_id) VALUES (${a}, ${id})`;
}

async function linkCandidate(norm: string, articleIds: number[]) {
  for (const a of articleIds) await sql!`INSERT INTO candidate_articles (name_norm, article_id) VALUES (${norm}, ${a})`;
}

describe.skipIf(!TEST_DATABASE_URL)("name lists integration (real Postgres)", () => {
  beforeEach(async () => {
    await freshSchema(pool!, TEST_SCHEMA);
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("puts each name in its list with counts, alsoCalled, sinceSnooze and sameAs", async () => {
    const a1 = await article("A", "2026-12-09T08:00:00Z", "United Fidelity Bank raises rates");
    const a2 = await article("B", "2026-12-09T09:00:00Z", "United Fidelity Bank expands");
    const a3 = await article("C", "2026-12-09T10:00:00Z", "Bank news");
    const bank = await entity("United Fidelity Bank");
    await linkEntity(bank, [a1, a2, a3]);
    await candidate("united fidelity", "United Fidelity", ["A", "B", "C"]);
    await linkCandidate("united fidelity", [a1, a2]);
    await candidate("china -", "China -", ["A", "B", "C"]);
    await candidate("famous co", "Famous Co", ["A", "B", "C"], { fame: "famous" });

    const watched = await entity("Kestrel Basin", { attention: "watch" });
    const member = await entity("Kestrel", { attention: "watch" });
    await combineEntities(sql!, watched, [member], NOW);
    const snoozed = await entity("Jonas Kestrel", { attention: "snooze", snoozeAt: "2026-12-08T00:00:00Z" });
    await linkEntity(snoozed, [await article("D", "2026-12-09T00:00:00Z", "Jonas Kestrel speaks")]);
    const returned = await entity("Back Again", { returnedAt: "2026-12-10T00:00:00Z", snoozeAt: "2026-12-03T00:00:00Z", fame: "famous" });
    const ignored = await entity("Noise Inc", { attention: "ignore" });

    const lists = await loadNames(sql!, NOW);
    expect(lists.review.map((r) => r.name).sort()).toEqual(["Back Again", "United Fidelity", "United Fidelity Bank"]);
    const bankRow = lists.review.find((r) => r.id === bank)!;
    expect(bankRow).toMatchObject({ mentions7: 3, mentions30: 3, outlets30: 3, sinceSnooze: null, sameAs: null });
    expect(bankRow.headline).toMatchObject({ text: "United Fidelity Bank raises rates", outlet: "A" });
    const uf = lists.review.find((r) => r.nameNorm === "united fidelity")!;
    expect(uf).toMatchObject({ id: null, mentions30: 2, attention: null });
    expect(uf.sameAs).toEqual({ id: bank, nameNorm: null, name: "United Fidelity Bank", shared: 2, total: 2 });
    expect(lists.review.find((r) => r.id === returned)!.sinceSnooze).toEqual({ mentions: 0, newOutlets: 0 });

    expect(lists.mylist).toHaveLength(1);
    expect(lists.mylist[0]).toMatchObject({ id: watched, alsoCalled: [{ id: member, name: "Kestrel" }] });
    expect(lists.snoozed[0]).toMatchObject({ id: snoozed, snoozeAt: "2026-12-08T00:00:00.000Z", sinceSnooze: { mentions: 1, newOutlets: 1 } });
    expect(lists.ignored).toEqual([{ id: ignored, name: "Noise Inc", alsoCalled: [] }]);
  });

  it("needs 3 outlets in 30 days for an entity in To review", async () => {
    const id = await entity("Thin Co");
    await linkEntity(id, [await article("A", "2026-12-09T00:00:00Z", "x"), await article("B", "2026-12-09T00:00:00Z", "x")]);
    expect((await loadNames(sql!, NOW)).review).toEqual([]);
    await linkEntity(id, [await article("C", "2026-11-01T00:00:00Z", "x")]);
    expect((await loadNames(sql!, NOW)).review).toEqual([]);
    await linkEntity(id, [await article("C", "2026-12-08T00:00:00Z", "x")]);
    expect((await loadNames(sql!, NOW)).review.map((r) => r.name)).toEqual(["Thin Co"]);
  });

  it("search finds a name by its wiki_title, a merged name, an ignored name and a famous name", async () => {
    const main = await entity("AOC", { attention: "watch", wiki: "Alexandria Ocasio-Cortez" });
    const member = await entity("Ocasio Cortez");
    await combineEntities(sql!, main, [member], NOW);
    await entity("Noise Inc", { attention: "ignore" });
    await entity("Noise Famous", { fame: "famous", wiki: "Noise Famous" });
    await candidate("noise candidate", "Noise Candidate", ["A"], { fame: "famous" });

    const byTitle = await searchNames(sql!, "alexandria ocasio", NOW);
    expect(byTitle).toEqual([{
      id: main, nameNorm: null, name: "AOC", attention: "watch", alsoCalled: [{ id: member, name: "Ocasio Cortez" }], place: "mylist",
      snoozeAt: null, wikiTitle: "Alexandria Ocasio-Cortez", wikiPageviewsMonthly: null,
    }]);
    expect((await searchNames(sql!, "Ocasio Cortez", NOW)).map((m) => m.name)).toEqual(["AOC"]);
    const noise = await searchNames(sql!, "NOISE", NOW);
    expect(noise.map((m) => [m.name, m.place])).toEqual([
      ["Noise Inc", "ignored"], ["Noise Candidate", "well_known"], ["Noise Famous", "well_known"],
    ]);
  });

  it("counts sinceSnooze over every link: an outlet seen before the 30-day window is not new", async () => {
    const snoozed = await entity("Kestrel Basin", { attention: "snooze", snoozeAt: "2026-12-08T00:00:00Z" });
    await linkEntity(snoozed, [
      await article("A", "2026-11-01T00:00:00Z", "Kestrel Basin old"),
      await article("A", "2026-12-09T00:00:00Z", "Kestrel Basin again"),
      await article("B", "2026-12-09T01:00:00Z", "Kestrel Basin new"),
    ]);
    expect((await loadNames(sql!, NOW)).snoozed[0]).toMatchObject({ id: snoozed, sinceSnooze: { mentions: 2, newOutlets: 1 } });
  });

  it("gives a Watch name with an old snooze_at no sinceSnooze", async () => {
    const watched = await entity("Old Snooze", { attention: "watch", snoozeAt: "2026-01-05T00:00:00Z" });
    expect((await loadNames(sql!, NOW)).mylist[0]).toMatchObject({ id: watched, sinceSnooze: null });
  });

  it("gives a To review name no same-as suggestion from a snoozed name", async () => {
    const shared = [
      await article("A", "2026-12-09T00:00:00Z", "Kestrel Basin a"),
      await article("B", "2026-12-09T00:00:00Z", "Kestrel Basin b"),
      await article("C", "2026-12-09T00:00:00Z", "Kestrel Basin c"),
    ];
    const review = await entity("Kestrel");
    await linkEntity(review, shared);
    const snoozed = await entity("Kestrel Basin", { attention: "snooze", snoozeAt: "2026-12-08T00:00:00Z" });
    await linkEntity(snoozed, shared);
    const lists = await loadNames(sql!, NOW);
    expect(lists.review.find((r) => r.id === review)).toMatchObject({ sameAs: null });
  });

  it("search finds a name on no list, once, after the lists and before the famous names, also a fragment", async () => {
    await candidate("kestrel early", "Kestrel Early", ["A"]);
    await candidate("kestrel unknown", "Kestrel Unknown", ["A", "B"], { fame: "unknown" });
    await candidate("kestrel review", "Kestrel Review", ["A", "B", "C"]);
    await candidate("why kestrel", "Why Kestrel", ["A"]);
    await entity("Kestrel Old");
    await candidate("kestrel old", "Kestrel Old", ["A"]);
    await entity("Kestrel Famous", { fame: "famous" });
    expect((await searchNames(sql!, "kestrel", NOW)).map((m) => [m.name, m.place])).toEqual([
      ["Kestrel Review", "review"], ["Kestrel Early", "unlisted"], ["Kestrel Old", "unlisted"],
      ["Kestrel Unknown", "unlisted"], ["Why Kestrel", "unlisted"], ["Kestrel Famous", "well_known"],
    ]);
  });

  it("search finds a stored name that looks like a fragment: UK and Moody's", async () => {
    await entity("UK", { fame: "famous" });
    await entity("Moody's");
    expect((await searchNames(sql!, "uk", NOW)).map((m) => [m.name, m.place])).toEqual([["UK", "well_known"]]);
    expect((await searchNames(sql!, "moody", NOW)).map((m) => [m.name, m.place])).toEqual([["Moody's", "unlisted"]]);
  });

  it("search shows a famous candidate with the name of an entity once", async () => {
    await entity("Iran", { attention: "watch" });
    await candidate("iran", "Iran", ["A"], { fame: "famous" });
    expect((await searchNames(sql!, "iran", NOW)).map((m) => [m.name, m.place])).toEqual([["Iran", "mylist"]]);
  });

  it("search keeps To review and My list matches when more than 50 Ignored names match", async () => {
    for (let i = 0; i < 55; i += 1) await entity(`Union Bank ${i}`, { attention: "ignore" });
    await entity("Union Bank Watched", { attention: "watch" });
    await candidate("union bank review", "Union Bank Review", ["A", "B", "C"]);
    const found = await searchNames(sql!, "union bank", NOW);
    expect(found).toHaveLength(50);
    expect(found.slice(0, 2).map((m) => [m.name, m.place])).toEqual([["Union Bank Review", "review"], ["Union Bank Watched", "mylist"]]);
  });
});
