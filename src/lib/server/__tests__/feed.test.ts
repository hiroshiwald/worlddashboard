import { describe, it, expect, vi } from "vitest";
import {
  encodeCursor,
  decodeCursor,
  loadFeed,
  toLikePattern,
  parseFeedParams,
  toFeedArticle,
  toFeedEntity,
  groupEntitiesByArticle,
  paginate,
  toFeedCandidate,
  articleCandidates,
  groupByArticle,
  mergeArticleRows,
  buildTrackedMatcher,
  matchTrackedEntities,
  matchActorEntity,
  indexTrackedNames,
  FeedParamError,
  type FeedParams,
} from "../feed";
import { ScopeParamError } from "../../ai/scope";
import type { SqlRow } from "../db";

const ISO = "2026-03-01T12:00:00.000Z";

function parse(query: string) {
  return parseFeedParams(new URLSearchParams(query));
}

function b64(text: string): string {
  return Buffer.from(text, "utf8").toString("base64url");
}

describe("cursor", () => {
  it("round-trips", () => {
    const cursor = { firstSeenAt: ISO, id: "42" };
    expect(decodeCursor(encodeCursor(cursor))).toEqual(cursor);
  });

  it.each([
    ["no separator", b64(ISO)],
    ["extra separator", b64(`${ISO}|1|2`)],
    ["bad date", b64("yesterday|1")],
    ["non-canonical date", b64("2026-03-01|1")],
    ["non-digit id", b64(`${ISO}|abc`)],
    ["sql in id", b64(`${ISO}|1; DROP`)],
    ["empty", ""],
  ])("rejects %s", (_label, raw) => {
    expect(() => decodeCursor(raw)).toThrow(FeedParamError);
  });
});

describe("parseFeedParams", () => {
  it("defaults to limit 50 and no cursors", () => {
    expect(parse("")).toEqual({ limit: 50, before: null, after: null, q: null, scope: "world" });
  });

  it("accepts limit bounds", () => {
    expect(parse("limit=1").limit).toBe(1);
    expect(parse("limit=100").limit).toBe(100);
  });

  it.each(["0", "101", "-1", "1.5", "abc", ""])("rejects limit=%s", (value) => {
    expect(() => parse(`limit=${value}`)).toThrow(FeedParamError);
  });

  it("decodes before and after", () => {
    const cursor = encodeCursor({ firstSeenAt: ISO, id: "7" });
    expect(parse(`before=${cursor}`).before).toEqual({ firstSeenAt: ISO, id: "7" });
    expect(parse(`after=${cursor}`).after).toEqual({ firstSeenAt: ISO, id: "7" });
  });

  it("rejects before with after", () => {
    const cursor = encodeCursor({ firstSeenAt: ISO, id: "7" });
    expect(() => parse(`before=${cursor}&after=${cursor}`)).toThrow(FeedParamError);
  });

  it("rejects a bad cursor", () => {
    expect(() => parse("before=!!!")).toThrow(FeedParamError);
  });

  it("reads scope=ai and refuses any other scope", () => {
    expect(parse("scope=ai").scope).toBe("ai");
    expect(() => parse("scope=world")).toThrow(ScopeParamError);
  });
});

