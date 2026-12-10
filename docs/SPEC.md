# Spec v2: Cairn (locked 9 Dec 2026)

Inputs merged: SPEC_v1, ENDING.md v2 (empathy judge), r4_ambition.md, r4_scope.md (ladder, contracts, manifest), r4_premortem.md.

## Identity
- **Name:** Cairn. Marketplace listing name "Cairn for Jira" (no "Jira …" prefix). Backup name: Tallymark.
- **Tagline:** Stop retyping your work into funder reports.
- **Sub-line:** Every number traced to the Jira work behind it.
- **Category:** Specialized Industries (Nonprofit). **Bonus:** Marketplace (listing submitted 14 Dec; the review-ticket link counts as proof; judges get a separate unlicensed app ID).
- **User:** Tendai, programme manager and sole grant writer at a 12-person literacy charity. 7 funders, 7 formats.

## The story in four beats (video and demo path)
1. **Cost.** A real-looking report has "214" on page 2 and "241" on page 9. Thursday's reading club gets crossed off for a report deadline.
2. **Build.** On the programme epic, she picks a funder and clicks Build. A Confluence report fills in from live Jira numbers, each linked to its evidence.
3. **Gap → task → green.** A red line reads "Missing: reading-level gains". One click creates a Jira task for Amara. Amara fills it in, and the line turns green.
4. **Report CI (engineer hero).** Tendai edits the report by hand and types "250". The CI bar on the page goes red: "not in Jira: children enrolled = 214 (84 items)". She fixes it and the bar goes green. Switching funder re-renders the same evidence in another format.

## Ladder (cut at the gate if unfinished)
| # | Item | Gate |
|---|---|---|
| M1 | Epic **Grant card** (`jira:issueContext`, Epic-only): funder profiles, period, readiness %, Build button | G1 |
| M2 | **Metric engine** (pure): JQL count, field sum, date-windowed, manual + owner; universal epic metrics; evidence JQL + URL on every value; unclassified items listed, never counted | G1 |
| M3 | 2 funder profiles as data (Community Foundation, City Council) + 1 Generic profile that fills from universal metrics alone (cold start) | G1 |
| M4 | `buildReport` → Confluence page (v2 API, ADF), linked numbers, red missing lines, space picker, explicit error states | G1 |
| M5 | Missing line → one-click Jira task to the metric owner; the line goes green when filled | G2 |
| M6 | Switch funder → re-render | G2 |
| M7 | Sample-programme loader (labelled), empty/loading/error/Rovo-off states, JUDGES.md | G2 |
| M8 | Rovo agent + `build-report` (CREATE) + `whats-missing` (GET) | G2 |
| M9 | **Report CI**: verifies a Cairn page's numbers against the live ledger; status bar on the page (byline item or macro) + panel | G2 |
| S1 | Evidence drawer per number (JQL, items, "developer view") | G3 |
| S2 | **Run proof** admin button: sandbox epic + independent oracle + boundary/mutation checks, auto-cleanup, <90 s; read-only mode on any epic | G3 |
| S3 | `draft-narrative` (Rovo writes prose; code substitutes the numbers) | G3 |
| S4 | Freeze snapshot + drift diff ("what changed since we submitted") | G3 |
| C1 | Fan-out view (one metric lit across funder columns) · portfolio project page · reminders | after G3 |
| X | Cut now: Forge SQL (KVS only), Custom UI, rovo:skill, rovo:mcp, TWG, Grants.gov, Forge LLM |  |

## Architecture
`src/core/` (pure TS, no Forge imports, unit and property tested): `contracts.ts`, `period.ts`, `engine.ts`, `profiles.ts`, `render/model.ts`, `render/adf.ts`, `ci.ts`.
`src/adapters/` (Forge): `jira.ts` (`/search/jql` epic-tree fetch with `parent =` plus Epic Link fallback, createTask), `confluence.ts` (v2 pages: upsert with version bump, spaces, read ADF), `store.ts` (KVS).
`src/service.ts`: buildReport, whatsMissing, ciCheck, loadSample, runProof.
`src/ui/` UI Kit: panel, ci byline/macro. `src/actions/` Rovo. Manifest per r4_scope §4 plus the CI module.
Scopes freeze 11 Dec. One production deploy at G3. Never regenerate the share link.

## Proof plan
Engine unit + property tests (both project types, period edges), demo e2e script, 200-item timing receipt, Run proof button, fresh-site JUDGES.md run by a stranger by G2, 3–5 real testers.

## Honesty rules
All video and form numbers come from real runs. The sample programme is labelled as sample. Statute and funder names are generic. "30 h per report" is cited (CEP) or replaced by a tester's own figure.
