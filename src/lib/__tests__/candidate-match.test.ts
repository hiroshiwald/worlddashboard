import { describe, it, expect } from "vitest";
import { buildCandidateMatcher, carriesOwnName, foldText, matchKey, isCleanName, isMatchableName, publisherSuffix, stripPublisherSuffix } from "../candidate-match";

const c = (displayName: string) => ({ nameNorm: displayName.toLowerCase(), displayName });

describe("buildCandidateMatcher", () => {
  const matcher = buildCandidateMatcher([c("Okonjo"), c("São Tomé"), c("US"), c("Port Said"), c("Ana")]);

  it("matches whole words; multi-word names ignore case and accents", () => {
    expect(matcher.match("Okonjo wins vote in SAO TOME", new Set()).map((x) => x.displayName)).toEqual(["Okonjo", "São Tomé"]);
  });

  it("does not match inside a longer word", () => {
    expect(matcher.match("Banana prices and Okonjoism", new Set())).toEqual([]);
  });

  it("drops names shorter than 3 characters and short single words", () => {
    expect(matcher.match("US and EU talks with Ana", new Set())).toEqual([]);
  });

  it("keeps only the longest of overlapping names", () => {
    const m = buildCandidateMatcher([c("Daily News"), c("Hürriyet Daily News"), c("Hürriyet Daily")]);
    expect(m.match("Report in Hurriyet Daily News today", new Set()).map((x) => x.displayName)).toEqual(["Hürriyet Daily News"]);
    expect(m.match("Report in Hurriyet Daily News today", new Set(["hurriyet daily news"]))).toEqual([]);
  });

  it("keeps a name whose letters sit inside a longer word", () => {
    const m = buildCandidateMatcher([c("Oman"), c("Romania")]);
    expect(m.match("Oman and Romania sign a deal", new Set()).map((x) => x.displayName)).toEqual(["Oman", "Romania"]);
  });

  it("matches multi-word names and skips excluded names", () => {
    expect(matcher.match("Ships wait at Port Said", new Set()).map((x) => x.displayName)).toEqual(["Port Said"]);
    expect(matcher.match("Ships wait at Port Said", new Set(["port said"]))).toEqual([]);
  });

  it("treats regex characters in names as text", () => {
    const m = buildCandidateMatcher([c("C++ Corp")]);
    expect(m.match("C++ Corp files", new Set())).toHaveLength(1);
    expect(m.match("CCC Corp files", new Set())).toEqual([]);
  });
});

describe("foldText", () => {
  it("removes accents and lowercases", () => {
    expect(foldText("Ñandú Élan")).toBe("nandu elan");
  });
});

describe("isCleanName", () => {
  it("keeps short names and rejects junk", () => {
    expect(isCleanName("K3")).toBe(true);
    expect(isCleanName("AfD")).toBe(true);
    expect(isMatchableName("AfD")).toBe(false);
    expect(isCleanName("administration")).toBe(false);
    expect(isCleanName("- BBC")).toBe(false);
    expect(isCleanName("OutKick&nbsp;Fox News")).toBe(false);
  });
});

describe("isMatchableName", () => {
  it("rejects junk names", () => {
    expect(isMatchableName("The")).toBe(false);
    expect(isMatchableName("DIE")).toBe(false);
    expect(isMatchableName("administration")).toBe(false);
    expect(isMatchableName("- BBC")).toBe(false);
    expect(isMatchableName("OutKick&nbsp;&nbsp;Fox News")).toBe(false);
  });

  it("accepts real names", () => {
    expect(isMatchableName("Apec")).toBe(true);
    expect(isMatchableName("Crimean Bridge")).toBe(true);
    expect(isMatchableName("Shenzhen")).toBe(true);
  });
});

describe("stripPublisherSuffix", () => {
  it("removes a trailing publisher", () => {
    expect(stripPublisherSuffix("Ships sink in Black Sea - Hürriyet Daily News")).toBe("Ships sink in Black Sea");
    expect(stripPublisherSuffix("Do the Dems need new leadership? | Vox")).toBe("Do the Dems need new leadership?");
  });

  it("keeps a title without a suffix", () => {
    expect(stripPublisherSuffix("Port-Said reopens")).toBe("Port-Said reopens");
  });
});

