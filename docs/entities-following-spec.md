# Entities tab build spec

Take layout, classes and copy from docs/entities-mockup.html. This spec wins where they differ.

## 1. Terms

1. Stored article: a row in `articles`, deleted 30 days after arrival (src/lib/server/ingest-writer.ts line 123). An article names a name when GET /api/feed shows that name on it.
2. Last visit: on load, read localStorage `following.lastVisitAt` and write the current time. Keep the value read in sessionStorage for reloads. With none, use 7 days ago and start the status line "In the last 7 days:".
3. News: stored articles that name the followed name, published after the last visit, at most 30 days ago.
4. Outlets this week and the week before: distinct outlets of stored articles that name it, published 0 to 7 and 7 to 14 days ago.
5. Follow receipt: at the Follow click, store `followed_at` and `followed_outlets` (distinct outlets of stored articles that name it), because those articles are deleted later. Write it only when `followed` changes to true.
6. New name: a name on a news article and on no earlier stored article that names the followed name. Exclude entities with role `anchor` or `famous` or status `dismissed`. Exclude candidates with empty `contexts`. Order by news articles that show it, most first.
7. Link: a relation with an evidence article, written "<source> <verb> <target>". The source is the outgoing side. Verbs: acquisition: acquired, investment: invested in, funding: funded, sanction: sanctioned, legal_action: took legal action against, regulation: regulated, supply: supplied, statement_about: commented on, conflict: clashed with, partnership: partnered with. Skip appointment, membership and other.
8. Picked headline: the news article with the highest score, newest on a tie. Score 4 for link evidence last seen after the last visit, 2 for the first news article with a new name, and 1 for a headline with the followed name or a person's last name. Show `titleEn`, else `stripPublisherSuffix(title)`.

## 2. Following view

1. Make Following the default view. Show one row per name with news, filled from the terms. Leave null values blank.
2. Sort by outlets this week minus the week before, largest first, then by name.
3. Rename "Copy this week" to "Copy news". Build it in the client.
4. Sort the collapsed section by days without news, most first. With no stored article, write "<name> · no article in the last 30 days".
5. Unfollow sends PATCH `{followed: false}`, dims the item and shows a Follow pill. Follow on a new name sends the candidate accept, or PATCH `{followed: true}` for an entity. On failure, restore the pill and show the ErrorToast.

## 3. Side panel

1. A row click opens the EntityPanel overlay with the mockup sections, filled from the row. Leave out "Followed" when `followed_at` is null.
2. "Since then" counts outlets of stored articles published after `followed_at`. For a follow over 30 days old, write "In the last 30 days".
3. Title the article list "Articles since <Mon D>". Merge headlines that match after removing case, accents and punctuation.

## 4. Backend changes

1. Add migrations/013_follow_receipt.sql with nullable `entities` columns `followed_at TIMESTAMPTZ`, `followed_outlets INT` and `description TEXT`.
2. PATCH /api/entities/<id>: accept a boolean `followed`. Leave `status` unchanged.
3. Candidate Follow stays POST /api/candidates action "accept". `acceptCandidate` (src/lib/server/candidate-actions.ts) already sets `followed = true`. In both branches, also store `contexts[0]` as `description` and write the receipt.
4. GET /api/entities: accept `followed=true`.
5. Add GET /api/following?since=<ISO time>. Return the view and panel values for each followed name. Return 400 when `since` is invalid, in the future, or over 30 days ago.

## 5. Email each morning (separate, optional)

Build nothing until the operator picks a sending service and an admin address.

## 6. Discover

1. "Discover (<rows>)" replaces "Review queue". "Following" has no count. Keep "Tracked" and "Suggested merges". Remove the top tab count (src/components/HeaderBar.tsx line 296).
2. Show GET /api/candidates rows first seen in the last 30 days that have `contexts`, with `contexts[0]` under the name.
3. End the intro after "outlets." until candidates get a fame check.
4. Add `evidence` to GET /api/candidates: the oldest stored article that names it with the full name in its headline, else with the last word, else the oldest.
5. OUTLETS shows `sourceCount`. At the cap of 10, write "10+".
6. Remove DAYS SEEN. Follow and Ignore keep their current requests. Ignore shows a disabled "Ignored" pill.

## 7. States

Loading: "Loading followed names...". Error: the red error box with "Could not load followed names." and Retry. No followed names: "You follow no names yet. Press Follow on a name in Discover." No news: hide the table.

## 8. Do not build

Count tiles, change chips, sparklines, rule text, a wire or major outlet column, an appears-with column, the Well known tag, the panel Wikipedia block, Unfollow on rows with news, sort controls, amber lines and the "Test date" tag.
