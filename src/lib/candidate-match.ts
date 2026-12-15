// Read-time link between tracked entity names and article text. A name
// matches only when it appears in the title or summary as a whole word, so
// the claim is visible in the text itself.

export interface CandidateName {
  nameNorm: string;
  displayName: string;
}

const MIN_NAME_LENGTH = 3;
const MIN_SINGLE_WORD_LENGTH = 4;
// Feed titles often end in " - Publisher". The publisher is not news content.
const PUBLISHER_SUFFIX = /\s[-–—|]\s[^-–—|]+$/u;

export function foldText(text: string): string {
  return text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function wholeWordPattern(name: string): RegExp {
  return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(name)}(?![\\p{L}\\p{N}])`, "u");
}

function stripAccents(text: string): string {
  return text.normalize("NFKD").replace(/\p{M}/gu, "");
}

function isSingleWord(name: string): boolean {
  return !/\s/u.test(name.trim());
}

/** Rejects names that are junk in the candidate table: no capital letter
 * ("administration"), led by punctuation ("- BBC"), or HTML codes left in
 * ("OutKick&nbsp;Fox News"). */
export function isCleanName(name: string): boolean {
  const trimmed = name.trim();
  if (!/^[\p{L}\p{N}]/u.test(trimmed)) return false;
  if (!/\p{Lu}/u.test(trimmed)) return false;
  return !/&[a-z#0-9]+;/i.test(trimmed);
}

/** isCleanName, and long enough to find in free text without false hits:
 * one short word ("The", "DIE") is dropped. */
export function isMatchableName(name: string): boolean {
  const trimmed = name.trim();
  if (!isCleanName(trimmed)) return false;
  const singleWord = !/\s/u.test(trimmed);
  const minLength = singleWord ? MIN_SINGLE_WORD_LENGTH : MIN_NAME_LENGTH;
  return foldText(trimmed).length >= minLength;
}

export function stripPublisherSuffix(title: string): string {
  return title.replace(PUBLISHER_SUFFIX, "");
}

/** The " - Publisher" text at the end of a title, or null. */
export function publisherSuffix(title: string): string | null {
  const match = PUBLISHER_SUFFIX.exec(title);
  if (match === null) return null;
  return match[0].replace(/^\s[-–—|]\s/u, "").trim();
}

// Two words are one name when they start alike: "Iran"/"Iranian",
// "China"/"Chinese", "Turkey"/"Turkish", "Fed"/"Federal". Words under 3
// letters and "the" do not count.
const STEM_LENGTH = 4;
const MIN_STEM_WORD = 3;
// Initials may skip these: "Federal Bureau of Investigation" is FBI.
const INITIALS_SKIP = new Set(["the", "of", "and", "for"]);

function withoutArticle(name: string): string {
  return foldText(name).trim().replace(/^the\s+/u, "");
}

function nameWords(name: string): string[] {
  return foldText(name)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length >= MIN_STEM_WORD && word !== "the");
}

function sameStem(a: string, b: string): boolean {
  const length = Math.min(STEM_LENGTH, a.length, b.length);
  return a.slice(0, length) === b.slice(0, length);
}

/** Letters and digits only, without a leading "the": "the U.S." -> "us". */
function letters(name: string): string {
  return withoutArticle(name).replace(/[^\p{L}\p{N}]/gu, "");
}

/** First letters of the words, with and without "the", "of", "and", "for":
 * "Federal Bureau of Investigation" gives fboi and fbi, "Department of
 * Justice" gives doj and dj. */
function initialsForms(name: string): string[] {
  const words = withoutArticle(name)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== "");
  const all = words.map((word) => word[0]).join("");
  const kept = words.filter((word) => !INITIALS_SKIP.has(word)).map((word) => word[0]).join("");
  return [all, kept];
}

/** True when an alias carries the canonical name itself: a shared word stem
 * ("Trump", "Iranian"), the same letters ("the US" for "US"), or initials
 * ("the US" for "United States", "General Motors" for "GM"). False for a
 * nickname or another thing's name ("The Answer" for Allen Iverson). */
export function carriesOwnName(alias: string, canonical: string): boolean {
  const canonicalWords = nameWords(canonical);
  if (nameWords(alias).some((word) => canonicalWords.some((other) => sameStem(word, other)))) return true;
  const aliasLetters = letters(alias);
  const canonicalLetters = letters(canonical);
  if (aliasLetters.length < 2 || canonicalLetters.length < 2) return false;
  if (aliasLetters === canonicalLetters) return true;
  if (initialsForms(canonical).includes(aliasLetters)) return true;
  return initialsForms(alias).includes(canonicalLetters);
}

/** The form a name is compared in: one-word names keep their capitals
 * ("EAST" must not match "Middle East"), longer names ignore case. */
export function matchKey(name: string): string {
  const trimmed = name.trim();
  if (isSingleWord(trimmed)) return stripAccents(trimmed);
  return foldText(trimmed);
}

/** Drops a match whose name sits, as whole words, inside a longer matched or
 * excluded name ("Daily News" inside "Hurriyet Daily News"). Letters inside a
 * word do not count: "IRA" stays next to "Iran". */
export function keepLongest<T>(found: { candidate: T; folded: string }[], exclude: Set<string>): T[] {
  const covering = [...found.map((entry) => entry.folded), ...exclude];
  return found
    .filter((entry) => {
      const longer = covering.filter((other) => other.length > entry.folded.length && other.includes(entry.folded));
      if (longer.length === 0) return true;
      const pattern = wholeWordPattern(entry.folded);
      return !longer.some((other) => pattern.test(other));
    })
    .map((entry) => entry.candidate);
}

export interface CandidateMatcher<T extends CandidateName> {
  match(text: string, exclude: Set<string>): T[];
}

/** Builds each name's pattern on first use (compiling ~20k up front is slow),
 * then reuses it, so a page of articles shares them. Names that fail isMatchableName are dropped. */
export function buildCandidateMatcher<T extends CandidateName>(candidates: T[]): CandidateMatcher<T> {
  const compiled: { candidate: T; folded: string; exact: boolean; source: string; pattern: RegExp | null }[] = [];
  for (const candidate of candidates) {
    const name = candidate.displayName.trim();
    const folded = foldText(name);
    const exact = isSingleWord(name);
    if (isMatchableName(name)) {
      compiled.push({ candidate, folded, exact, source: matchKey(name), pattern: null });
    }
  }
  return {
    match(text: string, exclude: Set<string>): T[] {
      const haystack = foldText(text);
      const caseKept = stripAccents(text);
      const found: { candidate: T; folded: string }[] = [];
      for (const entry of compiled) {
        if (exclude.has(entry.folded)) continue;
        if (!haystack.includes(entry.folded)) continue;
        entry.pattern ??= wholeWordPattern(entry.source);
        if (entry.pattern.test(entry.exact ? caseKept : haystack)) found.push(entry);
      }
      return keepLongest(found, exclude);
    },
  };
}
