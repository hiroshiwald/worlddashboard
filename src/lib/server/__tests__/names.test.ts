import { describe, it, expect } from "vitest";
import { levelColumns, isLevel, fold, sameAs, combinedLevel, type SameAsRow } from "../names";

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

describe("fold", () => {
  it("folds accents and case, and turns punctuation into spaces", () => {
    expect(fold("Alpöge, Émilie")).toBe("alpoge emilie");
    expect(fold("China's  -")).toBe("china s");
  });
});

describe("combinedLevel", () => {
  it("takes Priority, else Watch, from any name, else the main's own level", () => {
    expect(combinedLevel(null, ["watch", null])).toBe("watch");
    expect(combinedLevel("watch", ["priority"])).toBe("priority");
    expect(combinedLevel("priority", ["watch"])).toBe("priority");
    expect(combinedLevel("snooze", ["ignore", null])).toBe("snooze");
    expect(combinedLevel(null, ["snooze"])).toBeNull();
    expect(combinedLevel("ignore", ["watch"])).toBe("watch");
  });
});

describe("sameAs", () => {
  function row(name: string, articleIds: number[], extra: Partial<SameAsRow> = {}): SameAsRow {
    return { id: null, nameNorm: name.toLowerCase(), name, articleIds, notAliases: [], ...extra };
  }

  it("suggests United Fidelity Bank for United Fidelity (2 of 3) and Fidelity Bank (3 of 3)", () => {
    const rows = [
      row("United Fidelity", [1, 2, 3]),
      row("Fidelity Bank", [4, 5, 6]),
      row("United Fidelity Bank", [1, 2, 4, 5, 6, 7], { id: 9, nameNorm: null }),
    ];
    const [uf, fb, ufb] = sameAs(rows);
    expect(uf).toEqual({ id: 9, nameNorm: null, name: "United Fidelity Bank", shared: 2, total: 3 });
    expect(fb).toMatchObject({ name: "United Fidelity Bank", shared: 3, total: 3 });
    expect(ufb).toBeNull();
  });

  it("gives none at 1 of 3 shared articles", () => {
    expect(sameAs([row("United Fidelity", [1, 2, 3]), row("United Fidelity Bank", [1, 8, 9])])[0]).toBeNull();
  });

  it("needs every word of a in b, and different names", () => {
    expect(sameAs([row("United Bank", [1, 2]), row("United Fidelity", [1, 2])])[0]).toBeNull();
    expect(sameAs([row("Fidelity", [1, 2]), row("FIDELITY", [1, 2])])[0]).toBeNull();
  });

  it("gives none after a No from either side", () => {
    const a = row("United Fidelity", [1, 2]);
    const b = row("United Fidelity Bank", [1, 2]);
    expect(sameAs([{ ...a, notAliases: ["United Fidelity Bank"] }, b])[0]).toBeNull();
    expect(sameAs([a, { ...b, notAliases: ["united fidelity"] }])[0]).toBeNull();
  });

  it("prefers the most shared articles, then the longer name", () => {
    const rows = [
      row("Fidelity", [1, 2, 3, 4]),
      row("Fidelity Bank", [1, 2, 3]),
      row("Fidelity Holdings", [1, 2, 3, 4]),
      row("Fidelity Bank Group", [1, 2, 3]),
    ];
    expect(sameAs(rows)[0]!.name).toBe("Fidelity Holdings");
    expect(sameAs(rows.slice(0, 2).concat(rows[3]))[0]!.name).toBe("Fidelity Bank Group");
  });
});
