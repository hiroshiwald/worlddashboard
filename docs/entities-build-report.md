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

Groups of names that may be one thing. Combine counts all their articles under the first name. Not the same keeps them apart, and the app does not suggest them together again, with one exception (see "Your answers of December 10"). A click on a row lets you uncheck a name or pick the main name.

![Duplicates](entities-report/duplicates.png)

![Duplicates: pick the names to combine](entities-report/group-dialog.png)

### The name panel

Enter, or a click on a name, opens its panel: the mention count, the first article from each outlet, and the level buttons.

![Name panel](entities-report/panel.png)

### Search

The search box finds any name that the app has stored, and says where it is. A name that only 1 or 2 outlets named shows "In no list yet". You can mark it Watch from there.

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

There are 6 steps. Do them in this order. Steps 1 to 3 take about 15 minutes.

Two services run the site. **Neon** keeps the data: this is the database. **Vercel** shows the website. The code is kept on **GitHub**.

### Step 1: Add the new storage places to the database (in Neon)

The new screen saves your choices (Watch, Snooze and the others) in places that the database does not have yet. This step adds them. The website keeps working during this step. You can safely run this step again.

1. In a new browser tab, open https://console.neon.tech and log in.
   If you do not know your Neon login, open https://vercel.com, open the worlddashboard project and click "Storage". If the database shows there, click it, then click "Open in Neon".
2. Click the project of the site. Then click "SQL Editor" in the menu on the left. You see a large text box and a "Run" button.
3. Click in the text box. Delete all text in it: press Ctrl+A (Cmd+A on a Mac), then press Delete.
4. In a new browser tab, open https://github.com/hiroshiwald/worlddashboard/blob/claude/sharp-bell-cmvmm8/migrations/013_entity_decisions.sql
5. Above the text, on the right, click the button with two small squares ("Copy raw file"). This copies the whole text.
6. Go back to the Neon tab. Click in the empty text box and paste (Ctrl+V on Windows, Cmd+V on a Mac). The text starts with "-- Entities tab decisions", and its last line starts with "WHERE canonical_name = 'Belgium'".
7. Make sure that no text is highlighted. Then click "Run".
8. If a red error shows, click "Run" one more time. A second run completes the first run.
9. If a red error shows again, take a screenshot of the whole Neon page and send it to a Claude Code session. If no red error shows, send this to a Claude Code session: "Neon done. Check the database and put the new screen live, as docs/entities-build-report.md section 2 step 2 says."

From the moment you click "Run" until you see the new screen in step 3, do not click any button on the site: the old screen saves its clicks in places that the new screen does not read.

### Step 2: Put the new screen on the website (a Claude Code session does this)

The session checks that the database has the new storage places, then tells Vercel to show the new code.

For the session:
1. Find the newest READY production deployment of main (`list_deployments`). Fetch `/api/names` and `/api/entities/merges` on its own URL with `web_fetch_vercel_url`. Every deployment uses the production database. Both must answer 200. A 500 with `column "attention" does not exist` in the runtime logs means that the owner ran the text in another database: ask for a screenshot of the Neon SQL Editor that shows the names of the branch and the database.
2. Promote that deployment (`request_promote`). An Instant Rollback on Dec 10 turned off the automatic promotion of new deployments of main, so a merge alone does not change the live site.
3. Check that `/api/names`, `/api/feed` and `/api/entities/merges` on https://worlddashboard.vercel.app answer 200, and that the runtime logs show no new errors.

### Step 3: Open the new screen

1. Open https://worlddashboard.vercel.app. If you see "Admin login" at the top right, click it, type your admin password and click "Log in".
2. Click "Entities". You see the new screen with To review, My list, Snoozed, Ignored and Duplicates.

### Step 4: Check the other names of each name (a spreadsheet)

Some names hold another name by mistake, and some things have two entries. Do this step before you use Combine in Duplicates, because a name that is already combined cannot be combined again.

1. Send a Claude Code session this request: "Run the alias review, as docs/entities-build-report.md section 2 step 4 says, and send me the spreadsheet."
2. Open the spreadsheet in Google Sheets or Excel. Each row is one name and one of its other names. In the first column ("decision"), write one word on each row:
   - **Combine**: the two names are one thing, for example "Fed" and "Federal Reserve". Count them together.
   - **Remove**: the other name belongs to another thing, for example "Hezbollah" as another name of "Lebanon". Take it away.
   - **Keep**: the other name is right. Change nothing.
3. Send the spreadsheet back to the session with: "Apply my marks." It can give you one more text to paste in Neon, as in step 1.

For the session: run `node scripts/alias-review.mjs https://worlddashboard.vercel.app`. It only reads the site and writes `alias-review.csv`. If the network blocks the site, ask to allow worlddashboard.vercel.app. To apply the marks, follow `docs/entities-spec.md` section 6.3.

### Step 5: Test the well-known-name check

This test checks that the app removes the same well-known names that you removed by hand from the December 9 list.

1. Find the 50 names that you removed from the December 9 list.
2. Send them to a Claude Code session with: "Run release test 7.1 with these names, as docs/entities-build-report.md section 2 step 5 says."

The test can take up to 50 minutes. It passes when the app calls 40 or more of your 50 names well known, and 11 or more of the 13 names you kept not well known.

For the session: put the names in a file as a list, for example `["John Bolton", "Christine Lagarde"]`, then run `FAME_REMOVED_NAMES=removed.json npx vitest run src/lib/server/__tests__/fame-release.test.ts`. If the network blocks them, ask to allow www.wikidata.org and wikimedia.org. "Inconclusive" means some Wikipedia lookups failed after 3 tries. Run it again later only when the reasons are timeouts, network errors, 429 or 5xx.

### Step 6: Check To review yourself

1. On 3 different days, open To review.
2. For each name, write yes or no: is it a real name, new to you, and not well known?
3. If 80 or more of each 100 names get a yes, the release passes. If fewer, send the list of names with a no to a Claude Code session before anyone adds a new rule.

## 3. What I decided alone, what I skipped, and your answers

### Decisions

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
- **Search for early names.** Search now finds every name the app has stored, also a name that is on no list yet, for example a name that only 1 or 2 outlets named in the last 14 days.
- **Duplicates after Not the same.** Left as it is. A group can come back in Duplicates after you mark two of its names as not the same, when both look like a third name. Nothing is combined unless you click Combine, and "Not the same" on that group stops it for good.
- **Topics with parts.** You asked to follow a topic such as Palestine together with its parts, such as Gaza and Hamas. I added it to the plan as a later item (`docs/entities-spec.md` section 8, item 8). I did not build it, because the build plan says to build no later items.
