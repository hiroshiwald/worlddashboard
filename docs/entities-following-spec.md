# Following view: build spec

Screen copy and state names follow docs/entities-mockup.html. Where this spec and the mockup differ, the mockup wins.

Scope: the Following view of the Entities tab, and the Follow click in Discover that feeds it.
Data: live API responses from Dec 9, 2026, saved in /tmp/claude-0/s/732744461619/scratchpad/following-fixture.json (8 names) and /tmp/claude-0/s/732744461619/scratchpad/live_detail/.
Styles: use only classes from /tmp/claude-0/s/732744461619/scratchpad/style-spec.md. A class that is new to the app is marked "new class".

## 1. Value

Once a week, in about 10 seconds, the user sees which followed names went up, went down or got a new link, and reaches the article behind each change in one click. In the back-test on Dec 9, 2026, the 8 names sort into 3 up (Trump Media: 12 mentions in 8 outlets, after 2 the week before), 1 new link (the New York Times took legal action against xAI on Dec 9), 1 down (Pope Leo: 8 mentions to 0), 2 steady and 1 spiked (Pentagon: 11 mentions on Dec 3, after 3.3 a day; Pentagon is well known and is in the back-test only to show this state). The user drops a name that went quiet with one click on the same row.

## 2. Terms

1. Followed name: an entity with `followed = true`.
2. Daily values: the 14 numbers in the list API field `growth.daily`, oldest first. Each number is the mentions in one 24-hour window, counted by publish hour. The last window ends at the time of the request (`dailyIndex` in src/lib/entity-growth.ts).
3. Last 7 days: the sum of the 7 newest daily values. It equals the list API `mentions7d` for all 8 back-test names.
4. Prior 7 days: the sum of the 7 oldest daily values.
5. Busiest day: the daily value in the last 7 days with the most mentions. If two values tie, use the newer one.
6. Well known: the entity `role` is `anchor` or `famous`, or `wikiPageviewsMonthly` is 20,000 or more.
7. New link: a partner entity whose edge `firstSeenAt` is in the last 7 days (the existing `isNewEdge` helper in src/components/entities/activity-format.ts), and one of these two conditions is true:
   a. A relation between the two entities has `lastSeenAt` in the last 7 days and has evidence.
   b. The partner is not well known.

## 3. Layout

Viewport 1440 x 900, light mode. From top to bottom:

1. Header bar and main tab bar: no change. The Entities tab is active.
2. Segmented control: two pills, "Discover" and "Following (8)". Following is active. Write the count as plain text in the label, the same as "Review queue (1005)" today.
3. Back-test banner (mockup only): `rounded-xl border px-4 py-2.5 mb-4 text-sm bg-amber-50 border-amber-200 text-amber-700` (new class; the amber matches the single-source chip). The text is in the page states section.
4. Stale line: shown only when ingest is stale. Classes `text-sm text-amber-600 mb-2`.
5. Stat tiles: the StatsStrip grid `grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 mb-4`. 7 tiles in this order: FOLLOWING, SPIKE, UP, NEW LINK, DOWN, TOO NEW, STEADY. FOLLOWING starts active (`bg-blue-50 border-blue-300`).
6. Table: the existing wrapper `rounded-xl overflow-hidden shadow-sm bg-white`. Use 5 plain `th` headers with no sort buttons:
   1. NAME, about 220 px.
   2. CHANGE, about 170 px.
   3. LAST 7 DAYS, about 210 px.
   4. WHAT HAPPENED, the remaining width.
   5. A blank header over the action column, about 90 px.
   Rows alternate `bg-white` and `bg-gray-50/50` with `border-b border-gray-100 cursor-pointer`. Cells use `px-4 py-2.5`. All 8 rows fit on one 900 px screen with no scrolling.
7. Pagination footer: the existing footer, shown only when there are more than 50 rows.
8. Side panel: the existing EntityPanel (`max-w-md`, right side, with scrim). It gets 2 additions, listed in the fields section.

## 4. Fields

Each field gives the rule and a real example from the fixture.

1. Name.
   Rule: `canonicalName` in the existing name button (`text-sm font-medium text-left hover:underline text-gray-900 hover:text-blue-600`). A click opens the side panel.
   Example: "Trump Media" (id 1039).

