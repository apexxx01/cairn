# Cairn

**Stop retyping your work into funder reports.** Every number traced to the Jira work behind it.

![Someone typed 250 over Jira's 214 on a Confluence report. Report CI flags that one figure and says the other seven match Jira.](docs/screenshots/report-ci-flags-typed-250-vs-jira-214-production.jpg)

*Report CI on a hand-edited report: the page says 250 children, Jira says 214, and the other seven numbers match. Production build, fictional "Reading Buddies" sample data.*

**Demo video (3 minutes):** [VIDEO LINK GOES HERE](https://example.invalid/replace-with-video-link)

> Built for Atlassian Codegeist 2026 · Category: Apps for Specialized Industries (nonprofit)

## Why not a Jira macro or a Rovo summary?

Jira and Confluence already show live counts, and Rovo can summarize issues in prose. Cairn does the part that sits between a team's tracked work and a funder's report form: it builds the funder's own format, traces each number to the Jira search behind it, and checks the finished page.

| | Jira gadgets and the Confluence Jira macro | Rovo summary | Cairn |
|---|---|---|---|
| Live counts or lists of issues | Yes | Prose written by a model, not a count | Yes, each number links to its Jira search |
| A page in one funder's own format and wording | Not what they are for | Not what it is for | Yes (three built in, plus "Add a funder") |
| Shows what the funder asks for that Jira can't back yet | No | No | Yes: a red "Missing" line, one click to a Jira task |
| Catches a hand-typed number that disagrees with Jira | No | No | Yes: Report CI, tested on a live site |

The two left columns reflect what we found in Jira, Confluence and Rovo in December 2026. If you know a native feature that does one of these, tell us and we will correct the table. The Cairn column is covered by the tests in `test/` and the live runs in `receipts.json`.

## Add a funder

Report to a funder that isn't on the list? On the epic's Cairn card, click **Edit**, then **Add a funder**: name it, pick the figures it asks for from Cairn's measure list, use the funder's own wording for each, mark which ones it requires, and add its written questions. It builds, refreshes and is checked like the built-in funders. Three funders ship (a foundation's quarterly report, a city council report, a plain progress summary).

## Install and try it

1. Install Cairn on a Jira and Confluence site (judges: the install link and exact steps are in [JUDGES.md](JUDGES.md)).
2. Open **Apps, then Cairn** and click **Try it with a sample program**. It creates a made-up literacy program ("Reading Buddies") in its own Jira project. Sample data is labeled wherever it appears.
3. Open the program's epic, expand **Cairn** in the right-hand sidebar, pick a funder and click **Build report**.
4. Edit a number on the Confluence page, then open **Report CI** under the page title.

On an existing epic, the **Progress summary** profile applies generic measures (work added, still open, completed, people involved) from the work alone, with no labels or conventions needed.

## Screenshots (production build, sample data)

All shots are from the installed production app on a clean Jira and Confluence site, using Cairn's made-up Reading Buddies program. No real people or funders.

| | |
|---|---|
| ![Top of a Cairn report: built-from line, sample-data banner, Reach table](docs/screenshots/report-top-sample-banner-production.jpg) **The report a funder reads.** Built from the epic, with a banner that says the data is made up. | ![Delivery table with plain-English evidence and a View in Jira link on each row, and the red Missing line](docs/screenshots/report-body-plain-evidence-missing-line-production.jpg) **Every figure says how it was counted**, with a link to the same search in Jira's own issue navigator. |
| ![Cairn card: What's missing, Children who improved their reading level, Open in Jira, Ask someone to log it](docs/screenshots/gap-red-missing-with-open-in-jira-production.jpg) **Red:** Jira has no data for one funder question, so Cairn says so instead of printing a 0. | ![Cairn card: Nothing missing, Community Foundation 4 of 4 ready](docs/screenshots/gap-green-nothing-missing-production.jpg) **Green:** once the work exists in Jira, the same line turns green. (Sample data only: the sample fills the gap for you.) |
| ![Jira's issue navigator showing the exact filter behind 214 children: 11 of 11 issues](docs/screenshots/open-in-jira-exact-filter-11-issues-production.jpg) **Open in Jira:** one click runs the same search in Jira's own issue navigator, so you can see the count outside Cairn. (11 issues match; one has no Participants number, which the evidence line says.) | ![Add a funder dialog with a funder name and a figure picked](docs/screenshots/add-a-funder-dialog-production.jpg) **Add a funder:** type the funder's name, pick the figures it asks for, add its written questions. No code. |
| ![Run proof: Jira's own search agrees with all 12 numbers, each with a Match tag and an Open in Jira link](docs/screenshots/run-proof-all-12-match-production.jpg) **Check these numbers against Jira:** re-runs each measure's search in Jira and compares the issues it returns with the ones Cairn counted (a cross-check, see the limits below). | ![Measures: each figure with a plain description, a Change button and an Open in Jira link](docs/screenshots/measures-list-open-in-jira-production.jpg) **Measures:** every figure is a Jira search you can read, change to your own labels, or open in Jira. |
| ![Evidence appendix expanded, listing each work item behind 214 children](docs/screenshots/evidence-appendix-open-production.jpg) **Evidence appendix:** the work items behind each figure, as they were when the page was built. | ![Work not counted in any measure, 19 items](docs/screenshots/work-not-counted-production.jpg) **Work not counted:** what sits under the program but is in no figure, so nothing is hidden. |

## Meet Tendai

Tendai (a fictional but typical user) is the only grant writer at a twelve-person literacy charity. Her team logs every school partnership and reading session in Jira. Her funders each want a different report (she answers to seven), so report season means retyping the same numbers over and over, and that time comes out of tutoring. Cairn ships three funder formats and lets her add the rest with Add a funder. A typo on page 9 quietly disagrees with page 2, and nothing on the page shows where a figure came from, so a reader has to ask.

## What Cairn does

- **Builds the report from the work.** Open the program epic, pick a funder, click Build. Cairn creates the report as a Confluence page in that funder's format, ending with a copy-ready list of answers and an evidence appendix.
- **Traces every number.** Each figure links to the Jira search that reproduces it. The charity's own staff, and anyone given Jira access, can check it in one click. Funders usually have no Jira access, so the report itself also carries a plain-English evidence line for each figure (what was counted and how, or "Entered by hand").
- **Shows gaps instead of guessing.** When a funder asks for something the team doesn't track yet, the line is red ("Missing: reading-level gains"). One click turns it into a Jira task for the person who can fill it, and the line turns green once they do.
- **Report CI, a spell-check for numbers** (it re-reads the page and compares every figure with Jira). Reports get edited by hand. Cairn's check on the Confluence page flags the one that drifted: "Children enrolled says 250, Jira says 214."
- **Adjustable to your board, within limits.** In Measures you can point a number at your own labels, issue types, statuses and a number field, and choose which date puts an item in the period, with a live preview. Numbers Jira can't count, like a CRM export, can be typed in; the report labels them as entered by hand, by whom and when.
- **Handles messy boards honestly.** Work that no measure counts is listed under "Work not counted", never silently included.
- **Rovo drafts, code checks (optional; needs Rovo on your site).** Ask Cairn in Rovo to build a report, explain what's missing for a funder, or draft the story of change. The draft may only use figures Cairn returns, and it leaves a gap where a real example belongs.

## How it works

```
Jira epic (the program)
   │  children fetched once via /rest/api/3/search/jql
   ▼
Metric engine (pure TypeScript)
   │  each measure = count / field sum / distinct people / manual value
   │  each result carries the JQL that selects exactly the same issues
   ▼
Report model ──► Confluence page (ADF, schema-validated)
   │                     │
   └──► Report CI ◄──────┘  re-reads the page, compares each number with Jira
```

- `src/core/`: pure, framework-free logic. Period resolution, the metric engine, funder profiles, the report model, the ADF renderer and the Report CI checker.
- `src/adapters/`: Jira, Confluence (v2 pages API), Forge storage and the queue.
- `src/service.ts`, `src/index.ts`, `src/actions.ts`: app verbs, the UI resolver and the Rovo actions.
- `src/ui/`: UI Kit surfaces. The Cairn card in the epic sidebar, the Report CI byline on Confluence pages, and the Cairn home page.

Funder profiles are plain data (`src/core/profiles.ts`). Each one lists the measures and narrative sections a funder asks for, in that funder's wording and order. More in [docs/HOW_IT_WORKS.md](docs/HOW_IT_WORKS.md).

## Limits and what is not proven

- **No real users yet.** Tendai is fictional. The impact figures in [docs/IMPACT.md](docs/IMPACT.md) are estimates and are marked as such. Cairn assumes a team already tracks its program work as Jira issues with labels or a number field.
- **"Check these numbers against Jira" (Run proof) is a cross-check, not an independent audit.** It re-runs each measure's search in Jira and compares the issues it returns with the ones Cairn counted in code. They are two implementations of one rule, so it catches disagreements between them. It can't tell whether the rule is the one a funder meant. A mismatch is named, not hidden.
- **Metrics count direct children of the epic only.** Subtasks show under "Work not counted". Other Jira fields (components, priority, custom text or select fields) can't be mapped today.
- **Report CI reads digits followed by a unit word** the report uses ("230 children"), matched per unit. Numbers written as words, dates and percentages aren't checked.
- **Only company-managed projects have been tested.** Team-managed projects are untested.
- **Rovo's actions are verified on a development site only.** On our production test site (Rovo on the free Standard Beta plan, Jira and Confluence on Premium trials) Rovo was not reachable for either an admin or a regular user on 12 Dec 2026: no Rovo entry in the app switcher, and the agent list was empty. We could not find a setting that turns it on, so we have not run Cairn's Rovo actions on a fresh production site. Everything else (reports, Report CI, Run proof, Measures, Add a funder, the sample loader) was checked on production, including as a regular non-admin user.
- Report evidence appendices copy Jira work-item titles onto the page. Read them before sharing a report outside your team, and keep children's names out of issue titles.

## Development

```bash
npm ci
npm test          # vitest: unit, property and end-to-end core tests
npm run typecheck # tsc --noEmit
forge deploy && forge install
```

Requires Node 22.23.4+ or 24 and the Forge CLI.

## Testing approach

- Property tests check that, for random boards and filters, the engine's count equals the issues its evidence JQL describes.
- The rendered Confluence document is validated against the official ADF JSON schema.
- Report CI is tested round-trip: render, then hand-edit a number, strip a link, delete a row, and assert each exact outcome.

## License

MIT
