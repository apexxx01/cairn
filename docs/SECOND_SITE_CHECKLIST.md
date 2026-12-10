# Second-site checklist

Kit for the SECOND, clean Atlassian site: the site a judge's install effectively replays. The first site (the dev site, one-atlas-onjz.atlassian.net) already passed G1. This one proves a stranger can get from nothing to a working report.

How to read this:
- Every command has a one-line "what it does" under it.
- **ASSUMED** = not yet run on a second site. Treat it as a guess until you tick it.
- **VERIFIED (dev site)** = it happened on the dev site in the dev environment, with evidence in `council/G1-head/`, `council/G2-wip/` or `cairn/receipts.json`. A second site and the production environment have not been run yet.
- Command flags were checked against the Forge docs on 10 Dec 2026. The `forge` commands themselves are NOT run by this document; you run them.

> **DECISION, 11 Dec 2026 (supersedes the older "judge app is the copy" plan below).**
> The app in `cairn/manifest.yml` (app id 9d640e09...) is the JUDGE app. It is deployed to production, never gets a license, is never submitted for Marketplace, and is shared by link. **9d640e09 is never listed.** If it were submitted or licensed, the Forge docs say its install link stops working, which would break the judge path mid-judging.
> The Marketplace listing, if we do it, uses a separate app registered in a COPY outside `cairn/` (Path B below, renamed). Any licensing, compatibility or review changes Marketplace asks for go only into that copy. The listing bonus is worth less than the judge path, so the listing side absorbs the risk.
> Open check before locking this: confirm in the Marketplace listing flow whether the bonus needs the judged app and the listed app to be the same app id. If it does, that rule overrides this note.

## Judge path (do this first): share the app you own, then test through the link
Production was redeployed on 11 Dec at the latest commit (tag `prod-2`), with no scope changes since `prod-1`.
1. Developer console (browser, signed in as the app owner), choose the Cairn app whose id matches `cairn/manifest.yml`. Left menu **Distribution**, **Distribution controls**, **Edit**.
2. Choose **Sharing** (not "within organization": judges are outside it). Select BOTH **Jira** and **Confluence**. **Save changes**, copy the link once into `keys-private/`. Not in the repo until submission.
3. If the form asks about personal data: Cairn stores Atlassian account ids (the person a gap task is assigned to) in an issue property on the epic. Do not answer "no personal data". See `SECURITY.md`.
4. **NEVER click "Generate new link".** It permanently disables the link already shared and cannot be undone.
5. On the clean second site, as its admin, in a clean browser profile: open the link, install on Jira, then on Confluence, then run the stop-checks below. This run is the real judge-path test. Do not use the CLI instead: the link screen is different.

Two paths, do them in this order (Path A below is the judge path; Path B is now the Marketplace listing copy):
- **Path A**: your own second site, installing the app you own (the one in `cairn/manifest.yml`). Fast, no sharing involved.
- **Path B**: the separate Marketplace listing copy (see the decision above). Not needed for judging.

---

## Step 0: decisions that are Apex's, before anything runs

1. **Production** was redeployed on 11 Dec at the latest commit (tag `prod-2`). Redeploy again after any later change before judges install.
2. **Which site is the "second" site?** Per the Forge docs, a developer gets ONE active demo site at a time (90 days). Run `forge site provision` and look at the URL it prints:
   - If it prints one-atlas-onjz, that IS your dev site, not a second one. Do not run `forge site deactivate` to get another: that deactivates the dev site (and its sample data). Ask first.
   - If it prints a different URL, that is your second site.
   - If it is the dev site, the second site has to be a new site made some other way (a separate trial or free site signed up with a different email). Whether such a site has Rovo is ASSUMED: check it before relying on it (Step A3).
3. **Never run `forge register` inside `cairn/`.** It rewrites `app.id` in `manifest.yml` and disconnects the app from its environments and storage. Only run it in the judge copy (Path B).
4. **Do not put both apps on one site.** The main app and the judge app each add their own Cairn sidebar card, Rovo agent and Report CI byline. Two of each is confusing. Use separate sites, or decide first which one to uninstall. This document does not tell you to uninstall anything.
5. **Ask before any permanent delete** (projects, fields, pages) on any site.

