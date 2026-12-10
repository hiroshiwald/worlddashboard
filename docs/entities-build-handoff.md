# Build the new Entities tab

Build the Entities tab that `docs/entities-spec.md` describes and `docs/entities-mockup.html` shows, in the repository hiroshiwald/worlddashboard. Start from the latest commit of branch `claude/wonderful-carson-dtf7av`. Work unattended: the owner is asleep and does not answer during the run.

## 1. Start

1. Check the time. If it is before 3:00 AM Pacific on Thursday, December 10, 2026, schedule this session to resume at `2026-12-10T03:00:00[America/Los_Angeles]` with `send_later`. Then stop. Do no other work before that time. If you cannot schedule, stop and tell the owner.
2. Read the last entry of `DEVLOG.md`. If it names a next step of this build, continue from that step.
3. Read this file again after any context compaction.

## 2. What the tab is for

The Entities tab helps one owner find little-known people, companies and concepts early, and track them. Every name on the tab needs a decision or carries one. A decision applies to every spelling of the name and to every future article. The machine never overrides it. The machine removes the noise it can judge alone (fragments, well-known names, other spellings), so the owner reviews about 3 to 4 new names a day.

## 3. Read first

1. `CLAUDE.md` (coding rules) and `DESIGN.md` (screen rules).
2. `docs/entities-spec.md`. It is the build plan and the source of truth.
3. `docs/entities-mockup.html`. It is the target screen. Open it with Playwright. At each stage, try the buttons and keys that the stage builds.

## 4. Decisions already made

Do not reopen these decisions.

1. The tab has five views, each with a count: To review, My list, Snoozed, Ignored and Duplicates. Search finds any name.
2. Each name has one level: Priority, Watch, Snooze or Ignore. A name with no level is in To review. Every action has Undo.
3. Snooze lasts 7 days, or ends sooner when 3 new outlets name the name. A returned name shows its change since the snooze.
4. Combine and Not the same are stored. They outrank the fame check and the alias import. The machine suggests combines and never combines alone. Until the owner decides a group, the display grouping in `src/lib/soft-merge.ts` stays as it is. A combined entity joins its main's members in that grouping. Make no other change to it.
5. The screen shows no entity type, because stored types are often wrong (Reko Diq, Airshow China and United Fidelity Bank are stored as person). The screen has no 30-day graph.
6. Only an admin sees the actions.

## 5. How to work

1. At the start of each stage, check the files and lines that the stage's spec sections cite. Write only the conflicts in `DEVLOG.md`, with your decision.
2. Use the Workflow tool for the checks and the verification of each stage. Do the main code edits yourself.
3. Never ask the owner during the run. For an open question, choose the option with the least code, write it in `DEVLOG.md`, and continue. When a step needs an action from section 8, skip the step, write it in `DEVLOG.md` and in the report, and continue with the next stage.
4. Write the tests first. Before each commit, run `npx tsc --noEmit`, `npm test` and `npm run build`.
5. Commit and push after each spec section whose tests pass, and at least every 60 minutes. Use a WIP message for unfinished work, and FAILING in the message when a test fails. After each push, write in `DEVLOG.md` the stage, the section done and the next section.

## 6. Build stages

Do the stages in this order.

1. The Ignore bug. Ignore on a name that already exists as an entity marks it followed (`src/lib/server/candidate-actions.ts` line 74). Spec section 3.1.
2. Schema and base code.
   1. Write `migrations/013_entity_decisions.sql`: spec sections 2.1 items 1 to 3, the 2.2 constraint, the 2.3 columns and table, and 2.4. Write plain statements only: no `;` inside a statement, string or comment, no DO blocks and no functions, because `scripts/migrate.mjs` and the test helper split the file on every `;`. Test the 2.4 data fixes in an integration test.
   2. Write the code of 2.1 items 4 to 6 (`levelColumns` in `src/lib/server/names.ts`), 2.2 (the `event` type in each listed file) and 2.3 items 1 and 3 (the `wiki_title` fill and the `candidate_articles` links).
3. Levels and decisions: spec sections 3.1, 3.4, 3.8, 4.3 and 4.4.
4. Combine, Separate, No and Duplicates: spec sections 3.2, 3.3, 3.6, 3.9 and 4.5.
5. To review and the lists: spec section 2.3 item 2 (the candidate fame check), 3.5 and 3.7, then 4.1 and 4.2.
6. The screen: spec section 5. Compare screenshots of the app with the mockup at 1440 px wide.
7. The alias review: spec section 6. Write `scripts/alias-review.mjs`. It takes a base URL as its only argument, makes read-only GET requests to `/api/entities`, and writes the list of spec 6.1 as a CSV file. Do not run it against the live site.
8. The release tests: spec section 7. Write 7.1 as a script that reads `docs/entities-spread-baseline.json`. Run it only if every input it needs is in the repository. Spec 7.2 is a task for the owner.

## 7. Test setup

1. Install the PostgreSQL server in the container. Create a database and set `TEST_DATABASE_URL=postgresql://postgres:test@localhost:5432/test`, as `.github/workflows/test.yml` does, so that the integration tests run and do not skip.
2. Never set `DATABASE_URL` in this session, also not to run the app. The app reads only `DATABASE_URL` (`src/lib/server/db.ts`), so that would connect it to the production database.
3. To check the screen, run `next dev` with `DATABASE_URL` unset, and with `SESSION_SECRET` and `ADMIN_PASSWORD` set to throwaway values. In Playwright, answer `/api/names`, `/api/entities/merges` and the POST endpoints with `page.route()` fixtures, as `DEVLOG-ARCHIVE.md` line 1950 describes.
4. Check the server code with the integration tests on `TEST_DATABASE_URL`.

## 8. Do not do

1. Do not write to the production database. Do not run `scripts/migrate.mjs`.
2. Do not open a pull request, merge to main, or change deployment settings.
3. Do not delete data, aliases or entities, except in a migration file that the owner applies.
4. Do not build the items in spec section 8 (Later).

## 9. Report to the owner

The owner is not technical. At the end, write in plain English:

1. What works now, with a screenshot of each view.
2. What the owner must do to go live, in order: apply migration 013, merge the branch, deploy, run `scripts/alias-review.mjs` against the live site, and run spec tests 7.1 and 7.2 and report the result.
3. What you decided alone, each step you skipped, and each open question.