2. Well known tag.
   Rule: the existing Context tag classes (`text-[10px] px-1.5 py-0.5 rounded font-medium bg-gray-100 text-gray-500`) with the text "Well known". Show it when the name is well known: role `anchor` or `famous`, or 20,000 or more Wikipedia views a month. The tag does not change the row state or the row position. For a name the user followed from Discover, the tag means the name became widely covered after the follow.
   Example: Pentagon (role anchor), SIPRI (role famous), xAI (role famous), Pope Leo (role famous). Trump Media, Nobel Committee, Charles Schwab and iPhone 18 Pro are role satellite and get no tag.

3. Change chip.
   Rule: give each row one state. Use the first state in this order that applies: Spike, Up, New link, Down, Too new, Steady.
   1. Spike: one daily value in the last 7 days is 10 or more and is at least 3 times the mean of all earlier daily values in the 14.
   2. Up: the last 7 days have 3 or more mentions and at least 3 times the prior 7 days. A prior count of 0 passes.
   3. New link: the row has at least one new link.
   4. Down: the prior 7 days have 3 or more mentions, and the last 7 days have half that number or fewer.
   5. Too new: the name was first seen less than 14 days ago.
   6. Steady: no other state applies.
   A name first seen less than 14 days ago cannot be Spike, Up or Down, because its prior 7 days are incomplete. It can be New link.
   The numbers 3 and x3 are `RISING_MIN_RECENT` and `RISING_MIN_RATIO` in src/lib/entity-growth.ts.
   Chip classes: the growth chip base `text-[11px] px-2 py-1 rounded-lg font-medium whitespace-nowrap`, plus:
   - Spike: "▲ Spike", `bg-emerald-50 text-emerald-700`.
   - Up: "▲ Up", `bg-emerald-50 text-emerald-700`.
   - New link: "New link", `bg-blue-50 text-blue-700`.
   - Down: "▼ Down", `bg-amber-50 text-amber-700`.
   - Too new: "too new", `bg-gray-100 text-gray-400 italic`.
   - Steady: "● Steady", `bg-gray-100 text-gray-500`.
   Example: Pentagon is Spike (11 on Dec 3; the mean of the 7 earlier days is 3.29; 3 x 3.29 = 9.86). Trump Media is Up (12 vs 2). Nobel Committee is Up (4 vs 0). SIPRI is Up (3 vs 0). xAI is New link. Pope Leo is Down (0 vs 8). Charles Schwab and iPhone 18 Pro are Steady (1 vs 0).

4. Sparkline.
   Rule: the existing 56 x 16 table sparkline over the 14 daily values, unchanged. Put it after the chip in `flex items-center gap-2`.
   Example: Trump Media [0,0,0,0,0,2,0,2,1,7,0,1,0,1].

5. Last 7 days, line 1.
   Rule: `text-xs text-gray-900`. Write "<last 7 days> mentions in <sources7d> outlets". Take `sources7d` from the list API. Use the singular for 1. Write "0 mentions" when the count is 0. Do not count outlets from the detail API articles, because that list stops at 20 articles.
   Example: Pentagon "38 mentions in 17 outlets". Only 12 outlets appear in its 20 returned articles.

6. Last 7 days, line 2.
   Rule: `text-xs text-gray-400`. Write "Prior 7 days: <prior 7 days> mentions". A Too new row shows "First seen <Mon D>" here.
   Example: Pope Leo "8 mentions the 7 days before".

7. What happened, line 1 (headline).
   Rule: one article title as a link that opens in a new tab. Classes `text-sm hover:underline text-gray-900 hover:text-blue-600`, one line, truncated. Use the existing Newsfeed `headline()` rule: `titleEn` when present, otherwise the title with the publisher suffix removed. Choose the article by state:
   - Spike: the newest article published inside the breakout day.
   - Up with no new link: the newest article published inside the busiest day.
   - New link, and Up with a new link: the evidence article of the relation. For a link with no relation, the newest article that names both entities.
   - Down: the newest article. It is the last mention.
   - Too new and Steady: the newest article.
   If no article is stored (the system deletes articles after 30 days), write "No articles in the last 30 days" in `text-xs text-gray-400` with no link.
   Example: xAI "NYT sues Musk’s AI firm" (RT (Russia Today), Dec 9). Nobel Committee shows the English title "Nobel Peace Prize: Trump calls Nobel Committee 'politically controlled' after personnel change" (the `titleEn` from GET /api/feed). The original title is German.

