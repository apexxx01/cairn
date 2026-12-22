# How Cairn works (for judges who read code)

Cairn turns the Jira work under a program epic into a funder report on a Confluence page, and keeps every number on that page traceable and checkable. This page says what the code does, what it deliberately does not do, and where each claim is proven.

Status words used below: **TESTED** means a test in `test/` asserts it (813 tests pass, `npm test`). **LIVE** means it was exercised on the development demo site and is recorded in `receipts.json`, the build log and the screenshots in `docs/screenshots/` (10 to 11 Dec 2026). **ASSUMED** means neither: it follows from the code but nobody has seen it run on a real site.

## 1. The core rule: code counts, nothing else does

All arithmetic lives in `src/core/`, pure TypeScript with no clock, no network and no Forge imports. A number on a report is produced by `evaluate()` in `src/core/engine.ts`, never by a language model. The model-facing parts (Rovo) can only quote figures the engine returned.

## 2. Trace every number: one selection rule, two implementations

A measure is a `MetricSource` (`src/core/contracts.ts`): count, field aggregate (sum, avg, max), distinct assignees, or manual.

- `selectIssues()` picks the issues in memory: direct children of the epic, matching the filter (types, status categories, labels any/all), and inside the period window (created or resolved, in the site timezone).
- `jqlFor()` writes the JQL that selects the same issues.
- Both read the same `IssueFilter`, and the file header documents the selection rule they share. Empty filter arrays mean "no condition" in both, because JQL `in ()` is a syntax error.
- Every result carries `evidence = { jql, url, issueKeys, truncated, note }`. The report links the number to `.../issues/?jql=...`, so a funder or auditor clicks and sees the issues in Jira's own search. The `note` is a plain sentence that states every filter the count used (label, status, date field and range, and anything skipped), written in `src/core/evidenceText.ts`: for example "4 issues labeled partner-school were marked Done between 1 Oct and 31 Dec 2026." Every figure result in the UI (Report CI rows, Run proof rows, the Measures list, gap rows) carries an "Open in Jira" link built by one helper, `src/core/jiraLink.ts`, from the same JQL the engine selected with. TESTED: `test/evidence-text.test.ts`, `test/jira-link.test.ts`. LIVE on the development site (12 Dec 2026): the link opened Jira's issue navigator on the same query and showed 11 issues, matching the evidence sentence "10 of the 11 issues ... 1 had no number".
- `issueKeys` is capped at 200 (`EVIDENCE_KEY_CAP`) and sorted by issue number. When it is cut, `truncated` is true and the value is still computed from every issue.

Proof that the two agree: a property test in `test/engine.test.ts` (`property: evaluate() selects exactly what an independent reference selects`) generates random boards and filters and compares value and evidence keys with a separate reference selection. Run proof (section 5) re-checks this against real Jira.

Known gaps in that equivalence, documented in the engine header: Jira reads JQL dates in the viewing user's timezone while Cairn windows by the site timezone, and Jira may match labels case-insensitively while the engine is case-sensitive. Both show up as a named mismatch in Run proof instead of being hidden.

Scope limits: only direct children of the epic count (subtasks cannot be reached by `parent = EPIC`). Anything no measure counts, including subtasks, is listed under "Work not counted" by `unclassified()`.

## 3. Zero matches is "missing", never a silent 0

If a count selects no issues, `evaluate()` returns `status: 'missing', reason: 'noData'`, `value: null`, and still attaches the evidence search so a human can look. The same applies to a distinct-assignee count with nobody assigned and to a field aggregate with no numeric values. The reasoning: a funder line reading "0" is nearly always a mapping or data-entry problem, so Cairn asks a person to confirm.

On the page that is a red "Missing" row, and a one-click Jira task assigned to the person who can supply it. The gap closes when the work is logged (`test/e2e-core.test.ts`, "turns the red line green once the gap-fill work is logged"; LIVE, `receipts.json` `g1HeadReplay` steps 2 to 5).

A sum of zeros over issues that do have numeric values is a real 0, not a gap (`test/engine.test.ts`, "a sum of zeros is a real 0, not a gap"). The distinction is intentional and is the one place a "0" can appear.

