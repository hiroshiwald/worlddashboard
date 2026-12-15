# Entities screen build spec

## 1. Terms

1. Level: `priority`, `watch`, `snooze`, `ignore` or null, in `entities.attention`.
2. Merged entity: an entity whose `merged_into` holds its main entity's id.
3. fold(text): `foldText` (src/lib/candidate-match.ts line 15), with punctuation changed to spaces.
4. Mention: a link in `candidate_articles` or `article_entities` to an article of the last 30 days (`published_at`, else `first_seen_at`).
5. Lists: My list holds `priority` and `watch`. Snoozed holds `snooze`. Ignored holds `ignore`. To review holds what section 3.5 admits.
6. Main-name order: first a name equal to its own `wiki_title` after `normalizeName` (src/lib/soft-merge.ts line 18), then more mentions, then the longer name, then A to Z.

## 2. Schema

Put all schema changes and data fixes in `migrations/013_entity_decisions.sql`.

### 2.1 Entities

1. Add `attention` (one of the four levels), `snooze_at`, `returned_at`, `merged_into` (a reference to `entities`) and `not_aliases` (an empty text array) to `entities`.
2. Set `watch` where `followed` is true. Then set `ignore` where `status` is `dismissed`.
3. Create `merged_links (entity_id, article_id, added)`, keyed on both ids, with cascade deletes.
4. Create `src/lib/server/names.ts` with the pure function `levelColumns(attention, mergedInto)`. It gives `status` `dismissed` for `ignore` or a merged entity, else `tracked`. It gives `followed` true for an unmerged `priority` or `watch`.
5. Write `status` and `followed` only through `levelColumns`. Other tabs and the fame check (src/lib/server/fame-sweep.ts line 67) then skip merged entities.
6. Snooze sets `snooze_at` to now and `returned_at` to null.

Test: each level, merged and not merged.

### 2.2 Event type

Add `event` to `entities_type_check` (migrations/005_ontology_and_relations.sql line 8) and to the type lists in extract-v2.ts line 5, candidate-actions.ts line 12, src/app/api/entities/[id]/route.ts line 183, llm-extract.ts lines 34 and 470, and src/components/entities/types.ts line 77.

Test: the LLM parser and the PATCH accept `event`.

### 2.3 Candidates

1. Add `wiki_title`, `fame` (default `unknown`), `fame_checked_at` and `wiki_pageviews_monthly` to `entity_candidates`. Fill `wiki_title` from the LLM `wiki` field in `classifyCandidate`, `rollupCandidate` and `upsertCandidates` (src/lib/server/entity-ingest.ts lines 268, 1218 and 1249).
2. After `runFameSweep` (src/lib/server/run-ingest.ts line 58), check up to 40 unknown candidates that pass rules 1, 2, 4 and 5 of section 3.5, as `checkAndWriteEntityFame` does (fame-sweep.ts line 200). Look up `wiki_title`, else `display_name`. Store the verdict, title and page views. Retry a failure after 6 hours.
3. Create `candidate_articles (name_norm, article_id)` with cascade deletes. Make `CandidateSighting.articleId` required (entity-ingest.ts line 242). Insert one link for each sighting in `persistCandidates` (line 1291). Do not backfill.

Test: sightings from 12 outlets give 12 links.

### 2.4 Data fixes

1. Move all aliases of "Fed", "EU" and "Iran-" to `not_aliases`, and clear their `wiki_title`.
2. Move "Gaza", "West Bank" and "Hamas" from "Palestine", and "Brussels" from "Belgium", to `not_aliases`.

## 3. Server rules

### 3.1 Decision on a candidate

Replace `acceptCandidate` and `dismissCandidate` (candidate-actions.ts lines 84 and 110) with `decideCandidate(sql, candidate, attention)`:
1. Insert the entity with `display_name`, `type_hint`, the seen times and the level.
2. When the name exists, set the level on that entity.
3. Copy the `candidate_articles` links to `article_entities`. Delete the candidate.
4. Run `inlineFameCheck` (line 102) on a new entity, except on Ignore.
5. Return the entity id.

