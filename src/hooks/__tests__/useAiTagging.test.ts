import { describe, it, expect } from "vitest";
import { parseAiTagging, taggingLine } from "../useAiTagging";

describe("parseAiTagging", () => {
  it("accepts a started status and a not-started status", () => {
    expect(parseAiTagging({ startedAt: "2026-12-14T10:00:00.000Z", untagged: 3 })).toEqual({ startedAt: "2026-12-14T10:00:00.000Z", untagged: 3 });
    expect(parseAiTagging({ startedAt: null, untagged: 0 })).toEqual({ startedAt: null, untagged: 0 });
  });

  it("throws on a wrong shape", () => {
    expect(() => parseAiTagging(null)).toThrow();
    expect(() => parseAiTagging({ startedAt: "soon", untagged: 0 })).toThrow();
    expect(() => parseAiTagging({ startedAt: null, untagged: "3" })).toThrow();
  });
});

describe("taggingLine", () => {
  it("says tagging has not run yet", () => {
    expect(taggingLine({ startedAt: null, untagged: 40 })).toBe("AI tagging has not run yet. It starts with the next ingest run.");
  });

  it("says when tagging started", () => {
    expect(taggingLine({ startedAt: "2026-12-14T23:30:00.000Z", untagged: 0 })).toBe("AI tagging started on Dec 14, 2026.");
  });

  it("says tagging is still running and how many articles are left", () => {
    expect(taggingLine({ startedAt: "2026-12-14T10:00:00.000Z", untagged: 12500 }))
      .toBe("AI tagging started on Dec 14, 2026 and is still running: 12,500 articles left to check.");
  });
});