8. What happened, line 2 (meta).
   Rule: `text-xs text-gray-400`. Join the parts with " · ". Start with the prefix for the state, then the outlet, then the publish date.
   - Spike: "<N> mentions in the 24 hours to 10 pm UTC <Mon D> · average before that: <mean, 1 decimal> mentions a day".
   - Up with no new link: outlet · date · "busiest day, <N> mentions".
   - New link, and Up with a new link: the link sentence · outlet · date.
   - Down with 0 mentions in the last 7 days: "No mentions since <Mon D>" · outlet.
   - Down with mentions, Too new and Steady: outlet · date.
   The link sentence: if a relation qualifies, write "<source> <verb> <target>". The source is the entity on the outgoing side. Verbs: acquisition "acquired", investment "invested in", funding "funded", sanction "sanctioned", legal_action "took legal action against", regulation "regulated", supply "supplied", statement_about "commented on", conflict "clashed with", partnership "partnered with". For appointment, membership, other, or no relation, write "First mentioned with <partner>". If more than one link qualifies, use a relation with a verb first, then the newest.
   Dates: publish date in the browser time zone, "Mon D", as the rest of the app does. The mockup uses the UTC dates in the fixture.
   Example: Nobel Committee "Donald Trump commented on Nobel Committee · Die Zeit · Dec 3" (relation statement_about, incoming, with evidence).

9. Unfollow.
   Rule: the only row action. The existing Ignore pill classes (`rounded-full border px-2 text-[11px] hover:underline disabled:opacity-50 border-gray-300 text-gray-500`) with the text "Unfollow".
   Example: shown on all 8 rows.

10. Stat tiles.
    Rule: one tile per state with the count of rows in that state, plus FOLLOWING with the total. Show a tile when its count is 0, so the user sees that nothing went down. The state counts add up to FOLLOWING.
    Example: FOLLOWING 8, SPIKE 1, UP 3, NEW LINK 1, DOWN 1, TOO NEW 0, STEADY 2.

11. Panel: followed date.
    Rule: one more header detail line (`text-xs mt-1 text-gray-500`), "Followed <Mon D>", from `followedAt`. The server sets it at the Follow click. The user cannot edit it. In the back-test it equals `firstSeenAt`.
    Example: Pentagon "Followed Jul 15".

12. Panel: outlets line.
    Rule: one more line in the existing Activity section, under the 30-day summary, `text-xs mt-1.5 text-gray-500`. Write "Outlets in the last 7 days: <names, A to Z>". Take the names from the detail API articles published in the last 7 days. If there are fewer names than `sources7d`, end with "and <n> more". Do not show the line when the last 7 days have 0 mentions.
    Example: SIPRI "Outlets in the last 7 days: Defense News, RT (Russia Today)". Pentagon lists 12 names and ends "and 5 more" (17 minus 12).

## 5. Sort rule

The sort is fixed. The user has no sort control.

1. Sort by state in this order: Spike, Up, New link, Down, Too new, Steady.
2. Inside each state:
   - Spike: the highest breakout-day count first.
   - Up: the largest gain first (last 7 days minus prior 7 days). On a tie, more outlets first.
   - New link: the newest evidence article first.
   - Down: the largest prior 7 days first, so the biggest drop comes first.
   - Too new: the most mentions in the last 7 days first.
   - Steady: the most mentions in the last 7 days first.
3. On any remaining tie, sort by name, A to Z.

Fixture result: Pentagon (11 on one day), Trump Media (+10), Nobel Committee (+4), SIPRI (+3), xAI (Dec 9), Pope Leo (8 before), Charles Schwab (1), iPhone 18 Pro (1).

## 6. Mockup rows

Each row lists: name and tag | chip | sparkline values | Last 7 days, line 1 / line 2 | What happened, line 1 / line 2.