## 4. Report CI: spell-check for numbers (`src/core/ci.ts`)

Reports get edited by hand, and Jira keeps moving. Report CI is a byline item on the Confluence page (`src/ui/ci.tsx`). When opened it calls `ciCheck`, which recomputes the ledger from live Jira (`computeLedger`) and compares it with the page's ADF. Nothing is stored or trusted from build time.

**Link markers.** Every number on a built page is a link to its Jira search, with `cairnMetric=<id>` added to the URL (`withMetricParam` in `src/core/render/adf.ts`). Report CI finds link-marked text, parses the visible number (`parseNumber`) and compares it with the ledger value for that id.

**Table check.** Outcomes per measure: match, mismatch (page number differs from Jira), unlinked (link removed, so it falls back to matching the row label; a wrong number still fails, a right one cannot be verified and gives `unknown`), missingOnPage (row deleted; reported, still passes). A "Missing" row is expected to still be missing; a number typed over it fails. Ambiguous cell text fails rather than guessing.

**Drift.** Because the comparison is against live Jira, a page that was correct when built fails when the work changes underneath it, with nobody editing the page. TESTED: `test/ci.test.ts` ("stale page"), `test/measures-service.test.ts` ("flags the page as out of date until the report is refreshed"). LIVE: the Progress summary page built before gap task RBC6-65 existed failed on 10 Dec (added 61 vs 62, still open 12 vs 13, people involved 1 vs 2); see `docs/screenshots/report-ci-real-drift-after-gap-task.jpg`. Refresh rebuilds the page from Jira and CI passes again.

**Prose check.** `checkNarratives()` reads what a person typed under each narrative heading (`extractNarratives` in `src/core/narrative.ts`). It looks for a digit number immediately followed by a unit word that some measure on the report uses ("230 children"), and flags it unless some measure with that unit and status ok has that exact value. The flag lists what Jira does back: "says 230 children; Jira backs 214 (Children enrolled this quarter) or 4 (Children who improved their reading level)". Cairn's own placeholder prompt is ignored, and label words ("Year 3", "Term 2") and bare years are skipped. TESTED in `test/narrative-check.test.ts` (24 tests, including property tests). LIVE: typing "reached 230 children" under Story of change failed the check with exactly that sentence (`docs/screenshots/report-ci-flags-wrong-figure-in-story.jpg`). A Refresh also keeps what a person typed (`test/narrative.test.ts`; LIVE).

**What Report CI deliberately does NOT check:**
- Numbers written as words ("two workshops"). Reading them reliably is guesswork. The popup says so.
- Anything that is not digits followed by a unit word. The written-answer check reads only a digit number immediately followed by a unit word that some measure on the report uses, and matches it per unit (so "230 children" is checked against every children figure on the report, not against one measure).
- Dates and years, ordinals, percentages, money, issue keys, times, and any number with no recognised unit after it (`test/narrative-check.test.ts`, "ignores years, dates, ordinals, percentages and money").
- Meaning. The prose check is per unit, not per measure: "214 children" written about a different group still passes, because Jira backs 214 children somewhere on the report. It catches typos and stale figures, not misdescriptions.
- Facts that are not numbers. During live testing the Rovo draft invented an anecdote; CI cannot see that, so the agent prompt now forbids it (section 7).
- Anything outside the page: it checks only pages Cairn built (`getPageBinding`), and only when someone opens the check.

## 5. Run proof: Jira's own search as the oracle (`src/core/proof.ts`, `runProof` in `src/service.ts`)

For each measure that comes from Jira work, Cairn sends its JQL to Jira (`runJqlKeys`), then `compareKeys()` compares the returned issue keys with the ones Cairn counted. A mismatch names the keys only one side has and says why that usually happens (a date near the period edge, a label spelled differently). When Cairn's list was cut at 200, the fair test is used: every listed key is in Jira's results and Jira has at least as many.

