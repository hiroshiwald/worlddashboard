# Entities screen build spec

## 1. Purpose

The Entities screen stores the owner's decisions on little-known names. A decision applies to later articles, outranks the machine and can be undone.

## 2. Terms

1. Level: `entities.attention`, which is `priority`, `watch`, `snooze`, `ignore` or null.
2. Merged entity: an entity whose `merged_into` holds the id of its main entity.
3. fold(text): `foldText` (src/lib/candidate-match.ts line 15), with punctuation changed to spaces.
4. Mention: a link in `candidate_articles` or `article_entities` to an article whose time (`published_at`, else `first_seen_at`) is in the last 30 days.
5. New outlet since a time: a `source_name` whose first mention is after that time.
6. Lists: My list holds `priority` and `watch`. Snoozed holds `snooze`. Ignored holds `ignore`. To review holds the names that section 4.5 admits.

## 3. Schema

Put all schema changes and data fixes in `migrations/013_entity_decisions.sql`.

### 3.1 Levels

1. Add `attention` (checked against the four levels), `snooze_at`, `returned_at`, `merged_into` (a reference to `entities`) and `not_aliases TEXT[]` to `entities`.
2. Set `watch` where `followed` is true. Then set `ignore` where `status` is `dismissed`.
3. Create `src/lib/server/names.ts` with the pure function `levelColumns(attention, mergedInto)`. It gives `status` `dismissed` for `ignore` or a merged entity, else `tracked`. It gives `followed` true for an unmerged `priority` or `watch`.
4. Write `status` and `followed` only through `levelColumns`. The other tabs and the fame check (src/lib/server/fame-sweep.ts line 67) then skip merged entities.
5. When the level becomes `snooze`, set `snooze_at` to now and `returned_at` to null.

Test: each level, merged and not merged. Snooze sets `snooze_at`.

### 3.2 Combine records

Create `merged_links (entity_id, article_id, added)` with cascade deletes. A row records a link of a merged entity, and whether the combine added it to the main entity.

### 3.3 Event type

Add `event` to `entities_type_check` (migrations/005_ontology_and_relations.sql line 8) and to the type lists in extract-v2.ts line 5, candidate-actions.ts line 12, src/app/api/entities/[id]/route.ts line 183, llm-extract.ts lines 34 and 470, and src/components/entities/types.ts line 77.

Test: the LLM parser and the PATCH accept `event`.

### 3.4 Candidates

1. Add `wiki_title`, `fame` (default `unknown`), `fame_checked_at` and `wiki_pageviews_monthly` to `entity_candidates`.
2. Fill `wiki_title` from the LLM `wiki` field through `classifyCandidate`, `rollupCandidate` and `upsertCandidates` (src/lib/server/entity-ingest.ts lines 268, 1218 and 1249).
3. After `runFameSweep` (src/lib/server/run-ingest.ts line 58), check up to 40 unknown candidates that pass rules 1, 2, 4 and 5 of section 4.5. Look up `wiki_title`, else `display_name`, as `checkAndWriteEntityFame` does (fame-sweep.ts line 200). Retry a failure after 6 hours.
4. Create `candidate_articles (name_norm, article_id)` with cascade deletes. Make `CandidateSighting.articleId` required (entity-ingest.ts line 242). Insert one link for each sighting in `persistCandidates` (line 1291).

Test: sightings from 12 outlets give 12 links.

### 3.5 Data fixes

1. Move all aliases of "Fed", "EU" and "Iran-" to `not_aliases`, and clear their `wiki_title`. The fame check matched them to Russia, the United States and the Iran football team.
2. Move "Gaza" and "West Bank" from "Palestine", and "Brussels" from "Belgium", to `not_aliases`. Ingest now sends "Gaza" to Palestine, the lower id (entity-ingest.ts line 185).
3. Rule 2 of section 4.5 hides the candidates "Ghana" and "Chuck Schumer".

## 4. Server rules

### 4.1 Decision on a candidate

Replace `acceptCandidate` and `dismissCandidate` (candidate-actions.ts lines 84 and 110) with `decideCandidate(sql, candidate, attention)`:
1. Insert the entity with `display_name`, `type_hint`, the seen times and the level.
2. When the name exists, set the level on that entity. This fixes line 74, which set `followed` on every conflict, Ignore included.
3. Copy the `candidate_articles` links to `article_entities`. Delete the candidate.
4. Run `inlineFameCheck` (line 102) on a new entity, except on Ignore.
5. Return the entity id.

Test: Ignore on a new name and on an entity name gives `ignore` and `followed` false. Watch copies 12 links.

### 4.2 Combine

