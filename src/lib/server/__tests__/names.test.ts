import { describe, it, expect } from "vitest";
import { levelColumns, isLevel } from "../names";

describe("levelColumns", () => {
  it("follows an unmerged priority or watch name", () => {
    expect(levelColumns("priority", null)).toEqual({ status: "tracked", followed: true });
    expect(levelColumns("watch", null)).toEqual({ status: "tracked", followed: true });
  });

  it("keeps an unmerged snooze or unset name tracked but not followed", () => {
    expect(levelColumns("snooze", null)).toEqual({ status: "tracked", followed: false });
    expect(levelColumns(null, null)).toEqual({ status: "tracked", followed: false });
  });

  it("dismisses an ignored name", () => {
    expect(levelColumns("ignore", null)).toEqual({ status: "dismissed", followed: false });
  });

  it("dismisses and unfollows every merged name, whatever its level", () => {
    for (const level of ["priority", "watch", "snooze", "ignore", null] as const) {
      expect(levelColumns(level, 7)).toEqual({ status: "dismissed", followed: false });
    }
  });
});

describe("isLevel", () => {
  it("accepts the four levels only", () => {
    expect(["priority", "watch", "snooze", "ignore"].every(isLevel)).toBe(true);
    expect(isLevel("tracked")).toBe(false);
    expect(isLevel(null)).toBe(false);
  });
});
