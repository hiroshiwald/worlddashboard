import sourcesData from "./sources-data.json";

// A first-party feed (a company or lab blog) writes about its own work, so its
// publisher is a named actor in every article, even when the title does not
// say it ("Introducing recall-eval" on the Hugging Face Blog). News outlets
// have no actor: their name is not news content.
const ACTOR_BY_SOURCE = new Map<string, string>();
for (const source of sourcesData as Record<string, unknown>[]) {
  if (source.actor === undefined) continue;
  if (typeof source.name !== "string" || typeof source.actor !== "string" || source.actor.trim() === "") {
    throw new Error(`sources-data.json: source ${String(source.id)} has an invalid actor`);
  }
  ACTOR_BY_SOURCE.set(source.name, source.actor.trim());
}

/** The organization a source publishes for, or null for a news outlet. */
export function sourceActor(sourceName: string): string | null {
  return ACTOR_BY_SOURCE.get(sourceName) ?? null;
}

// The Hugging Face Blog also hosts posts by other organizations, at
// /blog/<org>/<slug> (IBM Research, NVIDIA, Amazon). Its own posts are at
// /blog/<slug> or /blog/huggingface/<slug>, and translations at
// /blog/<language>/<slug> (zh).
const GUEST_POST = /^\/blog\/([^/]+)\/[^/]+/;
const LANGUAGE = /^[a-z]{2}(?:-[a-z]{2})?$/;

function isGuestPost(link: string): boolean {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return false;
  }
  if (url.hostname !== "huggingface.co") return false;
  const match = GUEST_POST.exec(url.pathname);
  if (match === null) return false;
  const org = match[1].toLowerCase();
  return org !== "huggingface" && !LANGUAGE.test(org);
}

/** The source's actor for one article: null for a guest post, whose author
 * the LLM reads from the post itself. */
export function articleActor(sourceName: string, link: string): string | null {
  if (isGuestPost(link)) return null;
  return sourceActor(sourceName);
}