Test: Ignore on a new name and on an entity name gives `ignore` and `followed` false. Watch copies 12 links.

### 3.2 Combine

`combineEntities(sql, mainId, memberIds)` in `names.ts`:
1. Return 409 when an id is merged or a member is a main ("Separate the names of <member> first.").
2. Record each member link in `merged_links`, with `added` when the main lacks that article.
3. Add the `added` links to the main. Delete the member links.
4. Set `merged_into` last, so that a retry works.

The main keeps its name and type. Its level is `priority` when any name has it, else `watch` when any has it, else its own. Members keep their levels, hourly counts, edges and relations. `loadMergeMembers` (src/lib/server/entity-facts.ts line 173) adds merged entities to the members of their main.

Test: a main with 4 links and members with 3 links each (3 and 2 shared) ends with 5. A main with no level and a `watch` member ends `watch`, and its growth counts the member's hourly counts.

### 3.3 Separate and No

`separateEntities(sql, id, fromId, undo)` in `names.ts`:
1. When `id` is merged into `fromId`, restore the `merged_links` links of `id`. Remove from `fromId` each `added` link that no other member recorded. Delete its `merged_links` rows. Clear `merged_into`.
2. Add each canonical name to the `not_aliases` of the other entity, and remove it from the other's `aliases`.

Step 2 alone is No. With `undo`, run step 1 alone when `id` is merged into `fromId`. Otherwise remove each name from the other's `not_aliases`.

Test: Separate of United Fidelity restores its 3 links and the main's 4. No changes only `aliases` and `not_aliases`. Undo of a combine or a No restores `not_aliases`.

### 3.4 Locks

1. In `buildRegistryIndex` (entity-ingest.ts), give each name to its first claim: a merged entity's canonical name, mapped to the main; then each unmerged entity's canonical name; then the name-like aliases of unmerged entities, in id order. Do not use a merged entity's aliases. Select `merged_into` in `loadEntityRegistry`. The Newsfeed matcher (`buildTrackedMatcher` in feed.ts) uses the same order.
2. `mergeAliases` (fame-sweep.ts line 96) and `appendWikiAliases` (entity-ingest.ts line 817) skip names in `not_aliases`.
3. `canJoin` (soft-merge.ts line 102) returns false when one entity's `not_aliases` holds the other's name. Add `notAliases` to `MergeEntity` (line 1) and to its loaders in feed.ts, graph.ts, entity-facts.ts and merge-suggestions.ts.
4. Add no type lock column: only the PATCH (src/app/api/entities/[id]/route.ts line 238) writes `entities.type` after the insert.

Test: a merged name maps to the main over a lower-id alias and over another entity's name of the same key. A merged entity's aliases map to no entity. `mergeAliases` skips `not_aliases`. Ingest keeps an existing type. Two entities that share a `wiki_title` form no group after a No.

### 3.5 To review

The pure function `isReviewable` in `names.ts` admits a candidate, or an unmerged entity with no level, when all rules pass:
1. The name is not a fragment: one word of 2 characters or fewer, a Roman numeral, "the", "a" or "an" as first or last word, "why", "what", "how", "who", "when", "where" or "which" first, a hyphen, dash, colon or comma at either end, or "&", "(", "'s" or "s'" at the end.
2. A candidate's fold(name) is not fold() of an entity's canonical name. Do not compare aliases.
3. Its fame is `not_famous`.
4. It was first seen in the last 30 days.
5. It has 3 or more outlets.

An unmerged entity with no level and with `returned_at` set skips these rules.

Test: each rule. "China -", "Why Trump", "VI" and "China's" are fragments. "Hong Kong" and "CDU" are not.

### 3.6 Same-as suggestion

