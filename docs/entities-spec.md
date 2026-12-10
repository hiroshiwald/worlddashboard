# Entities screen build spec

## 1. Purpose

The Entities screen stores the owner's decision on each little-known name: a level, or a combine of spellings into one entity. A decision applies to every later article, outranks the machine and can be undone. The machine hides the names that it can judge alone.

## 2. Terms

1. Level: `entities.attention`, one of `priority`, `watch`, `snooze` and `ignore`, or null.
2. Merged entity: an entity with `merged_into`, the id of its main entity.
3. fold(text): `foldText` (src/lib/candidate-match.ts line 15), with each character that is not a letter, digit or space changed to a space, and spaces collapsed.
4. Mention: an article linked to the name in `candidate_articles` or `article_entities`, with its time (`published_at`, else `first_seen_at`) in the last 30 days.
5. Outlet: a distinct `source_name` of the mentions. A new outlet since a time has its first mention after that time.
6. Lists: My list holds levels `priority` and `watch`. Snoozed holds `snooze`. Ignored holds `ignore`. To review holds the names that section 4.5 admits. A merged entity is in no list.

## 3. Schema

Put all schema changes and data fixes in `migrations/013_entity_decisions.sql`.

### 3.1 Levels

1. Add to `entities`: `attention TEXT` with a check for the four levels, `snooze_at TIMESTAMPTZ`, `returned_at TIMESTAMPTZ`, `merged_into BIGINT REFERENCES entities(id)` and `not_aliases TEXT[] NOT NULL DEFAULT '{}'`.
2. Set `watch` where `followed = true`. Then set `ignore` where `status = 'dismissed'`.
3. Create `src/lib/server/names.ts` with the pure function `levelColumns(attention, mergedInto)`. It gives `status = 'dismissed'` for `ignore` or a merged entity, else `tracked`. It gives `followed = true` for `priority` and `watch` when not merged.
4. Write `status` and `followed` only through `levelColumns`. The other tabs and the fame check (src/lib/server/fame-sweep.ts line 67) then skip merged entities.
5. When a level becomes `snooze`, set `snooze_at` to now and `returned_at` to null.

Test: each level, merged and not merged, gives the stated values.

### 3.2 Combine records

Create `merged_links (entity_id, article_id, added BOOLEAN NOT NULL)`, keyed on the first two columns, with cascade deletes. A row records a link of a merged entity, and whether the combine added it to the main entity.

### 3.3 Event type

Add `event` to `entities_type_check` (migrations/005_ontology_and_relations.sql line 8). Add it to the type lists in src/lib/server/extract-v2.ts line 5, src/lib/server/candidate-actions.ts line 12, src/app/api/entities/[id]/route.ts line 183, src/lib/server/llm-extract.ts lines 34 and 470, and src/components/entities/types.ts line 77.

Test: the LLM parser and the PATCH accept `event`.

### 3.4 Candidate fame and links

1. Add `wiki_title`, `fame` (default `unknown`), `fame_checked_at` and `wiki_pageviews_monthly` to `entity_candidates`.
2. Pass the LLM `wiki` field from `classifyCandidate` through `rollupCandidate` to `upsertCandidates` (src/lib/server/entity-ingest.ts lines 268, 1218 and 1249). Keep the first non-null value.
3. After `runFameSweep` (src/lib/server/run-ingest.ts line 58), within its deadline, check up to 40 unknown candidates that pass rules 1, 2, 4 and 5 of section 4.5. Look up `wiki_title`, else `display_name`, as `checkAndWriteEntityFame` does (fame-sweep.ts line 200). Store the verdict, the title and the page views. Retry a failure after 6 hours.
4. Create `candidate_articles (name_norm, article_id)` with cascade deletes. Make `CandidateSighting.articleId` required (entity-ingest.ts line 242). Insert one link for each sighting in `persistCandidates` (line 1291). Do not backfill.

Test: "Bessent" with `wiki_title` "Scott Bessent" is looked up as "Scott Bessent". Sightings from 12 outlets give 12 links.

### 3.5 Data fixes