---

## Step 1: shell setup (both paths)

```bash
cd /Users/shridhar/Projects/codegeist/cairn
```
Moves into the app folder (the folder that holds `manifest.yml`). Forge commands only work from there.

```bash
fnm use 22
```
Switches this terminal to Node 22. The Forge CLI needs Node 22.x or 24.x. Your default Node 26 is unsupported and gives odd errors.

```bash
node -v
```
Prints the Node version. Expect `v22.x`. If it says 26, stop and fix this first.

```bash
forge --version
```
Prints the Forge CLI version. The CLI is only supported for 6 months after release, so update if it is old (`npm install -g @forge/cli@latest`). The dev deploy ran on CLI 16.1.

```bash
forge login
```
Logs the CLI in with your Atlassian email and an API token (created with "Create API token with scopes", app = Forge). Skip if you are already logged in.

```bash
npm ci
```
Installs the exact dependencies from `package-lock.json` (cleaner than `npm install`).

```bash
npm test && npm run typecheck && forge lint
```
Runs the unit tests, the TypeScript check and the Forge manifest check. All three must be clean before you deploy anything.

---

## Path A: your own second site, the app you own

Uses the app id already in `cairn/manifest.yml`. No `forge register`.

### A1. Get a site and see it

```bash
forge site provision
```
Asks Atlassian for a demo site (enterprise Jira, Confluence and Rovo, seeded data, active 90 days) or shows the one you already have. You can Ctrl+C while it waits; it keeps going in the background and you re-run it to see the site. See Step 0 item 2 before relying on the result.

Write the site URL down: `SITE=<name>.atlassian.net`.

### A2. Decide the environment, then deploy

The dev site used the development environment. For a stranger's-eye test, production is the real thing (no DEV badges).

```bash
forge deploy -e production
```
Uploads the current code to the production environment. Needs Apex's go (Step 0, item 1). Dev and production are separate: each has its own installs and its own stored data.

(If you only want to re-check on development: `forge deploy -e development`.)

### A3. Install on both products

The manifest does not declare `app.compatibility`, so Jira and Confluence are two separate installs. Do both. Forge storage is per installation, so a new site starts EMPTY. That is expected.

```bash
forge install --site <SITE> --product jira -e production
```
Installs Cairn on Jira on that site. It shows the scope list; you confirm. Expect the permission screen to list the Jira, Confluence and storage scopes from the manifest.

```bash
forge install --site <SITE> --product confluence -e production
```
Installs Cairn on Confluence on the same site (the Report CI byline lives here).

```bash
forge install list
```
Lists every installation of the app (site, product, environment, version). Check you see Jira AND Confluence for the new site.

Later, after deploying new code:

```bash
forge install --upgrade --site <SITE> --product jira -e production
```
Moves an existing installation to the newest deployed version. Do the same for `--product confluence`. Code-only changes may reach installs automatically; an upgrade is needed when scopes change (the scopes are frozen, so none expected). ASSUMED which case applies to a plain code deploy: check `forge install list` for the version column.

```bash
forge install --upgrade code --site <SITE> --product jira -e production
```
Same, but only the code (docs list `all` as the default and `code` as the other allowed value). Optional.

**Check Rovo is on** (Rovo availability on the second site is ASSUMED):
- Open the Rovo chat icon in Jira. If there is no Rovo, the Rovo stop-checks below cannot pass on that site. Everything else still works (the app handles "Rovo off").

### A4. Make a clean test person

You need a second, non-admin person on the site so the run matches what a judge sees (a judge is an admin when installing but may use another user afterwards). Ask Apex for the account; never put secrets in chat.

Browser warning (VERIFIED on dev, 10 Dec): signing in as the other account switches the WHOLE browser, tabs included. Use a separate Chrome profile for each account.

---

## Path B: the Marketplace listing copy (separate app, later)

Why a separate app for the LISTING: once an app is submitted for Marketplace listing (or has a license in its manifest), it cannot be shared by install link. A Marketplace-listed app cannot be link-shared. The docs say to copy the code into a new, unlicensed app and share that. The listing app is that copy. The B4/B5 sharing steps below are NOT for the listing copy: sharing is done from the app you own (see the Judge path).

