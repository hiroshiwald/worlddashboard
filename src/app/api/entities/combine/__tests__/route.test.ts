import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

const combineEntities = vi.fn();
vi.mock("@/lib/server/db", () => ({ getSql: () => "sql" }));
vi.mock("@/lib/server/names", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/server/names")>()),
  combineEntities,
}));

const { POST } = await import("../route");

function post(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/entities/combine", { method: "POST", body: JSON.stringify(body) });
}

describe("POST /api/entities/combine", () => {
  const originalDbUrl = process.env.DATABASE_URL;
  beforeEach(() => {
    process.env.DATABASE_URL = "postgres://fake";
    combineEntities.mockReset();
  });
  afterEach(() => {
    process.env.DATABASE_URL = originalDbUrl;
  });

  it("returns 503 when DATABASE_URL is unset", async () => {
    delete process.env.DATABASE_URL;
    expect((await POST(post({ mainId: 1, memberIds: [2] }))).status).toBe(503);
  });

  it("returns 400 for bad JSON", async () => {
    const req = new NextRequest("http://localhost/api/entities/combine", { method: "POST", body: "{" });
    expect((await POST(req)).status).toBe(400);
  });

  it.each([
    [null],
    [{ memberIds: [2] }],
    [{ mainId: "1", memberIds: [2] }],
    [{ mainId: 0, memberIds: [2] }],
    [{ mainId: 1.5, memberIds: [2] }],
    [{ mainId: 1, memberIds: [] }],
    [{ mainId: 1, memberIds: "2" }],
    [{ mainId: 1, memberIds: [2, 2] }],
    [{ mainId: 1, memberIds: [1, 2] }],
    [{ mainId: 1, memberIds: [-2] }],
    [{ mainId: 1, memberIds: Array.from({ length: 51 }, (_, i) => i + 2) }],
  ])("returns 400 for %j", async (body) => {
    expect((await POST(post(body))).status).toBe(400);
    expect(combineEntities).not.toHaveBeenCalled();
  });

  it("combines and returns ok", async () => {
    const previousDates = { snoozeAt: "2026-12-01T00:00:00.000Z", returnedAt: null };
    combineEntities.mockResolvedValue({ ok: true, previousLevel: null, level: "watch", previousDates });
    const res = await POST(post({ mainId: 1, memberIds: [2, 3] }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, previousLevel: null, level: "watch", previousDates });
    expect(combineEntities).toHaveBeenCalledWith("sql", 1, [2, 3], expect.any(Date));
  });

  it.each([
    [404, "No entity with id 9."],
    [409, "Separate the names of AOC first."],
  ])("returns %i with the error", async (status, error) => {
    combineEntities.mockResolvedValue({ ok: false, status, error });
    const res = await POST(post({ mainId: 1, memberIds: [9] }));
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ error });
  });
});
