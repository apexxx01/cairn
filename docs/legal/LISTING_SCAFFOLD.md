> Note (11 Dec): the listing is submitted from a SEPARATE app registered in a copy outside cairn/. The app id 9d640e09 is the judge app and is never listed. See docs/SECOND_SITE_CHECKLIST.md.

# Marketplace listing scaffold (facts only)

This file holds facts and where each one comes from. It deliberately has no tagline, summary or story: those are written separately and must stay inside section 5. Paths are relative to the repo root `codegeist/` unless they start with `cairn/`. Last checked against `cairn/manifest.yml` and `cairn/src` on 10 Dec 2026. No `FORGE_AUDIT.md` existed when this was written, so the scope table (section 2) is read from the source; replace or confirm it from the audit when that lands.

All receipts below come from the Forge development environment on the demo site (`cairn/receipts.json`, `environment`). Nothing here is a production-install receipt.

## 1. Feature bullets, each with its source

| Feature (factual wording) | Source behind it |
|---|---|
| A Cairn card in the Jira epic sidebar (epics only) to set up a funder format and build its report | `cairn/manifest.yml` `jira:issueContext` with `displayConditions: issueType: Epic`; `cairn/src/ui/panel.tsx`; live: sidebar card visible to a non-admin account and Epic-only (`council/G2-wip/LIVE_CHECK.md`, "Verified live already") |
| Builds a Confluence report page in a funder's format, with each number linked to the Jira search that finds the same issues | `cairn/src/core/render/adf.ts`; `cairn/receipts.json` `evidenceLinks`; an evidence link opens a Jira search returning 11 of 11 (`receipts.json` `sampleProgramme.evidence`; that image is from the earlier G1 set, not `G1-head`) |
| Three funder formats today: Community Foundation (quarterly progress), City Council (annual outcomes return), Progress summary | `cairn/src/core/profiles.ts` (ids `community_foundation`, `city_council`, `generic`) |
| Shows a missing number in red instead of guessing, with the reason | `adf.ts` missing lozenge and reasons ("No data in Jira yet", "Not measured yet", "Needs a value"); `council/G1-head/ea3bda6-02b-report-red-missing-reading-level.jpg` |
| One click creates a Jira task under the epic, labeled `cairn-gap`, optionally assigned to a chosen teammate | `cairn/src/service.ts` `createGapTask`; live: task RBC6-65 created with the picked assignee (`LIVE_CHECK.md` PASS 4; `council/G2-wip/owner-picker-task-created-RBC6-65.jpg`) |
| Report CI: a check on Confluence pages Cairn built that compares every number on the page with Jira and names the one that drifted | `cairn/manifest.yml` `confluence:contentBylineItem`; `cairn/src/core/ci.ts`; `receipts.json` `reportCi` (250 vs 214 typed in the real editor; 260 retyped; page restored by Refresh) |
| Report CI also reads the written answers and flags a figure Jira doesn't back ("says 230 children; Jira backs 214 ... or 4 ...") | `LIVE_CHECK.md` "PASS (live, 10 Dec, dev at 3c5fb9d+)"; `council/G2-wip/report-ci-flags-wrong-figure-in-story.jpg`; `cairn/src/core/narrative.ts` |
| Catches real drift: a report built earlier failed once Jira moved underneath it (61 vs 62, 12 vs 13, 1 vs 2) | `LIVE_CHECK.md` "REAL DRIFT CATCH (10 Dec)"; `council/G2-wip/report-ci-real-drift-after-gap-task.jpg` |
| Refresh rebuilds the report from Jira and keeps what you typed under the written-answer headings | `LIVE_CHECK.md` "PASS: Refresh on the epic card kept the typed Story of change text"; `cairn/src/core/narrative.ts` |
| Run proof ("Check these numbers against Jira"): Jira's own search re-runs every measure and is compared issue by issue; all 11 measures matched on the sample epic | `cairn/src/core/proof.ts`; `LIVE_CHECK.md` ("Run proof matched on all 11 measures"); `council/G2-wip/run-proof-all-match-after-layout-fix.jpg` |
| Measures editor: point a funder number at your own labels, issue types, statuses or number field, with a preview and reset to default | `cairn/src/core/measures.ts`, `cairn/src/ui/measures.tsx`; `LIVE_CHECK.md` PASS 1; `council/G2-wip/measures-editor-*.jpg` |
| First-run nudge on an epic with none of Cairn's labels | `LIVE_CHECK.md` PASS 3; `council/G2-wip/fresh-epic-nudge.jpg` |
| "Work not counted" lists work no measure counts instead of including it silently | `cairn/JUDGES.md` "Honest limits"; `council/G1-head/ea3bda6-12b-work-not-counted-expanded.jpg` |
| Optional Rovo agent with three actions: build a report, say what is missing, return verified figures for drafting the story of change | `cairn/manifest.yml` `rovo:agent` and `action` (`build-report`, `whats-missing`, `draft-story`); `cairn/src/actions.ts`; `LIVE_CHECK.md` PASS 7 and the two Rovo draft passes; `council/G2-wip/rovo-*.jpg` |
| Optional sample program ("Reading Buddies"), loaded by a queue job, clearly labeled; reports from it carry a "Sample data" banner | `cairn/src/sampleJob.ts`, `cairn/src/consumer.ts`; `receipts.json` `sampleProgramme` (57 work items) and `sampleBanner` |
| No external network access (no `permissions.external` block, no outbound calls in `src`) | `cairn/manifest.yml`; `council/site-claims-audit.md` item B2. Re-check the deployed manifest at submission |
| Pages are written as the person who clicks, not as the app | `cairn/src/adapters/http.ts` (`as: 'user'` default); `council/site-claims-audit.md` A13 |
| Core logic is pure TypeScript with tests; the Confluence document is validated against the official ADF schema | `cairn/README.md` "Testing approach"; `cairn/test/e2e-core.test.ts`. Quote the test count only from a fresh `npm test` run (docs say 343, 440+, 450 and 453 at different times) |

