# Forge platform audit: manifest.yml and src/

Audited 10 Dec 2026 against the app in this folder (app id 9d640e09-..., runtime nodejs22.x). Read-only: nothing under src/, test/, manifest.yml or package.json was changed. Scopes were checked with the Forge docs tool `get-api-required-scopes` (one call per method and path); limits come from the Forge docs pages cited inline.

Status words used on every row:
- CHECKED-BY-TEST: a test in test/ exercises it (the file is named). Mocked tests prove the code path, not that Atlassian accepts the call.
- LIVE-CHECKED-DEV: a receipt in the build log or receipts.json says it ran on the dev site (cited).
- ASSUMED: read from code or docs in this audit only. No test, no receipt.

## (a) Scopes

Every REST call in src/ was found with `grep -rn "rest/api\|/wiki/" src` (39 call sites, all in src/adapters/jira.ts and src/adapters/confluence.ts, plus one `requestJira` in src/ui/panel.tsx:280). All run through `requestJira` / `requestConfluence` (src/adapters/http.ts), so nothing leaves Atlassian.

| Scope | Why (file and call) | Minimal? | Status |
|---|---|---|---|
| read:jira-work | `POST /rest/api/3/search/jql` (jira.ts `searchJql`: epic tree, Run proof, sample resume); `GET /issue/{key}` (getEpic, getIssueBrief, panel.tsx:280); `GET /issue/{key}/transitions`; `GET /issue/{key}/properties/{p}` (store.ts grant and link copies); `GET /field/search` (findFieldId, listNumberFields); `GET /project/search`, `GET /project/{key}`; `GET /mypermissions` (canAdminister) | Yes. Tool confirms classic `read:jira-work` for each of these. | LIVE-CHECKED-DEV: Report built with 214 from Jira search, Run proof 11/11 (the build log, receipts.json sampleProgramme). Also CHECKED-BY-TEST test/jira-adapter.test.ts (paging, sub-tasks). |
| write:jira-work | `POST /issue` (createEpic, createTask: gap tasks and sample items); `POST /issue/{key}/transitions` (transitionToCategory, sample loader and `fillSampleGap`); `PUT /issue/{key}/properties/{p}` (setIssueProperty: `cairn.grant`, `cairn.link.<funder>`, `cairn.sample`) | Yes. No DELETE call exists in src/ (grep), so no delete scope is needed or declared. | LIVE-CHECKED-DEV: gap task RBC6-65 created and assigned (LIVE_CHECK.md PASS 4); sample loaded as queue job (the build log "Proven live"). |
| read:jira-user | `GET /myself` (currentUser: accountId, time zone), `GET /user?accountId=` (userDisplayName) | Yes (tool: classic `read:jira-user`). `GET /serverInfo` needs no scope (tool returned an empty list). The UI Kit `UserPicker` (panel.tsx:573) adds no REST call. | LIVE-CHECKED-DEV: non-admin account built a report (the build log Phase 2). |
| manage:jira-configuration | `POST /field` (create the "Participants" number field, jira.ts:268 `ensureParticipantsField`); `POST /project` (jira.ts:596 `createProject`, sample project); `GET /issuetypescreenscheme/project` and `GET /issuetypescreenscheme/mapping` (jira.ts:647 `addFieldToProjectScreens`). Tool confirms `manage:jira-configuration` is the only classic scope for all four. | As narrow as classic scopes allow. Granular beta equivalents exist (`write:field:jira`, `write:project:jira`, `read:issue-type-screen-scheme:jira`) but the tool says to use them only if the whole app is on granular scopes, and they are Beta. See "Reviewer note" below. | LIVE-CHECKED-DEV: loader created exactly one Participants field and set it on all enrolment items, sum 214 (receipts.json phase2 "Sample load on a site with no Participants field"); screens route fixed live (the build log root cause 3). Ran as the installing admin, not as a non-admin: see risk 2. |
| manage:jira-project | `GET /screenscheme?id=`, `GET /screens/{id}/tabs`, `GET /screens/{id}/tabs/{tab}/fields`, `POST /screens/{id}/tabs/{tab}/fields` (all in `addFieldToProjectScreens`); `POST /screens/addToDefault/{fieldId}` (inside `ensureParticipantsField`). Tool confirms `manage:jira-project` for all five. | Yes for the same reason as above. | Screens chain: LIVE-CHECKED-DEV (same receipts: the field reached the create screens, so each link in the chain ran). `addToDefault`: ASSUMED, because its failure is swallowed (`catch { /* best effort */ }`), so no receipt shows it succeeding. |
| read:page:confluence | `GET /wiki/api/v2/pages/{id}` (upsertPage, getPageAdf for Report CI and for keeping typed narrative text); `GET /pages/{id}/properties` (getPageProperty). Tool: `read:page:confluence` for both. Create/update of page properties also lists it as required. | Yes | LIVE-CHECKED-DEV: Report CI pass and fail on real pages (the build log, receipts.json reportCi); refresh kept typed text (LIVE_CHECK.md). |
| write:page:confluence | `POST /pages` and `PUT /pages/{id}` (upsertPage); `POST` and `PUT /pages/{id}/properties` (setPageProperty, key `cairn-binding`). Tool: granular only, `write:page:confluence`. No delete or comment call exists, so no `delete:page` / `write:comment`. | Yes | LIVE-CHECKED-DEV: as above. Also CHECKED-BY-TEST test/confluence-adapter.test.ts (title-clash handling). |
| read:space:confluence | `GET /wiki/api/v2/spaces` (confluence.ts `listSpaces`, up to 5 pages of 100, for the space picker) | Yes | LIVE-CHECKED-DEV: space picker and default space on the demo site (the build log open item 3; receipts g1HeadReplay). |
| storage:app | `@forge/kvs` `get`/`set` (src/adapters/store.ts: nine key families, listed in section d) | Yes. Only `kvs.get` and `kvs.set` are used (no query, no delete). | CHECKED-BY-TEST test/store.test.ts, test/store-cross-product.test.ts. LIVE-CHECKED-DEV: KVS is per product installation (the build log root cause 4). |

