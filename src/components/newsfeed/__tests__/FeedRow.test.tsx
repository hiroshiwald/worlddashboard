// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import FeedRow, { type RowHandlers } from "../FeedRow";
import type { FeedArticle, FeedEntity } from "../feed-logic";

const h: RowHandlers = {
  dark: false, now: new Date("2026-12-16T01:00:00.000Z"), growth: {}, busy: [],
  onSelect: () => {}, onTrack: () => {}, onIgnore: () => {},
};

function article(over: Partial<FeedArticle> = {}): FeedArticle {
  return {
    id: "1", title: "Skydive launches", link: "https://x.test/a", sourceName: "Wire", sourceCategory: "AI",
    firstSeenAt: "2026-12-16T00:58:00.000Z", publishedAt: null, titleEn: null, namesPending: false,
    entities: [], candidates: [], ...over,
  };
}

function tracked(trackedVia: string | null): FeedEntity {
  return { id: "7", name: "Skydive", type: "product", status: "tracked", role: "satellite", firstSeenAt: "2026-12-16T00:58:00.000Z", trackedVia };
}

afterEach(cleanup);

describe("FeedRow", () => {
  it("says it is finding names while extraction is pending", () => {
    render(<FeedRow article={article({ namesPending: true })} h={h} />);
    expect(screen.getByText("Finding names…")).toBeTruthy();
  });

  it("says nothing about names once extraction ran", () => {
    render(<FeedRow article={article()} h={h} />);
    expect(screen.queryByText("Finding names…")).toBeNull();
  });

  it("names the maker that made ingest track a product", () => {
    render(<FeedRow article={article({ entities: [tracked("OpenAI")] })} h={h} />);
    expect(screen.getByText("via OpenAI")).toBeTruthy();
  });

  it("names no maker for a name the owner tracked", () => {
    render(<FeedRow article={article({ entities: [tracked(null)] })} h={h} />);
    expect(screen.getByText("Tracking")).toBeTruthy();
    expect(screen.queryByText(/^via /)).toBeNull();
  });
});