What it proves and what it does not: it proves the in-code selection and the JQL return the same issues. It compares sets of issues, not the sum of a number field, and it cannot prove the JQL means what the funder meant. Hand-entered measures are skipped with the reason "Entered by hand, so there is no Jira search to compare." TESTED: `test/proof.test.ts` (comparison logic only; the live search call is not unit tested). LIVE: all 11 measures matched on the demo site on 10 Dec (`docs/screenshots/run-proof-all-match-after-layout-fix.jpg`); the narrow-sidebar layout was fixed and re-shot.

## 6. Measures editor and hand-entered values (`src/core/measures.ts`, `src/ui/measures.tsx`)

Funder profiles (`src/core/profiles.ts`) say what each funder asks for, in the funder's wording. The Measures editor lets a user point any measure at their own labels, issue types, statuses or number field, with a live preview and deterministic suggestions (`suggestMappings`: tokenise the measure's name, match against labels and types actually on the epic, propose only sources whose count is greater than 0, at most 3). There is no model in that loop. A custom measure is still a `MetricSource`, so it still gets a JQL and an evidence link and is still covered by Run proof. `validateSource` rejects malformed sources. TESTED: `test/measures.test.ts` (44), `test/measures-service.test.ts` (32). LIVE: edit, preview, save and reset on the demo site (recorded in the build log, preview shot in `docs/screenshots/measures-editor-preview-15-items.jpg`; saving an Open-only filter turned "Sessions delivered" into a gap row, reset restored 15).

Numbers Jira cannot count (a CRM export, sign-in sheets) can be typed in. Such a value has `evidence.jql = null` and the note "Entered by hand by <name> on <date>, not counted from Jira", and the report's evidence cell prints that note (or "Entered by hand" if there is none) instead of a Jira search; a link appears only if the person supplied a source URL (`src/core/engine.ts`, `evidenceCell` in `src/core/render/adf.ts`). A manual value of 0 is accepted as real because a person asserted it. TESTED: `test/engine.test.ts` ("evaluate: manual"), `test/measures-service.test.ts` (value, note and link saved; bad value or a `javascript:` link rejected). Not yet exercised in a browser: ASSUMED live.

Changing a measure does not rewrite old reports silently: the page then fails Report CI until Refresh, and the UI says to refresh (`test/measures-service.test.ts`, "Report CI after a measure changes").

## 7. Rovo: numbers come from code, prose is checked by code

The agent (`cairn-agent` in `manifest.yml`) has three actions: `build-report`, `whats-missing`, `draft-story` (`src/actions.ts`). Each calls the same service functions the panel uses.

- `draft-story` (`narrativeFacts` in `src/service.ts`) returns the funder's questions and the verified figures as `- Label: 214 children`. A required figure with no data is returned as "missing ... do not write a figure for it". Output is clamped to 1500 characters. TESTED in `test/service.test.ts` (lines around 570 to 610, including the missing-figure and funder-resolution cases).
- `resource/agent/prompts/agent.txt` tells the agent to use only returned figures, never compute or round, leave `[add a real example here]` instead of inventing stories, and mark text as a draft.
- The grant writer pastes the draft into the page. Report CI then checks the digits (section 4). So the control is structural: the model never supplies a number that goes unchecked, though it can still write other claims that CI cannot see.

LIVE on the development site only (shots carry a DEV badge; `docs/screenshots/rovo-draft-story-from-verified-figures.jpg`, `docs/screenshots/rovo-draft-leaves-gap-for-real-example.jpg`): the draft used only Jira's figures (214 children, 4 schools, 15 sessions, 4 children, 2 workshops, 2 book drops); it invented an anecdote once, the prompt was tightened, and a re-test left a gap for a real example. The prompt is a mitigation, not a guarantee; LLM behaviour is ASSUMED to vary between runs.

## 8. What was rejected, and why