## 2. Scope justification table (from `cairn/manifest.yml` and `cairn/src`)

All nine scopes are declared in `permissions.scopes`. No external permissions. The "needed by" column names the code that would stop working without the scope. Confirm each row against Atlassian's scope-per-endpoint docs (the `get-api-required-scopes` Forge tool) before the listing form; nothing here has been checked by `forge lint` for over-declaration.

| Scope | What Cairn does with it | Where in code | Required for the core flow? |
|---|---|---|---|
| `read:jira-work` | Reads the epic and its children via `/rest/api/3/search/jql`, issue fields, issue properties (setup), project list, field list | `cairn/src/adapters/jira.ts` `searchJql`, `fetchEpicTree`, `getEpic`, `listNumberFields`, `getIssueProperty` | Yes |
| `write:jira-work` | Creates the gap task the user clicks for; saves setup and links as issue properties; in the sample only, creates sample work items and moves them through statuses | `jira.ts` `createIssue`, `setIssueProperty`, `transitionToCategory` | Yes (gap tasks, saved setup) |
| `read:jira-user` | Reads the signed-in user's account ID, display name and time zone, and the display name of a task's recipient | `jira.ts` `currentUser`, `userDisplayName` (`/rest/api/3/myself`, `/rest/api/3/user`) | Yes |
| `read:page:confluence` | Reads a report page and its Cairn properties so Report CI can compare the page to Jira | `cairn/src/adapters/confluence.ts` (v2 pages and page properties) | Yes |
| `write:page:confluence` | Creates and updates report pages, and saves a small property on each page linking it to its epic | `confluence.ts` (page upsert, page properties) | Yes |
| `read:space:confluence` | Lists the spaces the user can see so they can choose where reports go | `confluence.ts` `listSpaces` (`/wiki/api/v2/spaces`) | Yes |
| `storage:app` | Forge storage for per-epic setup, the epic-to-page links and settings, and the sample job record | `cairn/src/adapters/store.ts` (`@forge/kvs`) | Yes |
| `manage:jira-project` | Creates the sample project, and looks up projects by name/key and whether the user can administer Jira | `jira.ts` `createProject`, `findProjectByName`, `canAdminister`; `cairn/src/sampleJob.ts` | Sample only. Needs a Jira admin; non-admins get a sample epic in an existing project instead |
| `manage:jira-configuration` | Creates the site-wide number field "Participants" and adds it to the work item screens (`/rest/api/3/screens/addToDefault`, screen scheme and tab edits) | `jira.ts` `ensureParticipantsField`, `addFieldToProjectScreens` | Sample only, plus the Participants field that the "Children enrolled" measure reads |