1. Pentagon, Well known | ▲ Spike | [2,0,2,4,3,3,9,11,3,2,3,7,7,5] | "38 mentions in 17 outlets" / "23 mentions the 7 days before" | "The Pentagon confirms that Turkey has inspected 6 F-35s" (Kathimerini English, published Dec 3) / "11 mentions in the 24 hours to 10 pm UTC Dec 3 · average before that: 3.3 mentions a day".
2. Trump Media | ▲ Up | [0,0,0,0,0,2,0,2,1,7,0,1,0,1] | "12 mentions in 8 outlets" / "2 mentions the 7 days before" | "Trump Media pays $25M to cover Blockchain.com margin call: Reuters" / "Seeking Alpha · Dec 5 · busiest day, 7 mentions".
3. Nobel Committee | ▲ Up | [0,0,0,0,0,0,0,4,0,0,0,0,0,0] | "4 mentions in 4 outlets" / "0 mentions the 7 days before" | "Nobel Peace Prize: Trump calls Nobel Committee 'politically controlled' after personnel change" / "Donald Trump commented on Nobel Committee · Die Zeit · Dec 3".
4. SIPRI, Well known | ▲ Up | [0,0,0,0,0,0,0,0,0,0,0,3,0,0] | "3 mentions in 2 outlets" / "0 mentions the 7 days before" | "European arms firms outpace US rivals as military spending surges" / "RT (Russia Today) · Dec 7 · busiest day, 3 mentions".
5. xAI, Well known | New link | [0,0,0,0,0,0,0,0,0,0,0,0,0,1] | "1 mention in 1 outlet" / "0 mentions the 7 days before" | "NYT sues Musk’s AI firm" / "New York Times took legal action against xAI · RT (Russia Today) · Dec 9".
6. Pope Leo, Well known | ▼ Down | [0,0,0,0,6,0,2,0,0,0,0,0,0,0] | "0 mentions" / "8 mentions the 7 days before" | "Pope Leo condemns 'racist' West Bank church attacks by Israeli settlers" / "No mentions since Dec 2 · DW News".
7. Charles Schwab | ● Steady | [0,0,0,0,0,0,0,0,0,0,0,1,0,0] | "1 mention in 1 outlet" / "0 mentions the 7 days before" | "Charles Schwab: The Market Is Getting It Wrong Again (NYSE:SCHW)" / "Seeking Alpha · Dec 7".
8. iPhone 18 Pro | ● Steady | [0,0,0,0,0,0,0,0,0,0,1,0,0,0] | "1 mention in 1 outlet" / "0 mentions the 7 days before" | "5 Android Phones That Outlast The iPhone 18 Pro On Battery Life" / "Engadget · Dec 6".

Notes on the rows:
1. Two of SIPRI's 3 mentions are near-identical RT stories. "in 2 outlets" shows this. The existing `headline()` rule removes the trailing "– SIPRI" from the RT title.
2. The new-link rule keeps 2 of the 11 new edges in the fixture (Donald Trump for Nobel Committee, New York Times for xAI). It drops the other 9 (SEC, Reuters, United States, Labour Party, Android, European, Ukraine, NYSE, New York), because each is well known and has no relation with evidence.
3. The fixture has no Too new row, because every name was first seen 61 or more days ago. Names followed from Discover were first seen in the last 30 days, so expect this state often in live use.

## 7. Page states

1. Mockup-only banner: see the amber banner in docs/entities-mockup.html. Do not build it.
2. Loading. Show "Loading followed names..." in `text-sm text-gray-500`, the same pattern as "Loading entities...". Do not show the tiles until the data arrives.
3. Error. Show the existing red error box (`bg-red-50 border-red-200 text-red-700 border text-sm px-4 py-3 rounded-xl`) with "Could not load followed names." and the existing Retry link.
4. Empty, no follows. Use the page-level empty pattern. Text: "You follow no names yet." Sub text: "Press Follow on a name in Discover. Each week it shows here with what changed." Add one footer button, "Go to Discover", that switches the segment.
5. Empty filter. When the active tile has a count of 0, show one sentence in `text-sm text-gray-500`:
   - SPIKE: "No followed name spiked in the last 7 days."
   - UP: "No followed name went up in the last 7 days."
   - NEW LINK: "No followed name got a new link in the last 7 days."
   - DOWN: "No followed name went down in the last 7 days."
   - TOO NEW: "No followed name was first seen in the last 14 days."
   - STEADY: "No followed name is steady."