`combineEntities(sql, mainId, memberIds)` in `names.ts`:
1. Return 409 when an id is merged or a member is a main ("Separate the names of <member> first.").
2. Record each member link in `merged_links`. Set `added` when the main lacks that article.
3. Add the `added` links to the main. Delete the member links.
4. Set `merged_into` last, so that a failed request can be sent again.

The main keeps its name, type and level. Members keep their levels, hourly counts, edges and relations.

Test: Fidelity Bank (3 links, all shared) and United Fidelity (3 links, 2 shared) into United Fidelity Bank (4 links) give the main 5 links.

### 4.3 Separate and No

`separateEntities(sql, id, fromId)` in `names.ts`:
1. When `id` is merged into `fromId`, restore the `merged_links` links of `id`. Remove from `fromId` each `added` link that no other member recorded. Delete the rows of `id`. Clear `merged_into`.
2. Add each canonical name to the `not_aliases` of the other entity, and remove it from its `aliases`.

Step 2 alone is No.

Test: Separate of United Fidelity then gives it 3 links and the main 4. No changes only `aliases` and `not_aliases`.

### 4.4 Locks

1. In `buildRegistryIndex` (entity-ingest.ts line 185), index merged entities first, mapped to the main. Select `merged_into` in `loadEntityRegistry` (line 207). A combine thus wins over the lowest-id rule.
2. `mergeAliases` (fame-sweep.ts line 96) and `appendWikiAliases` (entity-ingest.ts line 817) skip the names in `not_aliases`.
3. Add no type lock column. Only the PATCH writes `entities.type` after the insert (entity-ingest.ts line 741, fame-sweep.ts line 129).

Test: "NYT", an alias of entity 1 and the name of entity 3 merged into entity 2, maps to entity 2. `mergeAliases` skips `not_aliases`. Ingest keeps an existing type.

### 4.5 To review

The pure function `isReviewable` in `names.ts` admits a candidate, or an unmerged entity with no level, when all rules pass:
1. The name is not a fragment: one word of 2 characters or fewer; a Roman numeral; "the", "a" or "an" as the first or last word; a question word first; a hyphen, dash, colon or comma at either end; "&" or "(" at the end; or "'s" or "s'" at the end. This rule matched 157 of 999 rows on Dec 10.
2. A candidate's fold(name) is not fold() of an entity's canonical name. This rule matched 47 rows on Dec 10. Do not compare aliases: 366 aliases equal another entity's name.
3. Its fame is `not_famous`.
4. It was first seen in the last 30 days.
5. It has 3 or more outlets.

An entity with no level and with `returned_at` set skips these rules.

Test: each rule. "China -", "Why Trump", "VI" and "China's" are fragments. "Hong Kong" and "CDU" are not.

### 4.6 Same-as suggestion

The pure function `sameAs(rows)` suggests `b` for `a`, both in To review or My list, when:
1. The names differ, and each word of fold(a) is in fold(b).
2. Half or more of the articles of `a` are articles of `b`.
3. Neither name is in the other's `not_aliases`.

Pick the `b` with the most shared articles, then the longer name. Never combine without the owner: machine matches put Russia under "Fed".

Test: United Fidelity (2 of 3) and Fidelity Bank (3 of 3) get United Fidelity Bank. 1 of 3 gives none.

### 4.7 Counts

1. Create `src/lib/server/name-mentions.ts`. Read the mentions in one query for entities and one for candidates. Do not use the capped `source_names` (entity-ingest.ts line 1235).
2. The pure function `mentionStats(mentions, now)` returns `mentions7`, `mentions30`, `outlets30`, `lastMentionAt`, `articleIds`, `headline` and `firstByOutlet` (the first mention of each outlet, with its count).
3. The headline is `title_en`, else `stripPublisherSuffix(title)` (candidate-match.ts line 48), of a mention that names the name after `foldText`. Take the earliest such mention of the last-7-days day with the most outlets, else the newest.
4. The pure function `sinceStats(mentions, since)` returns the mentions and new outlets after `since`.

Test: on Dec 9, outlet A on Dec 1 and Dec 9, B on Dec 9 and C on Nov 5 give 2, 3 and 2. Since Dec 5, they give 2 mentions and 1 new outlet.

### 4.8 Snooze

Create `wakeSnoozed(sql, now)` in `names.ts`. Run it in a new stage after "process-entities" (run-ingest.ts line 103). After 7 days, or at 3 new outlets since `snooze_at`, it sets the level to null and `returned_at` to now.

Test: 7 days wakes. 3 new outlets wake. An outlet that named the name before the snooze is not new.

## 5. API