describe("row shaping", () => {
  const articleRow: SqlRow = {
    id: 9,
    title: "Fictional Corp opens plant",
    link: "https://example.test/a",
    source_name: "Example Wire",
    source_category: "business",
    first_seen_at: new Date(ISO),
    published_at: null,
  };
  const entityRow: SqlRow = {
    article_id: 9,
    entity_id: 3,
    canonical_name: "Fictional Corp",
    type: "organization",
    status: "tracked",
    followed: true,
    entity_first_seen_at: new Date(ISO),
  };

  it("shapes an article with string ids and ISO dates", () => {
    const entity = toFeedEntity(entityRow, "famous");
    expect(toFeedArticle(articleRow, [entity])).toEqual({
      id: "9",
      title: "Fictional Corp opens plant",
      link: "https://example.test/a",
      sourceName: "Example Wire",
      sourceCategory: "business",
      firstSeenAt: ISO,
      publishedAt: null,
      titleEn: null,
      namesPending: false,
      entities: [
        { id: "3", name: "Fictional Corp", type: "organization", status: "tracked", role: "famous", firstSeenAt: ISO, trackedVia: null },
      ],
      candidates: [],
    });
  });

  it("maps title_en to titleEn", () => {
    expect(toFeedArticle({ ...articleRow, title_en: "Plant opens" }, []).titleEn).toBe("Plant opens");
  });

  it("converts a published_at value", () => {
    const article = toFeedArticle({ ...articleRow, published_at: "2026-02-28T00:00:00Z" }, []);
    expect(article.publishedAt).toBe("2026-02-28T00:00:00.000Z");
  });

  it("reads followed: a known but unfollowed entity is untracked", () => {
    expect(toFeedEntity({ ...entityRow, followed: false }, "famous").status).toBe("candidate");
    expect(toFeedEntity({ ...entityRow, status: "dismissed", followed: false }, "famous").status).toBe("dismissed");
  });

  it("throws when followed is missing (migration 011 not run)", () => {
    const { followed: _omit, ...noFollowed } = entityRow;
    expect(() => toFeedEntity(noFollowed, "famous")).toThrow(/migration 011/);
  });

  it("throws on an unknown entity status", () => {
    expect(() => toFeedEntity({ ...entityRow, status: "weird" }, "satellite")).toThrow();
  });

  it("groups entities by article and defaults a missing role to satellite", () => {
    const rows = [entityRow, { ...entityRow, entity_id: 4 }, { ...entityRow, article_id: 10 }];
    const grouped = groupEntitiesByArticle(rows, new Map([["3", "anchor"]]));
    expect(grouped.get("9")?.map((e) => e.role)).toEqual(["anchor", "satellite"]);
    expect(grouped.get("10")).toHaveLength(1);
  });
});

describe("paginate", () => {
  const rows: SqlRow[] = [3, 2, 1].map((id) => ({ id, first_seen_at: new Date(ISO) }));
  const base: FeedParams = { limit: 2, before: null, after: null, q: null, scope: "world" };

  it("trims the probe row and emits a cursor at the last kept row", () => {
    const { pageRows, nextCursor } = paginate(rows, base);
    expect(pageRows.map((r) => r.id)).toEqual([3, 2]);
    expect(decodeCursor(nextCursor as string)).toEqual({ firstSeenAt: ISO, id: "2" });
  });

  it("has no cursor on the last page", () => {
    expect(paginate(rows.slice(0, 2), base).nextCursor).toBeNull();
  });

  it("has no cursor for after pages", () => {
    const after = { ...base, after: { firstSeenAt: ISO, id: "0" } };
    expect(paginate(rows, after).nextCursor).toBeNull();
  });
});

