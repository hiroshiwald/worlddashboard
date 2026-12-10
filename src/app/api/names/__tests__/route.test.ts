import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

const loadNames = vi.fn();
const searchNames = vi.fn();
vi.mock("@/lib/server/db", () => ({ getSql: () => "sql" }));
vi.mock("@/lib/server/name-lists", () => ({ loadNames, searchNames }));

const { GET } = await import("../route");

function get(query = ""): NextRequest {
  return new NextRequest(`http://localhost/api/names${query}`);
}

describe("GET /api/names", () => {
  const originalDbUrl = process.env.DATABASE_URL;
  beforeEach(() => {
    process.env.DATABASE_URL = "postgres://fake";
    loadNames.mockReset().mockResolvedValue({ review: [], mylist: [], snoozed: [], ignored: [] });
    searchNames.mockReset().mockResolvedValue([]);
  });
  afterEach(() => {
    process.env.DATABASE_URL = originalDbUrl;
  });

  it("returns 503 when DATABASE_URL is unset", async () => {
    delete process.env.DATABASE_URL;
    expect((await GET(get())).status).toBe(503);
  });

  it("returns the four lists", async () => {
    const res = await GET(get());
    expect(await res.json()).toEqual({ review: [], mylist: [], snoozed: [], ignored: [] });
    expect(loadNames).toHaveBeenCalledWith("sql", expect.any(Date));
    expect(searchNames).not.toHaveBeenCalled();
  });

  it("returns matches for q", async () => {
    searchNames.mockResolvedValue([{ name: "AOC" }]);
    const res = await GET(get("?q=Ocasio"));
    expect(await res.json()).toEqual({ matches: [{ name: "AOC" }] });
    expect(searchNames).toHaveBeenCalledWith("sql", "Ocasio", expect.any(Date));
  });

  it.each([["?q="], ["?q=%20-%20"], [`?q=${"a".repeat(201)}`]])("returns 400 for %s", async (query) => {
    expect((await GET(get(query))).status).toBe(400);
    expect(searchNames).not.toHaveBeenCalled();
  });
});