Points the form answers must not smooth over:

- `manage:jira-project` and `manage:jira-configuration` are the two scopes a reviewer will question. The privacy policy does not yet explain why they exist (`council/site-claims-audit.md` B21 recommended one sentence). Say plainly: they exist for the optional sample loader and the Participants field; the core report flow does not need them. Decide before the listing whether to keep them (scopes froze 11 Dec).
- The sample loader's issue creation runs as the app (queue consumer), not as the user. Project and field setup run as the user, with a retry as the app for the field if the user is forbidden (`jira.ts` around `ensureParticipantsField`).
- The Participants field is site-wide, is not marked as sample, and stays after the sample is deleted. The privacy policy and support page already say it stays until a Jira administrator deletes it.

## 3. Screenshot shot list (files that exist now)

All twelve files in `council/G2-wip/` are 750 x 830 px except `run-proof-all-match-sidebar-before-layout-fix.jpg` (1480 x 812). Check Atlassian's current Marketplace screenshot size and count rules before choosing; these may need a re-shoot at a larger size. All were taken on the demo site, dev environment, with sample data. Any shot that shows the Reading Buddies epic or its report pages is sample data: label it so in the caption.

| Slot | Shows | File | Caveat |
|---|---|---|---|
| 1 | Report CI catching a figure typed into the story that Jira doesn't back | `council/G2-wip/report-ci-flags-wrong-figure-in-story.jpg` | Strongest "this is different" shot |
| 2 | Report CI passing after Refresh (8 of 8 numbers match) | `council/G2-wip/report-ci-pass-after-refresh-1-volunteer.jpg` | |
| 3 | Report CI catching real drift with no hand edit | `council/G2-wip/report-ci-real-drift-after-gap-task.jpg` | |
| 4 | Run proof: Jira's own search matches on every measure | `council/G2-wip/run-proof-all-match-after-layout-fix.jpg` | Use this one, not the "before layout fix" file |
| 5 | Owner picker and the gap task created for a teammate (RBC6-65) | `council/G2-wip/owner-picker-task-created-RBC6-65.jpg` | |
| 6 | Measures editor: change what a number counts, with preview | `council/G2-wip/measures-editor-preview-15-items.jpg` | |
| 7 | Measures editor modal (sessions) | `council/G2-wip/measures-editor-modal-sessions.jpg` | Pick 6 or 7, not both, unless the count allows |
| 8 | First-run nudge on a fresh epic | `council/G2-wip/fresh-epic-nudge.jpg` | Shows a gap-heavy state: 0 of 4 ready |
| 9 | Rovo starter answering what is missing | `council/G2-wip/rovo-starter-missing-numbers.jpg` | |
| 10 | Rovo draft built only from verified figures | `council/G2-wip/rovo-draft-story-from-verified-figures.jpg` | This shot's draft also invented an anecdote before the prompt fix; prefer slot 11 beside it |
| 11 | Rovo leaving a gap where a real example belongs | `council/G2-wip/rovo-draft-leaves-gap-for-real-example.jpg` | |