describe("one-word names keep their capitals", () => {
  const m = buildCandidateMatcher([c("EAST"), c("Shenzhen"), c("Port Said")]);

  it("does not match an all-caps word inside normal text", () => {
    expect(m.match("Tensions in the Middle East", new Set())).toEqual([]);
  });

  it("matches the same capitals, and multi-word names in any case", () => {
    expect(m.match("Factory opens in Shenzhen", new Set())).toHaveLength(1);
    expect(m.match("SHIPS WAIT AT PORT SAID", new Set())).toHaveLength(1);
  });
});

describe("publisherSuffix", () => {
  it("returns the publisher or null", () => {
    expect(publisherSuffix("Rwanda deportation scheme - eKathimerini.com")).toBe("eKathimerini.com");
    expect(publisherSuffix("No suffix here")).toBeNull();
  });
});

describe("lazy patterns", () => {
  it("a name that never appears does not break matching", () => {
    const m = buildCandidateMatcher([c("Never Seen Anywhere"), c("Port Said")]);
    expect(m.match("Ships wait at Port Said", new Set()).map((x) => x.displayName)).toEqual(["Port Said"]);
  });

  it("gives the same results when one matcher is reused across texts", () => {
    const m = buildCandidateMatcher([c("EAST"), c("Port Said"), c("Okonjo")]);
    const names = (text: string, exclude = new Set<string>()) => m.match(text, exclude).map((x) => x.displayName);
    for (let round = 0; round < 2; round++) {
      expect(names("Ships wait at Port Said")).toEqual(["Port Said"]);
      expect(names("Okonjoism spreads")).toEqual([]);
      expect(names("Tensions in the Middle East")).toEqual([]);
      expect(names("Talks in EAST Berlin")).toEqual(["EAST"]);
      expect(names("Ships wait at Port Said", new Set(["port said"]))).toEqual([]);
    }
  });

  it("builds a matcher from 20,000 distinct names in under 500 ms", () => {
    const names = Array.from({ length: 20000 }, (_, i) => c(`Alpha${i} Beta${i * 7} Gamma`));
    const start = performance.now();
    const m = buildCandidateMatcher(names);
    expect(performance.now() - start).toBeLessThan(500);
    expect(m.match("Report on Alpha5 Beta35 Gamma today", new Set())).toHaveLength(1);
  });
});

describe("carriesOwnName", () => {
  it("accepts a shared word or word stem", () => {
    expect(carriesOwnName("Trump", "Donald Trump")).toBe(true);
    expect(carriesOwnName("Iranian", "Iran")).toBe(true);
    expect(carriesOwnName("Ukrainian", "Ukraine")).toBe(true);
    expect(carriesOwnName("The Fed", "Federal Reserve")).toBe(true);
    expect(carriesOwnName("Chinese", "China")).toBe(true);
    expect(carriesOwnName("Turkish", "Turkey")).toBe(true);
  });

  it("accepts the same letters or initials, with or without 'the'", () => {
    expect(carriesOwnName("the U.S.", "US")).toBe(true);
    expect(carriesOwnName("the US", "United States")).toBe(true);
    expect(carriesOwnName("General Motors", "GM")).toBe(true);
    expect(carriesOwnName("Alexandria Ocasio-Cortez", "AOC")).toBe(true);
    expect(carriesOwnName("Federal Bureau of Investigation", "FBI")).toBe(true);
    expect(carriesOwnName("Department of Justice", "DOJ")).toBe(true);
  });

  it("rejects nicknames and other things' names", () => {
    expect(carriesOwnName("The Answer", "Allen Iverson")).toBe(false);
    expect(carriesOwnName("The Hub", "Boston")).toBe(false);
    expect(carriesOwnName("Gadi", "Sydney")).toBe(false);
    expect(carriesOwnName("Universität Harvard", "Kremlin")).toBe(false);
  });

  it("does not count 'the' or a one-letter name", () => {
    expect(carriesOwnName("The Greatest", "The Atlantic")).toBe(false);
    expect(carriesOwnName("Xbox", "X")).toBe(false);
  });
});

describe("matchKey", () => {
  it("keeps a one-word name's capitals and folds a longer name", () => {
    expect(matchKey(" EAST ")).toBe("EAST");
    expect(matchKey("Türkiye")).toBe("Turkiye");
    expect(matchKey("Gaza Strip")).toBe("gaza strip");
  });
});