Scope coverage in the other direction (a REST call that needs a scope not declared): none found. Every path above maps to a declared scope. The Rovo agent and the three `action` modules need no extra scope; they call the same service functions. Status: ASSUMED beyond the table, because the check was done by reading each path in the tool, and the build log "Scopes review (10 Dec)" reached the same verdict. `forge lint` clean is recorded in the build log (10 Dec) but lint does not call Atlassian, so it is not a scope proof.

Scopes declared but unused: none. All nine are exercised by a call above.

### Reviewer note: manage:jira-configuration and manage:jira-project

Both are admin-level classic scopes. They are used only by the optional sample loader, nowhere else:
- Files: src/adapters/jira.ts (`ensureParticipantsField`, `createProject`, `addFieldToProjectScreens`), called from src/sampleJob.ts `provisionSampleProject`. A second, unreachable copy of the old inline loader lives in src/service.ts:885 `loadSample`; the resolver map in src/index.ts does not expose it (dead code, safe to delete).
- When they run: only when someone presses "Load sample program" on the Cairn home page or the epic card (resolver `loadSample` -> `startSample`). They run in the resolver as the pressing user, not in the queue consumer. Reports, Report CI, Rovo, measures, gap tasks and Run proof never touch them.
- What they do: create one company-managed project named "Reading Buddies (Cairn sample)" (key RBC, RBC2, ...), create one number custom field "Participants" if none exists, and add that field to the project's create, edit and default screens. The field and a screen change are site-wide (a shared screen shows the field in every project that uses it). That is worth saying plainly in the listing.
- What the platform adds: a Forge `asUser` call still needs the user to be a Jira admin, so a non-admin gets 403 and the loader falls back to an existing project with a warning (CHECKED-BY-TEST test/sample-job.test.ts "falls back to the current project ... when project creation is forbidden"). The live non-admin run is listed as not yet done in receipts.json `notYetRun`. One exception: the user-to-app fallback in `ensureParticipantsField` (risk 2).
- Cannot be narrowed without splitting the app. A separate optional "Cairn Sample Loader" app would keep the main listing free of admin scopes, at the cost of a second app id (not planned; scopes freeze 11 Dec).

