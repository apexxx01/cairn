# Video pre-flight and shot list

Goal: the demo recording takes one try. This file has two parts: a pre-flight checklist (what must be true before you press record) and a SHOT LIST ONLY (what is on screen, where to click, how long). There is no narration or script here. The script is written later by someone else and should be laid over these shots.

Rules that apply to every shot:
- Every number on screen must come from a real run of the app. No edited screenshots, no REST-API edits made to look like editor edits.
- Anything made from sample data carries a visible label (the app already shows a **Sample program** lozenge and a **Sample data** banner on the Confluence page; keep them in frame at least once).
- Anything sped up carries an on-screen "sped up" label.
- Never claim speed numbers beyond `cairn/receipts.json` (warm panel load about 1.1 s, cold about 2.1 s; a Report CI click after idle can look like about 5 s).
- Say "a teammate", not "Amara", unless a real Amara account exists (decision below).

---

## Part 1: Pre-flight checklist

### 1. Decisions only Apex can make (do these first)

- [ ] **Which site and environment to record on.** Recommended: a production install on the clean second site (see `SECOND_SITE_CHECKLIST.md`), because the development environment shows DEV badges and production does not. Production is currently behind main (prod-1 = fd85715, app version 2.0.0) and has no installs; redeploying and installing need Apex's go. Recording on the dev site (one-atlas-onjz, development environment) is the fallback; then DEV badges will be visible and must be avoided or cropped.
- [ ] **The teammate.** Today every sample task is assigned to the one real user, and the only other account is the test account (display name "Test Member", email shraltacc@gmail.com). Choose one: (a) rename that test account's display name to a neutral first name and say "a teammate"; (b) create a real "Amara" test user. Either way no real email address may be visible on screen.
- [ ] **Delete or keep the two test items on the dev site** (both are permanent to delete, so ask first; neither exists on a fresh site, so this only matters if you record on dev):
  - **RBC6-65**: an open test task on the sample epic (created by the owner-picker check, assigned to the test account). It is also the cause of the real drift beat: the Progress summary page, built before it existed, fails Report CI (added 61 vs 62, still open 12 vs 13, people involved 1 vs 2). Deleting it removes that shot on dev. To reproduce the drift on a fresh site: build the Progress summary report FIRST, then create the gap task (shots 6 and 11).
  - **RBC6-58**: a fresh test epic with a Community Foundation grant set up on it and no Cairn labels. Keep it if you want the "first-run nudge" shot (shot 4b); otherwise leave it out of frame. It is unneeded for the main path.

### 2. Installed and deployed

- [ ] Node 22 active (`fnm use 22`), Forge CLI logged in.
- [ ] Cairn installed on BOTH Jira and Confluence on the recording site (`forge install list` shows two rows). Forge storage is per installation, so a new site starts empty.
- [ ] The build you record is the build you submit: `npm test`, `npm run typecheck`, `forge lint` clean, deployed to the environment you record on. Do not deploy again after recording starts.
- [ ] Rovo is enabled on the site (the free developer site cannot run it; a demo site can). Open Rovo chat and confirm the **Cairn** agent shows with its four conversation starters.
- [ ] The Confluence space the report goes to is chosen on purpose (default is the first listed space, which was "Employee Onboarding (EO)" on dev). Create or pick a space named something neutral (for example "Reading Buddies") so the page tree looks real.

### 3. Data that must exist before recording

Load once, long before the take. Do NOT load the sample on camera in real time: it is a background job with a progress bar. Either show it sped up (label required) or start the video after it.

- [ ] The sample program is loaded (57 work items, one epic, Participants field present, no warnings). Run it ONCE; do not run it again before the take.
- [ ] **Progress summary** report for the epic is built (needed for the drift shot 11). Build it BEFORE you create the gap task.
- [ ] **Build each report only once on recording day.** Report titles end with the build date and a second build the same day gets a " (2)" suffix on screen. A Refresh on a new day renames the page to the plain title.
- [ ] The **Community Foundation** grant is set up on the epic but its report is NOT yet built (so the build is on camera). Reading-level gains is still missing, so the line is red. (If you built it once to rehearse, you can still re-take: delete nothing, use Refresh, which keeps the red line only while no reading assessments are logged. Once you click **Sample only: fill this gap** the line is green for good on that epic. A re-take then needs a fresh sample load, which means a new epic. Plan for ONE take of the gap-to-green sequence.)
- [ ] **City Council** funder: set up on the epic, report not built (shot 9 builds it through Rovo).
- [ ] The Measures editor is at defaults (no "Changed" badge).
- [ ] Check the numbers before filming: Children enrolled reads **214**, linked Jira search shows 11 issues (10 counted, 1 without a value), 8 numbers on the Community Foundation page.
- [ ] **Active volunteer tutors on a fresh sample.** A freshly loaded sample (after the 12 Dec change) counts five volunteer roster tasks, so the row reads "5 volunteers" and the story is coherent. A sample loaded before that change still reads "1 volunteer": delete it and load the sample again before recording. Re-read every number in the video from the live page.
- [ ] **"Story of change" text on the dev page.** The dev Community Foundation page currently contains the typed sentence "Reading Buddies reached 214 children this term." under Story of change (it is true, and Refresh keeps typed answers on purpose). Decide:
  - Record on a freshly built page (recommended): the box shows the funder's question with an empty line under it, which is the clean starting state for shot 8.
  - Or keep the sentence and use it as the starting text, editing "214" to "250" for the Report CI fail shot (shot 8). Do not leave "230 children" typed from an earlier test on any page you film.
  - Either way, any text left over from a previous rehearsal on the page you film must be removed in the editor first. Text typed over the placeholder inherits its grey italic style (cosmetic, known).