### B1. Copy the project OUTSIDE cairn/

```bash
mkdir -p ~/Projects/cairn-judge
```
Makes a new folder that is not inside `codegeist/` or any git repo, so no push can ever expose it or confuse it with the real app.

```bash
rsync -a --exclude .git --exclude node_modules --exclude .forge --exclude receipts.json --exclude docs /Users/shridhar/Projects/codegeist/cairn/ ~/Projects/cairn-judge/
```
Copies the app code across, leaving out git history, installed packages and Forge's local cache. The trailing slashes matter: they copy the CONTENTS of `cairn/`.

```bash
cd ~/Projects/cairn-judge
```
Moves into the copy. Everything below happens here, never in `cairn/`.

```bash
grep -n "app:" -A4 manifest.yml
```
Shows the `app:` block. For now it still holds the real app's id; the next step replaces it.

### B2. Register the copy as its own app

```bash
forge developer-spaces list
```
Lists your Developer Spaces and their ids. Pick the id of "Shridhar H Raikar".

```bash
forge register Cairn -s <developer-space-id> -y
```
Creates a brand-new app in the developer console and writes the new `app.id` into THIS copy's `manifest.yml` only. `-y` accepts the terms. Docs warning: running register again on the same folder makes yet another id and disconnects storage, so run it ONCE. If the name "Cairn" is rejected or you want to tell the apps apart, use `Cairn Judges`; judges see this name on the install screen, so prefer the plain name if allowed (ASSUMED that duplicate names are allowed).

```bash
diff <(grep -v "^  id:" /Users/shridhar/Projects/codegeist/cairn/manifest.yml) <(grep -v "^  id:" manifest.yml)
```
Compares the two manifests ignoring the `id:` line. Expect no output: the ONLY difference must be the app id.

```bash
grep -n "licens" manifest.yml
```
Must print nothing. No `licensing` line means the app is unlicensed, which is what makes it shareable.

### B3. Install, test, deploy to production

```bash
npm ci && npm test && forge lint
```
Same health check as Step 1, now for the copy.

```bash
forge deploy -e production
```
Deploys the judge app to production. The distribution link only works for the production environment, so this is required before sharing.

### B4. Turn on sharing and copy the link (developer console, in a browser)

1. Open developer.atlassian.com, click your profile icon (top right), then **Developer console**.
2. Choose the NEW judge app (check the app id matches `manifest.yml` in `~/Projects/cairn-judge`, not the original).
3. Left menu, **Distribution**. Under **Distribution controls**, click **Edit**.
4. Choose **Sharing** (NOT "Sharing within organization": judges are outside your organization). Fill in the app details it asks for.
5. When it asks which Atlassian apps users install onto, select BOTH **Jira** and **Confluence**. Users can then only install on sites that have both, and they must install on both for Cairn to work.
6. Click **Save changes**, then copy the **installation link**. Keep it in `keys-private/`, not in anything public.

**NEVER click "Generate new link" once a link has been shared.** It permanently disables the previous link, the action can't be undone, and the link in your submission would stop working for anyone who has not installed yet. If you must restrict access, ask first.

### B5. Test through the link, not the CLI

Judges use the link, so test the link. On the second site, as that site's admin, in a clean browser profile: open the link, pick the site, install on Jira, then repeat for Confluence. `forge install` is NOT a substitute (ASSUMED the link screen behaves differently, for example the permission wording).

### B6. Keeping the copy in sync (so it never drifts)

When `cairn/` changes and you want the judge app to match:

```bash
rsync -a --exclude manifest.yml --exclude .git --exclude node_modules --exclude .forge --exclude receipts.json --exclude docs /Users/shridhar/Projects/codegeist/cairn/ ~/Projects/cairn-judge/
```
Copies everything EXCEPT `manifest.yml`, so the judge app keeps its own `app.id`. Then, if the real manifest changed (modules, scopes), edit ONLY those parts in the copy by hand and leave the `app:` id line alone. Then `npm ci && forge lint && forge deploy -e production`.

