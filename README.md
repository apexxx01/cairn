# Cairn

**Stop retyping your work into funder reports.** Every number traced to the Jira work behind it.

Cairn is a Forge app for Jira and Confluence. A nonprofit's programme team already tracks its work in Jira. Cairn turns that work into reports for each of its funders, in each funder's own format, and links every number back to the issues that produced it.

> Built for Atlassian Codegeist 2026 · Category: Apps for Specialized Industries (nonprofit)

## Meet Tendai

Tendai (a fictional but typical user) is the only grant writer at a twelve-person literacy charity. Her team logs every school partnership and reading session in Jira. Seven funders each want a different report, so report season means retyping the same numbers seven ways, and that time comes out of tutoring.

## The problem

A small charity running a literacy programme might report to seven funders, each wanting a different format. The programme manager, often the only grant writer, retypes the same numbers into every report, and a typo on page 9 quietly disagrees with page 2. Funders and auditors can't check any figure without asking.

## What Cairn does

- **Builds the report from the work.** Open the programme epic, pick a funder, click Build. Cairn creates the report as a Confluence page in that funder's format.
- **Traces every number.** Each figure links to the Jira search that reproduces it, so anyone can check it in one click.
- **Shows gaps instead of guessing.** When a funder asks for something the team doesn't track yet, the line is red ("Missing: reading-level gains"). One click turns it into a Jira task for the person who can fill it, and the line turns green once they do.
- **Report CI, a spell-check for numbers.** Reports get edited by hand. Cairn's check on the Confluence page compares every number on the page with Jira and flags the one that drifted: "Children enrolled says 250, Jira says 214."
- **Handles messy boards honestly.** Work that no measure counts is listed under "Work not counted", never silently included.
- **Rovo agent.** Ask Cairn in Rovo to build a report or to explain what's missing for a funder. Numbers always come from Cairn's engine, never from the model.

## How it works

```
Jira epic (the programme)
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
- `src/ui/`: UI Kit surfaces. The Grant card on epics, the Report CI byline on Confluence pages, and the Cairn home page.

Funder profiles are data, not code. Each one lists the measures and narrative sections a funder asks for, in that funder's wording and order.

## Trying it

1. Install Cairn on a Jira + Confluence site.
2. Open **Apps → Cairn** and click **Load the sample programme**. This creates a fictional literacy programme ("Reading Buddies") in its own project. Sample data is clearly labelled.
3. Open the programme epic, pick a funder in the Cairn panel, and click **Build**.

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