### 4. Browser and account state

- [ ] One dedicated Chrome profile for recording. Signing in as the second account switches the WHOLE browser, so never switch accounts inside the recording profile; use a separate profile for the teammate account.
- [ ] Signed in as the person who plays Tendai: an account that can build reports and create tasks. For the "non-admin sees it too" shot, use the second profile.
- [ ] Hide personal details: no real email addresses, no developer-console tabs, no bookmarks bar, no extensions icons. The browser tab bar shows only Jira and Confluence.
- [ ] Window 1920x1080, browser zoom 100% (Jira sidebar is narrow; test that "Check these numbers against Jira" fits, it did after the row layout fix). Dark mode off. Notifications off. Do-not-disturb on.
- [ ] Atlassian's own banners (trial, upsell, "what's new") dismissed.
- [ ] Open tabs, in order: (1) Cairn home (Apps, then Cairn), (2) the sample epic in Jira, (3) Confluence space home. Nothing else.
- [ ] Warm-up pass, 5 minutes before recording, off camera: click the epic card, open the Report CI byline once on any report page. The first call after idle looks slow (about 5 s by eye) and a cold panel is about 2.1 s.
- [ ] Screen recorder at 30 fps, system audio off, cursor highlight on, screen at 1920x1080.

### 5. Final 2-minute check just before the take

- [ ] Epic card shows the Cairn card in the right sidebar with Community Foundation and City Council set up and Progress summary built.
- [ ] Reading-level gains still missing (not already green).
- [ ] No leftover pages named like "(2)" visible in the space tree you will film (the suffix is intentional, but it looks messy on camera).
- [ ] The gap task has not been created yet on this epic (otherwise the drift shot is gone).

---

## Part 2: Shot list (screen only, no narration)

Times are rough and are for the final cut, not the live action. "Label" is on-screen text the editor must add. Shots 1 and 2 are graphics created outside the app and are shown only so the cut is complete.

