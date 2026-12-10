# Entities screen build spec

## 1. Purpose

The Entities screen draws one square for each article that names a little-known name in the last 30 days, so the owner can sort names, read a day's articles and follow or ignore new names.

## 2. Terms

1. New name: an `entity_candidates` row first seen in the last 30 days, with 3 or more outlets, from the LLM layer, rated `not_famous` by the fame check.
2. Followed name: an `entities` row with `followed = true`.
3. Day: a UTC date. The 30 days and the last 7 days end today.
4. Mention: an article linked to the name in `candidate_articles` or `article_entities`, with its time (`published_at`, else `first_seen_at`) on one of the 30 days.
5. Outlet: a distinct `source_name` of the mentions.
6. First mention: the oldest mention from an outlet.
7. Headline: `title_en`, else `stripPublisherSuffix(title)` (src/lib/candidate-match.ts line 48).
8. Fame check: `computeWikiFameVerdict` (src/lib/server/fame.ts line 36).

## 3. Backend work

Put all schema changes in `migrations/013_new_names.sql`. Do not backfill.

### 3.1 Extractor fields

1. Add `layer TEXT NOT NULL DEFAULT 'heuristic'`, `prominence TEXT` and `wiki_title TEXT` to `entity_candidates`.
2. Pass them from `classifyCandidate` through `rollupCandidate` to `upsertCandidates` (src/lib/server/entity-ingest.ts lines 268, 1218 and 1249).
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

### 3.6 Mention counts

1. Create `src/lib/server/name-mentions.ts`. Read the mentions of all names of a list in one query.
2. Add the pure function `mentionStats(mentions, today)`. It marks first mentions and returns `mentions7`, `mentions30`, `outlets30`, `lastMentionAt`, `days` (30 pairs of mentions and first mentions, oldest first) and the mention count of each outlet.
3. Do not count from `entity_candidates.mention_count` or the capped `source_names` (entity-ingest.ts line 1235).

Test: on Dec 9, outlet A on Dec 1 and Dec 9, B on Dec 9 and C on Nov 5 give `mentions7` 2, `mentions30` 3, `outlets30` 2 and Dec 9 `[2, 1]`.

## 4. Screen

Copy the layout, classes and text of docs/entities-mockup.html, which shows Dec 9 data. Do not copy its script, data attributes or mock line. This spec wins where they differ.

1. Make this view the Entities tab default. Remove the Review queue view and the tab label count (src/components/HeaderBar.tsx line 296).
2. Show these columns: Name, Mentions with the subcolumns "7 days" (`mentions7`) and "30 days" (`mentions30`), Outlets with the subcolumn "30 days" (`outlets30`), "Last 30 days" and Headline. The header has two rows. New names also has a column for Follow and Ignore. Show each outlet as `source_name` up to " - ".
3. Pick the headline from the mentions whose headline contains the full name, or a person's last name, after `foldText` (src/lib/candidate-match.ts line 15). Among the days of the last 7 days with such a mention, take the one with the most outlets, the later on a tie, and its earliest such mention. With none in the last 7 days, take the newest. With none at all, apply this rule to all mentions.
4. The "Last 30 days" strip draws one 6 px square for each mention, up to 5 a day, with days 8 px apart. First mentions are blue and at the bottom. A day with more than 5 mentions shows its mention count above its squares. A line marks the start of the last 7 days. The legend line above New names names the three marks.
5. A pointer over a day, or the arrow keys on a focused strip, show a tooltip such as "31 mentions, 10 new outlets · Dec 8". For today, it adds "until" and the page load time in UTC. Enter acts as a click. The tooltip has `aria-live="polite"`, so a screen reader reads each day.
6. A row click outside a button or link opens the panel, at the clicked day when that day has a mention.
7. The three count headers sort both tables, largest first. A second click reverses it. The default is `mentions7`. Do not save the sort.
8. Ties on `mentions7`: the later `lastMentionAt` (null last), then the name. Ties on `mentions30` and on `outlets30`: the larger `mentions7`, then the name. Ties do not reverse.
9. The panel is the overlay of src/components/EntityPanel.tsx line 297. Under the name, it shows a line such as "49 mentions from 15 outlets since Nov 19." At a day, it loads that day from GET /api/mentions or shows "Could not load mentions." The day heading for today adds the same "until" time as the tooltip. Each item of "First article from each outlet" shows the outlet's mention count. Opening the panel moves focus to its close button and makes the page behind it `inert`. Closing it returns focus to the element that opened it.
10. Only an admin sees the actions (src/components/entities/CandidateRow.tsx line 71). Follow sends the accept. Ignore sends the dismiss. Unfollow sends `followed: false`, and its Undo sends `followed: true`.
11. Undo or a failed request puts the row back. A failure also shows `ErrorToast`. Rows keep their sorted position.
12. While loading, show "Loading names...". On an error, show "Could not load names." with Retry.
13. Below Following, link "Tracked" and "Suggested merges" to the existing views, each with a link back.

