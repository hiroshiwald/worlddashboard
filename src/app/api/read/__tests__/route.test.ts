import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

const markRead = vi.fn();

vi.mock("@/lib/server/db", () => ({ getSql: () => ({}) }));
vi.mock("@/lib/server/feed-status", async (load) => ({
  ...(await load<typeof import("@/lib/server/feed-status")>()),
  markRead: (...a: unknown[]) => markRead(...a),
}));

const { POST } = await import("../route");

function post(body: string): NextRequest {
  return new NextRequest("http://localhost/api/read", { method: "POST", body });
}

describe("POST /api/read", () => {
  beforeEach(() => {
    process.env.DATABASE_URL = "postgres://fake";
    markRead.mockReset();
  });
  afterEach(() => {
    delete process.env.DATABASE_URL;
  });

  it("marks the link and answers the count", async () => {
    markRead.mockResolvedValue(1);
    const res = await POST(post(JSON.stringify({ link: "https://a.example/1" })));
    expect(await res.json()).toEqual({ marked: 1 });
    expect(markRead.mock.calls[0][1]).toBe("https://a.example/1");
  });

  it("refuses bad JSON and a bad link without a write", async () => {
    expect((await POST(post("{"))).status).toBe(400);
    expect((await POST(post(JSON.stringify({ link: "javascript:x" })))).status).toBe(400);
    expect(markRead).not.toHaveBeenCalled();
  });

  it("answers 503 without a database", async () => {
    delete process.env.DATABASE_URL;
    expect((await POST(post(JSON.stringify({ link: "https://a.example/1" })))).status).toBe(503);
  });
});
