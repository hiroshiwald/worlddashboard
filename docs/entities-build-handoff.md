# Build the new Entities tab

Build the Entities tab that `docs/entities-spec.md` describes and `docs/entities-mockup.html` shows, in the repository hiroshiwald/worlddashboard. Start from the latest commit of branch `claude/wonderful-carson-dtf7av`. Use ultracode: run a workflow for each stage, and verify each stage before you start the next.

## 1. Start time

1. Check the time. If it is before 3:00 AM Pacific on Thursday, December 10, 2026, schedule this session to resume at `2026-12-10T03:00:00[America/Los_Angeles]` with `send_later`. Then stop. Do no other work before that time.
2. If you cannot schedule, stop and tell the owner.

## 2. What the tab is for

The Entities tab helps one owner find little-known people, companies and concepts early, and track them. Every name on the tab needs a decision or carries one. A decision applies to every spelling of the name and to every future article. The machine never overrides it. The machine removes the noise it can judge alone (fragments, well-known names, other spellings), so the owner reviews about 3 to 4 new names a day.

## 3. Read first

1. `CLAUDE.md` (coding rules) and `DESIGN.md` (screen rules).
2. `docs/entities-spec.md`. It is the build plan and the source of truth.
3. `docs/entities-mockup.html`. It is the target screen. Open it with Playwright and use every button and key.
4. The last 8 entries of `DEVLOG.md`.
5. Read this file again after any context compaction.

## 4. Decisions already made

Do not reopen these decisions.

1. The tab has five views, each with a count: To review, My list, Snoozed, Ignored and Duplicates. Search finds any name.
2. Each name has one level: Priority, Watch, Snooze or Ignore. A name with no level is in To review. Every action has Undo.
3. Snooze lasts 7 days, or ends sooner when 3 new outlets name the name. A returned name shows its change since the snooze.
4. Combine and Not the same are stored. They outrank the fame check and the alias import. The machine suggests combines and never combines alone. Until the owner decides a group, the display grouping in `src/lib/soft-merge.ts` stays as it is.
5. The screen shows no entity type, because stored types are often wrong (Reko Diq, Airshow China and United Fidelity Bank are stored as person). The screen has no 30-day graph.
6. Only an admin sees the actions.

## 5. Review

1. Run a workflow that checks the spec against the code and the mockup: every cited file and line, every rule, every endpoint and every test. List each gap or conflict.
2. Decide each one yourself. Choose the least code that meets the spec. Write each decision in `DEVLOG.md`.
3. Stop and ask the owner only before a step in section 8.

## 6. Build stages

Do the stages in this order. In each stage: write the tests first, build, run `npm test` and `npm run build`, run the app and check the result in the browser, commit, push, and add a `DEVLOG.md` entry.

1. The Ignore bug: Ignore on a name that already exists as an entity marks it followed (`src/lib/server/candidate-actions.ts` line 74). Spec section 3.1.
2. Migration `013_entity_decisions.sql`: spec section 2, with the data fixes of section 2.4. Write the file. Do not apply it to the production database.
3. Levels, decisions and their endpoints: spec sections 3.1, 3.4, 3.8 and 4.1 to 4.4.
4. Combine, Separate, No and Duplicates: spec sections 3.2, 3.3, 3.6, 3.9 and 4.5.
5. The To review rules, the counts and the candidate fame check: spec sections 2.3, 3.5 and 3.7.
6. The screen: spec section 5. Compare screenshots of the app with the mockup at 1440 px wide.
7. The alias review list: spec section 6. Make the list from the public API (`/api/entities`) and save it as a file for the owner. Do not apply it.

## 7. Test setup

1. Install PostgreSQL in the container. Set `TEST_DATABASE_URL` to it, as `.github/workflows/test.yml` does, so the integration tests run and do not skip.
2. Never point a test, a script or `scripts/migrate.mjs` at `DATABASE_URL`.

## 8. Do not do

1. Do not write to the production database. Do not run `scripts/migrate.mjs`.
2. Do not open a pull request, merge to main, or change deployment settings.
3. Do not delete data, aliases or entities, except in a migration file that the owner applies.
4. Do not build the items in spec section 8 (Later).

## 9. If the session stops

A usage limit can stop the session. After each stage, commit and push, and write the next step in `DEVLOG.md`, so that a new session can continue from there.

## 10. Report to the owner

The owner is not technical. At the end, write in plain English:

1. What works now, with a screenshot of each view.
2. What the owner must do to go live, in order. For example: apply migration 013, merge the branch, deploy.
3. What you decided alone, and each open question.
