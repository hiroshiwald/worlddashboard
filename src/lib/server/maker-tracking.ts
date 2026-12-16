import type { Sql } from "./db";
import { escapeRegExp, normalizeName, type Candidate } from "./extract-v2";
import type { ExtractedRelation } from "./llm-extract";
import { foldText } from "../candidate-match";
import { levelColumns } from "./names";
import { decideCandidate, loadCandidate } from "./candidate-actions";
import { articleActor } from "../source-actor";

// A new product or technology whose maker the owner tracks is the maker's
// news: ingest tracks it, and tracked_via names the maker ("Tracking, via
// OpenAI"). Ingest never changes a level the owner set, and tracks a product
// once only: tracked_via stays after the owner stops tracking it.

const MADE_TYPES = new Set(["product", "technology"]);
// A post's actor makes only the products its title names: a technology in a
// lab's title is often a general method ("Mixture of experts").
const ACTOR_TYPES = new Set(["product"]);

export interface MakerLink {
  productNorm: string;
  makerNorm: string;
}

export interface MakerArticle {
  id: number;
  title: string;
  sourceName: string;
  link: string;
}

export interface NewEntity {
  id: number;
  canonicalName: string;
}

function inTitle(name: string, title: string): boolean {
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(foldText(name))}(?![\\p{L}\\p{N}])`, "u");
  return pattern.test(foldText(title));
}

/** Pure. Each LLM product or technology of one article with its maker: the
 * LLM's made_by target, or else, for a name in the title of a first-party
 * post, the post's actor. A name only the post's opening text holds gets no
 * actor: a lab's post can name a rival's model. */
export function findMakerLinks(title: string, candidates: Candidate[], relations: ExtractedRelation[], actor: string | null): MakerLink[] {
  const madeBy = new Map<string, string>();
  for (const r of relations) {
    if (r.relation === "made_by") madeBy.set(normalizeName(r.source), normalizeName(r.target));
  }
  const links: MakerLink[] = [];
  for (const c of candidates) {
    if (c.layer !== "llm" || !MADE_TYPES.has(c.typeHint)) continue;
    let makerNorm = madeBy.get(c.norm) ?? "";
    if (makerNorm === "" && actor !== null && ACTOR_TYPES.has(c.typeHint) && inTitle(c.display, title)) makerNorm = normalizeName(actor);
    if (makerNorm === "" || makerNorm === c.norm) continue;
    links.push({ productNorm: c.norm, makerNorm });
  }
  return links;
}

/** Pure. Maker links of every article this run wrote relations for. */
export function collectMakerLinks(
  articles: MakerArticle[], candidatesByArticle: Map<number, Candidate[] | null>, relationsByArticle: Map<number, ExtractedRelation[]>,
): MakerLink[] {
  const links: MakerLink[] = [];
  for (const a of articles) {
    const candidates = candidatesByArticle.get(a.id) ?? [];
    const relations = relationsByArticle.get(a.id) ?? [];
    links.push(...findMakerLinks(a.title, candidates, relations, articleActor(a.sourceName, a.link)));
  }
  return links;
}

async function followedMakers(sql: Sql, ids: number[]): Promise<Set<number>> {
  const rows = await sql`SELECT id FROM entities WHERE id = ANY(${ids}::bigint[]) AND followed AND merged_into IS NULL`;
  return new Set(rows.map((row) => Number(row.id)));
}

async function entityNamed(sql: Sql, canonicalName: string): Promise<number | null> {
  const rows = await sql`SELECT id FROM entities WHERE canonical_name = ${canonicalName}`;
  if (rows.length === 0) return null;
  return Number(rows[0].id);
}

/** The product's entity: a known one, or one made from its candidate with no
 * level, as the owner's Track would (without the Wikidata call). An entity
 * that already has the candidate's name is used as it is: decideCandidate
 * would clear its level. */
async function productEntity(sql: Sql, norm: string, index: Map<string, number>, now: Date): Promise<{ id: number; created: NewEntity | null } | null> {
  const known = index.get(norm);
  if (known !== undefined) return { id: known, created: null };
  const candidate = await loadCandidate(sql, norm);
  if (candidate === null || !MADE_TYPES.has(candidate.typeHint)) return null;
  const named = await entityNamed(sql, candidate.displayName);
  if (named !== null) return { id: named, created: null };
  const id = await decideCandidate(sql, candidate, null, now, false);
  if (id === null) return null;
  return { id, created: { id, canonicalName: candidate.displayName } };
}

/** Sets watch and tracked_via on a product nobody set a level on, now or
 * before (a snooze that ended leaves snooze_at). Returns 1 when it did. */
async function trackVia(sql: Sql, productId: number, makerId: number): Promise<number> {
  const cols = levelColumns("watch", null);
  const rows = await sql`
    UPDATE entities SET attention = 'watch', status = ${cols.status}, followed = ${cols.followed}, tracked_via = ${makerId}
    WHERE id = ${productId} AND type IN ('product', 'technology')
      AND attention IS NULL AND snooze_at IS NULL AND tracked_via IS NULL AND merged_into IS NULL
    RETURNING id`;
  return rows.length;
}

/** index maps a name to its entity id (registry plus this run's new
 * entities). Returns how many products it tracked, and the entities it made
 * from candidates, so this run's relations can resolve to them. */
export async function trackMadeProducts(
  sql: Sql, links: MakerLink[], index: Map<string, number>, now: Date,
): Promise<{ tracked: number; created: NewEntity[] }> {
  const makerIds = Array.from(new Set(links.map((l) => index.get(l.makerNorm)).filter((id): id is number => id !== undefined)));
  if (makerIds.length === 0) return { tracked: 0, created: [] };
  const followed = await followedMakers(sql, makerIds);
  const done = new Set<string>();
  const result = { tracked: 0, created: [] as NewEntity[] };
  for (const link of links) {
    const makerId = index.get(link.makerNorm);
    if (makerId === undefined || !followed.has(makerId) || done.has(link.productNorm)) continue;
    done.add(link.productNorm);
    const product = await productEntity(sql, link.productNorm, index, now);
    if (product === null || product.id === makerId) continue;
    if (product.created !== null) result.created.push(product.created);
    result.tracked += await trackVia(sql, product.id, makerId);
  }
  return result;
}
