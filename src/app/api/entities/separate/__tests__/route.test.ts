import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

const separateEntities = vi.fn();
vi.mock("@/lib/server/db", () => ({ getSql: () => "sql" }));
vi.mock("@/lib/server/names", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/server/names")>()),
  separateEntities,
}));

const { POST } = await import("../route");

function post(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/entities/separate", { method: "POST", body: JSON.stringify(body) });
}

describe("POST /api/entities/separate", () => {
  const originalDbUrl = process.env.DATABASE_URL;
  beforeEach(() => {
    process.env.DATABASE_URL = "postgres://fake";
    separateEntities.mockReset();
  });
  afterEach(() => {
    process.env.DATABASE_URL = originalDbUrl;
  });

  it("returns 503 when DATABASE_URL is unset", async () => {
    delete process.env.DATABASE_URL;
    expect((await POST(post({ id: 1, fromId: 2, undo: false }))).status).toBe(503);
  });

  it("returns 400 for bad JSON", async () => {
    const req = new NextRequest("http://localhost/api/entities/separate", { method: "POST", body: "{" });
    expect((await POST(req)).status).toBe(400);
  });

  it.each([
    [null],
    [{ fromId: 2, undo: false }],
    [{ id: 1, undo: false }],
    [{ id: 1, fromId: 2 }],
    [{ id: 1, fromId: 2, undo: "no" }],
    [{ id: "1", fromId: 2, undo: false }],
    [{ id: 1, fromId: 1, undo: false }],
    [{ id: 1, fromId: 0, undo: false }],
  ])("returns 400 for %j", async (body) => {
    expect((await POST(post(body))).status).toBe(400);
    expect(separateEntities).not.toHaveBeenCalled();
  });

  it("separates and returns ok", async () => {
    separateEntities.mockResolvedValue({ ok: true });
    const res = await POST(post({ id: 2, fromId: 1, undo: true }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(separateEntities).toHaveBeenCalledWith("sql", 2, 1, true);
  });

  it("returns 404 with the error", async () => {
    separateEntities.mockResolvedValue({ ok: false, status: 404, error: "No entity with id 2." });
    const res = await POST(post({ id: 2, fromId: 1, undo: false }));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "No entity with id 2." });
  });
});
