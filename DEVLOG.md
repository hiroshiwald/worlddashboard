# World Dashboard Development Log

Older entries (2026-08-20 to 2026-11-16): DEVLOG-ARCHIVE.md. Do not read it at session start.

## 2026-11-18 — Tabs draw their last loaded data at once on return
- What changed: `SnapshotProvider` (DashboardTable state, one slot per hook, immutable updates) plus `useSnapshot`. Entity map, emerging names, Newsfeed (plain feed and growth), Entities list and candidate queue start from their saved copy, then reload in the background as before. Identical graph or emerging data keeps the old object, so the graph does not rebuild.
- What it affected: return visits (local A/B, prod data): Entities 2.0-3.2 s to 57-71 ms, Entity map 2.1-3.3 s to 232-307 ms, Newsfeed 2.3-2.5 s to 57-68 ms. First visits unchanged. Same requests on every visit; no errors; heap about +5 MB. Gate: tsc, 1390 tests, build pass.
- Gotchas: Keeping tabs mounted and hidden was tried first and rejected: Sigma threw "Container has no width" about 150 times, Leaflet lost its size after a resize, and cross-tab Track/Ignore went stale. Hooks save what is on screen (with the reader's own clicks), not only the server response. Entities uses its copy only for default params. A background reload failure keeps the copy and only warns. `useSnapshot` throws without the provider; hook tests need the wrapper. "Updated X ago" on the Entity map keeps the data's own time when fresh data is identical. Do not force-push this branch (blocked); fix commits with a follow-up commit. Helper tokens (Sonnet): A/B tests 123k, 92k, final 3-tab A/B (not counted), Newsfeed 92k, Entities 105k; audits 117k, 87k, 94k.

## 2026-11-18 — Server CPU fixes: lazy name regexes, indexed merge groups
- What changed: `buildCandidateMatcher` builds each regex on first prefilter hit. `findComponents` in `soft-merge.ts` checks only pairs that share a type plus folded name, wiki title, or alias-to-name key, then runs the same `canJoin`.
- What it affected: `/api/feed` (both fixes), `/api/graph`, `/api/entities`, `/api/entities/merges` (merge). Real data (1,659 entities, 18,787 aliases): matcher build 3,598 ms to 38 ms on a fresh process; merge 1,424 ms to 39 ms; groups identical in order. Gate: tsc, 1374 tests (57 skipped), build pass.
- Gotchas: Live before: feed 15 s on most requests, 4 to 6 s on some (V8 caches compiled regexes, so only fresh processes paid it). Vercel CPU about 2x slower than local. First guess (merge only) explained about 3 s of 15 s; measure each part before fixing. `/api/graph` still has about 5 s unexplained, likely `loadLifetimeSourceBreadth` called with all tracked ids (its comment forbids that); not verified. Opening a preview page starts a passive `/api/tick` on the production database: test previews with curl on API routes only. Helper tokens (Sonnet): regex 79k, merge 84k.
- Preview check (curl, warm runs): feed 15 s to 1.4 s, graph 8.1 s to 2.7 s, entities 4.6 s to 1.7 s, merges 3.0 s to 0.5 s. Responses of feed, graph and merges byte-identical to production. Preview needs a Vercel share link (`get_access_to_vercel_url`) and its own allowed host.

## 2026-11-17 — main updated; growth cause found; topics merged; budget cap $10
- What changed: Operator said go. `main` fast-forwarded to `130686d` (Phase 4 tabs). Temporary route `GET /api/debug-counts` (preview only) gave live daily counts. Growth coverage weighting reverted. Growth now computed on display-merge groups (`groupMembersById` in `entity-facts.ts`). Merged topic storage (migration 009, `llm-extract.ts`, `entity-ingest.ts`) and topic clusters in `/api/graph`. `llm_monthly_budget_usd` default raised from 5 to 10 (no `settings` row overrides it).
- What it affected: `entity-facts.ts` adds one query (all non-dismissed entities for merge groups). Gate: tsc clean, 1192 tests pass (57 skipped), build passes.
- Gotchas: Live counts, Nov 2 to 16: 500 to 1,400 articles a day, about 70% with entities, 650 to 1,730 mentions a day. Collection had NO gap. The growth distortion came from duplicate rows: "United States" (id 6) had 1,593 mentions in 14 days, "US" (id 182) 33, in bursts, which read as Rising ×10. Lesson: get the data before choosing a denominator; two guesses were wasted. November LLM usage is 6 calls (150k batch input tokens) against 129 calls in October. Most November tagging is dictionary-only. Cause not checked. Migrations 006 and 007 have `applied_at` NULL in `schema_migrations`: applied by hand. Migration 009 must run on the database BEFORE this branch reaches `main`; the new ingest and graph SQL read `articles.topic`. The previews read the production database, so preview `/api/graph` fails until then. Topic cost estimate (helper, not measured): about $0.034 per 1,000 articles. Group sources add article counts across members; an article naming two members counts twice there. Helper tokens: topics 114k, clusters 88k (Sonnet).

## 2026-11-17 — Growth scaled to collection volume; Newsfeed matching fixes
- What changed: `computeGrowth` takes `totals` (all-entity mentions per hour) and scales recent counts by usual volume / recent volume (`volumeScale`). Thresholds and the 0.3 floor keep their meaning. Newsfeed matching excludes the title's publisher suffix name, and one-word names match with their own capitals ("EAST" no longer matches "Middle East").
- What it affected: `entity-growth.ts`, `entity-facts.ts` (one more query, alias `volume_mentions`), `candidate-match.ts`, `feed.ts`. Gate: tsc clean, 1197 tests pass (57 skipped), build passes.
- Gotchas: Nov 16 collected about 2x the usual volume (more ingest runs after the staleness fix), which doubled every recent count. Text-routing test mocks needed the new alias again.
## 2026-11-17 — Operator off switch
- Changed: `activity_paused` (+ `activity_paused_since`, epoch ms) settings; `runIngest` returns `{paused:true}` before any work; GET/POST `/api/activity`; header button `PauseActivityButton` with confirm and red marker.
- Affected: settings.ts, run-ingest.ts (covers /api/ingest GET+POST and /api/tick), HeaderBar.tsx, new route and component, tests. Gate: tsc, 1194 tests, build, Playwright (route-intercepted) pass. Real DB write (upsert SQL) not run.
- Gotchas: Not gated: `GET /api/sources` (live feed fetch, no LLM/Wikipedia) and user-click paths (entity PATCH, candidate accept) that can call Wikidata. Tick takes its lock before a paused run, so a paused tick still burns the 10-minute lock. Paused read failure aborts ingest (fail closed). Endpoint has no auth, like entities PATCH.
## 2026-11-17 — tabs trimmed, Ignore in Newsfeed, "Dismissed" renamed "Ignored"
- What changed: Tab bar shows Newsfeed, Entities, Entity map, Network, Map (Brief, Feeds, Developments hidden, code kept); default tab Newsfeed. Newsfeed rows get an Ignore button beside + Track (candidate: POST /api/candidates dismiss; entity: PATCH status dismissed); ignored names show struck through with an "Ignored" tag. Entities tab says Ignored/Ignore in filter, status cell, button titles, toast.
- What it affected: `HeaderBar.tsx` tab list, `useDashboardTable.ts` default, `newsfeed/*`, `useNewsfeed.ts` (`dismissCandidate`), `applyCandidateTracked` became `applyCandidateStatus`, `entities/*`, `useEntitiesTab.ts`. Gate: tsc, tests, build pass; Playwright check passes.
- Gotchas: Status filter is a select, not buttons. Candidate queue toast text in `useCandidateQueue.ts` still says "Dismissed" (out of scope). A candidate ignored in the feed becomes a `cand:` row until reload; the Newsfeed has no un-ignore (use Entities > Ignored > Track).

## 2026-11-17
- Feed now matches tracked entities (name + aliases) against title/summary at read time, merged with ingest links by id.
- Affects src/lib/server/feed.ts loadFeed; reuses buildCandidateMatcher guards. No surname derivation: bare surname needs an alias.
- Entity extraction misses: possessive folding, Unicode person regex, broader LLM prompt and topic labels.
- Affects extract-v2.ts (normalizeName, addCandidate, person regex) and llm-extract.ts (SYSTEM_PROMPT).
- Gotcha: Orbán-style names are also caught by compromise, so tests assert on display only, not layer.
- Added GET /api/emerging (src/lib/server/emerging.ts, route, tests); exported loadRoleMap from graph.ts.
- Candidate anchors use exact sample_titles = articles.title match (ingest stores raw titles), no read-time matcher needed.

## 2026-11-17 — Map tiles, new-names endpoint, topic reuse filter (orchestrator)
- What changed: Map tab uses keyless Esri Canvas tiles (CARTO now returns "API KEY REQUIRED"). New `GET /api/emerging` (contract `src/lib/emerging-types.ts`): new candidates and new satellite entities with their top 3 famous/anchor co-mentions. Topic reuse list offers only labels of 3 words or fewer.
- What it affected: `MapTab.tsx`, `emerging.ts`, `graph.ts` (exports `loadRoleMap`), `entity-ingest.ts` `loadTopicLabels`.
- Gotchas: Live `/api/graph` on 2026-11-17: 100 of 1625 nodes had a topic; topics were event-specific ("FAA funding request", 2 entities each), so the Universe showed only "Other" and "No topic". Graph nodes are all status tracked, so new untracked names never reached the map: that is why "trending new entities" disappeared. Growth ratio = recent count x (usual volume / recent volume) / usual count, which equals share now / usual share. Of 78 growing nodes, 55 were famous and many were duplicate spellings (Putin x3, Zelensky x5). Worktree helpers branch from the default branch, not the current one: push contract files first and tell helpers to fetch them. Helper tokens (Sonnet): diagnosis 94k, 95k, 77k; extraction 99k; feed 99k; emerging 114k; map UI 152k (over the 150k cap: split UI rewrites smaller next time).
- Entity map Universe now one bubble per anchor from /api/emerging; labels use real bubble radius; Growing fastest skips merged; "New near known" panel.
- Affected: src/components/entitymap/*, src/hooks/useEntityMap.ts, src/hooks/useEmerging.ts, src/lib/map-layout.ts (placeLabels).
- Gotchas: topic/cluster grouping, scope, open/close, drag, island frames, contentBand deleted. filterGraph already dropped merged nodes, so the growingFastest guard is belt and braces. Trace now shows text only (no map highlight).

## 2026-11-17 — Anchor ranking; publisher removed from Newsfeed headlines
- What changed: `EmergingAnchor` gains `type`. `anchorRank`: person/company 0, other 1, country/region/city 2, no anchor 3. Applied to anchors per item, item order in `/api/emerging`, bubble order and the "New near known" list. Newsfeed headline text drops the " - Publisher" suffix (`stripPublisherSuffix`).
- What it affected: `emerging-types.ts`, `emerging.ts`, `entitymap/universe.ts`, `newsfeed/FeedRow.tsx`, tests. Gate: tsc, 1226 tests, build pass.
- Gotchas: Operator approved the push to `main`.

## 2026-11-17 — Cause of the November LLM gap found
- What changed: Nothing in code. GitHub "Hourly ingest" had no runs between 2026-10-31 (run 1998) and 2026-11-17 (run 1999, started by hand). Workflow state is active again (updated 2026-11-17 00:59 UTC).
- What it affected: November ingest ran only from the daily Vercel cron and page ticks, so few batches were submitted (6 calls). Run 1999: 74 of 106 feeds OK, LLM used on 15 articles, month cost $0.66, no failure reasons.
- Gotchas: Articles first seen while the job was off are older than the 6-hour lookback and never get entities, topics or translations. A backfill would need a separate one-off job. 32 of 106 feeds fail; not checked.
## 2026-11-17
- Newsfeed shows English headlines for non-English articles (title_en, migration 010) with a "Translated" tag; original on hover.
- Touched llm-extract (parseTitleEn), entity-ingest (one UPDATE writes topic + title_en), feed.ts, FeedRow, feed-logic headline().
- Gotcha: vitest has no JSX transform, so FeedRow logic lives in pure headline() for testing.
## 2026-11-17 Universe: packed bubbles, name card, Track/Ignore
- Replaced the force/grid layout with packCircles (entitymap/pack.ts); added context and links to /api/emerging; new NameCard with Track/Ignore via the Newsfeed calls.
- Affected: entitymap tab, useEmerging, map-layout.ts (layoutMap deleted), stats table and countStats removed.
- Gotcha: candidate headline links come from a separate title query, since the anchor join drops articles with no tracked neighbour.

## 2026-11-17 — Entity map polish; emerging name hygiene (orchestrator)
- What changed: Universe labels always sit inside the bubble (`insideLabel`: 13 px down to 9 px, then ellipsis); outside labels removed. Bubble colour = anchor kind (person/company, other, place, none) with a legend; top 30 groups shown. `/api/emerging` drops candidate names that fail `isMatchableName` and trims a trailing dash.
- What it affected: `MapSvg.tsx`, `pack.ts`, `emerging.ts`, tests. Gate: tsc, tests, build pass. Checked with Playwright on live `/api/emerging` data from the preview.
- Gotchas: Translation (migration 010) must run in Neon BEFORE this branch reaches `main`: feed SQL reads `articles.title_en`. Helper tokens (Sonnet): translation 119k, map discovery 158k (over the 150k cap again; UI rewrites need smaller briefs).

## 2026-11-17
- Added one-off November LLM backfill: ingest tops its batch up to 400 topic-less window heads (backfill.ts, GET /api/backfill, backfill tally in ingest response).
- Affects entity-ingest.ts submit/apply stages; reprocessed articles grow hourly/edge counts only for new article_entities links, candidates and relations skipped.
- Gotcha: a head that keeps failing the LLM stays topic-less and is re-selected; delete backfill.ts and its call sites once remaining = 0.
- Orchestrator addition: `markBackfillAttempted` sets topic "Other" on window articles still topic-less after their batch resolves (or fails), so a stuck article is not re-sent every run. Helper tokens (Sonnet): 151k (over cap; idempotency work).

## 2026-11-17 — Catch-up window narrowed to Nov 10 to 16
- What changed: `BACKFILL_FROM` = 2026-11-10 (operator decision). Nov 1 to 9 skipped for budget; noted in HANDOFF-PROMPT.md.
- What it affected: `backfill.ts` and tests. Full window had 11,355 articles, estimate $7.38.
- Gotchas: Pushed to `main`; the catch-up starts on the next scheduled ingest.

## 2026-11-17
- Newsfeed: removed blue left row accent; header search now filters Newsfeed rows (matchesSearch in feed-logic.ts, searchQuery plumbed DashboardTable -> TabContent -> NewsfeedTab).
- Cause: searchQuery lived only in useDashboardTable and filtered the old items; NewsfeedTab never received it. Search covers loaded pages only.
- Entity map Universe is now a force-directed graph (UniverseGraph.tsx, pure forcegraph.ts): whole graph plus new names in one viewport, sticky side panel.
- Affected: useEntityMap (bubble/item replaced by `selected`; data is now all live nodes, filterGraph replaced by liveGraph), SidePanel, NameCard; deleted MapSvg, pack, groupByAnchor, bubbleRadius and tests.
- Gotcha: react-force-graph mutates nodes/links, so it gets copies; link ends become objects after init (endId). Not visually driven in a browser.

## 2026-11-17 — Entity map force graph: three layout attempts, stopped
- What changed: Universe is a react-force-graph-2d view (helper). Orchestrator: labels only for the top 12 new names and top 10 known entities (`pickLabelled`), bigger nodes, charge -60 / link distance 40, unlinked nodes dropped, known nodes limited to anchors of new names plus the 40 busiest (`universeNodes`).
- What it affected: `forcegraph.ts`, `UniverseGraph.tsx`, tests. Gate passes. Not pushed to `main`.
- Gotchas: Small disconnected pieces (a new name and one anchor) drift far from the core, so zoomToFit shrinks the core to a small knot. Next step with new information: add centring forces (forceX/forceY from d3-force, already installed under react-force-graph; declaring it in package.json is a stated dependency change) or lay out each component separately. Stopped after 3 attempts per CLAUDE.md. Helper committed a node_modules symlink; removed and `/node_modules` added to .gitignore.

## 2026-11-17 — Force-graph centring fixed; `followed` flag (orchestrator)
- What changed: Universe force graph gets a custom centring force (`centringForce` in `forcegraph.ts`, strength 0.2), no new dependency. Pushed to `main`. Migration 011 adds `entities.followed`; Track sets it, Ignore and Stop tracking clear it (PATCH `/api/entities/[id]` and candidate accept). Newsfeed status, "In your world", "Mentions a tracked entity", Entity map "tracked/not tracked" and dashed outlines read `followed`. On the branch only until the operator runs 011.
- What it affected: `UniverseGraph.tsx`, `forcegraph.ts`, `feed.ts` (`feedStatus`), `graph.ts` (`GraphNode.followed`), `route.ts`, `candidate-actions.ts`, `SidePanel.tsx`, `EntityLevel.tsx`, tests. Gate: tsc, 1247 tests, build pass.
- Gotchas: d3's built-in "center" force moves only the mean, so small pieces drifted out. Strength 0.08 failed on live data (1632 nodes); 0.15 borderline; 0.2 passed. feed.ts and graph.ts throw if `followed` is missing, so the tracking code must not reach `main` before 011. Old hidden tabs (Entities, Network) still show status, not `followed`. Helper tokens (Sonnet): live check 87k.

## 2026-11-17 — Duplicate names merged; rare stored names shown in Newsfeed (orchestrator)
- What changed: `soft-merge.ts` folds country prefixes (US, U.S., USA, United States; UK, U.K.) so variants group (`foldCountry`, `sharesFoldedName`). Newsfeed applies merge groups per article (`mergeArticleRows`, followed if any member is followed) and links stored candidates to an article when its raw title is in `sample_titles` (`buildTitleIndex`).
- What it affected: `soft-merge.ts`, `feed.ts`, tests. Graph and entity facts use the same groups. Gate: tsc, 1262 tests, build pass. On live graph names: 11 groups, all correct (U.S./US/USA/United States, UK, UN, US Army, US Navy, US Treasury, US Senate, AI, HIV).
- Gotchas: Neon showed "Lionfish UUV" (1 mention) and "HII" (2) were extracted; the read-time matcher missed them ("UUVs" plural; single words under 4 chars). COLA/Coca-Cola is suspected to come from the Wikidata top search hit plus copied aliases; not confirmed. Proposed next: LLM returns a Wikipedia title per entity. Helper tokens (Sonnet): feed 95k, soft-merge 83k.

## 2026-11-17 — COLA no longer resolves to Coca-Cola
- What changed: ingest name index skips all-lowercase aliases (`isNameLikeAlias` in `entity-ingest.ts`).
- What it affected: entity resolution at ingest only. Old article links to Coca-Cola stay.
- Gotchas: Neon showed Coca-Cola (284) and Coke (359) carry Wikidata aliases "cola" and "kola"; the index keys names in lowercase, so "COLA" matched.

## 2026-11-17 — Wikidata test fixtures carry the looked-up name as a label
- What changed: `wikidata.test.ts` and `fame-sweep.test.ts` fixtures now give the mocked wbgetentities hits an English label equal to the name looked up, so `hasNameForm` accepts them. Added a `hasNameForm` describe (3 cases) and a lookup case for a hit whose labels lack the name (matched:false, pageviews never called). No source or assertion changes.
- What it affected: 13 failing tests in those two files; pass now (113 passed, 8 skipped in the two files).
- Gotchas: Disambiguation fixtures label every hit that competes for the name (ICC: Q_ANTWERP and Q_ICC), or the sitelink comparison is not exercised. The default entity label is "Vladimir Putin", so any test looking up another name needs an explicit label.

## 2026-11-17 — Entity map Universe moved to sigma + graphology
- What changed: `UniverseGraph.tsx` now renders sigma (ForceAtlas2 worker runs 4 s, Louvain colours, community legend, hubs toggle). Pure helpers in `universe-view.ts`. Side panel gains "New brokers" and "New links this week". Removed `EntityLevel.tsx`, `forcegraph.ts` and their tests; `layoutEntity`/`labelText` removed from `model.ts`; `entityId`/`goEntity` removed from `useEntityMap`.
- What it affected: `EntityMapTab.tsx`, `SidePanel.tsx`, `NameCard.tsx`, `useEntityMap.ts`, `model.ts`. `lib/map-layout.ts` is now unused by the app (own test only).
- Gotchas: sigma 4 takes reducers as constructor options (no `setSetting("nodeReducer")`), so they read a ref and the view calls `refresh()`. sigma reads node attr `type` as a program name, so `paintGraph` removes it. `react-force-graph-2d` stays: `NetworkTab.tsx` still imports it. Not checked in a real WebGL browser.

## 2026-11-17 — LLM Wikipedia titles; sigma.js Entity map (orchestrator)
- What changed: LLM entities carry an optional `wiki` title (`parseWikiTitle`); ingest resolves a candidate whose `wiki` equals a stored `wiki_title` and appends the surface form as an alias (`appendWikiAliases`). Wikidata fame lookup accepts a search hit only when the name is one of its name-like labels or aliases (`hasNameForm`; `isNameLikeAlias` moved to `extract-v2.ts`). Entity map Universe is now sigma 3 + graphology: FA2 worker layout with strong gravity, Louvain colours by legend rank (others grey), label density grid, hubs hidden by default, brokers (betweenness share before vs after this week's edges) and new links in the side panel.
- What it affected: `llm-extract.ts`, `extract-v2.ts`, `entity-ingest.ts`, `wikidata.ts`, `entitymap/*`, `useEntityMap.ts`, package.json. Gate: tsc, 1276 tests, build pass. Live check with Playwright on live `/api/graph` (1,636 nodes, 5,238 edges): nodes and labels render, zoom adds labels, canvas click and broker click light the node and its neighbours.
- Gotchas: sigma 4.0.6 has a new styles/primitives engine; v3-style attributes and reducers drew edges but no nodes. Pinned sigma 3.0.2. `labelRenderedSizeThreshold` above the node size hides all labels at every zoom; use 0 and let the density grid cull. Betweenness is normalized (0..1); show it as a percentage. A wiki-resolved surface form does not resolve relations in the same run (the alias exists from the next run). react-force-graph-2d stays for the hidden Network tab. COLA cleanup SQL is in HANDOFF-PROMPT.md, not run. DEVLOG.md is 270 KB, over the 32 KB start-read limit; it needs an archive split. Helper tokens: metrics 83k (Sonnet), view 125k (Sonnet), fixtures 138k (Haiku), live check 95k (Sonnet). Rework: the view helper used sigma 4 without a browser check; one fix round.

## 2026-11-17
- Added entitymap/novelty.ts (+tests); buildGraph now carries node role/status and edge lastSeenAt/articleCount.
- Affects graph-metrics.ts consumers (additive attrs only).
- Gotcha: nodes without links get firstSeen -Infinity; reasons computed on the kept subgraph.

## 2026-11-17 — Newsfeed search queries the server
- What changed: `/api/feed` takes `q` (trim, 2..100 chars else 400; not combinable with `after`). `searchArticlePage` in `feed.ts` matches title, title_en, summary and linked entity names/aliases with ILIKE (wildcards escaped by `toLikePattern`), same ordering and `before` cursor. `useNewsfeed(searchText)` debounces 300 ms, refetches page 1 with q, pages with q, pauses polling while searching. Client-only `matchesSearch` and `fold` removed.
- What it affected: `feed.ts`, `useNewsfeed.ts`, `NewsfeedTab.tsx`, `feed-logic.ts`, their tests.
- Gotchas: source name is no longer searched (spec lists title/summary/entities only). Candidate names are no longer searched either. ILIKE '%x%' cannot use a btree; scans articles newest first and stops at LIMIT, so rare terms scan the whole table (pg_trgm GIN index proposed: migrations/012_articles_search_trgm.sql, not created).

## 2026-11-17
- Novelty View: toolbar controls, replay (sigma reducers), "(new)" label suffix, "why" line in detail panel.
- Affects EntityMapTab, UniverseGraph, SidePanel, universe-view.ts, new replay.ts and useReplay.ts.
- Gotcha: new names are marked by label suffix (no node program installed); legend counts only nodes in the filtered subgraph.

## 2026-11-17 — Entity map novelty filters; full-dataset Newsfeed search (orchestrator)
- What changed: Entity map toolbar: Novelty (top N by surprise score, default 100), Window 7/14/30 days, Hide famous, Near my tracked (1 or 2 hops), Replay by day. New names from `/api/emerging` are nodes linked to their anchors, labelled "(new)", with a "why" line in the detail panel. `/api/graph` window is 30 days. Newsfeed search sends `q` to the server (ILIKE over title, title_en, summary, entity names and aliases). Spec: docs/NOVELTY-FILTER-SPEC.md.
- What it affected: `entitymap/novelty.ts`, `replay.ts`, `EntityMapTab.tsx`, `UniverseGraph.tsx`, `SidePanel.tsx`, `useEmerging.ts`, `useReplay.ts`, `graph.ts`, `feed.ts`, `useNewsfeed.ts`, `NewsfeedTab.tsx`. Gate: tsc, 1309 tests, build pass. Live data: default view 103 nodes with 18 new names; Hide famous shows Lionfish UUV linked to U.S. Navy.
- Gotchas: No entity is followed yet, so Near my tracked is disabled with a hint. Hide famous keeps famous anchors of shown new names as context. A new name whose anchors are all hidden is dropped from the map (it stays in the side panel). Search uses leading-wildcard ILIKE (no btree index); proposed migration 012 (pg_trgm GIN) not created. Not on `main` yet. Helper tokens (Sonnet): novelty 94k, search 112k, view 98k.

## 2026-11-17 — "Pause all activity" removed from the header
- What changed: deleted `PauseActivityButton.tsx` and its use in `HeaderBar.tsx`. Login with admin and general roles noted in HANDOFF-PROMPT.md as the next step.
- What it affected: header only. `/api/activity` and the pause logic stay; activity was not paused at removal (checked live).
- Gotchas: `POST /api/activity` has no auth, so anyone can still pause by calling it. The login work should close that.

## 2026-11-17 — DEVLOG split into DEVLOG.md and DEVLOG-ARCHIVE.md
- What changed: entries 2026-08-20 to 2026-11-16 (85 entries, 254 KB) moved to `DEVLOG-ARCHIVE.md`. `DEVLOG.md` keeps 2026-11-17 on (23 KB) with a one-line pointer.
- What it affected: start-of-session reads only. HANDOFF-PROMPT.md read note updated.
- Gotchas: move entries to the archive again when DEVLOG.md passes 32 KB.

## 2026-11-17 — Login UI (docs/LOGIN-SPEC.md, UI section)
- What changed: `useSession` hook, `AdminContext` (one provider in `DashboardTable`), `AdminAuthControl` in the header, `PauseActivityButton` restored (admin only). Track/Ignore, candidate queue actions, entity status/fame edits and signal actions hidden for general.
- What it affected: HeaderBar, DashboardTable, FeedRow, EntityPopup, NameCard, EntityRow, CandidateRow, BulkActionsBar, ManagedSignalCard. A 401 shows the server's "Admin login required" through the existing `sendJson` error message.
- Gotchas: vitest 4 had no JSX transform; added `oxc.jsx.runtime: "automatic"` to vitest.config.ts so component tests can import .tsx. Context chosen over a prop because controls span six tabs. `git stash` is unsafe while the server helper edits the same tree.

## 2026-11-17 — Login server side
- What changed: `session.ts` (HMAC-SHA256 token, Web Crypto), `middleware.ts` guard (401 / 503 when env missing), `/api/login`, `/api/logout`, `/api/session`. Removed the "Unauthenticated" comment in `activity/route.ts`.
- What it affected: POST activity/candidates/candidates/bulk/signals and PATCH entities/<id> now need the `wd_session` cookie. Needs `ADMIN_PASSWORD` and `SESSION_SECRET`.
- Gotchas: `entities/[id]/route.ts` had no "Unauthenticated" comment, so nothing to remove there. Cookie is `Secure`, so login over plain http (non-localhost) will not stick. `npm ci` was needed (node_modules absent).

## 2026-11-17 — "The post" junk name; HII diagnosis (orchestrator)
- What changed: `stripFeedFooter` (xml-helpers.ts) removes the WordPress footer "The post <title> appeared first on <site>." from RSS and Atom summaries before extraction.
- What it affected: new articles from Bellingcat, Naval News, The Intercept, Atlantic Council, Zero Hedge, Foreign Policy. The existing candidate "The post" (120 mentions) stays until the operator clicks Ignore on it (that adds a dismissed entity, so it never comes back).
- HII: no entity has wiki_title "Huntington Ingalls Industries" (not tracked, not dismissed), so merge at arrival has no target. HII stays a 2-mention candidate under the 3-source / 2-day queue threshold. Fix options: operator tracks Huntington Ingalls Industries, or pool candidates by LLM wiki title (proposal, not built).
- Login: Playwright on live feed: general 0 Track/Ignore buttons, admin 362. Helper tokens: server ~102k (Sonnet), UI ~131k (Sonnet), Playwright check ~101k (Haiku), "The post" data fetch ~88k (Haiku).

## 2026-11-17 — Newsfeed untranslated headlines: title_en prompt made mandatory
- What changed: `SYSTEM_PROMPT` in `llm-extract.ts` now says title_en MUST be included for every non-English title (was "include only when not English", left to model discretion). Test asserts the wording.
- What it affected: LLM batch prompt only; no schema or UI change.
- Gotchas: Live /api/feed (50 items): all newest tick (04:25 UTC: NOS, Bild) lack titleEn because their batch is still pending (titleEn is written only when the Batches result is applied; ingest then marks them processed). One older row (Die Zeit, 03:51) lacks it in a resolved batch: model omission, or heuristic fallback (no key, 6h timeout, budget gate), which never retries. Not confirmed without DB access. Heuristic-fallback rows and the pending-batch delay are NOT fixed. Backfill SQL for old rows: none run; /api/backfill only covers topic IS NULL rows in Nov 10-16.

## 2026-11-17 — Newsfeed: drop the "In your world" box
- What changed: removed WorldBox and `worldNote`; tracked names now carry a "Tracking" pill (replacing the ✓, already listed first) and rows with a tracked entity get a left emerald accent. New `hasTracked` drives the accent and the "Mentions a tracked entity" filter.
- What it affected: FeedRow.tsx, feed-logic.ts and its test. "Not tracked yet" duplicated the entity column, so nothing replaces it.
- Gotchas: DESIGN.md defines no colour tokens; reused emerald, already the tracked colour.

## 2026-12-09 — Entities tab: Discover mockup and diagnosis
- What changed: added `docs/entities-discover-mockup.html`, a static mockup of a Discover list built from the live candidate queue. No app code changed.
- What it affected: nothing at runtime. Proposal only, waiting for operator approval.
- Gotchas: `entity_candidates` does not store extractor layer, LLM prominence or wiki title (`rollupCandidate` drops them), so the tab cannot separate LLM names from headline fragments. Live: 49 of the top 50 tracked names by growth are famous; New York is 4 entities. Wikipedia and Wikidata are blocked from cloud sessions, so the mockup's fame step was done by hand. Vercel Hobby keeps runtime logs for 1 hour only.

## 2026-12-09 — Entities tab: Following mockup and spec
- What changed: `docs/entities-mockup.html` (Discover and Following views in the live dashboard's light-mode styles, compiled Tailwind inlined) and `docs/entities-following-spec.md` (build spec). Removed the superseded `docs/entities-discover-mockup.html`. No app code changed.
- What it affected: nothing at runtime. Proposal only, waiting for operator approval.
- Gotchas: of 1,694 tracked names, 76 have a spike day in the last 14 days and 75 of those are famous, so the Following back-test had to use well-known names to show each state. Novel names live in `entity_candidates`, which keeps no time series, so a followed candidate has no history until it becomes an entity. The entity detail API series covers 7 days (`SERIES_WINDOW_DAYS`), not 30. Wikipedia matches are wrong for some names (Pentagon matched to "Pentagon (Brussels)", xAI matched to "Saintes, Charente-Maritime"). Daily counts are 24-hour windows from 10 pm UTC (hourly buckets). Tailwind CLI works with the repo config: `npx tailwindcss -c tailwind.config.ts -i src/app/globals.css --content <file> -o <out>`.

## 2026-12-09 — Entities tab: Following mockup v2 (only what is new)
- What changed: rebuilt `docs/entities-mockup.html`. Following now shows, for each followed name with news since the last visit, the best headline, outlets this week and the week before, the first wire or major outlet (Tier 1 or Tier 2), and new names with Follow pills. Added Copy this week and Email me each morning modals. Cut chips, sparklines, count tiles, rule text and the Well known tag. No app code changed.
- What it affected: nothing at runtime. Proposal only.
- Gotchas: the feed search (`/api/feed?q=`) matches the name as written, so it misses articles that spell it another way ("(Romano Floriani) Mussolini"). Candidate `sourceNames` keeps the first 10 outlets in sighting order, which can differ from publish order (Reko Diq: France 24 first by sighting, Seeking Alpha first by publish date). Tier 2 - Major Outlet covers 65 outlets, so 11 of the 13 Discover names had a wire or major outlet on their first-seen day; the column rarely shows "None yet".

## 2026-12-09 — Entities mockup v2: review fixes
- What changed: `docs/entities-mockup.html` regenerated. Discover Follow now removes the row and shows a toast; panel always shows the wire sentence when known; "Since then" counts only new outlets; xAI, Reko Diq and other names now count articles whose headline has the full name; both views use one first-wire rule (earliest by publish date); bylines and generic phrases removed from New names; tables keep a minimum width. No app code changed.
- What it affected: nothing at runtime. Proposal only.
- Gotchas: the app's entity tags miss some headlines that name the entity (Al Jazeera "sues Elon Musk's xAI" is untagged). The feed search is accent-sensitive ("Alpöge" and "Emilie" needed separate searches). The publisher-suffix regex in `candidate-match.ts` also strips real headline text such as "– Pentagon" or "- David Lisnard's surge ..."; the mockup strips an ending only when it is the outlet name or a web address. Candidate `sourceCount` can be lower than the outlets the feed shows for the same name (Hung Cao: 5 vs 7).

## 2026-12-09: Entities build spec rewritten for mockup v2
- What changed: replaced `docs/entities-following-spec.md` with the build spec for the v2 Following and Discover design (898 words). No app code changed.
- What it affected: nothing at runtime. Spec only, waiting for operator decisions.
- Gotchas: candidate Follow already exists (`acceptCandidate` inserts the entity with `followed = true`), so the spec adds only the follow receipt and `description` to it. The mockup's famous and junk labels for new names were hand judgments; the spec uses "candidate has non-empty `contexts`" as the build rule, which drops some real names (Anchorage, Megaspeed, Rebeca Grynspan). Discover's "not well known" has no automatic check: 63 candidates pass the description, 3+ outlets and 30-day filters, and 50 of them were removed by hand. The spec renames "Copy this week" and "Articles this week", because the news window starts at the last visit and equals 7 days only in the test.

## 2026-12-09 — Entities mockup v2: cut the wire/major and appears-with columns
- What changed: removed the WIRE OR MAJOR OUTLET column (both views), the APPEARS WITH column and the panel wire sentence from `docs/entities-mockup.html`; spec lists both under "Do not build". No app code changed.
- What it affected: nothing at runtime. Proposal only.
- Gotchas: the wire/major test does not separate names. 15 of 18 Following rows and 12 of 13 Discover rows had one, because Tier 2 holds 65 outlets. Appears-with repeated the what-it-is line.

## 2026-12-10 — Entities: essence review and v3 mockup (one view, new names first)
- What changed: a review panel (analyst, Palantir engineer, early-signal buyer, editor, then a data check and a critic) reduced the screen to one view: New names (Follow, Ignore) above Following, columns NAME, OUTLETS last 7 days (7 days before), HEADLINE, and a panel that lists the first article from each outlet, oldest first. Rebuilt `docs/entities-mockup.html`, added `docs/entities-spread-baseline.json`, renamed the spec to `docs/entities-spec.md` and rewrote it. No app code changed.
- What it affected: nothing at runtime. Proposal only.
- Gotchas: Ignore on a name that already exists as an entity sets `followed = true` (`candidate-actions.ts` line 74, reached from line 121); the spec fixes it. Only 3 of the 13 hand-kept names reached 10 outlets, 18, 2 and 0 days after the 3rd outlet, and Siegmund's 18 days rest on Zero Hedge as the 3rd outlet. The headline rule must prefer a headline that names the name: the busiest day's earliest article did not name the person in 4 of 13 rows. Outlet counts use every feed-search hit (Siegmund 14 (1) includes a TASS article that names him only in its summary). The baseline file keeps the spread order because articles are deleted 30 days after arrival (Colom's first articles go about Dec 11).

## 2026-12-10 — Entities mockup v4: one square per mention, two sortable counts
- What changed: rebuilt `docs/entities-mockup.html` (source in scratchpad m6). Each row draws one square per mention for 30 days, blue for an outlet's first mention; "Mentions, 7 days" and "Outlets, 30 days" sort both tables; a click on a day opens that day's articles in the panel; the panel gives each outlet's mention count. No app code changed.
- What it affected: nothing at runtime. Proposal only. `docs/entities-spread-baseline.json` is unchanged; the build now asserts that it still matches the data.
- Gotchas: Chrome draws its own ring on a focused SVG, also after a mouse click, so the strip needs `focus:outline-none` beside its `focus-visible` ring. Rows below the fold scroll inside `#root`, so Playwright must scroll a strip into view before it moves the mouse there. No Dec 9 row has an empty strip, so only gen.py tests that case. Lisnard's candidate record lists La Repubblica, which has no stored article that names him, so his outlet count can be 1 low.

## 2026-12-10 — Entities mockup v4: review fixes
- What changed: the open panel now takes focus (close button) and makes `#root` inert; closing it returns focus to the opener. The strip tooltip is an `aria-live="polite"` region. Today's day heading reads "Dec 9 until 10:30 pm UTC: ...". Sort buttons lost an unlisted hover class. The spec screen list now names the columns, the legend, the panel line, per-outlet counts and the panel focus rule.
- What it affected: `docs/entities-mockup.html` and `docs/entities-spec.md`. Nothing at runtime.
- Gotchas: once focus returns to the strip after a mouse close, the strip's focus handler showed a tooltip for the latest day that stayed on screen; it now selects a day on focus only when the strip matches `:focus-visible`. Without `text-[10px]` the 12 px sort arrow touches the label. The live `EntityPanel.tsx` has no focus handling or Escape, so the builder must add it.

## 2026-12-10 — Entities mockup v4: 30-day mention column, larger strip, counts on busy days
- What changed: added a sortable "Mentions, 30 days" column under a two-row header (Mentions 7 days and 30 days, Outlets 30 days). The strip squares grew from 4 px to 6 px (8 px apart), the stack cap went from 6 to 5, and a day above the cap shows its count (Siegmund 31 on Dec 8) in place of a bar. The legend now says "new outlet" like the tooltip. Spec updated to match.
- What it affected: nothing at runtime. Proposal only.
- Gotchas: with a cap and no count, Siegmund's 31-mention day drew one square taller than a 5-mention day, so the surge was invisible. A 7-day mention count next to a 30-day outlet count read as a contradiction (Hung Cao 3 mentions, 7 outlets); the 30-day mention column puts the matching pair side by side.

## 2026-12-10 — Entities mockup v5: levels, combine, search, snooze return
- What changed: the 30-day strip is gone. Each name now has one level (Priority, Watch, Snooze, Ignore) in four views with counts (To review, My list, Snoozed, Ignored), plus checkbox combine with a "Same as ...?" suggestion, search over all names, keys, and Undo on every action. Snooze is 7 days or until 3 new outlets name the name, and a returned name shows what changed. The spec is rewritten for an attention column, combine and separate with a link log, not_aliases, hide rules for To review, and a one-off alias review.
- What it affected: `docs/entities-mockup.html` and `docs/entities-spec.md`. Nothing at runtime.
- Gotchas: identity data is polluted. 366 aliases equal another entity's main name; "Fed" holds Russia's names and "EU" the United States' (the fame check copies Wikidata names). Stored types are wrong on 3 of 8 names to review, so the page shows no type. NYT gets no article links because candidate-match.ts drops one-word names under 4 letters. Esc that closes the dialog bubbled to the page handler and cleared the search. A bulk bar that appears above the table moved rows 62 px under the pointer.

## 2026-12-10 Entities mockup v5: Duplicates view and fixes
- What changed: `docs/entities-mockup.html` (source in scratchpad m8) has a fifth view, Duplicates (111), built from the live merge suggestions (`/api/entities/merges`, captured Dec 10, 3:31 am UTC). Each row shows the names with 14-day mentions, the shared Wikipedia page or "No shared Wikipedia page.", and Combine and Not the same; a dialog lets the owner uncheck names and pick the main name. Keys C, N and Enter act there. The keys line and the bulk bar share one sticky slot, every name opens a panel (also with no articles), a combined name takes the highest level of its names, and the Snoozed line says what came since the snooze. 229 Playwright checks pass.
- What it affected: `docs/entities-mockup.html` only. Nothing at runtime.
- Gotchas: a global `const top` in a classic script throws "Identifier 'top' has already been declared" (it clashes with `window.top`), so the helper is `topRow`. The main name differs from the app's canonical entity in 28 groups, not 27; Winnie-the-Pooh and Winnie the Pooh fold to the same words. Several groups have non-main members tied on Wikipedia match, mentions and length, so only the main name is asserted free of an A to Z tie. The level-carry rule changes two v5 checks: after a combine in search, the main name moves to My list with Watch and keeps Watch after Separate. Playwright screenshots taken right after a segment click catch the 150 ms colour transition; the run waits 300 ms first. A failing check left the browser open and node running; the runner now exits on error.

## 2026-12-10 Entities mockup v5: Duplicates review fixes
- What changed: in `docs/entities-mockup.html` (source in scratchpad m8), the 28 groups with no shared Wikipedia page now say which stored other name links them (for example "Pittsburgh Pirates is stored as another name of Pittsburgh Steelers."). The help line says how the name shown first is chosen, "in every tab" reads "everywhere in the app", the keys line explains Enter and drops "/ searches", and the mock line says that search does not look in the view and that decisions last until reload. The scroll container has scroll-pt-28, so K no longer leaves the focused row under the sticky bar. The row buttons name their group for screen readers, and the help line hides on the empty list. 231 Playwright checks pass.
- What it affected: `docs/entities-mockup.html` only. Nothing at runtime.
- Gotchas: the alias link must use foldCountry from src/lib/soft-merge.ts. With plain normalizeName, US Department of Defense and Department of War show no link (the stored name is "United States Department of Defense"). HIV and H.I.V. have no alias link; they join because the names are equal without dots. element.focus() follows scroll-padding-top, so one CSS class fixes the K case; without it 7 of 30 K presses left the row under the 112 px bar.

## 2026-12-10 — Entities: build handoff for an unattended session
- What changed: added `docs/entities-build-handoff.md`, the instructions for a new session that builds the Entities tab from the spec and mockup, starting 3:00 AM Pacific on Dec 10. Spec 3.9 now keeps the display order of `buildMergeGroups` and adds a `main-name` order for suggestions only; spec 5.1 names the bulk POST route and its middleware entry.
- What it affected: docs only. Nothing at runtime.
- Gotchas: the app reads only `DATABASE_URL`, so a build session must never set it, even to run the app; use `page.route()` fixtures instead. `scripts/migrate.mjs` splits migrations on every `;`, so migration 013 must have no DO blocks or functions. `npm test` does not type-check; CI runs `npx tsc --noEmit` first.

## 2026-12-10 Entities build, stage 1: the Ignore bug
- What changed: `resolveConflictedCandidate` (`src/lib/server/candidate-actions.ts`) now takes the status. Ignore on a name that already exists as an entity sets `status = 'dismissed'` and `followed = false`. Accept on an existing entity sets `status = 'tracked'` and `followed = true`. Fixed the stale idempotency test in `entity-ingest.integration.test.ts` (it lacked the `backfill` field).
- What it affected: POST /api/candidates and the bulk route for names that exist as entities.
- Gotchas: in a local test database, `CREATE EXTENSION pg_trgm` (migration 012) installs into the first test schema that runs, and other schemas then fail on `gin_trgm_ops`. Locally I installed it with `CREATE EXTENSION pg_trgm SCHEMA pg_catalog`. CI may hit the same race.
- Build progress: stage 1 done. Next: stage 2, item 1 (migration 013).

## 2026-12-10 Entities build, stage 2: schema and base code
- What changed: added `migrations/013_entity_decisions.sql` (levels, merge columns, `merged_links`, the event type, candidate fame columns, `candidate_articles`, the 2.4 data fixes), `src/lib/server/names.ts` (`levelColumns`, `setLevel`), the event type in every type list, the candidate `wiki_title` fill, and one `candidate_articles` link per sighting. The ingest insert of a new entity takes its status from `levelColumns`.
- What it affected: ingest writes `entity_candidates.wiki_title` and `candidate_articles` once migration 013 is applied. Nothing else changes until stage 3.
- Gotchas: the test helper `freshSchema` and `applyMigrations` now take a filename filter, so a test can seed rows before migration 013 runs. Twelve test titles that share their first six sorted words share one title signature and fold into one cluster, so the 12-outlet test uses short titles. A stored candidate `wiki_title` wins over a new LLM title, because the candidate fame check may correct it. `merged_into` uses ON DELETE SET NULL.
- Build progress: stage 2 done. Next: stage 3 (spec 3.1, 3.4, 3.8, 4.3, 4.4).

## 2026-12-10 Entities build, stage 3: levels and decisions
- What changed: `decideCandidate` replaces accept and dismiss (`candidate-actions.ts`). POST /api/candidates takes `{nameNorm, attention}` and returns `{id}`. The PATCH on /api/entities/<id> takes `attention` and maps `status` to `watch` or `ignore`, through `setLevel`. Merged names index first in the ingest registry. `mergeAliases`, `appendWikiAliases` and `canJoin` respect `not_aliases`, and `MergeEntity` has `notAliases`. `wakeSnoozed` runs in a new ingest stage, "wake-snoozed", after "process-entities". The Newsfeed and the entity map send `watch` and `ignore`. Deleted POST /api/candidates/bulk and its `GUARDED_POST` entry now, because it imported the removed functions (spec 5.1 removes it anyway).
- What it affected: every caller of POST /api/candidates and the PATCH. The old Review queue (`useCandidateQueue.ts`) still sends the old body and gets 400 until stage 6 deletes it. Do not deploy the branch before stage 6.
- Conflicts and decisions: (1) Spec 3.1 runs the inline fame check only on a new entity, so the test that asserted it on a conflict-resolved accept is gone, and `AcceptedEntity` with it. (2) The static dictionary (`entity-dictionaries.ts` line 25) gives Palestine the aliases "Gaza", "West Bank" and "Hamas". The dictionary layer still tags Gaza text as Palestine. `not_aliases` blocks only the Wikidata alias merge and grouping. I did not change the dictionary. Open question for the owner. (3) `candidate-actions.ts` `TYPES` had no user left after the route rewrite, so I deleted it.
- Gotchas: a returned name is `attention IS NULL AND returned_at IS NOT NULL`. A level change other than Snooze keeps `returned_at` and `snooze_at`, so an Undo back to no level returns the name to the same place.
- Build progress: stage 3 done. Next: stage 4 (spec 3.2, 3.3, 3.6, 3.9, 4.5).

## 2026-12-10 Entities build, stage 4: combine, separate, No, duplicates
- What changed: `src/lib/server/names.ts` has `combineEntities`, `separateEntities` (Separate, No and Undo), `combinedLevel`, `fold` and the pure `sameAs`. New routes POST /api/entities/combine and POST /api/entities/separate, both in `GUARDED_POST`. `loadMergeMembers` (`entity-facts.ts`) adds combined names to their main's group through the pure `joinCombined`. `buildMergeGroups` takes an `order` argument; only `loadMergeSuggestions` passes `main-name`. Suggestion groups are sorted by summed 14-day mentions before the limit and carry `wikiTitle`. Migration 013 also sets `followed = false` on ignored rows and clears the polluted names of "Iran -" (a stage 2 check found both).
- What it affected: the Duplicates list order and its first name. Growth of a main now counts its combined names. Nothing else changes until the screen calls the new routes.
- Conflicts and decisions: (1) Spec 3.9 item 5 asks that a combined name join its main's group in feed.ts and graph.ts too. A combined name has `status = 'dismissed'` and no article links left, so the Newsfeed never shows it; I changed only `entity-facts.ts`. The graph still draws the edges of a combined name under its own name, because `entity_edges` is not moved. Known limit, no code. (2) The display grouping joins names through a third name (union-find), so A and B can still share a group after a No between them when both match C. Known limit; spec 3.9 forbids other grouping changes. (3) Undo of a No removes the name from `not_aliases` but does not put back the alias that the No removed. Spec 3.3 asks only for `not_aliases`. (4) The routes refuse more than 50 names in one Combine.
- Gotchas: `combineEntities` computes `added` against the main's links before it moves any, so two members that both bring a new article both record it as added; Separate of one keeps the article on the main because the other still records it.
- Build progress: stage 4 done. Next: stage 5 (spec 2.3 item 2, 3.5, 3.7, then 4.1 and 4.2).

## 2026-12-10 Entities build, stage 5: To review, counts, lists and search
- What changed: `names.ts` has `isFragment`, `passesReviewBasics` and `isReviewable` (spec 3.5). New `name-mentions.ts` (`mentionStats`, `sinceStats`, `loadMentions`, spec 3.7). New `fame-sweep.ts` export `runCandidateFameSweep` (spec 2.3 item 2); the entity sweep and the candidate check share one chunk loop and one rate-limit stop. Ingest runs the candidate check after the entity sweep, as `candidateFame` in its response. New `name-lists.ts` and GET /api/names (spec 4.1) with `?q=` search (spec 4.2).
- What it affected: ingest makes up to 40 more Wikidata lookups per run, inside the same 12-second sweep budget. Nothing on screen until stage 6.
- Conflicts and decisions: (1) Spec 3.5 rule 5 names no outlet source. A candidate's outlets are its `source_names` (capped at 10), because `candidate_articles` has no links before migration 013. An entity's outlets are `outlets30` from its mentions. A candidate seen before the release can show 0 mentions in To review until it expires. (2) Spec 3.7 gives the headline as text only; the screen needs a link, outlet and date, so `headline` is `{text, link, outlet, at}` and each `firstByOutlet` entry adds `count`. (3) The 7-day window starts at UTC midnight 6 days before now, as the mockup does; the headline day is a UTC day. (4) "Roman numeral" means the whole name in capitals (VI, MDC), so "Charles III" and "DMV" pass. (5) A combined name keeps its level (spec 3.2) but shows only in its main's `alsoCalled`: every list reads unmerged entities only. (6) Search also returns famous candidates as `well_known`, so a name the candidate check called famous can be found. Handoff 4.1 says "Search finds any name", but a name with no level that is neither in To review nor famous (unknown fame, too old, under 3 outlets, a fragment) is not found; spec 4.2 is built as written. Open question for the owner. (7) The candidate check stores a matched `wiki_title` and keeps the stored one when nothing matched. (8) GET /api/names is not admin-only, like the other GET routes.
- Gotchas: run-ingest.test.ts mocks the whole fame-sweep module, so a new export must be added to the mock. A route test that reads `mock.calls[0]` sees calls from earlier tests when the mock is not reset; use `lastCall`.
- Build progress: stage 5 done. Next: stage 6 (spec 5, the screen).

## 2026-12-10 Entities build, stage 4 fixes from the verification workflow
- What changed: `combineEntities` and `splitMember` (`names.ts`) are now one SQL statement each (data-modifying CTEs), so a failure leaves no half-moved links. Combine deletes only the member links it recorded, so a link that ingest writes during a Combine is not lost. A link that a still-merged member put on the main now counts as missing from the main, so two Combines into one main, separated in either order, give back the main's own links. Tie-breaks in `sameAs` and the main-name order are explicit ifs. New tests: two Combines then Separate, No dedupe, sameAs with no articles, main-name A-to-Z tie.
- What it affected: Combine and Separate only.
- Gotchas: in a data-modifying CTE every part sees the same snapshot, so `taken` in `splitMember` still sees the `merged_links` rows that `rec` deletes; the `other.entity_id <> id` filter keeps the member's own rows out of the "another member recorded it" check.
- Build progress: stage 6 in progress (spec 5). Pure helpers (`src/components/names/name-format.ts`) and request steps (`name-requests.ts`) are written and tested.

## 2026-12-10 Entities build, stage 6 checkpoint (WIP, pushed ee519e1)
- What changed: the names screen (`src/components/names/`) replaces the Review queue as the Entities tab default. The Review queue, GET /api/candidates, the tab count, `MergesView` and `SegmentedControl` are gone. Stage 5 fixes from its verification run: `loadSinceSnooze` (one aggregate query over every link) replaces `sinceStats`, so an outlet seen before the 30-day window is not new and the mention load stays at 30 days; search sorts by place before its 50-match cap and returns `attention`; the candidate fame check does nothing after the deadline; `busiestDay` uses explicit ifs.
- What it affected: the Entities tab, HeaderBar, TabContent, useDashboardTable, GET /api/names.
- Build progress: stage 6 (spec 5) code written, tests pass. Next: check the screen with Playwright against the mockup at 1440 px, then the stage 6 verification run.

## 2026-12-10 Entities build, stage 6: the screen
- What changed: the Duplicates reason line now says which name is stored as another name of which (`storedAlias` on each GET /api/entities/merges group, `storedAliasText`). `foldCountry` in `soft-merge.ts` is exported; the grouping is unchanged. The candidate fame test used a fixed deadline of 12:01 UTC against the real clock and failed after that time; it now uses a deadline that never passes.
- What it affected: GET /api/entities/merges (one new field), the Duplicates view.
- Screen check: Playwright on `next dev` (no `DATABASE_URL`, fixture answers built from the mockup data) at 1440 px. All five views, the panel, the bulk bar, the toast, search and both dialogs match the mockup. 15 key and button checks pass: J, X, W, Z, Enter, Esc, /, C, Enter in the dialog, a group row click, N, and a reader sees no Duplicates, no checkboxes and no level buttons.
- Decisions made alone: (1) A Combine closes the panel. (2) A search match opens the reduced panel (spec 5.12). (3) A full row with no mention in 30 days shows "No mentions in the last 30 days." in the panel. (4) The keys line is hidden for a reader, because a reader has only J, K, Enter and /. (5) Duplicates is admin-only (spec 5.3). (6) The "Tracked" link sits below the rows, and the segments stay on screen in the Tracked view. (7) The toast is centered at the bottom, as in the mockup; ErrorToast moved to z-[60] so it shows above the panel. (8) The client no longer sorts search matches; the server does. (9) The useCandidateQueue snapshot tests were removed with the hook.
- Gotchas: a test that passes a fixed deadline to code that reads `Date.now()` breaks once the wall clock passes it.
- Build progress: stage 6 done. Next: the stage 6 verification run, then stage 7 (spec 6, `scripts/alias-review.mjs`).

## 2026-12-10 Entities build, stage 7: alias review script (spec 6)
- What changed: new `scripts/alias-review.mjs`. It takes one base URL, sends GET /api/entities?sort=name&limit=200&offset=N one page at a time, and writes `alias-review.csv` in the current folder. Rows: Federal Reserve with Fed and European Union with EU first, then each alias that equals, after `normalizeName`, the name of an entity of another type. One row per pair of entities. New test `src/lib/server/__tests__/alias-review.test.ts`.
- What it affected: nothing in the app. The script was run only against a local stub server, never against the live site.
- Conflicts and decisions: (1) Plain node cannot load `extract-v2.ts`, so the script holds a copy of `normalizeName`; a test checks that the copy gives the same result as the app. (2) In each row the entity that holds the alias is the main and the entity with that name is the member, so a Combine keeps the main's name. (3) GET /api/entities has no level or `merged_into`, so the CSV shows each entity's `status` (an ignored or combined name is "dismissed"). (4) A field that starts with = + - or @ gets a leading ' so a spreadsheet does not run it as a formula. (5) Spec 6.3 (apply the marked rows) is not built: it needs the owner's marks first. A later session applies each Combine with POST /api/entities/combine and writes `migrations/014_alias_review.sql`. A Remove must also add the alias to `not_aliases`, because the fame check adds Wikidata aliases back after 30 days.
- Build progress: stage 7 done. Next: stage 8 (spec 7.1 script, then the owner report).

## 2026-12-10 Entities build, stage 8: release test 7.1
- What changed: new `src/lib/server/__tests__/fame-release.test.ts`. It reads the 13 kept names from `docs/entities-spread-baseline.json` and the 50 removed names from the JSON file named by `FAME_REMOVED_NAMES`, looks each name up with the app's `lookupWikidataFame` as of the baseline time, and passes at 40 famous removed names and 11 not famous kept names. A failed lookup counts as a miss. Without `FAME_REMOVED_NAMES` the network part skips; the tally tests always run.
- What it affected: nothing in the app. `npm test` makes no network call.
- Conflicts and decisions: (1) Handoff stage 8 asks for a script, but a plain node script cannot load `wikidata.ts`, and a copy would test other code; it is a vitest file. (2) The 50 removed names (and the 63-candidate set) are not in the repository or its history, so the test was not run (handoff stage 8). The owner must supply the 50 names. (3) The baseline has no `wiki_title`, so the test looks up display names only, while the app's candidate check looks up `wiki_title` first. (4) The file must hold exactly 50 names, so the 40-of-50 bar keeps its meaning. Spec 7.2 is the owner's task.
- Build progress: stage 8 test written. Next: fix the stage 6 verification findings, verify stages 7 and 8, then the owner report.

## 2026-12-10 Entities build: verification fixes for stages 6, 7 and 8
- What changed: Undo is safe. Z while a request runs is refused with a message and keeps its entry; a failed Undo goes back on the stack; a partly failed action keeps the Undo of its finished steps (`StepsError` in `name-requests.ts`); an action started while another runs is refused with "The last change is still being saved. Try again in a moment.". Undo of a Combine puts back the main's level (the combine answer now has `previousLevel` and `level`); Undo of a Separate removes the stored No, then combines; Undo puts the cursor back on the restored row when it shows (mockup undo()). The cursor finds the row that takes its place after J, K, a click or the panel (the reducer keeps the row keys of the last reload). A No on a candidate and a Same-as Combine clear the selection and close the panel; level keys in the panel use the reloaded item; the Combine dialog takes the 30-day count of a search pick from its list row. Keys and focus moves skip every text field, also the header's password field. After a logout the view leaves Duplicates, the merge groups clear and the toast has no Undo. GET /api/names rows and matches are checked field by field (`name-shapes.ts`); merge groups need a main id and 2 or more names. Alias review: one row per main, alias and member, so each direction of a pair gets a row; the fixed pairs use every entity with each name; the CSV starts with a byte order mark for Excel; the script runs through a symlink. Release test 7.1 uses the batch lookup first, as the app does, retries a failed lookup 3 times, and fails as inconclusive when a lookup still fails.
- What it affected: the names screen, `useNames.ts`, `useMergeSuggestions.ts`, POST /api/entities/combine (two new answer fields), `scripts/alias-review.mjs`, `fame-release.test.ts`.
- Decisions made alone: (1) The client has its own `isLevel` in `components/names/types.ts`, because client code may import server modules as types only. (2) Merge groups are checked although the server cannot send a bad one (both skeptics said so): CLAUDE.md asks for shape checks at module boundaries.
- Known limits (need an owner decision, not built): (1) Undo of a level change cannot put back `snooze_at` and `returned_at`, because the PATCH takes a level only. A returned name that gets S and then Z can fall out of every list and search; it is still under the Tracked link. (2) Undo of a level on a To review candidate leaves an entity whose fame is unknown and that has no links before the release, so it can leave To review until the fame sweep and new articles bring it back.
- Gotchas: run `next build` only with `next dev` stopped: both use `.next`.
- Build progress: verification fixes done. Next: screenshots for the owner report, then the report.
- Report: `docs/entities-build-report.md` with screenshots in `docs/entities-report/` (Playwright on `next dev`, fixture answers from the mockup data, 1440 px at scale 2, reduced to 256 colors: 1.2 MB in total). The Playwright run at 8b3cfe8: 16 key and button checks pass, also keys typed in the header password field; a stateful check shows the cursor moves to the next row after W and back to the restored row after Z.
- Build progress: report written. Next: the verification run of 8b3cfe8, then the final summary.

## 2026-12-10 Entities build: cursor fixes from the review of 8b3cfe8
- What changed: the screen's commands moved from `NamesScreen.tsx` to `screen-commands.ts` (`makeCommands` takes a narrow `CommandData` and the row keys on screen), with unit tests for each branch. After a Combine the cursor goes to the main name only when it shows; else a Same-as Combine leaves it on the combined row, so the next row takes its place. Before this fix the cursor fell back to row 1 when the main was in another view. The row of an Undo gets the cursor at once when it already shows. A waiting Undo row is forgotten when the owner moves the cursor, opens a panel or sorts. Z clears the selection only when an Undo can run.
- What it affected: the names screen only.
- Verification: the review run of 8b3cfe8 hit the usage limit; 1 of its 4 reviewers finished. I checked its 4 findings against the code myself; all 4 were real and are fixed here. Playwright: 16 behavior checks, the 3 cursor checks and a new logout check (an admin on Duplicates logs out and lands on To review with no checkboxes) pass.
- Gotchas: after a worker restart PostgreSQL is down, and the integration tests fail with ECONNREFUSED; run `service postgresql start`.
- Build progress: fixes done. Next: a full review run of 202fd00 to this commit, then the final summary.

## 2026-12-10 Entities build: fixes from the review of 202fd00 to 6e3d8f4
- What changed: (1) One cursor rule replaces the earlier special cases. Each action and each Undo records a target row (key and name, `Focus` in `components/names/types.ts`). The reducer holds it (`want`) until the next reload of the rows on screen, then gives the cursor to that row if it shows: same key, or for a former candidate, the same name on an entity row. The owner's own cursor moves, a panel, a sort, a view change or a search drop the target. Z sets an "undo" mark; a move while the Undo runs drops the mark, so a late Undo does not take the cursor. The keep step now runs on every reload of the visible data, not only when the row keys change. (2) Undo of a Separate combines again and then puts back the main's level, so the Undo does not raise it. (3) A failed Undo goes back on the stack only when a retry can work: answers 400, 404 and 409 drop it with "This change can no longer be undone." (4) A No against a candidate Same-as name clears the selection. (5) `useNameActions` is split (`useStepRunner`) to keep each function under 50 lines. (6) Release test 7.1: the timeout comes from the retry and request constants (about 50 minutes at worst), each verdict prints when it is known, and the lookups and the pause are parameters with unit tests. (7) Report: "Inconclusive" in test 7.1 means network failures; two new known limits (Undo of a No does not put back the removed other names; names first seen before the release show 0 mentions for older articles); the Not the same line points to open question 3.
- What it affected: the names screen, `name-requests.ts`, `useNames.ts`, `fame-release.test.ts`, `docs/entities-build-report.md`.
- Decisions made alone: (1) 400, 404 and 409 are the final answers for an Undo; 401, 5xx and network errors keep it for a retry. (2) A candidate target is found by name because a Combine or a No gives it a new entity key.
- Verification: review run wf_2cad2c1c-a9d found 14 issues; 13 were confirmed and all 13 are fixed here. tsc, 1674 tests (1 skip) and the build pass. Playwright: 16 behavior checks, 3 cursor checks, 2 logout checks and 3 new checks with slow answers (the Combine main gets the cursor at the reload; a move during an Undo keeps its row; an Undo with no move returns to its row) pass.
- Build progress: fixes done. Next: a final review run of this commit, then the final summary.

## 2026-12-10 Entities build: fixes from the review of 6e3d8f4 to 2f32fd6
- What changed: (1) A Combine's cursor target now waits like an Undo's: Combine sets a "pending" mark, and the main becomes the target only after its requests finish, so a reload from the previous action that lands during the Combine cannot use up the target (actions `pending` and `settled` replace `want`, `undoing` and `undone`; `run` resolves to true when every step ran). (2) The Undo of a Separate is 3 steps of one request each: remove the No, combine again, then PATCH the main back to its level at the Separate when the combine answers another level. The panel passes that level. A retry after a failed PATCH sends only the PATCH, and a retry after a combine that the server applied in part still restores the level. (3) `useCursor` is exported with a narrow parameter and has a hook test: it sends the rows to the reducer at each reload, also with the same keys. `visibleOf` tests check `names` and `source` in each branch. (4) Report: "Inconclusive" in test 7.1 means a lookup failed for any reason; the message lists each reason, and only timeouts, network errors, 429 and 5xx are worth a second run. This corrects the earlier entry that said network failures only. Undo of a Separate also loses the other names that its No removed.
- What it affected: the names screen, `name-requests.ts`, `name-commands.ts`, `NamePanel.tsx`, `useNames.ts`, `docs/entities-build-report.md`.
- Decisions made alone: (1) The level restore after a Separate's Undo PATCHes only when the level differs, because a PATCH to Snooze restarts the 7 days. (2) A stale reload that lands in the few milliseconds between the end of a Combine and React's next render can still take the target; closing that gap needs a version stamp on each reload, which is more code than the gap is worth.
- Verification: review run wf_f66c1fe1-dd4 (15 agents, no errors) found 5 issues; both skeptics confirmed each; all 5 are fixed here. tsc, 1681 tests (1 skip) and the build pass. Playwright: 16 behavior checks, 3 cursor checks, 2 logout checks and 3 slow-answer cursor checks pass.
- Build progress: fixes done. Next: a last review of this commit, then the final summary.

## 2026-12-10 Entities build: fixes from the review of 2f32fd6 to 984a20c
- What changed: the Undo command moved out of `makeCommands` (`undoLast`), so the function is 39 lines. New tests follow the main's level from the panel to the Separate's Undo: a NamePanel render test, a screen command test that runs the steps given to `run` and their undo, and a name command test that checks the level PATCH.
- What it affected: `screen-commands.ts` and tests only. No change in behavior.
- Verification: review run wf_c23d14ee-aac (8 agents, no errors) found no behavior defect and 2 rule or test gaps; both skeptics confirmed each; both are fixed here. tsc, 1682 tests (1 skip), the build and 24 Playwright checks pass.
- Build progress: all stages built and verified. Next: the owner applies the go-live steps in `docs/entities-build-report.md` section 2.

## 2026-12-10 Entities build: the owner's answers to the open questions
- What changed: (1) Hamas is no longer a built-in alias of Palestine, and migration 013 moves Hamas to Palestine's not_aliases with Gaza and West Bank. Gaza and West Bank stay in the built-in list. (2) Undo puts back the snooze dates: `setLevel` returns the dates from before the change and takes optional dates to restore; PATCH `/api/entities/:id` accepts `snoozeAt` and `returnedAt` (both, and only with `attention`) and answers `before`; combine answers `previousDates`. The Undo of a level and of a Separate sends them back. (3) Report section 2 rewritten as plain steps for the owner (Neon SQL Editor, GitHub merge page, requests to send to a Claude Code session). Open questions 2 and 3 rewritten with examples. (4) Spec section 8 item 8: topics with parts.
- What it affected: `entity-dictionaries.ts`, migration 013, `names.ts`, the combine and `[id]` routes, `name-requests.ts`, the report and the spec.
- Decisions made alone: (1) The Undo of a level on a candidate stays a plain PATCH to no level, because a candidate has no snooze dates. (2) Topics with parts is a Later item (handoff 8.4). Evidence for it: the built-in list joins cities, places and groups to countries and regions (Paris to France, Gaza to Palestine, Taliban to Afghanistan, Donetsk to Donbas). Hezbollah and Brussels also stand under a country, but the extractor loads ORG_DICT after COUNTRY_DICT, so it tags Hezbollah as its own entry and Brussels as European Union.
- Gotchas: the candidates route test fakes SQL by matching its text, so the new SELECT of `setLevel` needed a new match.

## 2026-12-10 Entities build: fixes from the review of 2f612f0 to 5aa6080
- What changed: (1) Combine always answers the main's snooze dates (`previousDates` is never null). A combine never writes them, so they are the dates to restore. Before this, a retried Undo of a Separate, whose first try had raised the main, got null dates and restarted the main's snooze. The Separate Undo now holds the whole combine answer and fails loudly if its level step runs without it. (2) The PATCH route and the client accept only the ISO date form that the server answers. `Date.parse` also takes "1" and "Nov 20", which PostgreSQL refuses, so such a date gave 500. (3) Tests for malformed `before` and `previousDates` answers. (4) Docs: spec 2.4 names Hamas; spec 8 item 8 states a rule in place of a wrong list; report step 3 gives Fed and Federal Reserve as a Combine example, not a wrong alias; report step 4 says to allow the Wikimedia hosts; open question 1 includes well-known names.
- What it affected: `names.ts`, the `[id]` route, `name-requests.ts`, their tests, the spec, the report.
- Verification: review run wf_1fab0671-2b3 (21 agents, no errors) found 9 issues; both skeptics refuted 1; 8 are confirmed and fixed here (one had a split vote: the Wikimedia hosts note).
- Build progress: done. Next: the owner applies the go-live steps in `docs/entities-build-report.md` section 2.

## 2026-12-10 Entities build: fixes from the review of 5aa6080 to 7a72ce7
- What changed: (1) The guard in the level step of a Separate's Undo now throws a final error (409), so a step that can never run leaves the Undo stack with "This change can no longer be undone." A test reaches the guard. The guard cannot fire in the current step order. (2) The DEVLOG evidence line said the extractor tags Brussels as its own entry; it tags Brussels as European Union. Spec 8 item 8 now also covers that alias (the seat of an organization).
- What it affected: `name-requests.ts` and its test, the spec, this file.
- Verification: review run wf_86cd492b-b2d (6 agents, no errors) found 2 issues; both skeptics confirmed each; both are fixed here.
- Build progress: done. Next: the owner applies the go-live steps in `docs/entities-build-report.md` section 2.