6. Stale ingest. When `lastIngestAt` from GET /api/feed is more than 24 hours old, show the amber stale line above the tiles: "No articles have arrived since <Mon D, h:mm>. Counts for the last 7 days may be low." The header staleness text already turns amber after 3 hours.
7. Unfollowed row. The row changes to `opacity-50`. The pill changes to "Follow" in the Track pill classes (`rounded-full border border-blue-500 px-2 text-[11px] text-blue-500 hover:bg-blue-600 hover:text-white`). The row and the tile counts stay until the next load.
8. Follow or unfollow failed. Show the existing ErrorToast, "Could not unfollow <name>." or "Could not follow <name>.", and put the row and the pill back as they were.
9. Selected row. Use the existing keyboard outline, `outline outline-1 outline-blue-500`.

## 8. Interactions

1. Segmented control: Discover and Following switch views.
2. Stat tile: a click shows only the rows in that state. A click on FOLLOWING, or on the active tile again, shows all rows. This is the existing StatsStrip behavior.
3. Row or name: a click opens the existing EntityPanel on the right. ✕, the scrim or Escape closes it.
4. Headline: a click opens the article in a new tab. The click does not open the panel. This is the one click to the evidence.
5. Unfollow: a click sends `PATCH /api/entities/<id>` with `{"followed": false}` and dims the row. A second click sends `{"followed": true}` and restores the row. This is the same in-place toggle as Track and Ignore in the Newsfeed.
6. Keyboard: the Up and Down arrows move the selected row (the existing `nextRowIndex`). Enter opens the panel. Escape closes it.

## 9. How Discover hands a name to Following

1. Each Discover row has two pills at the far right: Follow (Track pill classes) and Ignore (Ignore pill classes). Unfollow sits in the same column in Following.
2. A Follow click sends the PATCH. On success:
   1. The pill changes to "Following" in the Newsfeed Tracking pill classes (`rounded-full border border-emerald-500 px-2 text-[11px] text-emerald-500`).
   2. The segment label count goes up by 1, for example from "Following (8)" to "Following (9)".
   3. The row stays in Discover, so nothing moves under the cursor.
   4. The server sets `followed_at` to the time of the click.
3. A Discover row for a name that is already followed shows the "Following" pill in place of Follow. The user unfollows in the Following view.
4. The next time the user opens Following, the name is there. A name first seen less than 14 days ago shows "too new" until it has 14 days of history, unless it has a new link.
5. Both views use the same name button, the same 14-day sparkline, the same pill column and the same EntityPanel. The user moves between the two views without a new layout to learn.
6. Discover must leave out every well-known name: role `anchor` or `famous`, or 20,000 or more Wikipedia views a month. A filter on views alone lets in Pentagon (889 views, matched to the page "Pentagon (Brussels)"), xAI (2,463 views, matched to "Saintes, Charente-Maritime"), SIPRI (3,699) and Pope Leo (2,205). All four have role anchor or famous. Following uses the same test for the Well known tag, so a followed name gets the tag only when it becomes widely covered.
7. Today, `PATCH /api/entities/<id>` with `{"status": "tracked"}` sets `followed = true` (src/app/api/entities/[id]/route.ts: "followed = CASE ... WHEN 'tracked' THEN true WHEN 'dismissed' THEN false ELSE followed END"). A Discover row that is still a candidate must become an entity first. That step belongs to the Discover spec.

## 10. What is left out, and why

1. Search box and status and fame selects. A followed list is short, and the header has a global search.
2. Sortable column headers. One fixed order answers the weekly question. A sort choice is a setting.
3. Ratio text such as "x6". Ratios from small counts mislead: 0 to 4 would read "x10+". The raw counts sit next to the chip.
4. The existing growth chip. It compares the last 72 hours with the 11 days before, so it contradicts the weekly counts. The list API gives Trump Media "Steady, x0.54" while its weekly count went from 2 to 12, and gives Nobel Committee "x0" after 4 mentions on Dec 3.
5. A one-line description under the name. No API returns one.
6. Lead time ("followed N days before it spiked"). In the back-test the follow date equals the first-seen date, so the number is not real. Pentagon would read 141 days.
7. A scorecard of the user's calls (hits out of scored follows, median lead in days, a 90-day verdict per name). The back-test finds 0 scored calls: 76 of the 1,694 tracked names have a breakout day in their 14 daily values, and 75 of them are labeled famous. The other one, Department of Justice, has a merged daily series that disagrees with the detail API. It also needs a follow record with a snapshot at follow time, stored fame history, a 90-day daily series and copies of the evidence articles. Consider it after real follows are 90 days old.
8. A "since your last visit" marker. It needs per-user visit storage. A rolling 7-day window covers a weekly visit.
9. New links to well-known names with no stated relation. They are 9 of the 11 new edges in the fixture, and they include artifacts: NYSE comes from the ticker "NYSE:SCHW", and Reuters is a source credit.
10. A type tag on each row, the outlet list in the row, and older relations in the row. The panel shows all three.
11. A Follow or Unfollow pill in the panel. The row has the action.
12. An undo toast. The in-place toggle reverses a misclick with one more click.
13. Notifications, email digests and user thresholds.

