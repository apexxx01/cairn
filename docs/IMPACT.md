# Impact: what Cairn changes for a small charity

## Read this first: what is measured and what is not

- **Made up:** Reading Buddies, Tendai, Amara and all sample data are fictional. Cairn creates the sample program itself, labels every issue `cairn-sample`, and stamps built reports with a "Sample data" banner. No real charity, user, funder or testimonial appears anywhere in this repo.
- **ESTIMATE** marks every figure that is a reasoned guess, not a measurement. There has been no user study and no time-and-motion test. Treat those figures as assumptions you can replace with your own.
- **MEASURED** marks figures that come from the repo: test counts and timings in `receipts.json`. Timings are server-side resolver durations on the development demo site, not what a person sees in a browser.

## The story

Tendai is the only grant writer at a 12-person literacy charity. Her colleague Amara coordinates the field work. Their tutoring, school partnerships and workshops are all tracked as Jira work under one program epic. Several funders want a report on that work, each in its own shape, with different labels for much the same figures.

Cairn ships three funder formats today: a foundation's quarterly report, a city council report and a plain progress summary. "Add a funder" lets a team define any other funder (its figures, its wording, its written questions), and the Measures editor adapts what any funder counts to a board's own labels and fields. The "seven funders" in the pitch is the situation Cairn is built for: three ship, the rest are added by the team in a few minutes each (ESTIMATE; not timed with a real user).

## Before and after, one report

**Before.** Tendai opens the epic and the board, works out how many children enrolled (summing a number field across enrolment issues), how many sessions ran, how many schools took part. She types the figures into the funder's form, then retypes them into the next funder's, with different wording. A figure that is not tracked anywhere is discovered when she reaches that question. If the board changes after she writes, the report is wrong and nobody knows. A funder who asks "where does 214 come from?" gets an email thread.

**After.** She opens the epic, picks the funder and clicks Build. The Confluence page fills in. On the made-up sample, the first page shows 214 children enrolled, 4 partner schools, 15 sessions (MEASURED against the sample: `receipts.json`, `sampleProgramme` and `evidenceLinks`). Each figure links to the Jira search that produced it. One line is red: "Missing: reading-level gains". One click creates a Jira task for Amara, and when she logs the work the line turns green. She writes the story of change herself, or asks Rovo for a draft built only from Cairn's figures, and Report CI reads the digits in what she wrote.

What she still does: decides what to say, writes the narrative, chases the people who own gaps, and decides what to send. Cairn builds the page and never sends anything to a funder.

## Time saved (all ESTIMATE)

These are assumptions for a program of roughly 8 to 15 figures per report, not measurements.

| Step | Before (ESTIMATE) | After (ESTIMATE) |
|---|---|---|
| Find and count the figures per report | 1 to 2 hours | 0, the engine counts them |
| Retype into the funder's format | 30 to 60 minutes | 0, the page is built in that format |
| Cross-check figures against the board | 30 to 60 minutes | Under 10 minutes: run Report CI and open the links you doubt |
| Find out what is not tracked | Discovered late, unpredictable | Visible at build time |
| **Per report** | **about 2 to 4 hours** | **about 15 to 30 minutes plus writing the narrative** |

Per quarter, for the three formats Cairn ships, that is roughly 6 to 12 hours before and 1 to 2 hours after (ESTIMATE, three reports multiplied out). The point is the shape: the cost of each extra funder drops from "retype everything" to "pick a format and click Build". If your own numbers differ, the structure of the table still holds.

Measured speed of the app itself, so the tool does not become the bottleneck (MEASURED, `receipts.json`, 57-item sample epic, development site, server-side only): building a report took 2202 to 3341 ms across four runs; opening the panel took about 1074 to 1165 ms warm and 2080 ms cold; a Report CI check took 1143 and 1457 ms. A 320-child epic took 4407 ms to build and 2723 ms to open the panel (one sample each; the panel target of 1500 ms was not met there).

## Error classes removed or reduced

| Error class | What Cairn does | What remains |
|---|---|---|
| **Wrong number retyped** | Figures on the page are generated, not typed. If someone edits one, Report CI says "says 250, Jira says 214" (LIVE, `receipts.json` `reportCi`). | Digits typed into the written answers are checked only when they sit next to a unit word the report uses. Numbers written as words, dates, percentages and money are not checked. |
| **Stale page** | CI compares the page with live Jira, so a page that was right last month is flagged when work moves. It happened on the demo site without anyone touching the page (`LIVE_CHECK.md`, 10 Dec). | Detected, not prevented: someone has to open the check and press Refresh. |
| **Silent zero** | A count that matches nothing becomes a red "Missing" line with an owner, not a "0" (`test/engine.test.ts`). | A sum of real zeros is still a 0, and a measure pointed at the wrong labels can still be wrong; Run proof compares Cairn with Jira's search, not with what the funder meant. |
| **Number nobody can trace** | Each Jira-counted figure links to a Jira search, and Run proof checks that Jira returns the same issues Cairn counted (LIVE, 11 of 11 measures on the demo site). | Hand-entered figures have no Jira search by design. They are labelled "entered by hand", with who and when, so nobody mistakes them for counted work. |

## Honest limits

- No real-world adoption has been measured. There are no users, no pilots and no funder feedback to cite.
- Three funder formats ship. Any other funder is added by the team through "Add a funder" (pick figures from Cairn's measure list, set the funder's wording, add written questions); the Measures editor changes what a measure counts. Figures outside the measure list can't be added.
- Cairn counts only direct children of the epic. Subtasks appear under "Work not counted".
- Verified on one development site and one sample program. Team-managed projects, other tenants and several account types were not tested (`receipts.json` `notYetRun`).
- Sample data demonstrates the mechanism. The figures it produces say nothing about any real program.
- Test count: 751 tests pass (MEASURED, `npm test`). Tests show the logic behaves as written, not that it fits every board.