describe("article candidates", () => {
  const candidateRow = { name_norm: "okonjo", display_name: "Okonjo", type_hint: "person", first_seen_at: ISO, mention_count: "4" };
  const tracked = { id: "3", name: "Fictional Corp", type: "organization", status: "tracked" as const, role: "satellite" as const, firstSeenAt: ISO };
  const linked = (norm: string, name: string) => ({ ...candidateRow, name_norm: norm, display_name: name });
  const names = (row: SqlRow, entities: never[], rows: SqlRow[]) => articleCandidates(row, entities, rows).map((c) => c.name);
  const article = { title: "Untitled", summary: null, source_name: "AP" };

  it("shapes a candidate row", () => {
    expect(toFeedCandidate(candidateRow)).toMatchObject({ nameNorm: "okonjo", name: "Okonjo", typeHint: "person", firstSeenAt: ISO, mentionCount: 4 });
  });

  it("shows every linked name, whether or not the text spells it the same way", () => {
    const rows = [linked("math 55", "Math 55"), linked("afd", "AfD"), linked("gpt-6.3 astra", "GPT-6.3 Astra")];
    const row = { ...article, title: "Introducing GPT\u20116.3 Astra" };
    const found = articleCandidates(row, [], rows);
    expect(found.map((c) => c.name)).toEqual(["Math 55", "AfD", "GPT-6.3 Astra"]);
    expect(found[0]).not.toHaveProperty("displayName");
  });

  it("drops a name already shown as an entity, the source's own name and the publisher suffix", () => {
    const rows = [linked("fictional corp", "Fictional Corp"), linked("ap", "AP"), linked("the verge", "The Verge"), candidateRow];
    const row = { ...article, title: "Fictional Corp hires Okonjo - The Verge" };
    expect(names(row, [tracked] as never[], rows)).toEqual(["Okonjo"]);
  });

  it("drops a name inside a longer linked or shown name", () => {
    const rows = [linked("gemini", "Gemini"), linked("gemini 4", "Gemini 4"), linked("deepmind", "DeepMind")];
    const shown = [{ ...tracked, name: "Google DeepMind" }] as never[];
    expect(names(article, shown, rows)).toEqual(["Gemini 4"]);
  });

  it("keeps a short name whose letters sit inside a longer word", () => {
    const shown = [{ ...tracked, name: "Iran" }] as never[];
    const row = { ...article, source_name: "Financial Times" };
    expect(names(row, shown, [linked("ira", "IRA"), linked("anc", "ANC")])).toEqual(["IRA", "ANC"]);
  });

  it("drops junk rows: no capital letter, leading punctuation, HTML codes", () => {
    const rows = [linked("administration", "administration"), linked("- bbc", "- BBC"), linked("outkick", "OutKick&nbsp;Fox News"), linked("k3", "K3")];
    expect(names(article, [], rows)).toEqual(["K3"]);
  });

  it("shows nothing for an article with no links", () => {
    expect(articleCandidates(article, [], [])).toEqual([]);
  });

  it("groups rows by article id in row order", () => {
    const grouped = groupByArticle([{ article_id: "2", n: 1 }, { article_id: "1", n: 2 }, { article_id: "2", n: 3 }]);
    expect([...grouped.entries()].map(([id, rows]) => [id, rows.map((r) => r.n)])).toEqual([["2", [1, 3]], ["1", [2]]]);
  });
});