| # | Shot | Where / what to click | Must be visible | Secs | Label required |
|---|------|------------------------|-----------------|------|----------------|
| 1 | Cost graphic (not the app) | Calendar graphic: a Thursday "Reading club" entry struck through, replaced by a funder report due date; a counter. | The counter number is whatever the script cites from a source, never an invented figure. | 4 | "Illustration" |
| 2 | Same retyped number twice (not the app) | Two report pages with the same number retyped, one correct, one mistyped. | The mismatch itself (for example 214 on one page, 241 on another). | 3 | "Illustration, made-up data" |
| 3 | Cairn home | Apps menu, then **Cairn**. | The Cairn name, the one-line purpose, the **Try it with a sample program** button, and the **Sample program** lozenge on the loaded program. | 4 | "Sample program: made-up data" |
| 3b | Sample loading (optional) | Click **Try it with a sample program**; show progress bar rising to finished. | The progress and the final "loaded" state, no warnings. | 6 (from several minutes) | "Sped up 20x" (state the real factor) and "Sample program: made-up data" |
| 4 | Epic with the Grant card | Open the sample epic. | The **Cairn** card already visible in the right sidebar, funders listed, readiness, **Build report** button. | 4 | "Sample program" |
| 4b | First-run nudge (optional) | Open the fresh epic that has no Cairn labels. | "Cairn did not find the labels it expects on this board. Pick yours in Measures." and the 0 of 4 ready state. | 4 | "Test board" |
| 5 | Build report | On the epic card, **Build report** next to Community Foundation. Spinner, then the link to the Confluence page. Click the link. | The page opens with the **Sample data** banner and the numbers filled in. | 6 | "Sample data" (the banner counts if it is in frame) |
| 6 | Numbers and evidence | On the page, hover then click **214** (Children enrolled). A Jira search opens with the matching issues. Switch back. | 214 on the page, the linked Jira search listing the issues behind it (11 results). | 7 | none beyond the banner |
| 7 | Red gap | Scroll the page to the red **Reading-level gains** line. | The red missing line, not a zero. Keep the "Active volunteer tutors" row out of frame. | 4 | "Sample data" |
| 8 | One-click task | Back on the epic card, under the missing measure, pick the owner (teammate), click **Ask them to log it**. Open the created task from the link. | The new Jira task under the epic with the teammate as assignee. | 6 | "Teammate account" (or the real name if a real account exists) |
| 8b | Teammate logs it | Preferred (the real path): sign in as the second account and have the colleague close the task herself, or log the reading assessments as that user, then Refresh. Fallback only: click **Sample only: fill this gap** on the card (a judge will read this as staged, so label it if used). | The button label itself reads "Sample only". It stands in for the teammate doing the work. | 4 | "Sample only: stands in for the teammate logging the work" (required, it is not real work) |
| 9 | Line turns green | Epic card, **Refresh** on Community Foundation, then open the page. | The reading-level line now green with its number, and the card shows nothing missing. | 5 | "Sample data" |
| 10 | Run proof | On the card, **Check these numbers against Jira**. Wait for the result. | Every measure with its value and the "same N issues" text, all matching; the sidebar layout intact. | 6 | none |
| 11 | Report CI pass | On the Confluence page, click the **Report CI** byline under the title. | A green "All N numbers match Jira" panel (N is whatever the page has; on dev it was 8). | 4 | none |
| 12 | Hand edit and Report CI fail | In the real Confluence editor, change 214 to 250 in the body, **Update/Publish**, then click **Report CI** again. | The editor with 250 typed, the page published, the byline red naming the measure: "says 250, Jira says 214". Use the real editor, not the REST API. | 10 | none |
| 13 | Fix | Retype 214 (or click **Refresh** on the epic card), reload, **Report CI** again. | Back to green. | 5 | none |
| 14 | Written answer check | Under **Story of change**, type a sentence with a wrong figure ("reached 230 children"), publish, click **Report CI**. | The warning that the story says 230 while Jira backs 214 (or 4 for reading-level gains); statements without a counted figure unflagged. | 7 | none |
| 15 | Real drift (only if the Progress summary was built before the gap task) | Open the Progress summary page, click **Report CI**. | Red with figures such as added 61 vs 62, still open 12 vs 13, people involved 1 vs 2 (read the real values from the screen). Nobody edited the page. | 7 | none; the cut should make clear no hand edit happened |
| 16 | Work not counted | Scroll to the bottom of a report page and expand **Work not counted in any measure (N)**. | The expanded list of issue keys (linked), with the heading. | 4 | "Sample data" |
| 17 | Rovo: what is missing | Open Rovo chat, pick the **Cairn** agent, type or click "What's missing for the City Council report?". | The agent's answer naming the measures Jira can't back (or "nothing missing" if everything is backed). | 6 | none |
| 18 | Rovo: build another funder | In Rovo chat: "Build the City Council report". Click through the confirm card. Open the new page. | The confirm card, then the City Council page with its own numbers from the same Jira work. | 8 | "Sample data" |
| 19 | Rovo: draft the story | In Rovo chat: "Draft the story of change for the Community Foundation report". | A draft that uses only verified figures, labeled as a draft, with a placeholder where a real example belongs (no invented anecdote). | 8 | "Draft" is already in the text; add "Sample data" if the page is in frame |
| 20 | Measures editor | Epic card, **Measures**, **Change** on one measure, open the preview, close without saving. | The labels, issue types, statuses and number field pickers, and the live preview count. | 6 | none |
| 21 | Non-admin view (optional) | Second Chrome profile, signed in as the teammate, open the epic. | The card is visible without clicking anything. | 4 | "Second account" |
| 22 | Close | The Confluence report page with Report CI green, side by side with the Jira epic. | The linked numbers and the green check in one frame. | 4 | none |

Total on-screen runtime of shots 3 to 22 is about 2 minutes 15 seconds before cutting. Shots 3b, 4b, 15, 20 and 21 are optional and are the first to cut for length.

### Shot dependencies (the order you film in)

Film in this order, not in the order of the table, because some shots destroy the state for others:
1. Build Progress summary first (before the gap task exists) and leave it alone.
2. Film shots 4 to 7 (build and the red line) on the Community Foundation page.
3. Film shots 8, 8b and 9 (task, fill, green). From here the epic has one more issue, so the Progress summary page is now out of date.
4. Film shot 15 (real drift on Progress summary) NOW, before anyone clicks Refresh on that funder.
5. Film shots 10 to 14 and 16.
6. Film shots 17 to 19 (Rovo), then 20 to 22.

### After the take

- [ ] Read back every number on screen against the live page and `cairn/receipts.json`.
- [ ] Check no email address, token or developer-console page appears in any frame.
- [ ] Check every sample-data, sped-up and "sample only" moment has its label.
- [ ] List the sped-up segments with their real factors for the written submission.

## Marketplace screenshot capture (added)
The existing council/G2-wip/*.jpg files are 750x830, too small for Marketplace. Recapture at 1440p or larger, and add two shots that do not exist yet: the Apps > Cairn home page and the "Sample data" banner on a report.