1. GET /api/names returns `{review, mylist, snoozed, ignored}`. A row has `id` or `nameNorm`, `name`, `attention`, the `mentionStats` fields except `articleIds`, `alsoCalled` (merged `{id, name}`), `snoozeAt`, `returned` (`sinceStats` or null) and `sameAs` (`{id, nameNorm, name, shared, total}` or null). An Ignored row has `id` and `name`.
2. GET /api/names?q=text returns up to 50 `matches` from the lists and the `famous` names whose name, merged name or `wiki_title` contains fold(text) after fold(). A match has `id`, `nameNorm`, `name`, `place`, `snoozeAt`, `wikiTitle` and `wikiPageviewsMonthly`. Text under 2 or over 200 characters gives 400.
3. POST /api/candidates `{nameNorm, attention}` runs `decideCandidate` and returns `{id}`. Remove the `accept`, `merge` and `dismiss` actions (src/app/api/candidates/route.ts lines 18 and 93). Make useNewsfeed.ts lines 299 and 308 and universe.ts lines 39 and 40 send `watch` and `ignore`.
4. PATCH /api/entities/<id> accepts `attention`. It maps `status` `tracked` to `watch` and `dismissed` to `ignore`. Both fields give 400. Use `levelColumns` at route.ts line 240.
5. POST /api/entities/combine `{mainId, memberIds}` (1 to 19 ids) runs `combineEntities`.
6. POST /api/entities/separate `{id, fromId}` runs `separateEntities`.
7. Add both paths to `GUARDED_POST` (src/middleware.ts line 6).

Test: each 400, 404 and 409 case, and 401 without the admin cookie. A search finds a name by its `wiki_title`.

## 6. Screen

Build the layout, text, keys and behavior of docs/entities-mockup.html in React, without its data, mock line or local state. This spec wins where they differ.

1. Make this screen the Entities tab default.
2. Remove the Review queue view, the tab count (HeaderBar.tsx line 296, useDashboardTable.ts line 57), `useCandidateQueue.ts`, `CandidateTable.tsx`, `CandidateRow.tsx`, GET /api/candidates and /api/candidates/bulk.
3. Below the table, link "Tracked" and "Suggested merges" to the existing views.
4. Show the checkboxes and actions only to an admin (`useIsAdmin`, AdminContext.tsx line 11).
5. Send a bulk action as one request for each name, in sequence.
6. Before a Combine or No on a candidate, set its level to null to get an entity id.
7. Undo sends the opposite request. A No has no Undo.
8. A failed request restores the screen and shows `ErrorToast`.
9. Show "Loading names..." while loading. Show "Could not load names." with Retry on an error.
10. Build nothing that this spec and the mockup do not show, such as bulk or undo endpoints.

## 7. One-off alias review

1. After migration 013, list the aliases that equal another entity's canonical name after `normalizeName` (extract-v2.ts line 48). There were 366 on Dec 10. In about a third, the alias owner has the lower id and takes the other entity's name (estimate).
2. Add "Fed" with "Federal Reserve" and "EU" with "European Union".
3. The owner marks each row Combine (such as entities 165 and 611, The New York Times), Remove or Keep.
4. Apply each Combine with the API. Put each Remove in `migrations/014_alias_review.sql`.

## 8. Tests before release

1. Fame check: of the 63 Dec 9 candidates with a description, 3 or more outlets and an age under 30 days, 40 or more of 50 hand-removed rows are `famous`, and 11 or more of 13 kept rows (docs/entities-spread-baseline.json) are `not_famous`.
2. Precision: on 3 days, the owner labels each To review row. Release at 80 percent real, new and not well known. Below that, report each failure class before adding a rule.
3. Inflow: count the daily entries to To review for 7 days. A Dec 10 hand count estimates 3 to 4 a day.

## 9. Known limits

1. `sweepRetention` deletes a quiet candidate after 14 days (src/lib/server/ingest-writer.ts line 126). Its first-seen date then resets.
2. `candidate_articles` starts empty, so To review starts near empty.
3. Separate does not return the links that ingest added during the combine.
4. Generic names such as "Big Tech" pass every rule: 170 of 999 on Dec 10, by hand count.

## 10. Later

1. Bulk endpoints for levels and combines.
2. Alias sources, so that a Wikidata alias can be separated.
3. Candidate fame checks that follow redirects, such as NYT.
4. Removal of the Tracked and Suggested merges views and merge-suggestions.ts.
5. Removal of `status` and `followed` once the other tabs read `attention`.
6. A type control on the Entity map and Network tabs (Reko Diq is stored as person).
7. A list of the 108 entity groups that share a `wiki_title`.
8. A backfill of `candidate_articles` by name search.
9. A permanent `name_outlets` table for first mentions older than 30 days.
10. Link marks for ingest through a merged name, so that Separate returns them.