Not covered by any `G2-wip` file (existing candidates in `council/G1-head/`, check they are current before use; the site audit says use `G1-head` for anything public):

- The report page itself with linked numbers and a red missing line: `council/G1-head/ea3bda6-02a-report-214-children-linked.jpg`, `council/G1-head/ea3bda6-02b-report-red-missing-reading-level.jpg`.
- The epic card building a report: `council/G1-head/ea3bda6-01-build-report-community-foundation.jpg`.
- "Work not counted": `council/G1-head/ea3bda6-12b-work-not-counted-expanded.jpg`.
- Not photographed anywhere found: the Apps > Cairn home page, and the "Sample data" banner on a report page (`receipts.json` `sampleBanner` says it is live; no image file named for it).

## 4. Listing-form items and open gaps found while reading

- Support email on the site: `cairn.support.team@gmail.com`; response wording on the site: "Replies usually come within 3 business days." (An earlier audit drafted "2 business days"; the site now says 3. Use the site.) Confirm the mailbox receives mail (`council/site-claims-audit.md` A3).
- Privacy policy, terms and support page need public URLs. `site/` holds the HTML; the hosted address is not recorded in the repo. Fill in when known.
- Atlassian's Marketplace listing name per `cairn/docs/SPEC.md`: "Cairn for Jira" (no "Jira ..." prefix).
- Rovo count: `cairn/JUDGES.md` says "Rovo agent with two actions"; the manifest has three (`build-report`, `whats-missing`, `draft-story`). Use three.
- Manual numbers: `cairn/README.md` says numbers Jira can't count can be typed in; `cairn/JUDGES.md` says the "enter by hand" option is not finished. Do not claim manual entry until one of them is corrected. (The privacy policy lists hand-entered numbers as stored data.)
- Cold panel load on a 320-child epic was 2.7 s after the speed-up (`receipts.json` `timings`; target 1.5 s not met). Do not claim "fast" for large epics.
- Not yet run (`receipts.json` `notYetRun`): team-managed project, a non-admin loading the sample, a user without space edit rights, Rovo unavailable. Do not claim those cases work.
- Uninstall behavior of the saved properties is documented in the privacy policy as "may remain"; no uninstall test is on record.

## 5. Facts the tagline, summary and story must respect

1. Three funder formats today (Community Foundation, City Council, Progress summary). Do not write "7 funders" or "any funder" as something Cairn does. The persona has seven funders (`cairn/README.md`, `cairn/docs/SPEC.md`); the product ships three formats and the Measures editor adapts what each counts.
2. Tendai, Amara and "Reading Buddies" are fictional. The sample data is made up and must be labeled as such wherever it is shown.
3. Report CI checks numbers. Numbers written as words are not checked (`CI_WORDS_NOTE` in `cairn/src/ui/copy.ts`: "Numbers written as words aren't checked."). It does not check non-numeric claims, certify a report, or verify that Jira's data is correct.
4. Report CI works on pages Cairn built. It appears on every Confluence page and says when a page was not built by Cairn.
5. Metrics count the direct children of the epic; sub-tasks show under "Work not counted". A count of zero is shown as missing, not as 0.
6. Cairn reports what Jira says. The user checks the report before sending it (terms of use).
7. The model never produces a number: the engine does, and Rovo drafts only from figures Cairn returns. Invented anecdotes are blocked by the agent prompt, not by Report CI.
8. No external network access. Do not say "no data leaves Atlassian" without also naming the Rovo path (handled by Atlassian) and the developer-readable Forge logs.
9. Every receipt is from the development environment on a demo site. Timings are server-side resolver time, not browser time.
10. Banned in product copy: the unverified "30 h per report" figure (cite or replace it), and any claim beyond section 1 without a source.
11. No mentions of AI tooling used to build it, in any listing text.