## (b) External egress

| Check | Result | Status |
|---|---|---|
| `permissions.external` in manifest.yml | Absent. The `permissions` block has `scopes` only. No `remotes:` block, no `fetch.backend` or `fetch.client`. | ASSUMED (read of manifest.yml). Docs: any domain not in the manifest is rejected at runtime. |
| `fetch(` / `api.fetch` / axios / XMLHttpRequest / WebSocket in src/ | None (`grep -rnE "fetch\b|XMLHttp|WebSocket" src`). The only `https://` strings are examples, a validation message and a placeholder host `example.invalid`. package.json has no HTTP client dependency. | ASSUMED (grep) |
| What the UI imports | `@forge/react`, `@forge/bridge` (`invoke`, one `requestJira`). UI Kit, so there is no Custom UI iframe and no CSP to configure. `static/icons/cairn.svg` is a packaged static resource. | ASSUMED |
| Evidence links | `https://<site>/issues/?jql=...` links are text written into the report; they are not fetched by the app. | ASSUMED |
| User-pasted evidence URL (service.ts:1151) | Validated as an https string and stored; never requested. | ASSUMED |
| No LLM call | Narrative goes through Rovo actions that return facts (src/actions.ts). No Forge LLM, no third-party model. | ASSUMED |

Consequence: with no `external` block the app should qualify for Runs on Atlassian. That needs `forge eligibility`, which this audit was told not to run. Status: ASSUMED.

## (c) Runtime, limits, paging, idempotency, races

### c1. Runtime and timeouts

| Item | Finding | Status |
|---|---|---|
| Runtime | `app.runtime.name: nodejs22.x`, `memoryMB: 512` (512 MB is the documented default; max 1,024). Deployed and running on dev and deployed to production at fd85715. | LIVE-CHECKED-DEV (the build log "forge deploy -e production", dev runs). Memory headroom for a 1,000-issue epic: ASSUMED (no memory log). |
| `resolver` function (3 UI modules plus the global page) | No `timeoutSeconds`, so the 25 s resolver limit applies (docs: limits-invocation, 25 s for UI modules). | ASSUMED |
| `act-build`, `act-missing`, `act-narrative` (Rovo `action` modules) | No `timeoutSeconds`. Docs list 55 s for action modules; the code has no deadline of its own. | ASSUMED |
| `sample-loader` (queue consumer function) | `timeoutSeconds: 900`, the documented maximum, and it is referenced only by the consumer (a requirement for long runs). Code stops creating work after `CONSUMER_BUDGET_MS = 600_000` and asks for a retry; 300 s of slack covers in-flight calls. A single outbound call may take up to 180 s in a long-running function (docs). | CHECKED-BY-TEST test/sample-job.test.ts "asks to be called again when the time budget runs out, and finishes on the next run" and "queue consumer" block. LIVE-CHECKED-DEV for the happy path (sample loads as a queue job, the build log). The budget-exhausted retry path was never seen live. |
| Resolver 25 s vs consumer 900 s | The split is deliberate. `loadSample` resolver only creates the project and field, writes the job and pushes to the queue. It took 10,069 ms on dev for the 57-item sample (receipts.json timings), which is within 25 s but only 2.5x headroom. The inline "Continue here" slice uses `INLINE_BUDGET_MS = 18_000` plus in-flight calls plus up to 3 s of 429 waits twice, so a slice can reach or pass 25 s and be killed mid-write; the job is resumable, so the result is a retry, not corruption. | CHECKED-BY-TEST test/sample-job.test.ts "an inline slice that runs out of time hands back a queued, inline job". The 25 s kill itself: ASSUMED. |
| Resolver paths with no time budget | `getState`, `buildReport`, `runProof`, `ciCheck` have no deadline. A slow Jira makes them hit the platform kill and the user sees a generic failure. | ASSUMED |
| Queue limits | 500 events per minute, 100 KB payload per event for functions over 55 s (docs: limits-async-events). Cairn pushes one tiny `{ jobId }` event. | ASSUMED |