describe("tracked entity matching", () => {
  const entityRow = (id: string, name: string, aliases: string[] = []) => ({
    entity_id: id, canonical_name: name, type: "person", status: "tracked", aliases, fame: "famous", entity_first_seen_at: ISO,
  });
  const ids = (title: string, rows: SqlRow[], extra: SqlRow = {}, merged: SqlRow[] = []) =>
    matchTrackedEntities({ title, summary: null, source_name: "AP", ...extra }, buildTrackedMatcher(rows, merged)).map((r) => r.entity_id);
  const mergedRow = (mainId: string, name: string) => ({ entity_id: mainId, canonical_name: name });

  it("matches a single-word tracked name with a possessive", () => {
    expect(ids("Sen. Warren raises concerns over Trump's aide", [entityRow("1", "Trump")])).toEqual(["1"]);
  });

  it("matches a bare surname only through an alias, not from the full name", () => {
    expect(ids("Trump aide bets", [entityRow("1", "Donald Trump")])).toEqual([]);
    expect(ids("Trump aide bets", [entityRow("1", "Donald Trump", ["Trump"])])).toEqual(["1"]);
  });

  it("dedupes one entity matched by name and alias", () => {
    expect(ids("Donald Trump said Trump will go", [entityRow("1", "Donald Trump", ["Trump"])])).toEqual(["1"]);
  });

  it("requires own capitals for one-word names and ignores the publisher suffix", () => {
    expect(ids("Middle east talks", [entityRow("1", "East")])).toEqual([]);
    expect(ids("Talks resume - Reuters", [entityRow("1", "Reuters")])).toEqual([]);
  });

  it("matches in the summary", () => {
    expect(ids("Ethics concerns", [entityRow("1", "Merkley")], { summary: "Sen. Merkley said" })).toEqual(["1"]);
  });

  it("matches no name from a first-party source's own name", () => {
    const google = [entityRow("8", "Google"), entityRow("9", "Google Search", ["Google"])];
    expect(ids("AlphaFold Kinome: Mapping the internal wiring of the cell", google, { source_name: "Google DeepMind Blog" })).toEqual([]);
  });

  it("does not match a nickname alias that lacks the entity's own name", () => {
    expect(ids("Can Your Agent's Memory Find the Answer? Introducing recall-eval", [entityRow("1", "Allen Iverson", ["The Answer"])])).toEqual([]);
    expect(ids("Post-quantum SSH on the Hub", [entityRow("2", "Boston", ["The Hub", "Boston, MA"])])).toEqual([]);
  });

  it("keeps an alias that carries the entity's own name", () => {
    expect(ids("Iranian oil exports rise", [entityRow("1", "Iran", ["Iranian"])])).toEqual(["1"]);
    expect(ids("Can the US reassure Japan?", [entityRow("2", "United States", ["the US"])])).toEqual(["2"]);
  });

  it("gives a name to the entity that holds it as its own name", () => {
    const rows = [entityRow("1", "Amazon"), entityRow("2", "Amazon River", ["Amazon"])];
    expect(ids("Petabyte-scale streaming copy from Amazon S3", rows)).toEqual(["1"]);
  });

  it("gives a name to the entity called by it over another's alias, as ingest does", () => {
    const rows = [entityRow("707", "Russian Federation"), entityRow("1", "Russia", ["Russian Federation"])];
    expect(ids("Russian Federation signs deal", rows)).toEqual(["707"]);
    expect(ids("Russia signs deal", rows)).toEqual(["1"]);
  });

  it("gives an alias two entities hold to the oldest one, as ingest does", () => {
    const rows = [entityRow("9", "Federal Reserve Bank of New York", ["Federal"]), entityRow("3", "Federal Reserve", ["Federal"])];
    expect(ids("Federal holds rates", rows)).toEqual(["3"]);
  });

  it("counts a merged entity's names for its main", () => {
    const rows = [entityRow("254", "Vladimir Putin"), entityRow("1654", "New York State", ["New York"])];
    const merged = [mergedRow("254", "Putin"), mergedRow("223", "New York")];
    expect(ids("Inside G20: Putin speaks", rows, {}, merged)).toEqual(["254"]);
    expect(ids("Inside G20: Putin speaks", rows)).toEqual([]);
  });

  it("puts a merged entity's name ahead of others", () => {
    const rows = [entityRow("223", "New York City"), entityRow("1654", "New York State", ["New York"])];
    expect(ids("Teen pleads not guilty in New York subway attack", rows, {}, [mergedRow("223", "New York")])).toEqual(["223"]);
    const gaza = [entityRow("9", "Gaza strip"), entityRow("642", "Gaza")];
    expect(ids("Aid enters the Gaza Strip", gaza, {}, [mergedRow("642", "Gaza Strip")])).toEqual(["642"]);
  });

  it("does not match a merged entity's aliases", () => {
    const rows = [entityRow("10", "Australia"), entityRow("1370", "Dow Jones Industrial Average")];
    const merged = [{ ...mergedRow("1370", "Dow Jones"), aliases: ["Down Under", "Dow Jones Australia"] }];
    expect(ids("Down Under braces for heatwave", rows, {}, merged)).toEqual([]);
    expect(ids("Dow Jones closes higher", rows, {}, merged)).toEqual(["1370"]);
  });

  it("drops a merged entity's names when its main is not tracked", () => {
    expect(ids("Inside G20: Putin speaks", [entityRow("1", "Russia")], {}, [mergedRow("254", "Putin")])).toEqual([]);
  });

  it("does not let an alias that cannot match claim a name", () => {
    const rows = [entityRow("192", "Oil", ["crude oil"]), entityRow("485", "Crude Oil")];
    expect(ids("Crude Oil prices rise", rows)).toEqual(["485"]);
  });
});

describe("first-party actor matching", () => {
  const entityRow = (id: string, name: string, aliases: string[] = []) => ({
    entity_id: id, canonical_name: name, type: "company", status: "tracked", aliases, fame: "famous", entity_first_seen_at: ISO,
  });
  const actorIds = (sourceName: string, rows: SqlRow[]) =>
    matchActorEntity({ title: "Can Your Agent's Memory Find the Answer? Introducing recall-eval", summary: null, source_name: sourceName }, indexTrackedNames(rows))
      .map((r) => r.entity_id);

  it("adds the tracked entity named like the actor, though the title does not name it", () => {
    expect(actorIds("Hugging Face Blog", [entityRow("7", "Hugging Face"), entityRow("8", "Hugging")])).toEqual(["7"]);
  });

  it("adds none for a news outlet or when no tracked entity holds the actor's name", () => {
    expect(actorIds("MIT Technology Review AI", [entityRow("7", "Hugging Face")])).toEqual([]);
    expect(actorIds("Google DeepMind Blog", [entityRow("8", "Google"), entityRow("9", "Google Search", ["Google"])])).toEqual([]);
  });

  it("finds the actor by alias, and prefers a canonical name over another entity's alias", () => {
    expect(actorIds("Google DeepMind Blog", [entityRow("5", "DeepMind", ["Google DeepMind"])])).toEqual(["5"]);
    expect(actorIds("OpenAI News", [entityRow("1", "Sam Altman", ["OpenAI"]), entityRow("2", "OpenAI")])).toEqual(["2"]);
  });
});