## 5. API

1. GET /api/candidates returns `{candidates}`: the new names, each with `nameNorm`, `name`, `typeHint`, `mentions7`, `mentions30`, `outlets30`, `lastMentionAt`, `days`, `headline` (`{title, link, outlet, publishedAt}` or null) and `firstByOutlet` (a list of that shape, each with the outlet's `mentions`).
2. GET /api/entities?view=following returns `{following}`: the followed names, with `id` in place of `nameNorm` and `typeHint`.
3. POST /api/candidates with `accept` also returns the entity `id`.
4. PATCH /api/entities/<id> accepts a boolean `followed` and leaves `status` unchanged.
5. Create src/app/api/mentions/route.ts. GET /api/mentions with `day` (YYYY-MM-DD) and `nameNorm` or `entityId` returns `{mentions}`: the mentions of that day, oldest first, in the headline shape with a boolean `first`. Return 400 for a day outside the 30 days or no name.

Test: each 400 case.

## 6. Tests before release

1. Fame check: from the app server, check the 63 Dec 9 candidates with a description, 3 or more outlets and an age under 30 days. Pass when 40 or more of the 50 hand-removed rows are `famous` and 11 or more of the 13 kept rows (docs/entities-spread-baseline.json) are `not_famous`.
2. Precision: on 3 days, the owner labels each New names row. Release when 80 percent or more are real, new and not well known.
3. Lead time: over the next 30 days, if new names take a median under 5 days from the 3rd to the 10th outlet, test a 2-outlet rule at the same precision mark.

## 7. Known limits

1. A headline without `title_en` shows in its original language.
2. Outlets of one owner count twice, for example RT and TASS.
3. `sweepRetention` deletes a candidate after 14 quiet days and an article after 30 days (src/lib/server/ingest-writer.ts lines 126 and 123). A candidate's first-seen date then resets. An outlet seen earlier can show a first mention again.
4. `candidate_articles` starts empty, so New names starts near empty.
5. The lead time is not proven: 3 of 13 kept names reached 10 outlets, 18, 2 and 0 days after the 3rd.

## 8. Do not build

Build nothing that this spec and the mockup do not show, such as a daily email, a chart library or a new count table.

## 9. Later

1. Backfill `candidate_articles` at release by name search. A test backfill rebuilt the outlets of 12 of 13 names.
2. A never-deleted `name_outlets` table (`name_norm`, `outlet`, `first_at`, `title`, `link`), written at ingest, so first mentions stay correct after 30 days.
3. `ignored_at` on Ignore. `dismissCandidate` (src/lib/server/candidate-actions.ts line 110) stores no time.
4. After 5 follows are 30 days old, a record line above Following, such as "Followed: 2 of 9 reached 10 outlets", and one for ignored names.
5. A 30-day sort test. Keep the default unless a sort by first mentions ranks the names that reach 10 outlets 1 place or more higher.
6. A fold for followed names with no mention, once Following passes 30 rows.
7. An alert at 3 new outlets in 24 hours, once a 30-day replay puts half of the alerts 1 day or more before the 10th outlet and the owner picks a channel.
8. An outlet record at month 6: for each outlet among the first 3 outlets of 10 or more names, the share of those names that reached 10 outlets.
9. Diacritics folded in name keys, for "Alpoge" and "Alpöge".
