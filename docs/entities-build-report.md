# Entities tab: build report

Built on December 10, 2026, on branch `claude/sharp-bell-cmvmm8`. The plan was `docs/entities-spec.md` and the target screen was `docs/entities-mockup.html`.

## 1. What works now

The Entities tab now opens on a list of names to decide. Each name has one level: Priority, Watch, Snooze or Ignore. A name with no level waits in To review. Every action shows a message with Undo. Z also undoes, one action at a time, and the cursor goes back to the name. If a request fails, the screen shows the error and reloads, and Undo still works for the part that was saved. Only you, when you are logged in as admin, see the checkboxes, the buttons, the keys and the Duplicates view.

The screenshots below use the sample names from the mockup. This build never connected to your database, so the counts are not your real counts.

### To review

New names that need a decision: little-known names that 3 or more outlets named, with no level yet. A name that comes back from a snooze shows what changed since you snoozed it. A name that is probably another spelling of a name on screen shows "Same as ...?" with Combine and No.

![To review](entities-report/review.png)

### My list

The names you marked Priority or Watch.

![My list](entities-report/mylist.png)

### Snoozed

A snoozed name stays here for 7 days, or until 3 new outlets name it. Then it goes back to To review.

![Snoozed](entities-report/snoozed.png)

### Ignored

The names you ignored, A to Z. Ignore applies to every spelling of the name and to every future article.

![Ignored](entities-report/ignored.png)

### Duplicates

Groups of names that may be one thing. Combine counts all their articles under the first name. Not the same keeps them apart, and the app does not suggest them together again, with one exception (open question 2). A click on a row lets you uncheck a name or pick the main name.

![Duplicates](entities-report/duplicates.png)

![Duplicates: pick the names to combine](entities-report/group-dialog.png)

### The name panel

Enter, or a click on a name, opens its panel: the mention count, the first article from each outlet, and the level buttons.

![Name panel](entities-report/panel.png)

### Search

The search box finds a name in every view and says where it is.

![Search](entities-report/search.png)

### What a visitor sees

A visitor who is not logged in sees the lists, but no buttons, no checkboxes and no Duplicates view.

![Visitor view](entities-report/reader.png)

### Other changes

- The old Review queue and the count on the Entities tab are gone. The old table of tracked names is still there: click "Tracked" below the list.
- Each news run now checks new names against Wikipedia, so well-known names (for example, famous politicians) do not reach To review.
- Combine, Separate and Not the same are stored. The app never combines names by itself.
- Keys: J and K move, X selects, Enter opens, P, W, S and I set the level, C combines the selected names, Z undoes, and / searches. In Duplicates, N marks a group as not the same.

## 2. What you must do to go live

Do these steps in this order. Steps 1 and 2 must be done on the same day: step 1 first.

### Step 1: Add the new parts to your database

The new screen saves levels and other data in new places in your database. You add them once, by hand, as you did for earlier updates.

1. Open this page: https://github.com/hiroshiwald/worlddashboard/blob/claude/sharp-bell-cmvmm8/migrations/013_entity_decisions.sql
2. Click the "Copy raw file" button (two squares, above the text, on the right).
3. Log in to Neon at https://console.neon.tech and open the project of the site.
4. Click "SQL Editor" in the left menu.
5. Paste the text into the editor. Click "Run".
6. Delete the text in the editor. Paste this line, then click "Run":

   ```sql
   INSERT INTO schema_migrations (version, applied_at) VALUES ('013_entity_decisions.sql', now());
   ```

   This line records that the update is done, so it is never added twice.

7. If a red error shows at any point, stop. Do not run it again. Send the error text to a Claude Code session.

The site that runs now keeps working after this step.

### Step 2: Put the new code on the live site

1. Open https://github.com/hiroshiwald/worlddashboard/compare/main...claude/sharp-bell-cmvmm8
2. Click "Create pull request", then "Create pull request" again.
3. Wait until the checks at the bottom show a green tick. This takes a few minutes. If a red cross shows, stop and send the page link to a Claude Code session.
4. Click "Merge pull request", then "Confirm merge".
5. Wait about 5 minutes. The site updates by itself.
6. Open https://worlddashboard.vercel.app/ and click the Entities tab. You see the new screen.

### Step 3: Check the other names of each name

Some names hold another name by mistake, and some things have two entries. Do this step before you use Combine in Duplicates, because a name that is already combined cannot be combined again.

1. Start a Claude Code session on the repository worlddashboard. Send it this request:

   > Run `node scripts/alias-review.mjs https://worlddashboard.vercel.app` and send me the file alias-review.csv. It only reads the site.

   If the session asks to allow the address worlddashboard.vercel.app, allow it.

2. Open the file in Google Sheets or Excel. Each row is one name and one of its other names. In the first column ("decision"), write one word on each row:
   - **Combine**: the two names are one thing, for example "Fed" and "Federal Reserve". Count them together.
   - **Remove**: the other name belongs to another thing, for example "Hezbollah" as another name of "Lebanon". Take it away.
   - **Keep**: the other name is right. Change nothing.