| Rejected | Why |
|---|---|
| Letting a model compute or round numbers | Not reproducible, not traceable to issues, cannot be property-tested. The engine's output is the only source. Forge LLM was not used at all. |
| A silent 0 for "nothing matched" | Looks like a real result to a funder. Zero becomes a visible gap with an owner. |
| Free-form natural-language metric definitions ("count sessions that went well") | Cannot be turned into a JQL that provably selects the same issues. Measures are a closed set of source kinds with a filter, so the equivalence in section 2 can be tested. |
| Trusting a stored copy of the numbers for Report CI | A stored copy cannot catch Jira changing. CI recomputes from live Jira each time. |
| Counting subtasks and deeper descendants | `parent = EPIC` cannot select them, which would break JQL equivalence. They are listed, not counted. |
| A generic "AI summary" of the page | No way to check it. Prose is written by a person; code checks its digits. |

## 9. Claim to proof

| Claim | Proof |
|---|---|
| Engine count equals the issues its JQL describes | `test/engine.test.ts` property tests; Run proof LIVE (11 of 11) |
| JQL escaping cannot be broken out of by a label | `test/engine.test.ts` ("a label cannot break out of its quotes") |
| Zero matches is missing, not 0 | `test/engine.test.ts` ("zero matches is a gap (noData)..."), `test/e2e-core.test.ts` |
| Site-local dates drive the period window | `test/engine.test.ts` ("evaluate: windows"), `test/period.test.ts` |
| Report is valid Confluence ADF | `test/e2e-core.test.ts` (official `@atlaskit/adf-schema`) |
| A typed-over number fails Report CI | `test/ci.test.ts`, `test/e2e-core.test.ts`; LIVE `receipts.json` (`07b`, `07c`: 250 vs 214) |
| Stripped link or deleted row is handled | `test/ci.test.ts` ("stripped link mark", "deleted row") |
| Any single numeric mutation fails and names the measure | `test/ci.test.ts` ("property: random ledgers") |
| Page goes stale when Jira moves | `test/measures-service.test.ts`; LIVE 10 Dec (RBC6-65 drift) |
| Wrong figure in the written answers is flagged | `test/narrative-check.test.ts`; LIVE `report-ci-flags-wrong-figure-in-story.jpg` |
| Numbers as words, dates, money, percentages are not checked | `test/narrative-check.test.ts` ("what is deliberately not flagged") |
| Written answers survive Refresh | `test/narrative.test.ts`; LIVE 10 Dec |
| Run proof compares issue sets and names differences | `test/proof.test.ts`; LIVE 11 of 11 |
| Hand-entered values are labelled and skipped by proof | `test/engine.test.ts`, `test/measures-service.test.ts`; browser flow ASSUMED |
| Rovo draft carries only verified figures | `test/service.test.ts`; LIVE draft and re-test |
| Rovo build works from Confluence chat | LIVE `receipts.json` step 10 (failed once, fixed, passed) |
| Panel and report speed on the 57-item sample | `receipts.json` `timings` (server-side resolver time only; browser time not measured) |
| Number fields other than Participants sum correctly | `test/measures-service.test.ts` ("number fields other than Participants"); live NOT exercised |
| Works on team-managed projects, other sites, non-admin Confluence writers | Not run (`receipts.json` `notYetRun`): ASSUMED |

## Checked on production, 12 Dec 2026

The production build (app version 2.3.0) was checked on a clean second site with the made-up Reading Buddies sample. LIVE: a freshly loaded sample reads "5 volunteers" for active tutors; every evidence line is plain English with a View in Jira link; the Children enrolled link opens Jira's issue navigator with the exact search and 11 issues (Cairn sums 10 because one has no Participants number, and says so); the red Missing line turns to "Nothing missing" once the work exists; the evidence appendix and "Work not counted (19)" expand and read cleanly. A regular, non-admin user opened the epic, saw the Cairn card and built a report (the page is authored by that user). Run proof also matched all 12 numbers on production (`run-proof-all-12-match-production.jpg`) and Measures lists each figure with Change and Open in Jira (`measures-list-open-in-jira-production.jpg`). The Report CI drift shot is still the development-site one (a drift reshoot would change the sample data). Screenshots: `docs/screenshots/*-production.jpg`. Not verified on production: Rovo (not reachable on that site), a space the user cannot write to, and team-managed projects.