1. Move every alias of "Fed", "EU" and "Iran-" to `not_aliases`, and set their `wiki_title` to null. The fame check matched them to Russia, the United States and the Iran football team.
2. Move "Gaza" and "West Bank" from the aliases of "Palestine", and "Brussels" from the aliases of "Belgium", to `not_aliases`. Palestine has the lower id, so ingest sends each "Gaza" mention to Palestine (entity-ingest.ts line 185).
3. Rule 2 of section 4.5 hides the candidates "Ghana" and "Chuck Schumer". `sweepRetention` deletes them after 14 quiet days (src/lib/server/ingest-writer.ts line 126).

## 4. Server rules

### 4.1 Decision on a candidate

Replace `acceptCandidate` and `dismissCandidate` (candidate-actions.ts lines 84 and 110) with `decideCandidate(sql, candidate, attention)`:
1. Insert the entity with `display_name`, `type_hint`, the candidate's seen times and the level.
2. When an entity has that name already, set the level on it as the PATCH does. This fixes line 74, which set `followed = true` on every conflict, Ignore included.
3. Copy the `candidate_articles` links to `article_entities`. Then delete the candidate.
4. For a new entity with a level other than `ignore`, run `inlineFameCheck` (line 102).
5. Return the entity id.

A decided name is an entity, so `sweepRetention` cannot delete it.

Test: Ignore on a new name and on an existing entity name gives `ignore` and `followed = false`. Watch copies 12 links. A null level gives an entity with no level.

### 4.2 Combine

`combineEntities(sql, mainId, memberIds)` in `names.ts`:
1. Return 409 when the main or a member is merged, or when a member is the main of another entity ("Separate the names of <member> first.").
2. Record each link of each member in `merged_links`, with `added` when the main does not have that article.
3. Add the links with `added` to the main. Delete the links of the members.
4. Set `merged_into` on the members last, so that a failed request can be sent again.

The main keeps its name, type and level. Each member keeps its level. Hourly counts, edges and relations stay with the member.

Test: Fidelity Bank (3 links, all shared) and United Fidelity (3 links, 2 shared) into United Fidelity Bank (4 links) give the main 5 links.

### 4.3 Separate and No

`separateEntities(sql, id, fromId)` in `names.ts`:
1. When `id` is merged into `fromId`: restore the `merged_links` links of `id`. Remove from `fromId` each link with `added` that no other entity merged into `fromId` recorded. Delete the `merged_links` rows of `id`. Set `merged_into` to null.
2. Add each canonical name to the `not_aliases` of the other entity, and remove it from the other's `aliases`.

Step 2 alone is the No on a suggestion.

Test: Separate of United Fidelity after the combine above gives it 3 links and the main 4. No changes only `aliases` and `not_aliases`.

### 4.4 Owner decisions outrank the machine

1. In `loadEntityRegistry` (entity-ingest.ts line 207), select `merged_into`. In `buildRegistryIndex` (line 185), index the names of merged entities first, mapped to the main entity. A combine thus wins over the rule that the lowest id gets a name.
2. Add `not_aliases` to the `seen` set of `mergeAliases` (fame-sweep.ts line 96), through `FameCheckEntity` (line 39) and `selectSweepBatch` (line 63).
3. In `appendWikiAliases` (entity-ingest.ts line 817), skip an alias in `not_aliases`.
4. Type lock: only the PATCH changes `entities.type`. `upsertNewEntities` changes only `last_seen_at` on conflict (entity-ingest.ts lines 734 to 744), and the fame check writes no type (fame-sweep.ts lines 127 to 132). Add no lock column.

Test: "NYT" as an alias of entity 1 and as the name of entity 3, merged into entity 2, maps to entity 2. `mergeAliases` does not add a name in `not_aliases`. Ingest with another type hint leaves the type unchanged.

### 4.5 To review

The pure function `isReviewable` in `names.ts` admits a candidate, or an unmerged entity with no level, when all these rules pass:
1. It is not a fragment. A fragment is one word of 2 characters or fewer, or a Roman numeral (I, V, X, L, C). It starts or ends with the word "the", "a" or "an", or starts with "why", "what", "how", "who", "when", "where" or "which". It starts with a hyphen, dash, colon or comma, or ends with one of these, "&" or "(". It ends with "'s" or "s'". On Dec 10, this rule matched 157 of 999 queue rows.
2. For a candidate, fold(name) is not fold() of an entity's canonical name, merged entities included. Do not compare aliases: 366 aliases equal another entity's name. On Dec 10, this rule matched 47 rows.
3. Its fame is `not_famous`.
4. It was first seen in the last 30 days.
5. It has 3 or more outlets.

