# PROGRESS

Session start: 10 Dec 2026. Tag `baseline-before-qol` = 9925f0d (created at the start of this session, on 9925f0d's parent line; the brief assumed it already existed).

## Ground rules adopted (from the brief, adapted to the current state)
- No `forge register` in cairn/ (manifest already holds the real app id; register would overwrite it). Judge app is a separate question for Apex.
- No production deploy, no sharing link, no Marketplace actions. `prod-1` is now BEHIND main (9925f0d); do not redeploy without Apex.
- Commits stay local. Push only after Apex says yes in chat.
- No AI attribution; no session trailer (Apex's rule wins).
- Docs say "live-checked on the dev site, 10 Dec" only where council/G2-wip/LIVE_CHECK.md has a receipt. Everything else is ASSUMED.
- Task 6 narration/story/tagline and Task 7 script need /model opus + /effort xhigh: scaffolding only for now.

## Tasks
| # | Task | Status |
|---|------|--------|
| 1 | Break-it pass | DONE. 18 real bugs fixed, 113 new tests (docs/FUZZ_FINDINGS.md). Engine-only timings: 214 children ~60 ms, 1000 ~260 ms, 5000 ~290 ms (no API). |
| 2 | Forge reality audit | DONE as a doc (docs/FORGE_AUDIT.md). All 9 scopes used, no egress (ASSUMED from grep). Fixed: module-level caches, silent 12,500-item truncation. Open (ASSUMED): read-modify-write races, 1000-child timing on a real site, 32 KB property limit. |
| 3 | Security pass | DONE (SECURITY.md). JQL and link holes fixed in task 1; removed the retry-as-app on field creation; npm audit: 8 high + 13 moderate, all inside Forge's own @forge/* packages; upgrading to the newest releases does not clear the highs (tested in a scratch copy), so deferred and documented. |
| 4 | Design + presentation | PARTLY. Added home first-run steps (3), "Work not counted" explainer (live-checked on dev). Labels and focus on all form controls were already present. NOT done: seed CLI (see decisions), 'every state' copy sweep beyond what exists. |
| 5 | HOW_IT_WORKS + IMPACT | DONE (docs/). Every hours-saved figure is an ESTIMATE. |
| 6 | Listing/legal drafts | Scaffolding only (docs/legal/). Tagline, summary and story need an Opus session. |
| 7 | Video | Shot list + pre-flight only (docs/VIDEO_PREFLIGHT.md). Script needs Opus. |
| 8 | Second-site kit | DONE (docs/SECOND_SITE_CHECKLIST.md). |
| 9 | Fresh-judge pass | DONE: 61/100 (before: 62; within noise). See below. |
| 10 | Extras | DONE: CONTRIBUTING.md, CI audit step (critical level), test-suite receipt in receipts.json. |

## Test / tsc status
Start: 518 tests. Now: 637 passing, tsc clean, forge lint no issues. Dev redeployed and live-checked 11 Dec (council/G2-wip/LIVE_CHECK.md). Production is still prod-1 and is BEHIND main.

## Fresh-judge scores
Before (post-G1, same packet format): 62/100 (T15 D14 I11 N14 P8). After (round 3, 11 Dec): 61/100 (T15 D14 I12 N13 P7). Within the +-4 noise: nothing in this session touches the two things that cap the score (no install link, no video). Lineup, earlier today: #1 of 4, no flips.
Round 3 ranked fixes: install link + 2-min video +8 to +10; one real nonprofit quote or non-sample board +4 to +5; clean sample data +2 to +3 (the judge saw old screenshots, '1 volunteers' is already fixed in code); say Run proof checks consistency not correctness +1 to +2 (done in JUDGES.md); scheduled Report CI +2 (not built).

## Blocked / decisions for Apex
- Opus session needed for Task 6 text and Task 7 script.
- Production is behind main.

## Decisions that need Apex
1. Opus session (`/model opus`, `/effort xhigh`): Devpost text, 150-word story, tagline options, listing summary, video narration.
2. DECIDED 11 Dec (advisor-reviewed): cairn's app 9d640e09 is the judge app (shared by link, production redeployed as prod-2, never listed). The Marketplace listing uses a separate app registered later in a copy outside cairn/. Open check: does the bonus need the same app id? Apex to confirm in the listing flow.
3. Production redeployed at 41c49e5 as prod-2 (Apex: proceed). Not installed on any site yet.
4. Seed CLI (task 4): NOT built. The in-app sample loader is the judge path and already labels everything as sample data; a CLI would need an API token and duplicates it. Say if you still want a dry-run-by-default CLI.
5. Hand-entered values and the second-site run are still unproven live.
6. Pushed to the private repo on 11 Dec (CI green).

## Do this first (second clean site, then video)
Follow docs/SECOND_SITE_CHECKLIST.md. Before filming read docs/VIDEO_PREFLIGHT.md (decide on RBC6-65 and RBC6-58, recapture screenshots at 1440p).

## 11 Dec update: judge link is live
- Distribution for app 9d640e09 is "Sharing with anyone", Jira + Confluence ticked, vendor details filled (support email, privacy and terms on apexxx01.github.io/cairn-site, personal data = Yes).
- The link is saved outside the repo in keys-private/judge-install-link.txt. Do not put it in the repo until submission. Never click "Generate new link".
- Checked (observe only, nothing installed): the link opens the install page for "cairn", by the vendor name, for Confluence and Jira. It lists these permissions: view Jira issue data, create and manage issues, view user profiles, manage Jira global settings, manage project settings, view and create/update pages, view spaces, app storage. The two broad ones (global settings, project settings) are the sample-loader scopes; the listing/privacy answers must explain them (docs/FORGE_AUDIT.md).
- NOT yet done: an install through the link on a clean second site (the real judge-path test).

## 11 Dec: first install through the share link on a clean second site (cairn-judge-test)
- Site made by Apex under a second Atlassian account. Jira only at first; the install dropdown listed only the dev site until Confluence was added (the link installs on both products, so a site without Confluence is not offered). Worth a line in JUDGES.md: judges need a site with Jira and Confluence.
- Install: Jira succeeded first try. Confluence failed once ("try again") minutes after the product was created, then succeeded on retry. Both installed.
- Cairn shows under Apps > Cairn on Jira. Home page showed the 3 first-run steps.
- Sample load on the clean site (project, Participants field, 57 items) completed in about 1.5 minutes. This was the biggest unverified risk and it passed.
- Build report to the user's personal space worked: Children enrolled 214, Partner schools 4, Family workshops 2, Reading sessions 15, Active volunteer tutors 1 (sample-data nit), reading-level line MISSING, 75% ready, sample-data banner, Report CI byline present, "Work not counted (19)".
- Still to check on this site: Report CI pass then fail after a hand edit, gap task from the red line, Rovo (agent availability on this site), Jira epic card.

## 11 Dec (late): full hero path verified on the clean site (cairn-judge-test)
- Report CI pass: byline popup read "All 8 numbers match Jira" (214 children, 4 schools, 2 workshops, 15 sessions, 1 volunteer tutor, 3 trained, 2 book drops, reading-level Missing).
- Report CI fail: hand-edited 214 to 250 in the Confluence editor, published; Report CI then read "1 number on this page isn't backed by Jira", Page says 250 children, Jira says 214, 7 other numbers match.
  The sample report on this site is left in that edited (red) state; rebuild from the Jira card to restore it.
- Jira epic card: RBC-1 right panel, Apps > Cairn "Funder reports" renders; What's missing (1) shows the reading-level gap with "Ask someone to log it".
- Gap task: one click created RBC-58 ("Task open") under the epic and the card shows the link.
- Rovo on this site: NOT confirmed. Admin > AI and Rovo says Rovo features are available for all apps (nothing blocked), but Agents shows "No agents", the site picker has no options, and no Rovo chat button appears in Jira or Confluence. The Confluence editor does show "Ask Rovo" (site has a Confluence Premium trial banner). Cairn's agent and its 3 actions are therefore UNVERIFIED on a fresh site.
- "Get Rovo" leads to a Teamwork Collection Premium trial switch screen (paid edition). Not clicked; needs Apex's yes.
- JUDGES.md follow-up: judges need a site with Jira AND Confluence (the install link installs on both), and Rovo is optional.

- Decision 11 Dec: did NOT start the Teamwork Collection Premium trial on cairn-judge-test ($0 today, then $29 per user/month after 30 days; its only use would be checking Cairn's Rovo agent on a fresh Rovo site). Rovo drafting is already verified on the dev site. JUDGES.md will say Rovo is optional and needs Rovo on the site. Revisit only if the video needs a second-site Rovo shot (then set a cancel reminder).

## 11 Dec (night): evidence appendix built, deployed to DEVELOPMENT and live-checked
- Every built report now ends with two collapsed blocks: "Copy-ready answers" (one paste-ready line per figure Jira backs, label first) and "Evidence appendix" (rule, Jira search link, up to 10 linked work items with summaries and per-issue values, snapshot note). Report CI skips both blocks by structure; hand edits inside them are ignored by design (documented in adf.ts).
- 668 tests (was 637), tsc clean, forge lint clean. Dev deployed (version 2.34.0). Live on the dev site: rebuilt the Community Foundation report, both blocks render, Report CI reads "All 8 numbers match Jira" and "1 figure in the written answers matches Jira".
- Privacy: the appendix copies Jira titles onto the page. Added a "read before you share" line to the appendix and a paragraph to docs/legal/PRIVACY.md.
- NOT yet on production. The share link serves the production build, so judges do not see the appendix until production is redeployed (needs Apex's yes) and then re-run the Report CI pass/fail checks on cairn-judge-test.
- Opus judge (fresh, read-only): 59/100 without video, about 69 with; lineup ~#5 of 6 now, ~#3-4 with a video. Report: council/G2-wip/opus-brutal-judge.md.

## 11 Dec (late): Add a funder merged (9c97a5d), dev-deployed (2.35.0), live-checked
- Users can add their own funder (name, figures from the metric library, funder's own wording, required flag, up to 6 written questions). It serializes into the existing profile type; render, Report CI, narrative, engine, manifest untouched. Caps: 10 funders, 12 figures, 6 questions. Delete is refused while an epic uses the funder.
- 751 tests (was 668), tsc clean, forge lint clean.
- Live on dev: dialog opens, figures dropdown, wording, required checkbox (the untested risk) all work. Found and fixed one real bug: controlled text fields dropped fast-typed characters ("Hope" typed as "Hoe"); switched to uncontrolled fields, re-verified the whole name lands. Built "Hope Trust annual return" for RBC6-1: report has the funder's wording, its question, the appendix; Report CI on Confluence says "All 2 numbers match Jira" (Confluence side reads the per-epic copy, as designed).
- Side effect while testing: my keystrokes once changed the dev epic's Priority; restored to Critical.
- Not yet on production. Test funder "Hope Trust annual return" remains on the dev epic (harmless; remove via the Remove link if wanted).

## 12 Dec: production redeployed (app version 2.2.0, tag prod-3, main 7667807)
- Production now has the evidence appendix and Add a funder. Share link serves this build.
- TODO (still open): re-run Report CI pass/fail on cairn-judge-test on the production build; reshoot docs/screenshots without DEV badges.
- AGENDA: Rovo trial on cairn-judge-test (Apex said yes to adding it to the agenda; start it only when we do the fresh-site Rovo test; $0 for 30 days, $29/user/month after ~10 Jan unless cancelled; log the cancel date here when started).
- AGENDA: tester outreach emails (waiting on recipient list + sending account from Apex).
- AGENDA (Opus session, /model opus + /effort xhigh): Devpost text, 150-word story, tagline, listing summary, video script, then claims-auditor.

- 12 Dec, production verified on cairn-judge-test (RBC-1): Community Foundation refreshed from the production build (no DEV badge), report opens, Evidence appendix expands with the "read before you share" note, Report CI says "All 8 numbers match Jira" and shows reading-level gains as Missing (the honest gap). The hand-edit fail check was NOT re-run live on production (covered by tests and by the dev check on 11 Dec). Screenshots in docs/ still show DEV badges.

## Agenda for next session (set 12 Dec)
- Outreach: Apex is finding recipients. Known so far: one professor (email from Apex), a college club, and a FAST club. Need first name, email, which template (NGO or club) per person, and which Gmail account to send from (Apex is unsure which account the connector uses; check the connector's account before sending). Show the first message before sending; send the rest unchanged after OK. Update dates in the templates if 12-13 Dec has passed.
- Rovo trial on cairn-judge-test + fresh-site check of the production Rovo agent (log cancel date, about 10 Jan).
- Opus session (/model opus, /effort xhigh): Devpost text, 150-word story, tagline, listing summary, video script, then claims-auditor.
- Reshoot docs/screenshots on the production build; settle Marketplace (partner verification status, bonus rules) before 14 Dec.

## 12 Dec (evening): advisor pass
- Hero beat verified on PRODUCTION (cairn-judge-test, RBC-1): typed 250 over Jira's 214 on the report page, Report CI flagged "250 children / Jira says 214" and said 7 other numbers match. Report rebuilt afterwards from the epic card, so the judge site is back to its normal state. First no-DEV-badge screenshot of the hero: docs/screenshots/report-ci-flags-typed-250-vs-jira-214-production.jpg.
- Bug found by review and fixed on main (d554644): after switching Add-a-funder text fields to uncontrolled, removing a question left the removed question's text in the surviving box (boxes were keyed by index). Fixed by remounting the question boxes on removal; verified live on dev (A/B repro). Dev has the fix; PRODUCTION DOES NOT YET. Needs a production deploy with Apex's yes (his earlier yes covered one deploy only). Impact until then: only affects users who add 2+ questions and remove one.
- JUDGES.md: Add-a-funder is now its own optional step 7 (Edit on the card, then Add a funder).
- GitHub CI green on recent main commits.
- Still blocked on Apex: testers (outreach), partner verification status, Rovo trial go-time, Opus session for story/video script.

## 12 Dec (night): plain evidence, sample coherence, Open in Jira merged (b729967 + docs), dev-deployed
- README first screen rewritten (b961f55): 250-vs-214 production image first, video link placeholder (https://example.invalid/replace-with-video-link, MUST be replaced before submission), why-not-native table (native column worded "as far as we found, Dec 2026"), Add a funder, install steps; limits moved below the first screen. IMPACT.md and JUDGES.md updated for Add a funder.
- Plain-English evidence: one source, src/core/evidenceText.ts. Example: "4 issues labeled partner-school were marked Done between 1 Oct and 31 Dec 2026." Figures, JQL and Report CI unchanged. Live on dev.
- Sample: new sample loads five "Volunteer tutor active this term" roster tasks (label volunteer-active) and a sample-only measure counts them, so tutors read 5, not 1. No built-in profile changed; golden test test/golden/real-epic.json proves a real epic is byte-identical. Side effect: Progress summary on the sample changes (work completed 44 to 49, work added 56 to 61). An already-loaded sample is NOT upgraded: delete it and load again (not yet verified live; the judge site sample must be reloaded after the production deploy).
- Open in Jira links on Report CI rows, Run proof rows, Measures list/preview and epic-card gap rows (src/core/jiraLink.ts). Live on dev: clicked the first Report CI link, Jira's issue navigator opened with the exact query and 11 issues.
- 852 tests (was 751), tsc clean, forge lint clean.
- NOT done yet (blocked): production deploy (needs Apex's yes), then reload the sample on cairn-judge-test, reshoot the six production screenshots, the non-admin Rovo test, re-run of the Opus judge, JUDGE_GAPS.md update.
- Rovo non-admin test blockers: cairn-judge-test has no Ask Rovo in the top bar (Teamwork Collection trial not started) and there is no second, non-admin user on that site.
- VIDEO_OPENING_SHOTLIST.md (outside the repo, /Users/shridhar/Projects/codegeist/) has the 15-second opening.

## 12 Dec: production screenshots, fresh judge-site sample

- Judge site (cairn-judge-test, production 2.3.0): old sample project moved to trash (restorable 60 days), fresh sample loaded as RBC2 (key clash with the trashed project handled). First-run path worked end to end: Load the sample, Build the first report, Open report.
- Verified on the fresh sample: Active volunteer tutors reads 5, evidence lines are plain English with a View in Jira link on every row, "Sample data" banner shows, Missing line on reading-level gains, "Sample only: fill this gap" turned the card to "Nothing missing" (Community Foundation 4 of 4), appendix and Work not counted (19) expand and read cleanly.
- Open in Jira on production: the Children enrolled link opens Jira's issue navigator with the exact JQL (parent = RBC2-1 AND labels in ("enrolment") AND created >= 2026-10-01 AND created < 2026-12-13) and 11 of 11 issues; Cairn sums 10 (one has no number, said in the evidence line).
- Add a funder dialog opens and accepts input on production (cancelled, nothing saved on the judge site).
- New shots in docs/screenshots (all production, no DEV badge) and a README gallery. The older DEV-badge shots are still used by HOW_IT_WORKS.md for the Rovo, Run proof, drift and measures-editor evidence and still need a production reshoot.
- Not done: Rovo build-report / draft-story as a non-admin on a fresh production site. Billing console shows Rovo on cairn-judge-test is on the Free plan (only for paid-seat users). Atlassian also offers "Rovo Standard Beta" ($0, no charge after the beta unless opted in) for standalone users; no plan change made yet, waiting on a yes.

## 12 Dec (later): billing facts and non-admin invite on cairn-judge-test

- Rovo plan on cairn-judge-test switched Free to Standard Beta (USD 0.00/month, no payment method on the billing account, auto-reverts to Free after the beta unless someone opts in). Undo: admin.atlassian.com, Billing, Rovo, Change plan, Free.
- Invited shraltacc@gmail.com as a regular non-admin user (no administrator access, Jira Administration None, groups jira-users and confluence-users). The invite must be accepted from that account before the Rovo build-report / draft-story test as a non-admin can run.
- **Risk to fix before 10 Jan 2027:** Confluence on cairn-judge-test is on a Premium free 30-day trial that ends 10 Jan 2027 (estimate USD 14.10 per user after). No payment method is on file, so Atlassian says the subscription will be deactivated, not charged. The judge site needs Confluence for Cairn to work, so before that date move Confluence (and check Jira) to the Free plan via Billing, Change plan, so the judge site cannot go dark during judging.

## 12 Dec (evening): non-admin test as "test member" (shraltacc, regular user, groups jira-users + confluence-users) on cairn-judge-test, production 2.3.0

PASS (no admin rights):
- Opens epic RBC2-1, the Cairn card appears under Apps and loads with the same data as for the admin.
- "Build report" on City Council worked. The Confluence page was authored by test member, shows the Sample data banner, plain-English evidence and View in Jira links, 100% ready, same figures (214 children, 5 volunteers). It landed in the admin's personal space (which the card pre-selects and which is open-edit), so the 403 / space-picker path was NOT exercised here.

FAIL / NOT RUN: Rovo build-report and draft-story.
- Rovo was never reachable for this user: no Rovo entry in the app switcher, no "Ask Rovo" in the Jira top bar, home.atlassian.com/chat redirected to the public "Meet Rovo / Get Rovo" marketing page.
- Admin side: Rovo plan Standard Beta, 0 Rovo users ever, "Activated sites" tab is empty, Rovo access blocklist empty (nothing blocked). I found no enrol or activate control in AI and Rovo, Rovo access, Rovo overview or the user counts page.
- So Rovo actions are UNTESTED on a fresh production site. Do not claim them as verified for a non-admin. Same untested state for the admin account on this site. Only dev-site runs are documented (docs/screenshots rovo-*.jpg).
- Not tried on purpose: the "Try Rovo / Get Rovo" buttons on the marketing page, because they may start a paid trial.

## 12 Dec (night): follow-up checks, advisor-ordered pass

- Rovo admin pages, read-only: Rovo settings has "Enable beta features" ON; the Rovo access blocklist is empty; Agents shows "No agents" (Cairn's agent does not appear on this site); Rovo user count 0; Activated sites empty. No activate/enrol control found. Hypothesis, unconfirmed: Jira and Confluence here are Premium trials and the Free Rovo plan only covers paid seats. Nothing clicked that could start a paid trial.
- **10 Jan 2027 trial end re-rated:** "cairn-judge-test" appears in no judge-facing doc (only PROGRESS.md and this log), and the Forge app is hosted by Atlassian, not on this site. So the Confluence trial ending only affects our own test site, not judging. Still free to fix (Billing, Change plan, Free) if we want to keep testing after 10 Jan.
- Docs corrected: README limits and JUDGES.md now say Rovo is verified on dev only and not reachable on the production test site; receipts.json volunteer row annotated as superseded (fresh sample reads 5); HOW_IT_WORKS has a "Checked on production" section.
- New production shots: Run proof (all 12 match), Measures list with Open in Jira, plus the earlier eight. Report CI drift shot is still the dev one (a reshoot would alter the sample).
- Two fresh Opus judges (with and without the video) launched on packets council/G2-wip/JUDGE_RERUN_VIDEO.md and JUDGE_RERUN_NOVIDEO.md.

## 12 Dec (late): advisor decisions applied

- Duplicate "(2)" report page: the title builder ends with the build date and Refresh renames a page to the plain title when the date changes (src/adapters/confluence.ts, upsertPage). So refreshing the Community Foundation report on 13 Dec should drop the "(2)" with no delete. Reshoot the two shots then. VIDEO_PREFLIGHT now says to build each report once on recording day.
- README story no longer says Cairn serves seven funders: three ship, the rest via Add a funder.
- Impact evidence search (public sources): nothing solid enough to cite. Kiva's Atlassian story (about 2018) shows Jira as a single source of truth for a nonprofit's work, but it is product/website work. The Mary's Meals and Cancer Research UK pages did not yield readable body text, so nothing about programme tracking could be confirmed. Nothing added to IMPACT.md or the README. A real grant-writer quote is still the fix.
- Atlassian nonprofit pricing, from search results only (not fetched): a 75% Community License discount on Standard and Premium cloud. Not used in any claim.

## 12 Dec (evening): Marketplace listing app and partner profile

- Partner profile created through the Marketplace flow: vendor 401793511 "Shridhar Raikar" (dashboard https://marketplace.atlassian.com/manage/vendors/401793511/details). Public page shows only locality, city, postal code and the support email (street removed). Its Developer Space "Shridhar Raikar" (id 4454c780-00ca-4942-9e8b-8e87493c39c3) was linked automatically.
- Listing app is SEPARATE from the judge app. Copy lives outside the repo at codegeist/cairn-listing/. Registered as `cairn-marketplace`, app id 18af965f-1ec5-4677-9498-b6090039ed71, in the Shridhar Raikar space. Deployed to production (v2.0.0). Sharing set to anyone, Jira + Confluence ticked, support email, privacy and terms on apexxx01.github.io/cairn-site, personal data = Yes.
- THE JUDGE APP IS STILL 9d640e09 in cairn/manifest.yml and is never listed or touched. Never click Generate new link on it. Never install the listing app on cairn-judge-test (two Cairn cards).
- Marketplace app record created (private draft): app 768172042, version 2000000, name "Cairn: Funder Reports", key io.github.apexxx01.cairn, payment model Free. Wizard URL https://marketplace.atlassian.com/manage/apps/768172042/versions/2000000/transition (steps: Get started done; About app, Page design, Version still to fill).
- Stopped at About app: needs logo (144x144 PNG/JPG), tagline (max 130 chars, no end punctuation), summary (max 250), categories (max 2), keywords (max 4). Tagline and summary come from the Opus copy session, then claims-auditor. Not submitted. Partner Agreement not accepted.
- Also seen: the Marketplace vendor dropdown lists a second vendor "Shridhar H Raikar" (the first developer space). Not checked whether its public page shows personal details.
- Billing: developer console shows an optional "Add payment details" banner (Forge billing; free monthly allowance). No payment method added, none to be added.

## Marketplace listing submitted (12 Dec 2026)
- Listing app: cairn-marketplace (18af965f), Marketplace app id 768172042, "Cairn: Funder Reports", version 2.0.0, Free, license Commercial - no charge. Status: pending approval by Atlassian.
- Listing copy was audited against the repo before submit: claims limited to Jira-counted figures, Report CI on Cairn-built pages, sample loader needs a Jira admin and adds a site-wide Participants field.
- Hero image uploaded; no highlights yet (two production shots show the "(2)" title). Add highlights after the 13 Dec report refresh and reshoot.
- Personal data answered Yes (display name stored with hand-entered values); privacy page updated. Atlassian may ask about the Personal Data Reporting API.
- Support contact in listing: the dedicated support inbox. Partner verification ticket may start from the approval request; have ID ready.
- Judge app 9d640e09 stays unlisted; its share link untouched.

## 15 Dec: report refreshed, screenshots fixed
- Community Foundation report on cairn-judge-test (RBC2-1) refreshed on 15 Dec: title is now the plain "... 1 Oct 2026 – 15 Dec 2026" (no "(2)"), built-from line says generated 2026-12-15, 100% ready.
- That epic's reading-level gap is already closed, so the red gap shots cannot be retaken on it. A fresh sample load (new epic) is needed if the video must film the red-to-green gap live.
- docs/screenshots: work-not-counted-production.jpg retaken on the refreshed page; report-body-plain-evidence-missing-line-production.jpg cropped to drop the page header that showed "(2)" (content unchanged).
- The README hero (250 vs 214) already shows the plain title, so it was not reshot.

## 15 Dec: G3 feature freeze
- Decision (advisor-reviewed): no new council round at G3. Since the 12 Dec fresh-judge re-runs (75 with video / 65 without; lineup #2 and #3 of 6) only docs, screenshots and one label string changed, so a round would be inside noise. Scoreboard updated in council/SCOREBOARD.md.
- Production is prod-4 (b1da02a). src/ and manifest.yml are identical to prod-4 except the gap-task owner label, shortened from "Who usually logs this?" to "Who logs this?" (it clipped in the dialog). Needs ONE production deploy with Apex's yes, then check the label and Report CI on RBC2-1.
- Feature freeze: from here only fixes, proof, polish and written assets.
- Not doable now: listing highlights (pending approval, listing cannot be edited). A fresh sample load for the red-to-green gap is for recording day only; RBC2-1's gap is already green.

## 15 Dec: production redeployed (app version 2.4.0, tag prod-5, main b9b80b2)
- Apex said yes. forge lint: no issues. Deploy: production, Node 22. Change since prod-4: gap owner label "Who logs this?" only (src/ui/panel.tsx). No manifest or scope change, so no install upgrade prompt.
- Checked on cairn-judge-test (RBC2-1): the Cairn card renders on the new build; Report CI on the Community Foundation report says "All 8 numbers match Jira".
- Not seen live: the shortened label itself. RBC2-1's gap is already closed so the dialog does not show; it appears on a fresh sample epic (recording day).

## 15 Dec (later): hero reshot, duplicate page archived, non-admin checks
- README hero reshot on production (cairn-judge-test, RBC2-1): typed 250 over 214 on the Community Foundation report, Report CI flagged "250 children / Jira says 214" and said 7 other numbers match. The page was then rebuilt from the epic card and Report CI says "All 8 numbers match Jira" again. The shot now shows the current evidence wording (judges had flagged the older copy).
- Archived (not deleted) the old duplicate Community Foundation page (12 Dec, built from the removed first sample epic RBC-1). Reversible from Confluence's archive.
- Non-admin checks, run as the site's second account "test member" (confirmed 403 on Jira system settings): Cairn home loads (first load about 15 s, a Forge cold start; warm reload under 5 s), Refresh and Report CI work. NOT tested: loading the sample as a non-admin, because that needs the existing sample deleted first.