describe("mergeArticleRows", () => {
  const row = (id: string, name: string, aliases: string[], followed: boolean, article = "9") => ({
    article_id: article, entity_id: id, canonical_name: name, type: "organization", status: "tracked",
    followed, aliases, wiki_title: null, entity_first_seen_at: ISO,
  });
  const navy1 = row("1", "U.S. Navy", ["US Navy"], false);
  const navy2 = row("2", "US Navy", ["United States Navy"], true);
  const navy3 = row("3", "United States Navy", [], false);
  const other = row("4", "Fictional Corp", [], false);

  it("shows one canonical entity per article and follows if any member is followed", () => {
    const merged = mergeArticleRows([navy1, navy3, other], [navy1, navy2, navy3, other]);
    expect(merged.map((r) => r.entity_id)).toEqual(["1", "4"]);
    expect(merged[0].followed).toBe(true);
    expect(merged[1].followed).toBe(false);
  });

  it("dedupes per article only", () => {
    const merged = mergeArticleRows([navy1, { ...navy3, article_id: "10" }], [navy1, navy3]);
    expect(merged.map((r) => r.article_id)).toEqual(["9", "10"]);
  });

  it("leaves unmerged rows alone", () => {
    expect(mergeArticleRows([other], [other, navy1])).toEqual([other]);
  });
});

describe("search param q", () => {
  it("trims and accepts 2..100 chars", () => {
    expect(parse("q=%20%20ab%20").q).toBe("ab");
    expect(parse(`q=${"x".repeat(100)}`).q).toHaveLength(100);
  });

  it.each(["", "a", "%20%20a%20", "%20%20%20", "x".repeat(101)])("rejects q=%s", (value) => {
    expect(() => parse(`q=${value}`)).toThrow(FeedParamError);
  });

  it("rejects q with after", () => {
    const cursor = encodeCursor({ firstSeenAt: ISO, id: "7" });
    expect(() => parse(`q=ab&after=${cursor}`)).toThrow(FeedParamError);
  });

  it("escapes LIKE wildcards and backslashes", () => {
    expect(toLikePattern("50%_a\\b")).toBe("%50\\%\\_a\\\\b%");
  });
});

describe("loadFeed with q", () => {
  const row = { id: "1", title: "T", link: "l", source_name: "s", source_category: "c", first_seen_at: ISO, published_at: null, title_en: null, summary: null };

  it("runs one parameterized search query and keeps the paging cursor", async () => {
    const calls: { text: string; values: unknown[] }[] = [];
    const sql = vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      calls.push({ text: strings.join("?"), values });
      return /WITH hits AS/.test(strings.join("")) ? [row, { ...row, id: "0" }] : [];
    });
    const result = await loadFeed(sql, { limit: 1, before: null, after: null, q: "50%", scope: "world" });
    const search = calls.find((c) => c.text.includes("WITH hits AS")) as { text: string; values: unknown[] };
    expect(search.text).toContain("ILIKE");
    expect(search.values).toContain("%50\\%%");
    expect(search.values).toContain(2);
    expect(search.text).not.toContain("50");
    expect(result.items).toHaveLength(1);
    expect(result.nextCursor).not.toBeNull();
  });
});

