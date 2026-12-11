"use client";

import { useEffect } from "react";

/** Pure. The absolute http(s) link of the anchor that a click hit, or null.
 * Any such link is sent: the server marks only the links of stored articles. */
export function clickedLink(target: EventTarget | null): string | null {
  if (!(target instanceof Element)) return null;
  const anchor = target.closest("a[href]");
  if (anchor === null) return null;
  const href = anchor.getAttribute("href");
  if (href === null || !/^https?:\/\//i.test(href)) return null;
  return href;
}

function report(event: MouseEvent): void {
  if (event.type === "auxclick" && event.button !== 1) return; // only a middle click opens a tab
  const link = clickedLink(event.target);
  if (link === null) return;
  const body = new Blob([JSON.stringify({ link })], { type: "application/json" });
  if (!navigator.sendBeacon("/api/read", body)) {
    console.warn("read tracking: the browser did not queue the beacon", link);
  }
}

/** Marks an article read when a visitor opens its link anywhere on the page. */
export function useReadTracking(): void {
  useEffect(() => {
    document.addEventListener("click", report, true);
    document.addEventListener("auxclick", report, true);
    return () => {
      document.removeEventListener("click", report, true);
      document.removeEventListener("auxclick", report, true);
    };
  }, []);
}
