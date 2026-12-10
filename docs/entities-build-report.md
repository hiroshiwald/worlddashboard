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

Groups of names that may be one thing. Combine counts all their articles under the first name. Not the same keeps them apart, and the app does not suggest them together again, with one exception (open question 3). A click on a row lets you uncheck a name or pick the main name.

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

Do these steps in this order.

1. **Apply migration 013 to the production database.** Do this before you deploy, because the new code reads the new columns. Run this command, with your production database address:

   ```bash
   DATABASE_URL="<your production database URL>" node scripts/migrate.mjs
   ```

2. **Merge the branch** `claude/sharp-bell-cmvmm8` into `main`.
3. **Deploy** the site.
4. **Run the alias review** against the live site. It only reads data. It writes the file `alias-review.csv`:

   ```bash
   node scripts/alias-review.mjs https://<your live site>
   ```

   In the `decision` column, mark each row Combine, Remove or Keep. Then give the file to a build session. It applies each Combine and writes migration 014 for each Remove. Do this before you use Combine in the Duplicates view, because a name that is already combined cannot be combined again.

5. **Run test 7.1** (the fame check). It needs the 50 names that were removed from the Dec 9 list. Those names are not in the repository. Put them in a file as a list, for example `["John Bolton", "Christine Lagarde", ...]`, and run:

   ```bash
   FAME_REMOVED_NAMES=removed.json npx vitest run src/lib/server/__tests__/fame-release.test.ts
   ```

   It passes when 40 or more of the 50 removed names are well known and 11 or more of the 13 kept names are not. Report the two numbers that it prints. The run can take up to 50 minutes.

   If it stops with "Inconclusive", some Wikipedia lookups failed, even after 3 tries. That is not a fame result. The message gives the reason for each name. Run the test again later only when the reasons are timeouts, network errors, 429 or 5xx. Other reasons, such as 403 or an unexpected answer, will fail the same way again: report them.

6. **Run test 7.2** (precision). On 3 days, label each name in To review: is it real, new and not well known? Release at 80 percent. Below that, report each kind of failure before anyone adds a rule.

## 3. What I decided alone, what I skipped, and open questions

### Decisions

- Search finds the names in To review, My list, Snoozed and Ignored, and the names the app calls well known. It does not find a name that has no level and is not in To review (for example, a name that only 2 outlets named).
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

- **Undo after Snooze.** Undo puts back the level, but not the snooze date. Two cases: (1) You snooze a name that came back from a snooze, then press Undo. The name loses its "Back from snooze" mark, and it can drop out of every list and out of search. It is still under the Tracked link. (2) You change a snoozed name to Watch, then press Undo. The 7-day snooze starts again from today. A fix needs a change to how the app saves a level, so I left it for you to decide.
- **Undo of a No.** A No also removes each name from the other name's stored "other names" (spec 3.3). Undo takes back the No, but it does not put back those other names. The same is true for Undo of Not the same in Duplicates, and for Undo of a Separate, because a Separate also stores a No.
- **Counts of new names from before the release.** The app links a new name to its articles only from this release on. A name in To review that the app first saw before the release shows 0 mentions for its older articles. If you set a level on it, those older articles stay unlinked.
- **Undo on a brand-new name.** When you set a level on a name in To review that the app has not stored as a name yet, the app stores it. Undo then removes the level, but the stored name has no Wikipedia check and no articles of its own yet, so it can leave To review until the next news runs bring it back.

### Open questions

1. The built-in name list makes "Gaza", "West Bank" and "Hamas" other names of Palestine. Migration 013 stops the Wikipedia import from joining them, but the built-in list still tags Gaza articles as Palestine. Do you want me to remove these three from the built-in list?
2. Should search also find names that have no level and are not in To review?
3. When names A and B are each like a third name C, the app can still show A and B in one group after you mark them Not the same. Is that acceptable?
4. Should Undo also put back the snooze date (see Known limits)?