An entity with no level and with `returned_at` set is in To review without these rules.

Test: each rule. "China -", "The Trump", "Why Trump", "VI" and "China's" are fragments. "Hong Kong" and "CDU" are not.

### 4.6 Same-as suggestion

The pure function `sameAs(rows)` in `names.ts` suggests row `b` for row `a`, both in To review or My list, when all these are true:
1. The names differ, and each word of fold(a) is a word of fold(b).
2. Half or more of the articles of `a` are articles of `b`.
3. Neither name is in the other's `not_aliases`.

Pick the `b` with the most shared articles, then the longer name. Never combine without the owner: machine matches were wrong for "Fed" (Russia) and Taiwan ("Chinese").

Test: United Fidelity (2 of 3) and Fidelity Bank (3 of 3) get United Fidelity Bank. 1 of 3 gives none. A pair in `not_aliases` gives none.

### 4.7 Counts and headline

1. Create `src/lib/server/name-mentions.ts`. Read the mentions of all listed names in one query for entities and one for candidates. Do not use `mention_count` or the capped `source_names` (entity-ingest.ts line 1235).
2. The pure function `mentionStats(mentions, now)` returns `mentions7`, `mentions30`, `outlets30`, `lastMentionAt`, `articleIds` and `firstByOutlet` (the first mention of each outlet, oldest first, with its mention count).
3. The pure function `sinceStats(mentions, since)` returns the mentions and the new outlets since `since`.
4. The headline is `title_en`, else `stripPublisherSuffix(title)` (candidate-match.ts line 48). Use the mentions whose headline contains the full name, or a person's last name, after `foldText`. Take the last-7-days day with the most outlets, the later on a tie, and its earliest such mention. With none, take the newest. With none at all, use all mentions.

Test: on Dec 9, outlet A on Dec 1 and Dec 9, B on Dec 9 and C on Nov 5 give `mentions7` 2, `mentions30` 3 and `outlets30` 2. Since Dec 5, they give 2 mentions and 1 new outlet.

### 4.8 Snooze

1. Create `wakeSnoozed(sql, now)` in `names.ts`. When 7 days have passed since `snooze_at`, or `sinceStats` gives 3 or more new outlets, set the level to null and `returned_at` to now.
2. Run it in a new stage "wake-snoozed" after "process-entities" (run-ingest.ts line 103).

Test: 7 days wakes. 3 new outlets wakes. 2 new outlets and an outlet that named it before the snooze does not wake.

## 5. API

1. GET /api/names returns `{review, mylist, snoozed, ignored}`. A row has `id` (null for a candidate), `nameNorm` (null for an entity), `name`, `attention`, the `mentionStats` fields except `articleIds`, `headline` and `firstByOutlet` (`{title, link, outlet, publishedAt}`), `alsoCalled` (merged entities, `{id, name}`), `snoozeAt`, `returned` (`{mentions, newOutlets}` or null) and `sameAs` (`{id, nameNorm, name, shared, total}` or null). An Ignored row has only `id` and `name`.
2. GET /api/names?q=text returns up to 50 `matches` from the four lists and the names with fame `famous`. fold(text) must be part of fold() of the name, a merged entity's name or `wiki_title`. A match has `id`, `nameNorm`, `name`, `place` (a list or `well_known`), `snoozeAt`, `wikiTitle` and `wikiPageviewsMonthly`. Return 400 when fold(text) has under 2 or over 200 characters.
3. POST /api/candidates `{nameNorm, attention}` runs `decideCandidate` and returns `{id}`. Remove the `accept`, `merge` and `dismiss` actions (src/app/api/candidates/route.ts lines 18 and 93). Make the Newsfeed and Entity map send `watch` and `ignore` (src/hooks/useNewsfeed.ts lines 299 and 308, src/components/entitymap/universe.ts lines 39 and 40).
4. PATCH /api/entities/<id> accepts `attention`. It maps `status` `tracked` to `watch` and `dismissed` to `ignore`. A body with both returns 400. Replace line 240 of the route with `levelColumns`.
5. POST /api/entities/combine `{mainId, memberIds}` (1 to 19 distinct ids) runs `combineEntities`.
6. POST /api/entities/separate `{id, fromId}` runs `separateEntities`.
7. Add both paths to `GUARDED_POST` (src/middleware.ts line 6).