The pure function `sameAs(rows)` suggests `b` for `a`, both in To review or My list, when:
1. The names differ, and each word of fold(a) is in fold(b).
2. Half or more of the articles of `a` are articles of `b`.
3. Neither name is in the other's `not_aliases`.

Pick the `b` with the most shared articles, then the longer name. Never combine on a suggestion alone.

Test: United Fidelity (2 of 3) and Fidelity Bank (3 of 3) get United Fidelity Bank. 1 of 3 gives none.

### 3.7 Counts

1. Create `src/lib/server/name-mentions.ts`. Read the mentions of all listed names in two queries.
2. The pure function `mentionStats(mentions, now)` returns `mentions7`, `mentions30`, `outlets30`, `lastMentionAt`, `articleIds`, `headline` and `firstByOutlet` (per outlet: first mention and count).
3. The headline is `title_en`, else `stripPublisherSuffix(title)` (candidate-match.ts line 48), of a mention that contains the name, or a person's last name. Take the earliest such mention on the last-7-days day with the most outlets (the later day on a tie), else the newest such mention, else the newest mention.
4. The pure function `sinceStats(mentions, since)` returns the mentions after `since` and the new outlets, whose first mention is after `since`.

Test: on Dec 9, outlet A on Dec 1 and Dec 9, B on Dec 9 and C on Nov 5 give `mentions7` 2, `mentions30` 3 and `outlets30` 2. Since Dec 5, they give 2 mentions and 1 new outlet.

### 3.8 Snooze

Create `wakeSnoozed(sql, now)` in `names.ts`. Run it in a new stage after "process-entities" (run-ingest.ts line 103). After 7 days, or at 3 new outlets since `snooze_at`, it sets the level to null and `returned_at` to now.

Test: 7 days or 3 new outlets wake the name. An outlet seen before the snooze is not new.

### 3.9 Duplicates

1. Keep computing the groups on each request (src/lib/server/merge-suggestions.ts line 92).
2. Give `buildMergeGroups` (soft-merge.ts line 216) an optional argument `order`, `display` or `main-name`. `display` is the default and keeps `compareCanonical` (line 194) as it is. Only `loadMergeSuggestions` passes `main-name`. The first name of a group is its main.
3. Before the slice at merge-suggestions.ts line 73, order the groups by summed `mentions14d`, largest first.
4. Add `wikiTitle` to `MergeSuggestionGroup` (line 17): the `wiki_title` that 2 or more members share, else null.
5. Keep the display grouping at feed.ts line 393, graph.ts line 112 and entity-facts.ts line 68 until the owner decides. A combined entity joins its main's members there (section 3.2). Make no other change to display grouping.

Test: AOC (21 mentions) and Alexandria Ocasio-Cortez (18), with that `wiki_title`, give Alexandria Ocasio-Cortez.

## 4. API

1. GET /api/names returns `{review, mylist, snoozed, ignored}`. A row has `id` or `nameNorm`, `name`, `attention`, `wikiTitle`, the `mentionStats` fields except `articleIds`, `alsoCalled` (merged `{id, name}`), `snoozeAt`, `sinceSnooze` (`sinceStats` from `snooze_at` for a snoozed or returned name, else null) and `sameAs` (`{id, nameNorm, name, shared, total}` or null). An Ignored row has `id`, `name` and `alsoCalled`.
2. GET /api/names?q=text returns up to 50 `matches` from the lists, then from the names in no list: each unmerged entity, and each candidate that is not an entity. A match is found where fold(text) is part of fold() of the name, a merged name or `wiki_title`. A match has `id`, `nameNorm`, `name`, `alsoCalled`, `place` (a list, `unlisted`, or `well_known` for a famous name in no list), `snoozeAt`, `wikiTitle` and `wikiPageviewsMonthly`. The order is To review, My list, Snoozed, Ignored, `unlisted`, `well_known`, and A to Z in each.
3. POST /api/candidates `{nameNorm, attention}` runs `decideCandidate` and returns `{id}`. Remove its other actions (src/app/api/candidates/route.ts lines 18 and 93). Make useNewsfeed.ts lines 299 and 308 and universe.ts lines 39 and 40 send `watch` and `ignore`.
4. PATCH /api/entities/<id> accepts `attention`, and maps `status` `tracked` to `watch` and `dismissed` to `ignore`. Use `levelColumns` at route.ts line 240.
5. POST /api/entities/combine `{mainId, memberIds}` and POST /api/entities/separate `{id, fromId, undo}` run sections 3.2 and 3.3. Add both to `GUARDED_POST` (src/middleware.ts line 6).

