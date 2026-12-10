# Entities screen build spec

## 1. Purpose

The Entities screen shows little-known names that more outlets name each week, and asks Follow or Ignore for each new name.

## 2. Terms

1. New name: an `entity_candidates` row first seen in the last 30 days, with 3 or more outlets, from the LLM layer, rated `not_famous` by the fame check.
2. Followed name: an `entities` row with `followed = true`.
3. Outlet: a distinct `source_name` of the articles linked to the name in `candidate_articles` or `article_entities`. Count outlets with no cap.
4. Outlets in the last 7 days and outlets in the 7 days before: outlets with a publish time (`published_at`, else `first_seen_at`) 0 to 7 and 7 to 14 days ago.
5. Headline: `title_en`, else `stripPublisherSuffix(title)` (src/lib/candidate-match.ts line 48).
6. Fame check: `computeWikiFameVerdict` (src/lib/server/fame.ts line 36).

## 3. Backend work

Put all schema changes in `migrations/013_new_names.sql`. Do not backfill.

### 3.1 Extractor fields

1. Add `layer TEXT NOT NULL DEFAULT 'heuristic'`, `prominence TEXT` and `wiki_title TEXT` to `entity_candidates`.
2. Pass the values from `classifyCandidate` through `rollupCandidate` to `upsertCandidates` (src/lib/server/entity-ingest.ts lines 268, 1218 and 1249).
3. Set `layer` to `llm` when any sighting has it. Keep the first non-null `prominence` and `wiki_title`.

Test: a heuristic sighting and then an LLM sighting give `llm`.

### 3.2 Candidate fame check

1. Add `fame TEXT NOT NULL DEFAULT 'unknown'` and `fame_checked_at TIMESTAMPTZ` to `entity_candidates`.
2. After `runFameSweep` in `runFameSweepStage` (src/lib/server/run-ingest.ts line 58), within its deadline, check up to 40 unknown candidates that meet the other new-name conditions. Retry a failed check after 6 hours.
3. Look up `wiki_title`, else `display_name`, as `checkAndWriteEntityFame` does (src/lib/server/fame-sweep.ts line 200).

Test: "Bessent" with the `wiki_title` "Scott Bessent" is looked up as "Scott Bessent". A failed lookup leaves `unknown`.

### 3.3 Article links

1. Create `candidate_articles (name_norm, article_id)` with cascade deletes from `entity_candidates` and `articles`.
2. Make `CandidateSighting.articleId` required (entity-ingest.ts line 242). Insert one link for each sighting in `persistCandidates` (line 1291).
3. In `acceptCandidate` (src/lib/server/candidate-actions.ts line 84), copy the links into `article_entities` before `deleteCandidate`.

Test: sightings from 12 outlets give 12 links, and accept copies 12 rows.

### 3.4 Ignore fix

1. Move `UPDATE entities SET followed = true` (candidate-actions.ts line 74) from `resolveConflictedCandidate`, which `dismissCandidate` calls at line 121, to the conflict branch of `acceptCandidate`.

Test: a dismiss of an existing entity name does not set `followed`.

### 3.5 Follow time and count

1. Add `followed_at TIMESTAMPTZ` and `followed_outlets INT` to `entities`.
2. When `acceptCandidate` or PATCH `followed: true` sets `followed`, write the time and the outlet count if they are null.

Test: an accept with 4 outlets stores 4. A second Follow changes nothing.

## 4. Screen

1. Make this view the Entities tab default. Remove the Review queue view and the tab label count (src/components/HeaderBar.tsx line 296).
2. Show the sections "New names" and "Following", in that order. Each has a table with the columns NAME, OUTLETS, LAST 7 DAYS (7 DAYS BEFORE) and HEADLINE. New names adds an action column with an empty header. OUTLETS shows "8 (0)" for 8 outlets in the last 7 days and 0 in the 7 days before.
3. HEADLINE links the headline to its article in a new tab, above "Outlet · Mon D" in small gray text. The outlet is `source_name` up to " - ".
4. Pick the headline:
   1. A headline names the name when it contains the full name, or the last word of a person's name, after `foldText` (src/lib/candidate-match.ts line 15).
   2. Take the articles of the last 7 days whose headline names the name. Find the UTC day among them on which the most outlets named the name. On a tie, use the later day. Take the earliest of these articles on that day.
   3. If no headline of the last 7 days names the name, take the newest article from any day whose headline names it.
   4. If no headline names the name, take the earliest article of the UTC day of the last 7 days with the most outlets. With no article in the last 7 days, take the newest article.
5. Sort each table by outlets in the last 7 days minus outlets in the 7 days before, largest first, then by outlets in the last 7 days, then by name.
6. A row click outside a button or link opens the overlay of src/components/EntityPanel.tsx line 297. It shows the name, then "First article from each outlet" with one line per outlet, oldest first ("Nov 19 · Die Zeit" and the linked headline), then the actions.
7. Show Follow and Ignore for a new name and Unfollow for a followed name, only to an admin (src/components/entities/CandidateRow.tsx line 71). Style them as src/components/newsfeed/FeedRow.tsx lines 70 and 78.
8. Follow sends the accept, moves the row into Following at its sorted position, closes the panel, and shows the toast "Following <name>."
9. Ignore sends the dismiss, removes the row, closes the panel, and shows "Ignored <name>." Ignore has no Undo.
10. Unfollow removes the row and shows "Unfollowed <name>." with Undo, which sends `followed: true`.
11. Undo or a failed request puts the row back. A failure also shows `ErrorToast`.
12. When New names is empty, show "Nothing new. A name shows here when 3 or more outlets name it within 30 days of its first article and it has under 20,000 Wikipedia views a month." An empty Following shows "You follow no names yet."
13. While loading, show "Loading names...". On an error, show "Could not load names." with Retry.
14. Below Following, link "Tracked" and "Suggested merges" to the existing views, each with a link back.

## 5. API

1. GET /api/candidates returns `{candidates}`: the new names, each with `nameNorm`, `name`, `typeHint`, `outletsLast7Days`, `outletsPrior7Days`, `headline` (`{title, link, outlet, publishedAt}` or null) and `firstByOutlet` (a list of that shape).
2. GET /api/entities?view=following returns `{following}`: the followed names, with `id` in place of `nameNorm` and `typeHint`.
3. POST /api/candidates with `accept` also returns the entity `id`.
4. PATCH /api/entities/<id> accepts a boolean `followed` and leaves `status` unchanged.

## 6. Tests before release

1. Fame check: run it from the app server on the 63 candidates of Dec 9 that had a description, 3 or more outlets and an age under 30 days. Pass when 40 or more of the 50 hand-removed rows are `famous` and 11 or more of the 13 kept rows (docs/entities-spread-baseline.json) are `not_famous`.
2. Precision: on 3 different days, the owner labels each New names row. Release when 80 percent or more are real, new and not well known.
3. Lead time: over the next 30 days, if new names take a median under 5 days from the 3rd to the 10th outlet, test a 2-outlet rule at the same precision mark.

## 7. Known limits

1. A headline without `title_en` shows in its original language.
2. Outlets of one owner count twice, for example RT and TASS.
3. `sweepRetention` deletes a candidate after 14 quiet days, so its first-seen date resets (src/lib/server/ingest-writer.ts line 126).
4. The lead time is not proven: 3 of 13 kept names reached 10 outlets, 18, 2 and 0 days after the 3rd.

## 8. Do not build

A view toggle, a status line, a Copy button, an Email button, a daily email, counts in headings, descriptions under names, a first-seen column, new-name pills, relations, a follow receipt, an "and K more" link, sort controls and charts.