describe("loadFeed candidates", () => {
  const row = { id: "1", title: "How AI is impacting Math 55 at Harvard", link: "l", source_name: "s", source_category: "c", first_seen_at: ISO, published_at: null, title_en: null, summary: null };
  const math55 = { article_id: "1", name_norm: "math 55", display_name: "Math 55", type_hint: "other", first_seen_at: ISO, mention_count: 1 };

  it("shows each article only the names linked to it, read through the duplicate group's head", async () => {
    const calls: { text: string; values: unknown[] }[] = [];
    const sql = vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join("?");
      calls.push({ text, values });
      if (/FROM articles WHERE/.test(text)) return [row, { ...row, id: "2", title: "Math 55 again" }];
      if (/JOIN candidate_articles/.test(text)) return [math55];
      return [];
    });
    const result = await loadFeed(sql, { limit: 5, before: null, after: null, q: null, scope: "world" });
    expect(result.items.map((a) => [a.id, a.candidates.map((c) => c.name)])).toEqual([["1", ["Math 55"]], ["2", []]]);
    const query = calls.find((c) => /JOIN candidate_articles/.test(c.text)) as { text: string; values: unknown[] };
    expect(query.text).toContain("ca.article_id IN (a.id, a.dup_group_id)");
    const entityQuery = calls.find((c) => /JOIN article_entities/.test(c.text)) as { text: string; values: unknown[] };
    expect(entityQuery.text).toContain("ae.article_id IN (a.id, a.dup_group_id)");
    expect(query.values).toContainEqual(["1", "2"]);
  });

  it("makes no candidate query for an empty page", async () => {
    const texts: string[] = [];
    const sql = vi.fn(async (strings: TemplateStringsArray) => {
      texts.push(strings.join("?"));
      return [];
    });
    await loadFeed(sql, { limit: 5, before: null, after: null, q: null, scope: "world" });
    expect(texts.some((text) => /candidate_articles/.test(text))).toBe(false);
  });
});

describe("loadFeed scope", () => {
  const row = { id: "1", title: "T", link: "l", source_name: "s", source_category: "c", first_seen_at: ISO, published_at: null, title_en: null, summary: null };
  const cursor = { firstSeenAt: ISO, id: "7" };

  async function articleQuery(params: FeedParams): Promise<{ text: string; values: unknown[] }> {
    const calls: { text: string; values: unknown[] }[] = [];
    const sql = vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      calls.push({ text: strings.join("?"), values });
      return [];
    });
    await loadFeed(sql, params);
    return calls.find((c) => /summary\s+FROM articles/.test(c.text)) as { text: string; values: unknown[] };
  }

  it.each([
    ["plain page", { before: null, after: null, q: null }],
    ["before cursor", { before: cursor, after: null, q: null }],
    ["after cursor (poll)", { before: null, after: cursor, q: null }],
    ["search", { before: null, after: null, q: "chips" }],
  ])("adds is_ai IS TRUE to the %s query, bound true for AI and false for World", async (_label, page) => {
    const ai = await articleQuery({ limit: 5, ...page, scope: "ai" });
    expect(ai.text).toContain("::boolean IS FALSE OR");
    expect(ai.text).toContain("is_ai IS TRUE");
    expect(ai.values).toContain(true);
    const world = await articleQuery({ limit: 5, ...page, scope: "world" });
    expect(world.values).toContain(false);
    expect(world.values).not.toContain(true);
  });

  it("shows a first-party source's actor on a row whose title does not name it", async () => {
    const hfRow = { ...row, title: "Can Your Agent's Memory Find the Answer? Introducing recall-eval", source_name: "Hugging Face Blog" };
    const hf = { entity_id: "696", canonical_name: "Hugging Face", type: "company", status: "tracked", followed: false, aliases: [], not_aliases: [], fame: "famous", wiki_title: "Hugging Face", entity_first_seen_at: ISO };
    const sql = vi.fn(async (strings: TemplateStringsArray) => {
      const text = strings.join("");
      if (/FROM articles WHERE/.test(text)) return [hfRow];
      if (/WHERE tn.status = 'tracked'/.test(text)) return [hf];
      return [];
    });
    const result = await loadFeed(sql, { limit: 5, before: null, after: null, q: null, scope: "world" });
    expect(result.items[0].entities.map((e) => [e.name, e.status])).toEqual([["Hugging Face", "candidate"]]);
  });

  it("keeps the probe row and cursor logic in AI scope", async () => {
    const sql = vi.fn(async (strings: TemplateStringsArray) =>
      (/FROM articles WHERE/.test(strings.join("")) ? [row, { ...row, id: "0" }] : []),
    );
    const result = await loadFeed(sql, { limit: 1, before: null, after: null, q: null, scope: "ai" });
    expect(result.items).toHaveLength(1);
    expect(result.nextCursor).not.toBeNull();
  });
});