Test: each 400, 404 and 409 case. Each new path returns 401 without the admin cookie.

## 6. Screen

Build the layout, classes, text, keys and behavior of docs/entities-mockup.html in React. Do not copy its data, mock line or local state. This spec wins where they differ.

1. Make this screen the Entities tab default. Remove the Review queue view, the tab label count (src/components/HeaderBar.tsx line 296, src/hooks/useDashboardTable.ts line 57), `useCandidateQueue.ts`, `CandidateTable.tsx`, `CandidateRow.tsx`, GET /api/candidates and /api/candidates/bulk, with their tests.
2. Below the table, link "Tracked" and "Suggested merges" to the existing views, each with a link back.
3. Only an admin sees the checkboxes and actions (`useIsAdmin`, src/components/AdminContext.tsx line 11).
4. A bulk action sends one request for each name, in sequence.
5. Before a Combine or a No on a candidate, send its level as null to get its entity id.
6. Undo sends the opposite request: the previous level, Separate or Combine. A No has no Undo. Undo of a change from Snooze starts a new snooze.
7. A failed request restores the screen and shows `ErrorToast` with the server message.
8. While loading, show "Loading names...". On an error, show "Could not load names." with Retry.

## 7. One-off alias review

1. After migration 013, list each alias that equals another entity's canonical name after `normalizeName` (extract-v2.ts line 48), with both entities. On Dec 10, there were 366. In about a third, the alias owner has the lower id and takes the other entity's own name (estimate).
2. Add "Fed" with "Federal Reserve" and "EU" with "European Union".
3. The owner marks each row Combine (for example "Kiev" and "Kyiv", or entities 165 and 611 for The New York Times), Remove or Keep.
4. Apply each Combine with the API. Put each Remove in `migrations/014_alias_review.sql`. Do not commit the listing script.

## 8. Tests before release

1. Fame check: check the 63 Dec 9 candidates with a description, 3 or more outlets and an age under 30 days. Pass when 40 or more of the 50 hand-removed rows are `famous` and 11 or more of the 13 kept rows (docs/entities-spread-baseline.json) are `not_famous`.
2. Precision: on 3 days, the owner labels each To review row. Release at 80 percent or more real, new and not well known. Below that, report the share of fragments, generic names, well-known names and other spellings before adding a rule.
3. Inflow: count the names that enter To review each day for 7 days. A hand count of the Dec 10 queue estimates 3 to 4 a day.

## 9. Known limits

1. `sweepRetention` deletes a candidate after 14 quiet days and an article after 30 days (ingest-writer.ts lines 126 and 123). A first-seen date then resets, and an old outlet can count as new.
2. `candidate_articles` starts empty, so To review starts near empty.
3. Separate does not return the links that ingest added during the combine.
4. Generic names such as "Big Tech" pass every rule: 170 of 999 on Dec 10, by hand count.
5. A headline without `title_en` shows in its original language. Outlets of one owner count twice.

## 10. Do not build

Build nothing that this spec and the mockup do not show, such as bulk or undo endpoints, a stored hide reason or a type control on this screen.

## 11. Later

1. Bulk endpoints for levels and combines.
2. The source of each alias, so that the panel can separate a Wikidata alias.
3. A candidate fame check that follows Wikipedia redirects, such as NYT to The New York Times.
4. Removal of the Tracked and Suggested merges views and src/lib/server/merge-suggestions.ts.
5. Removal of `status` and `followed` after the other tabs read `attention`.
6. A type control on the Entity map and Network tabs. Reko Diq, Airshow China and United Fidelity are stored as person.
7. A list of the 108 entity groups that share a `wiki_title`.
8. A backfill of `candidate_articles` by name search.
9. A `name_outlets` table that is never deleted, so that new outlets stay correct after 30 days.
10. Marks on links that ingest adds through a merged name, so that Separate returns them.
