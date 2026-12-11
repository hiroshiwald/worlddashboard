// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook } from "@testing-library/react";
import { clickedLink, useReadTracking } from "../useReadTracking";
import { parseFeedStatus } from "../useFeedStatus";

function mount(html: string): HTMLElement {
  document.body.innerHTML = html;
  return document.body;
}

// jsdom's Blob has no text().
function blobText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("clickedLink", () => {
  it("finds the absolute link of the anchor around the click target", () => {
    mount('<a href="https://a.example/story"><span id="t">Title</span></a>');
    expect(clickedLink(document.getElementById("t"))).toBe("https://a.example/story");
  });
  it("ignores relative links, buttons and non-elements", () => {
    mount('<a id="rel" href="/api/x">x</a><button id="b">b</button>');
    expect(clickedLink(document.getElementById("rel"))).toBeNull();
    expect(clickedLink(document.getElementById("b"))).toBeNull();
    expect(clickedLink(null)).toBeNull();
  });
});

describe("useReadTracking", () => {
  it("sends a beacon for a click and a middle click, and none for a right click", async () => {
    const sendBeacon = vi.fn(() => true);
    vi.stubGlobal("navigator", { sendBeacon });
    mount('<a id="a" href="https://a.example/story">Story</a>');
    const { unmount } = renderHook(() => useReadTracking());
    const anchor = document.getElementById("a")!;
    anchor.addEventListener("click", (e) => e.preventDefault());
    anchor.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
    anchor.dispatchEvent(new MouseEvent("auxclick", { bubbles: true, button: 1 }));
    anchor.dispatchEvent(new MouseEvent("auxclick", { bubbles: true, button: 2 }));
    expect(sendBeacon).toHaveBeenCalledTimes(2);
    const [url, body] = sendBeacon.mock.calls[0] as unknown as [string, Blob];
    expect(url).toBe("/api/read");
    expect(JSON.parse(await blobText(body))).toEqual({ link: "https://a.example/story" });
    unmount();
    anchor.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
    expect(sendBeacon).toHaveBeenCalledTimes(2);
  });
});

describe("parseFeedStatus", () => {
  const feed = { name: "A", state: "ok", in7d: 1, in30d: 2, read30d: 0, days: [] };
  it("accepts a well-formed answer", () => {
    const report = { now: "2026-12-11T00:00:00Z", lastRunAt: null, feeds: [feed] };
    expect(parseFeedStatus(report)).toBe(report);
  });
  it("throws on a wrong shape", () => {
    for (const bad of [null, {}, { now: "x", feeds: {} }, { now: "x", feeds: [{ ...feed, state: "great" }] }, { now: "x", feeds: [{ ...feed, in7d: "1" }] }]) {
      expect(() => parseFeedStatus(bad)).toThrow("Unexpected feed status answer");
    }
  });
});
