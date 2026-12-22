<div align="center">

<img src="docs/media/banner.webp" width="100%" alt="Five stones stack into a cairn. The page says 250, crossed out. Jira says 214. Cairn: the funder report that argues back.">

### Stop retyping your work into funder reports.

Cairn builds the report from Jira, shows what's missing, and catches the number someone typed wrong.

[![CI](https://github.com/apexxx01/cairn/actions/workflows/ci.yml/badge.svg)](https://github.com/apexxx01/cairn/actions/workflows/ci.yml)
![813 tests](https://img.shields.io/badge/tests-813_passing-7FA892?style=flat-square&labelColor=1B252D)
![0 outside servers](https://img.shields.io/badge/outside_servers-0-F2C46D?style=flat-square&labelColor=1B252D)
![Built on Atlassian Forge](https://img.shields.io/badge/built_on-Atlassian_Forge-0C66E4?style=flat-square&labelColor=1B252D)
[![MIT license](https://img.shields.io/badge/license-MIT-A9B5BE?style=flat-square&labelColor=1B252D)](LICENSE)

[**Watch the video**](https://youtu.be/-EhLjQRvEPY) &nbsp;|&nbsp; [**For judges**](#for-judges) &nbsp;|&nbsp; [**How it works**](#how-it-works) &nbsp;|&nbsp; [**Try it**](#try-it) &nbsp;|&nbsp; [**What isn't proven**](#limits-and-what-is-not-proven)

</div>

---

## The page says 250. Jira says 214.

Tendai is the only grant writer at a small reading charity. She has seven funders, and each one wants the same work described in a different form. Her team already logs every enrolment and session in Jira. She still copies the numbers out by hand, and one night someone types **250** where the real number is **214**.

Nothing on the page says it's wrong. Cairn does.

<img src="docs/media/catch.webp" width="100%" alt="Someone types 250 over 214 in Confluence and publishes. One click on Report CI shows: 1 number on this page isn't backed by Jira. Page says 250 children, Jira says 214.">

<sub>Real recording of the production app, shortened. "Reading Buddies" is fictional sample data and Tendai is a fictional persona.</sub>

## See the whole story in 4 minutes

<div align="center">
<a href="https://youtu.be/-EhLjQRvEPY"><img src="docs/media/video.jpg" width="78%" alt="Play the Cairn demo video"></a>
</div>

## What it does

<table>
<tr>
<td width="50%" valign="top"><img src="docs/media/build.webp" width="100%" alt="Clicking Build report. A stopwatch stops at 2.8 seconds when the report is ready."></td>
<td width="50%" valign="top"><img src="docs/media/trace.webp" width="100%" alt="Clicking 214 on the report opens Jira's search with the enrolment tasks behind it."></td>
</tr>
<tr>
<td valign="top"><b>Builds the report.</b> Open a program's epic, pick a funder, click once. Cairn writes the Confluence page in that funder's format. The stopwatch is real time, with no cuts.</td>
<td valign="top"><b>Links every number it counts.</b> Click 214 and Jira opens the 11 enrolment tasks behind it. Ten add up to 214. One was left blank, and the report says so.</td>
</tr>
<tr>
<td width="50%" valign="top"><img src="docs/media/gap.webp" width="100%" alt="A red Missing line becomes a Jira task for a teammate. When they log the work, the card turns green."></td>
<td width="50%" valign="top"><img src="docs/screenshots/add-a-funder-dialog-production.jpg" width="100%" alt="Add a funder dialog: a funder name and a figure picked"></td>
</tr>
<tr>
<td valign="top"><b>Refuses to guess.</b> No data in Jira means a red Missing line, never a silent 0. One click asks a teammate, and the gap closes when they log the work.</td>
<td valign="top"><b>Fits a new funder.</b> Three formats ship. For any other, pick the figures, use the funder's own wording and add its written questions. No code.</td>
</tr>
</table>

It also lists work that no measure counts, labels anything typed in by hand, and lets you point each measure at your own labels, issue types or number field. In Rovo, the Cairn agent can build a report, say what's missing, or draft the story from figures the code already counted.

## How it works

<img src="docs/media/flow.svg" width="100%" alt="Animated diagram: Jira tasks flow into a counting engine, then a Confluence report. Report CI reads the page back and compares it with Jira.">

### What happens to one number

<img src="docs/media/number.svg" width="100%" alt="Flowchart: a figure Jira has a value for is counted, linked and written to the Confluence page. With no value in Jira, a red Missing line becomes a Jira task, and logging the work closes the gap. Report CI then checks the live page: it either matches, or names the number that differs.">

### Closing a gap, step by step

```mermaid
sequenceDiagram
    actor T as Tendai
    participant C as Cairn
    participant J as Jira
    participant P as Confluence page
    actor A as Amara
    T->>C: Build report
    C->>J: Read the epic's tasks
    J-->>C: Tasks, labels, dates, participants
    C->>P: Write the report
    Note over P: Reading-level gains: Missing
    T->>C: Ask Amara to log it
    C->>J: Create a task for Amara
    A->>J: Log two improved children, close the task
    T->>C: Refresh
    C->>J: Read the tasks again
    C->>P: 2 children, linked to the work
```

### Where each piece runs

<img src="docs/media/architecture.svg" width="100%" alt="Architecture: the Cairn card in Jira, Report CI in Confluence, the home page and the Rovo agent call Cairn on Atlassian Forge, which runs a pure TypeScript engine and Forge storage, and reads and writes the team's own Jira work and Confluence pages. No outside servers.">

<details>
<summary><b>Under the hood: one rule, written twice, checked against each other</b></summary>

<br>

- **One selection rule, two versions.** `selectIssues()` picks the tasks in memory, and `jqlFor()` writes the Jira search that should return the same ones. Property tests on random boards compare the engine with a separate reference.
- **Jira can check Cairn.** "Check these numbers against Jira" sends each search to Jira and compares the tasks it returns with the ones Cairn counted.
- **Counting is code.** `src/core/` has no network, no clock and no language model. Rovo only gets finished figures.
- **A real bug, fixed and kept fixed.** Break-it tests found that a task returned twice was counted twice. The fix and its test, "duplicate issue keys count once", are in the history. More in [docs/FUZZ_FINDINGS.md](docs/FUZZ_FINDINGS.md).
- **The report page is checked too.** The document Cairn writes is validated against Atlassian's official schema.

| Folder | What lives there |
|---|---|
| `src/core/` | Periods, metric engine, funder profiles, report model, page renderer, Report CI |
| `src/adapters/` | Jira, Confluence, Forge storage and the queue |
| `src/ui/` | The Cairn card, Report CI and the home page, all in UI Kit |
| `resource/agent/` | The Rovo agent's instructions |

Full write-up: [docs/HOW_IT_WORKS.md](docs/HOW_IT_WORKS.md)

</details>

## For judges

| Criterion | See it fast | Then dig in |
|---|---|---|
| **Technological implementation** | 813 tests: `npm ci && npm test` | [How it works](docs/HOW_IT_WORKS.md), [Forge audit](docs/FORGE_AUDIT.md) |
| **Design** | One card on the epic, one check on the page | [Screenshots](#screenshots) |
| **Potential impact** | A typical grant takes about 8 hours a year of monitoring, reporting and evaluation, by grantees' own estimate (Center for Effective Philanthropy) | [Sources](docs/PAIN_SOURCES.md), [impact estimates](docs/IMPACT.md) |
| **Innovation** | Report CI: change a number and watch the page catch it | [The comparison below](#why-not-a-jira-macro-or-a-rovo-summary) |
| **Presentation** | [The 4-minute video](https://youtu.be/-EhLjQRvEPY) | [3-minute hands-on path](JUDGES.md) |

Every measured number here and in the video traces back to a run. The timings, including the 2.8-second stopwatch, are in [receipts.json](receipts.json).

## Why not a Jira macro or a Rovo summary?

Jira and Confluence already show live counts, and Rovo can summarize issues in prose. Cairn does the part that sits between a team's tracked work and a funder's report form: it builds the funder's own format, traces each number to the Jira search behind it, and checks the finished page.

| | Jira gadgets and the Confluence Jira macro | Rovo summary | Cairn |
|---|---|---|---|
| Live counts or lists of issues | Yes | Prose written by a model, not a count | Yes, each number links to its Jira search |
| A page in one funder's own format and wording | Not what they are for | Not what it is for | Yes (three built in, plus "Add a funder") |
| Shows what the funder asks for that Jira can't back yet | No | No | Yes: a red "Missing" line, one click to a Jira task |
| Catches a hand-typed number that disagrees with Jira | No | No | Yes: Report CI, tested on a live site |

The two left columns reflect what I found in Jira, Confluence and Rovo in December 2026. If you know a native feature that does one of these, tell me and I will correct the table. The Cairn column is covered by the tests in `test/` and the live runs in `receipts.json`.

## Try it

1. Install Cairn on a site with **Jira and Confluence**. Judges: the link is in the Devpost entry, and the exact steps are in [JUDGES.md](JUDGES.md).
2. Open **Apps > Cairn** and load the sample program. It makes its own labeled Jira project.
3. Open the program's epic, expand **Cairn** in the sidebar and click **Build report**.
4. Change a number on the Confluence page, publish it, and click **Report CI** under the title.

On an epic of your own, the **Progress summary** format needs no labels or custom fields. Pick the funder, the period and a Confluence space, then build.

## Screenshots

<details>
<summary><b>10 shots of the production app (fictional sample data)</b></summary>

<br>

| | |
|---|---|
| ![Top of a Cairn report: built-from line, sample-data banner, Reach table](docs/screenshots/report-top-sample-banner-production.jpg) **The report a funder reads.** Built from the epic, with a banner that says the data is made up. | ![Delivery table with plain-English evidence and a View in Jira link on each row, and the red Missing line](docs/screenshots/report-body-plain-evidence-missing-line-production.jpg) **Every figure says how it was counted**, with a link to the same search in Jira's own issue navigator. |
| ![Cairn card: What's missing, Children who improved their reading level, Open in Jira, Ask someone to log it](docs/screenshots/gap-red-missing-with-open-in-jira-production.jpg) **Red:** Jira has no data for one funder question, so Cairn says so instead of printing a 0. | ![Cairn card: Nothing missing, Community Foundation 4 of 4 ready](docs/screenshots/gap-green-nothing-missing-production.jpg) **Green:** once the work exists in Jira, the same line turns green. (Sample data only: the sample fills the gap for you.) |
| ![Jira's issue navigator showing the exact filter behind 214 children: 11 of 11 issues](docs/screenshots/open-in-jira-exact-filter-11-issues-production.jpg) **Open in Jira:** one click runs the same search in Jira's own issue navigator, so you can see the count outside Cairn. (11 issues match; one has no Participants number, which the evidence line says.) | ![Add a funder dialog with a funder name and a figure picked](docs/screenshots/add-a-funder-dialog-production.jpg) **Add a funder:** type the funder's name, pick the figures it asks for, add its written questions. No code. |
| ![Run proof: Jira's own search agrees with all 12 numbers, each with a Match tag and an Open in Jira link](docs/screenshots/run-proof-all-12-match-production.jpg) **Check these numbers against Jira:** re-runs each measure's search in Jira and compares the issues it returns with the ones Cairn counted (a cross-check, see the limits below). | ![Measures: each figure with a plain description, a Change button and an Open in Jira link](docs/screenshots/measures-list-open-in-jira-production.jpg) **Measures:** every figure is a Jira search you can read, change to your own labels, or open in Jira. |
| ![Evidence appendix expanded, listing each work item behind 214 children](docs/screenshots/evidence-appendix-open-production.jpg) **Evidence appendix:** the work items behind each figure, as they were when the page was built. | ![Work not counted in any measure, 19 items](docs/screenshots/work-not-counted-production.jpg) **Work not counted:** what sits under the program but is in no figure, so nothing is hidden. |

</details>

## Limits and what is not proven

- **No real users yet.** Tendai is fictional. The impact figures in [docs/IMPACT.md](docs/IMPACT.md) are estimates and are marked as such. Cairn assumes a team already tracks its program work as Jira issues with labels or a number field.
- **"Check these numbers against Jira" (Run proof) is a cross-check, not an independent audit.** It re-runs each measure's search in Jira and compares the issues it returns with the ones Cairn counted in code. They are two implementations of one rule, so it catches disagreements between them. It can't tell whether the rule is the one a funder meant. A mismatch is named, not hidden.
- **Metrics count direct children of the epic only.** Subtasks show under "Work not counted". Other Jira fields (components, priority, custom text or select fields) can't be mapped today.
- **Report CI reads digits followed by a unit word** the report uses ("230 children"), matched per unit. Numbers written as words, dates and percentages aren't checked.
- **Only company-managed projects have been tested.** Team-managed projects are untested.
- **Rovo's actions are verified on a development site only.** On my production test site (Rovo on the free Standard Beta plan, Jira and Confluence on Premium trials) Rovo was not reachable for either an admin or a regular user on 12 Dec 2026: no Rovo entry in the app switcher, and the agent list was empty. I could not find a setting that turns it on, so I have not run Cairn's Rovo actions on a fresh production site. Everything else (reports, Report CI, Run proof, Measures, Add a funder, the sample loader) was checked on production. Building a report was also checked there as a regular non-admin user. Loading the sample as a non-admin was not.
- Report evidence appendices copy Jira work-item titles onto the page. Read them before sharing a report outside your team, and keep children's names out of issue titles.

## Development

```bash
npm ci
npm test           # unit, property and end-to-end core tests
npm run typecheck
forge deploy && forge install
```

Needs Node 22.23.4+ or 24, and the Forge CLI. Docs: [how it works](docs/HOW_IT_WORKS.md), [fuzzing](docs/FUZZ_FINDINGS.md), [Forge audit](docs/FORGE_AUDIT.md), [privacy](docs/legal/PRIVACY.md), [security](SECURITY.md), [contributing](CONTRIBUTING.md).

---

<div align="center">

**You already did the work. Stop typing it twice.**

Built solo in Bangalore for Atlassian Codegeist 2026, category Apps for Specialized Industries (nonprofit). [MIT license](LICENSE).

</div>
