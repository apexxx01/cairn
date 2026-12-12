# For judges: a 3-minute path

Cairn builds each funder's report from the Jira work behind it and links every number to the Jira search behind it (a number typed in by hand is labeled as such and has no search). Everything below uses the fictional "Reading Buddies" sample program, which is labeled as sample data wherever it appears. Nothing in it is real.

## Requirements

- A site with both **Jira and Confluence**. The install link only offers sites that have both.
- **Rovo is optional.** The Draft story helper needs Rovo enabled on the site; everything else works without it. Rovo's actions were run on our development site only; on our production test site Rovo was not reachable (see the README's limits), so treat them as unverified in production.
- Loading the sample program needs a Jira administrator (it creates a project). Without one, Cairn falls back to a sample epic inside an existing project.

## Try it (3 minutes)

1. **Install** Cairn on a Jira and Confluence site. The install link comes with the judge pack; it is not written into this repository on purpose.
2. Open **Apps, then Cairn** and click **Try it with a sample program**. It creates a made-up literacy program in its own Jira project and shows live progress while it loads.
3. Open the program's epic. In the right-hand sidebar, expand **Cairn**.
4. Click **Build report** on one funder. A Confluence page opens with every number linked to the Jira search that produces it.
5. Click **Check these numbers against Jira**. Jira's own search re-runs every measure and the results are compared issue by issue.
6. Edit a number on the Confluence page, then look at the **Report CI** byline under the page title (the number check: it re-reads the page and compares every figure with Jira). It flags the figure that no longer matches Jira ("says 250, Jira says 214").
   Then type a wrong figure into the written answer ("reached 230 children") and check again: Report CI flags it too.
7. Optional: your funder not on the list? Click **Edit** on the Cairn card, then **Add a funder**: name it, pick the figures it asks for, use its own wording, and add its written questions. Save, then build it like the others.
8. On the epic, open **Measures** to see how any number is counted and point it at your own labels, issue types or number field.

## Where each judging criterion is answered

| Criterion | Where to look |
|---|---|
| Technological implementation | `src/core/` (metric engine, report model, Report CI) is pure TypeScript with 852 tests, property tests and an official-schema check on the Confluence document: `npm test`. Run proof (`src/core/proof.ts`) uses Jira's own search as the oracle. Forge surfaces: issue sidebar panel, Confluence byline, global page, Rovo agent with three actions, queue-based sample loader. |
| Design | One Grant card in the epic sidebar, a designed state for every failure (see `receipts.json` and the screenshots in `docs/screenshots/`), plain-language copy, and a report page a funder can read. |
| Potential impact | A grant writer at a small charity retypes the same numbers into several funders' formats. Cairn removes the retyping, shows what is missing before the funder does, and makes every figure checkable. |
| Innovation | Report CI (a check on the Confluence page itself, which no native Jira or Confluence feature we found does). Run proof is a cross-check of Cairn's counting against Jira's own search; it proves the number matches the rule Cairn shows, not that the rule is the right one. The model never produces a number: the engine does, and the numbers are checked. |
| Presentation | The README first screen leads with the typed-250-versus-Jira's-214 check, then the demo video, a short comparison with native Jira and Rovo features, and the install steps. The demo video linked from the README follows one user (Tendai) from a red missing figure to a checked report. |

## Permissions explained

Cairn asks for nine scopes. Seven are what the main flow needs: read and write Jira work, read Jira users, read and write Confluence pages, read Confluence spaces, and app storage.

Two are admin-level and exist only for the optional sample loader: **manage Jira global settings** and **manage project settings**. They are used when someone clicks to load the sample program, to create the sample project and a **Participants** number field (and add it to screens). Reports, Report CI, Run proof, Measures, gap tasks and Rovo never use them. The Participants field is site-wide, and it stays after the sample project is deleted until a Jira administrator deletes it. Cairn makes no outside network calls. Details: `docs/FORGE_AUDIT.md` and `docs/legal/PRIVACY.md`.

## Honest limits

- Measures count the direct children of the epic; subtasks are listed under "Work not counted".
- A count of zero is shown as missing data to confirm, never as a silent 0.
- Hand-entered values (for numbers Jira cannot count) are covered by unit tests but have not been clicked through on a live site yet. The report labels them "Entered by hand", never as a Jira count.
- Sample data is for trying Cairn only. Reports built from it carry a "Sample data" banner.
