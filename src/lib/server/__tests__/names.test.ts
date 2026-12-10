import { describe, it, expect } from "vitest";
import { levelColumns, isLevel, fold, sameAs, combinedLevel, isFragment, isReviewable, type SameAsRow, type ReviewInput } from "../names";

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

  it("gives none for a name with no articles", () => {
    expect(sameAs([row("United Fidelity", []), row("United Fidelity Bank", [1])])[0]).toBeNull();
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

describe("isFragment", () => {
  it.each([
    "China -", "Why Trump", "VI", "China's", "Workers'", "Xi", "MDC", "The Hague", "Port of the",
    "An", "what next", ": Biden", "Biden,", "Smith &", "Foo (", "Iran –", "Gaza’s",
  ])("%s is a fragment", (name) => {
    expect(isFragment(name)).toBe(true);
  });

  it.each(["Hong Kong", "CDU", "DMV", "Charles III", "Pope Leo XIV", "Theranos", "Whyte Group", "A24 Films"])(
    "%s is not a fragment",
    (name) => {
      expect(isFragment(name)).toBe(false);
    },
  );
});

describe("isReviewable", () => {
  const NOW = new Date("2026-12-10T12:00:00Z");
  const base: ReviewInput = {
    kind: "candidate",
    name: "Kestrel Basin",
    fame: "not_famous",
    firstSeenAt: new Date("2026-12-01T00:00:00Z"),
    outlets: 3,
    returnedAt: null,
  };
  const entityNames = new Set(["china"]);

  it("admits a name that passes every rule", () => {
    expect(isReviewable(base, entityNames, NOW)).toBe(true);
  });

  it("rule 1: refuses a fragment", () => {
    expect(isReviewable({ ...base, name: "China -" }, entityNames, NOW)).toBe(false);
  });

  it("rule 2: refuses a candidate whose folded name is an entity's name, but not an entity", () => {
    expect(isReviewable({ ...base, name: "CHINA" }, entityNames, NOW)).toBe(false);
    expect(isReviewable({ ...base, kind: "entity", name: "China" }, entityNames, NOW)).toBe(true);
  });

  it("rule 3: refuses a famous or unknown name", () => {
    expect(isReviewable({ ...base, fame: "famous" }, entityNames, NOW)).toBe(false);
    expect(isReviewable({ ...base, fame: "unknown" }, entityNames, NOW)).toBe(false);
  });

  it("rule 4: refuses a name first seen more than 30 days ago", () => {
    expect(isReviewable({ ...base, firstSeenAt: new Date("2026-11-10T11:59:59Z") }, entityNames, NOW)).toBe(false);
    expect(isReviewable({ ...base, firstSeenAt: new Date("2026-11-10T12:00:00Z") }, entityNames, NOW)).toBe(true);
  });

  it("rule 5: refuses a name with fewer than 3 outlets", () => {
    expect(isReviewable({ ...base, outlets: 2 }, entityNames, NOW)).toBe(false);
  });

  it("a returned entity skips the rules", () => {
    const returned: ReviewInput = { ...base, kind: "entity", name: "VI", fame: "famous", outlets: 0, returnedAt: NOW };
    expect(isReviewable(returned, entityNames, NOW)).toBe(true);
  });
});
