# Cairn

**Stop retyping your work into funder reports.** Every number traced to the Jira work behind it.

Cairn is a Forge app for Jira and Confluence. A nonprofit's program team already tracks its work in Jira. Cairn turns that work into reports for each of its funders, in each funder's own format, and links every number back to the issues that produced it.

> Built for Atlassian Codegeist 2026 · Category: Apps for Specialized Industries (nonprofit)

## Meet Tendai

Tendai (a fictional but typical user) is the only grant writer at a twelve-person literacy charity. Her team logs every school partnership and reading session in Jira. Seven funders each want a different report, so report season means retyping the same numbers seven ways, and that time comes out of tutoring.

## The problem

A small charity running a literacy program might report to seven funders, each wanting a different format. The program manager, often the only grant writer, retypes the same numbers into every report, and a typo on page 9 quietly disagrees with page 2. Funders and auditors can't check any figure without asking.

Cairn ships three funder formats today (a foundation's quarterly report, a city council report and a plain progress summary). The Measures editor changes what any of them counts to match your board's labels, issue types and number fields.

## What Cairn does

- **Builds the report from the work.** Open the program epic, pick a funder, click Build. Cairn creates the report as a Confluence page in that funder's format.
- **Traces every number.** Each figure links to the Jira search that reproduces it, so anyone can check it in one click.
- **Shows gaps instead of guessing.** When a funder asks for something the team doesn't track yet, the line is red ("Missing: reading-level gains"). One click turns it into a Jira task for the person who can fill it, and the line turns green once they do.
- **Report CI, a spell-check for numbers.** Reports get edited by hand. Cairn's check on the Confluence page compares every number on the page with Jira and flags the one that drifted: "Children enrolled says 250, Jira says 214."
- **Proves its own numbers.** "Check these numbers against Jira" re-runs every measure's search in Jira itself and compares the issues it returns with the ones Cairn counted. A mismatch is named, not hidden.
- **Fits your board, not ours.** In Measures you point any funder number at your own labels, issue types, statuses or number field, with a live preview and one-click suggestions Cairn works out from the epic's own work. Numbers Jira can't count, like a CRM export, can be typed in; the report labels them as entered by hand, by whom and when, not from Jira.
- **Handles messy boards honestly.** Work that no measure counts is listed under "Work not counted", never silently included.
- **Rovo drafts, code checks.** Ask Cairn in Rovo to build a report, explain what's missing for a funder, or draft the story of change. The draft may only use figures Cairn returns, and it leaves a gap where a real example belongs. Paste it into the page and Report CI reads the written answers too: a figure Jira doesn't back is flagged ("says 230 children; Jira backs 214"). Limit: numbers written as words aren't checked.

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
- `src/ui/`: UI Kit surfaces. The Grant card in the epic sidebar, the Report CI byline on Confluence pages, and the Cairn home page.

Funder profiles are data, not code. Each one lists the measures and narrative sections a funder asks for, in that funder's wording and order.

## Trying it

1. Install Cairn on a Jira + Confluence site.
2. Open **Apps → Cairn** and click **Load the sample program**. This creates a fictional literacy program ("Reading Buddies") in its own project. Sample data is clearly labeled.
3. Open the program epic, find the **Cairn** panel in the right-hand sidebar, pick a funder, and click **Build**.

Cairn also works on any existing epic: the **Progress summary** profile fills in from the work alone, with no conventions needed.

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