### c2. A 1,000-child epic

How it is read (src/adapters/jira.ts `fetchEpicTree`, `searchJql`):
- `POST /rest/api/3/search/jql`, `maxResults: 250`, fields `summary,status,issuetype,created,resolutiondate,labels,assignee,parent,subtasks` plus number fields, paged by `nextPageToken`. The docs say Jira may return fewer per page when many fields are requested (the cap is 5,000 only for `id`/`key`), so 1,000 children is probably 4 to 10 sequential calls.
- Sub-tasks: a second round `parent in (...)` in batches of 50, 3 concurrent, only for issues whose `subtasks` array is non-empty.
- `MAX_PAGES = 50`. If the loop hits 50 pages it stops with no warning and the numbers are silently low. At 100 per page that is 5,000 issues; at lower page sizes the cap arrives sooner.
- Evidence key lists are capped (`EVIDENCE_KEY_CAP`, engine.ts) and carry `truncated`, so Confluence page size stays bounded.

| Item | Status |
|---|---|
| Token paging across pages | CHECKED-BY-TEST test/jira-adapter.test.ts "follows nextPageToken across pages" (two pages), and "asks about sub-tasks only for the children that have some". |
| 320 direct children: panel 2,723 ms, build 4,407 ms, first (slow) panel 6,112 ms before the fetch speedup | LIVE-CHECKED-DEV (receipts.json timings; the build log fix 7). The 320 children had no Participants or labels, so all measures read "No data". |
| 1,000 children: time and memory | ASSUMED. Scaling the 320 numbers linearly gives roughly 8 s for the panel and 13 s for a build, inside 25 s but not measured. Nothing tests more than two pages. |
| Silent truncation at `MAX_PAGES` | ASSUMED (no test, no warning in code). |
| Search lag | The docs say recent updates may not be visible to search immediately. A rebuild right after logging work can undercount, and Run proof (which re-runs the same JQL) can differ from a page built a second earlier. | ASSUMED. The live "REAL DRIFT CATCH" (LIVE_CHECK.md) was a true change, not lag. |

### c3. Idempotency of retries

| Path | Finding | Status |
|---|---|---|
| Sample job consumer retry | Every task gets a hidden issue property `cairn.sample {n}`; the job keeps its own `n -> key` map; a re-run plans only what is missing (`planSampleWork`). Index lag is covered by the job map. Retry limit 12, then job marked failed. Duplicate first delivery within 20 s of a heartbeat is skipped; a platform retry is never skipped. | CHECKED-BY-TEST test/sample-job.test.ts: "creates the epic and every task once", "a duplicate push while another invocation is live does nothing", "a Forge retry of a running job is NOT skipped", "doesn't duplicate tasks Jira search can't see yet (index lag)", "gives up with a failed job after too many retries". LIVE-CHECKED-DEV: 429 on create fixed with Retry-After, jitter, requeue, concurrency 3 (the build log fix 1); second and third load make no duplicate field (fix 6). |
| Sample start | `startSample` is check-then-act with no lock: two tabs, or a double click before `setCurrentSampleJobId`, can create two projects, two jobs and two epics (last `sample:current` wins, the other is orphaned). | ASSUMED. Test "a second click returns the same job" covers sequential clicks only. |
| Duplicate runner after a long wait | `resumeSample` and `runSampleJob` treat a job as live only if its heartbeat is under 20 s old. The heartbeat is written by the progress writer at most every 800 ms and only when an item completes. A 429 wait can be 30 s (`APP_MAX_WAIT_MS`) with six retries, so the heartbeat can go stale while the consumer is alive. The page auto-calls `resumeJob` when `jobNeedsDriving` (sample-loader.tsx:107), so a browser slice can start beside the consumer. Both then create tasks from stale views; only search lag protects against duplicates, and the job map is not shared. | ASSUMED |
| `ensureParticipantsField` | Re-finds the field on a "name exists" 400, so two near-simultaneous loads converge on one field. | ASSUMED (the unit tests mock this function). |
| Report build (`buildReport`) | Not queued, so no platform retry. Order is `getReportLink` -> `upsertPage` -> `saveReportLink` + `savePageBinding`. Refresh updates the same page (GET version, PUT version+1, one conflict retry, title-suffix walk). First build is not idempotent under a double click or Rovo plus UI at once: two pages ("Title" and "Title (2)"), the second link overwrites the first, and the first page stays bound to the epic by its page property. | Refresh and clash: CHECKED-BY-TEST test/confluence-adapter.test.ts; LIVE-CHECKED-DEV (the build log fix 9, HEAD replay). The concurrent first build: ASSUMED. |
| Gap task (`createGapTask`, service.ts:743) | "One open gap task per measure" is read from `grant.gapTasks[metricId]` before the create, then written after. Two clicks in flight both see none and both create a task. | ASSUMED |