Test: each 400, 404 and 409 case, and 401 without the admin cookie. Search finds a name by its `wiki_title`.

## 5. Screen

Build the layout, text, keys and behavior of docs/entities-mockup.html in React, without its data, mock line or local state. This spec wins where they differ. Build nothing else, such as bulk or undo endpoints.

1. Make this screen the Entities tab default. Remove the Review queue view, the tab count (HeaderBar.tsx line 296, useDashboardTable.ts line 57), `useCandidateQueue.ts`, `CandidateTable.tsx`, `CandidateRow.tsx`, GET /api/candidates, and the POST route /api/candidates/bulk with its entry in `GUARDED_POST` (src/middleware.ts line 6).
2. Below the table, link "Tracked" to the existing view. Delete `MergesView.tsx` and the "merges" view (SegmentedControl.tsx line 3).
3. Show the checkboxes, the actions and the Duplicates segment only to an admin (`useIsAdmin`, AdminContext.tsx line 11).
4. Send the requests of a bulk action in sequence.
5. Before a Combine or No on a candidate, set its level to null to get an entity id.
6. Undo sends the opposite request: separate with `undo` for a Combine or a No.
7. A failed request restores the screen and shows `ErrorToast`.
8. Show "Loading names..." and "Could not load names." with Retry.
9. For an admin, load GET /api/entities/merges?limit=200 when the screen opens. Parse its `wikiTitle` (src/hooks/useMergeSuggestions.ts line 8).
10. In Duplicates, Combine sends combine with the main and the other checked names, and a No with the main for each unchecked name. Not the same sends a No for each pair of names.
11. For selected rows, the Combine dialog preselects the main by main-name order, using `mentions30`.
12. An Ignored row or a search match opens a panel with no mention sentence or outlet list.

## 6. One-off alias review

1. After migration 013, list the aliases that equal the canonical name of an entity of another type after `normalizeName` (extract-v2.ts line 48). Add "Fed" with "Federal Reserve" and "EU" with "European Union".
2. The owner marks each row Combine, Remove or Keep.
3. Apply each Combine with the API. Put each Remove in `migrations/014_alias_review.sql`.

## 7. Tests before release

1. Fame check: of the 63 Dec 9 candidates with a description, 3 or more outlets and an age under 30 days, 40 of the 50 removed rows must be `famous`, and 11 of the 13 kept rows (docs/entities-spread-baseline.json) `not_famous`.
2. Precision: on 3 days, the owner labels each To review row. Release at 80 percent real, new and not well known. Below that, report each failure class before adding a rule.

## 8. Later

1. Bulk endpoints for levels and combines.
2. Alias sources, to separate Wikidata aliases.
3. Candidate fame checks that follow redirects, such as NYT.
4. Removal of the Tracked view.
5. Removal of `status` and `followed`.
6. A type control on the Entity map and Network tabs.
7. A backfill of `candidate_articles`.
8. Topics with parts. A name can hold other names as its parts. Example: Palestine holds Gaza, West Bank and Hamas. Each part keeps its own level and its own count. The topic shows its parts and their total. This link replaces each built-in alias in `src/lib/entity-dictionaries.ts` that names a part of a country or a region: a city, a place or a group. It also replaces an alias that names the seat of an organization: Brussels (European Union). Examples: Paris (France), Gaza (Palestine), Taliban (Afghanistan) and Donetsk (Donbas).
