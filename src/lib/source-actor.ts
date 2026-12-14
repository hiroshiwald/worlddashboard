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