3. Save the file. Send it to a Claude Code session with this request:

   > Apply my marks in this alias review file, as docs/entities-spec.md section 6.3 says.

   The session then gives you a second database update for the Remove rows. Add it as in step 1. It also gives you the steps for the Combine rows.

### Step 4: Test the well-known-name check (test 7.1)

This test checks that the app removes the same well-known names that you removed by hand from the December 9 list.

1. Find the 50 names that you removed from the December 9 list.
2. Start a Claude Code session on the repository worlddashboard. Send it the 50 names and this request:

   > Run release test 7.1 with these 50 names, as docs/entities-build-report.md section 2 step 4 says. Tell me the two numbers and whether it passed.

   If the session asks to allow the addresses www.wikidata.org and wikimedia.org, allow them. The test looks up each name there.

The test can take up to 50 minutes. It passes when the app calls 40 or more of your 50 names well known, and 11 or more of the 13 names you kept not well known. If it says "Inconclusive", the session tells you if you can run it again later.

For the session: put the names in a file as a list, for example `["John Bolton", "Christine Lagarde"]`, then run `FAME_REMOVED_NAMES=removed.json npx vitest run src/lib/server/__tests__/fame-release.test.ts`. "Inconclusive" means some Wikipedia lookups failed after 3 tries. Run it again later only when the reasons are timeouts, network errors, 429 or 5xx.

### Step 5: Test the To review list (test 7.2)

1. On 3 different days, open To review.
2. For each name, write yes or no: is it a real name, new to you, and not well known?
3. If 80 or more of each 100 names get a yes, the release passes. If fewer, send the list of names with a no to a build session before anyone adds a new rule.

## 3. What I decided alone, what I skipped, and open questions

### Decisions

- Search finds the names in To review, My list, Snoozed and Ignored, and the names the app calls well known. It does not find a name that has no level and is not in To review (open question 1).
- The Duplicates view says why it suggests a group: the same Wikipedia page, or a name that is stored as another name of the other.
- Each news run checks up to 40 new names against Wikipedia, inside the time the run already had.
- A combined name keeps its level, but it shows only under its main name ("Also called").
- A name that you combine and then separate gets back its own articles.
- One Combine can hold 50 names or fewer.
- The time windows (7 days, 30 days) are counted in UTC days, as in the mockup.
- The alias review file shows each name's status, so you can see a name that is already ignored or combined.
- Test 7.1 is a test file, not a script, so it checks the app's own Wikipedia lookup. It looks up the display names, because the Dec 9 list has no Wikipedia titles.

### Skipped steps

- **Applying the alias review** (spec 6.3) is not built. It needs your marks first.
- **Test 7.1 was not run.** The 50 removed names are not in the repository.
- **Test 7.2** is your task.
- The Network view still draws a combined name under its own name. The Newsfeed is correct.

### Known limits

- **Undo of a No.** A No also removes each name from the other name's stored "other names" (spec 3.3). Undo takes back the No, but it does not put back those other names. The same is true for Undo of Not the same in Duplicates, and for Undo of a Separate, because a Separate also stores a No.
- **Counts of new names from before the release.** The app links a new name to its articles only from this release on. A name in To review that the app first saw before the release shows 0 mentions for its older articles. If you set a level on it, those older articles stay unlinked.
- **Undo on a brand-new name.** When you set a level on a name in To review that the app has not stored as a name yet, the app stores it. Undo then removes the level, but the stored name has no Wikipedia check and no articles of its own yet, so it can leave To review until the next news runs bring it back.

### Your answers of December 10

- **Hamas.** Hamas is no longer another name of Palestine. It is a name of its own. Gaza and West Bank stay in the built-in list, so their articles still count for Palestine.
- **Undo after Snooze.** Undo now also puts back the snooze dates. A name that came back from a snooze keeps its "Back from snooze" mark after an Undo, and a snoozed name keeps its first snooze date.
- **Topics with parts.** You asked to follow a topic such as Palestine together with its parts, such as Gaza and Hamas. I added it to the plan as a later item (`docs/entities-spec.md` section 8, item 8). I did not build it, because the build plan says to build no later items.

### Open questions

1. **Search for early names.** Today search finds only names that are on a list, in To review, or well known. A name reaches To review when 3 outlets name it. So a name that only 1 or 2 outlets named cannot be found. Example: you read about a new company, search for it, and see nothing, but the app has seen it in 2 articles. Should search also show these early names, so you can mark one Watch before it reaches To review? My suggestion: yes, because the tab is for finding names early.
2. **Duplicates after Not the same.** Example: the app sees "United Fidelity Bank", "United Fidelity" and "Fidelity Bank". You mark "United Fidelity" and "Fidelity Bank" as not the same. Both still look like "United Fidelity Bank", so Duplicates can still show all three in one group. Nothing is combined unless you click Combine, and Not the same on that group stops it for good. To stop it sooner, I must change the rule that makes the groups, which the build plan told me not to change. My suggestion: leave it as it is.