### c4. KVS and property read-modify-write races

Facts from the docs: KVS `set` is last-write-wins per key by default (`keyPolicy` can change that), single-key writes are atomic, and `kvs.get` is strongly consistent. Cairn uses plain `get` then `set`, with no conditional write and no version check anywhere.

| Race | Where | Effect | Status |
|---|---|---|---|
| `settings` blob: `getSettings` -> merge -> `kvs.set` | store.ts:144 `saveSettings`, called by `participantsFieldId()`, `buildReport` (default space) and the sample loader | Lost update of `defaultSpaceId`, `participantsFieldId` or the 5-minute re-check stamp. Self-healing (field re-found, space asked again). Low. | ASSUMED |
| `grants:index` list: read -> filter -> prepend -> `set`, capped at 50 | store.ts:193 `upsertGrantIndex`, `removeFromGrantsIndex` | Two epics set up at once: one disappears from the Cairn home page until its next set-up. Entry 51 evicts the oldest silently. Not self-healing. | CHECKED-BY-TEST for single-writer order and the cap (test/store.test.ts). The race: ASSUMED. |
| Whole-grant rewrite: `getGrant` -> mutate -> `saveGrant` | service.ts `createGapTask` (:790), `setMeasure`/`resetMeasure` (:1122), `setupGrantInternal` (:488) | One writer overwrites the other's `gapTasks`, `owners`, `manual` or `metrics` change (lost update). A lost `gapTasks` entry later allows a second gap task for the same measure. Medium. | CHECKED-BY-TEST that links and the grant are separate properties so they do not clobber each other (test/store-cross-product.test.ts "saving a link and a grant at the same moment drops neither", "two funders built back to back"). Two grant writers: ASSUMED. |
| Read repairs on read: `readNewest` writes the winner back to the other copy | store.ts:86 | If a save lands between the two reads and the repair write, the repair can overwrite the newer value in the property or KVS (property `PUT` has no stamp check). Rare, needs a disagreeing pair first. | CHECKED-BY-TEST for the newer-wins logic (test/store-cross-product.test.ts "the newer copy wins, in either direction"). The interleaving: ASSUMED. |
| Job record `job:<id>` | consumer `progressWriter` snapshots versus `saveJob` from `startSample`/`resumeSample` | Whole-record writes from two actors; the later snapshot can step a status back for one poll. Covered by the heartbeat rule, which has the gap above. | ASSUMED |
| Clock stamps | `cairnAt = Date.now()` from whichever function wrote last; ties favour the shared copy (`>=`) | Same Forge fleet, so skew is small, but a tie resolves to the property copy. | CHECKED-BY-TEST (same file, stale side brought up to date). |