## 11. Data gaps and the smallest backend change for each

1. No list of followed names. GET /api/entities accepts q, status, fame, fameChecked, fameLocked, sort, limit and offset. Add `followed=true` (one more condition in `searchEntities`). This blocks the build.
2. No clean unfollow. PATCH clears `followed` only through `status: "dismissed"`, which also dismisses the entity. Accept a `followed` boolean in the PATCH body and leave `status` unchanged. This blocks the build.
3. No follow date. Migration 011 adds only `followed BOOLEAN`. Add `followed_at TIMESTAMPTZ`, set it to now() when `followed` turns true and to null when it turns false, and return it as `followedAt`. This blocks only the "Followed <date>" panel line.
4. Breakout-day and busiest-day articles. The detail API returns the 20 most recent articles (`RECENT_ARTICLES_LIMIT = 20`). Pentagon's 20 reach back only to Dec 6, so its Dec 3 articles are missing. Add optional `from` and `to` query parameters (ISO times) that limit the articles query to that publish window. This blocks the headline on Spike and Up rows for busy names. Until it ships, such a row has no evidence and must not show its claim.
5. Day labels. Each daily value is a 24-hour window that ends at request time, and the list response has no time stamp. Add `asOf` (ISO time) to the list response. Label daily value i with the local date of `asOf` minus (13 minus i) x 24 hours. Until it ships, use the client clock at response time.
6. New links for busy names. The detail API returns the top 10 edges by article count (`TOP_EDGES_LIMIT = 10`). All 10 of Pentagon's edges were first seen by Aug 5, so a new small edge cannot appear for it. Also return every edge first seen in the last 7 days.
7. Partner fame on edges. The not-well-known test needs the partner role and page views. Add `role` and `wikiPageviewsMonthly` to each returned edge, with the existing `attachEntityRoles`. The mockup takes partner fame from the list API.
8. Article for a link with no relation. Edges carry no article. For edges first seen in the last 7 days, add the newest article that names both entities (title, titleEn, link, sourceName, published). No fixture row needs it yet.
9. Relation evidence lacks outlet, date and English title. It returns only title and link. Add `sourceName`, `published` and `titleEn` from the evidence article the query already joins. The mockup gets outlet and date by matching the link against the articles list (xAI and Nobel Committee both match).
10. No English titles in the detail API. `articles.title_en` exists (migration 010), but `loadRecentArticles` does not select it. Add `titleEn`. The mockup takes the Die Zeit English title from GET /api/feed.
11. Publish time can be arrival time. `published` falls back to `first_seen_at` when the publish time is missing, and nothing flags it. Add `publishedIsArrival` (boolean). When it is true, write "arrived <Mon D>" in place of the publish date.
12. Relation first-seen date. Relations return `lastSeenAt` only. No change is needed: the new-link rule takes newness from the edge `firstSeenAt`.
13. One detail request per row. Accept this for the first build: at most 50 rows per page, fetched in parallel. No change.
14. Known data limits, with no change for this view:
    1. `growth.daily` is merged across duplicate names and can disagree with the detail API.
    2. `sources7d` counts outlets by arrival time. Mentions count by publish hour.
    3. Names labeled not famous get a new Wikipedia check only every 30 days (src/lib/server/fame-sweep.ts: "fame = 'not_famous' AND fame_checked_at < now() - INTERVAL '30 days'"). A Well known tag that comes from page views can lag by up to 30 days. Role is computed on every request.
    4. An article that arrives late adds to a past day, so a past day's count can rise between two visits.
