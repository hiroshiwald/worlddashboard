import { describe, it, expect } from "vitest";
import { normalizeName as appNormalize } from "../extract-v2";
import { fetchEntities, normalizeName, reviewRows, toCsv } from "../../../../scripts/alias-review.mjs";

function ent(id: number, canonicalName: string, type: string, aliases: string[] = [], status = "tracked") {
  return { id, canonicalName, type, status, aliases };
}

describe("alias-review normalizeName", () => {
  it("matches the app's normalizeName (extract-v2.ts)", () => {
    const names = ["Vietnam's", "Veltrax Industries Inc.", "  São   Paulo ", "Émilie König", "Paris", "Inc", "Acme GmbH", "U.S.", "China’s"];
    for (const name of names) expect(normalizeName(name)).toBe(appNormalize(name));
  });
});

describe("reviewRows", () => {
  it("lists an alias that equals the name of an entity of another type", () => {
    const entities = [
      ent(10, "Jordan", "location", ["Michael Jordan's"]),
      ent(11, "Michael Jordan", "person"),
      ent(12, "Apple", "company", ["apple"]),
    ];
    const { rows } = reviewRows(entities);
    expect(rows.map((r: { main: { id: number }; alias: string; member: { id: number } }) => [r.main.id, r.alias, r.member.id]))
      .toEqual([[10, "Michael Jordan's", 11]]);
  });

  it("skips the same type and the entity itself, and lists each alias of a pair", () => {
    const entities = [
      ent(1, "Acme", "company", ["Acme Corp"]),
      ent(2, "Acme Corp", "company"),
      ent(3, "Lima", "location", ["Lima", "Lima Group"]),
      ent(4, "Lima Group", "company", ["Lima"]),
    ];
    const { rows } = reviewRows(entities);
    expect(rows.map((r: { main: { id: number }; alias: string; member: { id: number } }) => [r.main.id, r.alias, r.member.id]))
      .toEqual([[3, "Lima Group", 4], [4, "Lima", 3]]);
  });

  it("puts Federal Reserve with Fed and European Union with EU first, whatever their types", () => {
    const entities = [
      ent(5, "EU", "organization"),
      ent(6, "European Union", "organization", ["EU"]),
      ent(7, "Fed", "organization"),
      ent(8, "Federal Reserve", "organization"),
    ];
    const { rows, warnings } = reviewRows(entities);
    expect(rows.map((r: { main: { canonicalName: string }; alias: string; member: { canonicalName: string } }) => [r.main.canonicalName, r.alias, r.member.canonicalName])).toEqual([
      ["Federal Reserve", "Fed", "Fed"],
      ["European Union", "EU", "EU"],
    ]);
    expect(warnings).toEqual([]);
  });

  it("lists the fixed pair once when the scan finds the same alias, and every entity with the name", () => {
    const entities = [
      ent(5, "Federal Reserve", "organization", ["Fed"]),
      ent(6, "Fed", "organization"),
      ent(7, "FED", "person"),
    ];
    const { rows } = reviewRows(entities);
    expect(rows.map((r: { main: { id: number }; alias: string; member: { id: number } }) => [r.main.id, r.alias, r.member.id]))
      .toEqual([[5, "Fed", 6], [5, "Fed", 7]]);
  });

  it("warns and skips a fixed pair when an entity is missing", () => {
    const { rows, warnings } = reviewRows([ent(8, "Federal Reserve", "organization")]);
    expect(rows).toEqual([]);
    expect(warnings).toEqual([
      "No entity named Fed. Skipped Federal Reserve with Fed.",
      "No entity named European Union. Skipped European Union with EU.",
    ]);
  });
});

describe("toCsv", () => {
  it("starts with a byte order mark for Excel, quotes every field, doubles quotes, and defuses formulas", () => {
    const row = {
      main: { id: 1, canonicalName: 'Say "Hi", Inc', type: "company", status: "tracked", aliases: [] },
      alias: "=SUM(A1)",
      member: { id: 2, canonicalName: "Hi", type: "person", status: "dismissed", aliases: [] },
    };
    const csv = toCsv([row]);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv.slice(1).split("\r\n")).toEqual([
      '"decision","main_id","main_name","main_type","main_status","alias","member_id","member_name","member_type","member_status"',
      '"","1","Say ""Hi"", Inc","company","tracked","\'=SUM(A1)","2","Hi","person","dismissed"',
      "",
    ]);
  });
});

describe("fetchEntities", () => {
  function fakeFetch(pages: Record<string, { status: number; body: unknown }>, seen: string[]) {
    return (async (url: URL) => {
      seen.push(`${url.pathname}${url.search}`);
      const page = pages[url.searchParams.get("offset") ?? ""];
      return { status: page.status, json: async () => page.body };
    }) as unknown as typeof fetch;
  }

  it("pages by name order until the total, one request at a time, and drops repeated ids", async () => {
    const seen: string[] = [];
    const pages = {
      "0": { status: 200, body: { entities: Array.from({ length: 200 }, (_, i) => ent(i + 1, `N${i}`, "person")), total: 201 } },
      "200": { status: 200, body: { entities: [ent(200, "N199", "person"), ent(201, "Last", "person")], total: 201 } },
    };
    const entities = await fetchEntities(new URL("https://example.test"), fakeFetch(pages, seen));
    expect(entities).toHaveLength(201);
    expect(seen).toEqual(["/api/entities?sort=name&limit=200&offset=0", "/api/entities?sort=name&limit=200&offset=200"]);
  });

  it("throws on a status other than 200, a wrong shape, or an empty page before the total", async () => {
    const base = new URL("https://example.test");
    await expect(fetchEntities(base, fakeFetch({ "0": { status: 503, body: {} } }, []))).rejects.toThrow("503");
    await expect(fetchEntities(base, fakeFetch({ "0": { status: 200, body: { entities: [{ id: "x" }], total: 1 } } }, []))).rejects.toThrow();
    await expect(fetchEntities(base, fakeFetch({ "0": { status: 200, body: { entities: [], total: 5 } } }, []))).rejects.toThrow("empty");
  });
});