Module-level state in a shared warm process (docs: "Tenant data isolation in Forge apps", which says module-level variables are shared across tenant invocations):
- src/adapters/jira.ts:19 `let siteCache` holds the site base URL for 60 s, with no tenant key. A warm container serving another site inside the minute would return the first site's URL, which `buildReport` writes into evidence links.
- src/adapters/jira.ts:464 `transitionCache` maps `"PROJECT:category"` to a transition id. Project keys such as RBC are not unique across sites, and transition ids are small integers that often coincide, so a cached id from one site can be a valid but wrong transition on another (it only falls back when the call fails). Used by the sample loader and `fillSampleGap`.
- Status: ASSUMED. `resetSiteCache` exists for tests, but no test covers two tenants. The audit checklist in those docs flags both patterns.
- src/adapters/http.ts `actorScope` (AsyncLocalStorage) is correctly scoped to one async chain and is CHECKED-BY-TEST (test/http.test.ts "runAsApp ... only inside it").

## (d) Data stored and collisions

| Store | Key or property | Content | Notes | Status |
|---|---|---|---|---|
| KVS (per product installation) | `grant:<epicKey>` | Grant config (funders, period, metric definitions, manual entries, owners, gap tasks), stamped | Mirror of the issue property | CHECKED-BY-TEST test/store-cross-product.test.ts |
| KVS | `report:<epicKey>:<funderId>` | Page id, url, space id, fingerprint | Mirror of `cairn.link.<funderId>` | same |
| KVS | `page:<pageId>` | `{epicKey, funderId}` | Cache of the page property | same |
| KVS | `settings` | default space id, Participants field id, check time | One blob per installation | CHECKED-BY-TEST test/service.test.ts (5-minute re-check) |
| KVS | `job:<uuid>`, `sample:current` | Sample job records and the current job id | `made` map is about 57 entries | CHECKED-BY-TEST test/store.test.ts |
| KVS | `grants:index` | Up to 50 entries (epic key, name, funders, sample flag) | Not shared with Confluence | CHECKED-BY-TEST test/store.test.ts |
| Jira issue property on the epic | `cairn.grant`, `cairn.link.<funderId>` | Same as the KVS mirrors, stamped | Readable by any Cairn installation that can read the epic: this is what lets Confluence-side Report CI and Rovo see Jira-side data | LIVE-CHECKED-DEV (the build log fix 4; Rovo from Confluence built a report, fix 10) |
| KVS (Jira installation) | `funders:custom` | Up to 10 funders the user added (name, measures with the funder's wording, written questions), each at most 16 KB, whole list at most 200,000 bytes | Only the Jira panel and home page read it; capped in `customFunders.ts` and refused at write time in `saveCustomFunders` | CHECKED-BY-TEST test/custom-funders.test.ts (worst-case sizes), test/store-funders.test.ts |
| KVS + Jira issue property on the epic | `funder:<epicKey>:<funderId>`, `cairn.funder.<funderId>` (funderId is `custom_` + 8 lowercase letters or digits) | The epic's own copy of each added funder it uses, stamped like a report link; re-validated on every read | Written by `setupGrant` before the grant points at it. Report CI and Rovo run in Confluence, where the site list is invisible, so they read this copy. One funder is at most 16 KB, so it fits the 32 KB property | CHECKED-BY-TEST test/custom-funders-service.test.ts (Confluence-side Report CI and Rovo with an empty KVS) |
| Jira issue property on each sample task | `cairn.sample {n, id}` | Loader identity | Hidden in the UI | CHECKED-BY-TEST test/jira-adapter.test.ts |
| Confluence page property | `cairn-binding` | `{epicKey, funderId}` | Lets Report CI know which epic built the page | CHECKED-BY-TEST test/store-cross-product.test.ts "a page binding is stored on the page" |

Collisions and limits:
- Across sites: no collision. Forge prefixes KVS keys with app and installation; keys only need to be unique per installation (docs: key-value store partitioning). Jira and Confluence get separate KVS namespaces, which is why every cross-product value has a property copy. Verified live (the build log fix 4).
- Within one site: keys use epic key, page id and funder id, all unique per site. A moved epic gets a new key; its properties travel, its KVS mirrors become orphans and are re-seeded on read. A Confluence page copied by a user may copy `cairn-binding`, giving two pages with one binding (harmless for Report CI). Both ASSUMED.
- Key regex: `report:READ-1:community_foundation` fits Forge's allowed characters (letters, digits, `: . _ - # space`). ASSUMED.
- Size: KVS values are limited to 240 KiB; Jira issue properties and Confluence content properties are limited to 32 KB each (Confluence doc: "no more than 32KB of JSON"; the Jira figure is from Atlassian's general entity-property limit and was not re-fetched here). A grant with many custom measures plus manual notes could pass 32 KB. `writeProp` swallows the failure with a `console.warn`, so the KVS copy would be newer than the property and Confluence-side reads would silently see an old grant. ASSUMED; no size test.
- Personal data: `grant.owners` stores Atlassian account ids in an issue property. Atlassian's guidance is not to put personal data in entity properties because any user with the API can read them. Account ids are low sensitivity, but the privacy page should say they are stored on the epic. ASSUMED.
- Module-level caches: see the tenant-isolation paragraph in c4.

## Risks ranked

1. Cross-tenant module-level caches (`siteCache` jira.ts:19, `transitionCache` jira.ts:464). A shared warm container can hand one site's base URL or a wrong transition id to another site. Fix: delete `siteCache` (or key it by `cloudId` from the invocation context) and make `transitionCache` a per-run Map created inside `runSampleJob`, or key it by cloud id. Add a two-tenant unit test. Cheap and Marketplace-relevant.
2. Privilege step-up in `ensureParticipantsField` (jira.ts:281 loops `['user','app']`). A non-admin pressing "Load sample" whose user call is refused gets the field created by the app identity instead; src/adapters/http.ts says a 403 is never retried as the app. Fix: remove the `'app'` pass, keep the "needs a Jira admin" warning; then also run the live non-admin loader test from receipts.json `notYetRun`.
3. Admin scopes in review (`manage:jira-configuration`, `manage:jira-project`). Used only by the sample loader (files and timing in the Reviewer note), but the app holds them for every reader. Fix: paste the reviewer note into the Marketplace scope justification, state that the field and screen edits are site-wide, delete the dead `service.loadSample`, and say the loader is optional. If review pushes back, the fallback is a separate loader app.
4. Lost updates on the whole grant and on `grants:index`/`settings`, plus the gap-task double click. Fix: store `gapTasks` and `owners` as per-measure properties (like `cairn.link.<funder>`) or recheck the grant version right before `saveGrant`; disable the gap button while the call is in flight; use a read-modify-write retry for the index.
5. 1,000-child behaviour unmeasured, with a silent cap and no deadline. Fix: warn in the panel when `MAX_PAGES` is hit or when the search returns fewer pages than a count query suggests; add an elapsed-time guard that returns "this epic is large, try again" before 25 s; measure one 1,000-item epic and record it in receipts.json before claiming a size.
6. Duplicate runners in the sample job. The 20 s heartbeat can go stale during a 30 s Retry-After wait, and the page auto-resumes. Fix: refresh the heartbeat inside `pool` and before each sleep; make `startSample` take a lease with a conditional KVS write (`keyPolicy`) so two tabs cannot both create a project.
7. Issue-property limits and failures (32 KB, silent `writeProp` catch). Fix: measure `JSON.stringify(grant).length` on write, log and show a panel warning above 24 KB, keep owner account ids in KVS only, and mention the stored data on the privacy page.
8. Search lag right after writes (Report CI, Run proof and rebuild straight after logging work). Fix: use the search `reconcileIssues` parameter with the keys just written, or retry once on a count mismatch; keep a few seconds between "log work" and "rebuild" in the video.


## Fixed after this audit (10 Dec)
- Module-level site and transition caches removed (tenant isolation).
- Searches that hit the 12,500-item cap now fail with a clear message instead of returning a partial list.
- The Participants-field creation no longer retries as the app after a refused user attempt; the sample loader already needs a Jira admin to create the project.
- Still open: read-modify-write races (grant saves, grants index, gap-task double click), the 1000-child timing on a real site, the sample-job heartbeat during a long 429 wait, and the 32 KB property limit. All ASSUMED.