Scope changes need every installed site to approve again, so keep the scope freeze.

---

## Stop-and-check points (run on the second site, either path)

Stop at each one. If it fails, do not carry on: use the break table below. "Dev site" notes say what was seen on one-atlas-onjz in the development environment; the second site and production are untested (ASSUMED until you tick).

Use the quarter title the page shows; the period is the current quarter on the day of the run, so do not compare dates with old screenshots.

- [ ] **S1. Cairn is visible.** Apps menu, **Cairn** opens the home page. Open any Epic: the **Cairn** card is in the right-hand sidebar WITHOUT clicking anything, only on Epics. (Dev site: VERIFIED as non-admin, 10 Dec. The older "gear icon, View app actions" path and the admin "Show for all work items" toggle are obsolete since the card became a `jira:issueContext` sidebar module.)
- [ ] **S2. Sample loads.** Home page, **Try it with a sample program**. It runs as a background job with a progress bar and finishes with no warnings. It creates a new Jira project plus a Participants number field, so the person running it must be a Jira admin (otherwise it falls back to an existing project, with a notice). Expect 57 work items. Run it ONCE. (Dev site: VERIFIED.)
- [ ] **S3. Build the Community Foundation report.** On the sample epic, set up the funder, click **Build report**. A Confluence page opens with the **Sample data** banner at the top. **Children enrolled = 214**; the Jira search behind it returns 11 issues (10 counted, 1 skipped because it has no value). Click the 214: it opens a Jira search with those issues. (Dev site: VERIFIED, receipts.json.)
- [ ] **S4. Red line.** The page shows **Reading-level gains** as missing (red), not a silent 0. (Dev site: VERIFIED.)
- [ ] **S5. One-click task, then green.** On the card, pick an owner and click **Ask them to log it**: a Jira task is created under the epic, assigned to that person. Then, sample only, click **Sample only: fill this gap** (stands in for the teammate logging the work). Click **Refresh** on the funder. The line turns green and the card says nothing is missing. (Dev site: VERIFIED; the task assignment and the green line were each seen.) Note this task adds to the epic's counts.
- [ ] **S6. Run proof.** Card, **Check these numbers against Jira**. Every measure shows "same N issues" as Jira's own search. (Dev site: VERIFIED, 11 of 11 matched.)
- [ ] **S7. Report CI passes.** Open the report page, click the **Report CI** byline under the title. Expect a green "All N numbers match Jira" (it was 8 on the dev site's first page).
- [ ] **S8. Report CI fails after a hand edit.** In the REAL Confluence editor (not the REST API), change 214 to 250, publish, click **Report CI** again. It goes red and names the measure: says 250, Jira says 214. Also type "reached 230 children" under the story answer: it flags 230 against the figures Jira does back. (Dev site: VERIFIED, editor edit and the whole-cell retype.)
- [ ] **S9. "Work not counted".** At the bottom of the report page, the collapsed section **Work not counted in any measure (N)** exists and expands to linked issue keys. The sample includes deliberately messy items so it has something real to show. Subtasks of the epic's children are listed here too. (Dev site: VERIFIED, council/G1-head 12a/12b.)
- [ ] **S10. Rovo actions.** In Rovo chat, with the Cairn agent: ask "What's missing for the City Council report?" and "Which numbers are still missing across all my funders?". Both answer from the epic. Then "Build the City Council report" shows a confirm card and builds the page. Then "Draft the story of change for the Community Foundation report": a draft using only verified figures, with a placeholder where a real example belongs (it must not invent a child's story). (Dev site: all VERIFIED. Second site Rovo: ASSUMED.)
- [ ] **S11. Non-admin.** Sign in to the clean browser profile as the non-admin person. The sidebar card shows and Build report works. (Dev site: VERIFIED for a "Progress summary" report in the Employee Onboarding space; the second-site run is ASSUMED.)

**Expected, NOT a bug:** a report built BEFORE a gap task was created will fail Report CI afterwards (on the dev site: added 61 vs 62, still open 12 vs 13, people involved 1 vs 2). Jira moved under the page; nobody typed anything. Click **Refresh** on the funder and it passes again. If you need a clean pass, build the report after the gap task exists.

**Not yet run anywhere (ASSUMED):** a team-managed project; Confluence with no edit rights; the loader run by a non-admin on a fresh site; Rovo switched off; the production environment end to end.

Timings to expect (dev site, resolver time, receipts.json): panel load about 1.1 s warm and 2.1 s cold on the 57-item sample (target 1.5 s: warm met, cold not); a 320-child epic about 2.7 s (not met). The first Report CI click after idle looked like roughly 5 s by eye. Do not call these fast.

---

## Most likely to break, and the fix

All rows are from the real dev deploy (STATUS.md, LIVE_CHECK.md). Nothing here is invented. "Seen on" says where it happened.

| What you see | Why (what actually broke) | Fix |
|---|---|---|
| `forge deploy` fails with "socket hang up", or a 30 s timeout | Network blip. Seen 3 times on 10 Dec; each passed on retry. Auth was fine. | Run the same command again. |
| CLI says unsupported Node, or odd install errors | Default Node is 26. | `fnm use 22`, `node -v`, retry. |
| Sample load stalls, or some issues are missing | Jira returned 429 (too many requests) on issue create. | Already fixed: it waits and retries, with 3 at a time. Re-open Cairn home and the loader resumes; it is safe to run again. |
| Sample project will not be created ("name taken") | A deleted Jira project keeps reserving its name in the trash. | Already fixed: numbered names (the dev site is on "sample 6", RBC6). Do not permanently delete projects to free names. |
| Participants (children) values never show up | The field was not added to the screens the project really uses. The correct route is `/issuetypescreenscheme/mapping`. | Already fixed. If it recurs, check the project's screens in Jira settings. |
| Duplicate "Participants" fields appear | `GET /field` leaves out fields created through the API, so the loader thought none existed. | Already fixed: it uses `/field/search`. Never delete the field to "tidy up" (that loses the sample numbers; ask Apex first). |
| Warning that the Participants field is missing, or it stays hidden after you deleted it | Stale cached field id; Cairn re-checks every 5 minutes. | Wait 5 minutes, or reload. The card shows a clear warning instead of failing. |
| Everything is empty after installing on a new site, or after installing production when dev has data | Forge storage is per installation. Each site and environment starts empty. | Expected. Grants, report links and the page binding are also stamped on issue and page properties (newest wins), so they follow the epic and page. Run the sample again. |
| **Refresh** fails with Confluence 400 "title already exists" | The first report page was saved as "Title (2)" after a title clash. | Already fixed: Refresh keeps the suffixed title. The "(2)" suffix is intentional. |
| Rovo says "no space chosen" when building a report from Confluence chat | The default space lives in per-installation storage, which was empty. | Already fixed: it falls back to the space of the epic's other reports. If it is a brand-new epic, build once from the card first and pick a space. |
| The card is not on an issue | It is Epic-only. | Open an Epic. (The older "app actions gear icon" was a former limitation.) |
| Report CI stays red with nothing typed | Real drift: new work was added after the page was built. | Click **Refresh**, then check again. |
| Report CI feels slow on the first click | Cold start after idle, roughly 5 s by eye. | Warm it first (click it once); it is not a failure. |
| Browser shows the wrong person after testing as the other account | Signing in as the second account switches the whole browser, including the tabs the tooling uses. | A separate Chrome profile per account. |
| No Rovo option on the site | Not a bug. A free developer site cannot run Rovo; a demo site can. | Use a demo site or confirm the new site has Rovo (Step A3). |
| Sample load says "forbidden" in the background job | The background job runs as the app, not you. If the app lacks Create Issues it fails (documented risk). | The home page offers **Continue here**, which runs it as you. |
| Space picker error on build | Writable spaces cannot be told apart in advance; the first 403 is the signal. | Pick another space. |

---

## When Path A and B both pass, record it

Tick every S-box, note the date, site URL, environment and app version here, and copy the screenshots to `council/`. Only then say "second site passed" anywhere else. Anything you did not tick stays ASSUMED.
