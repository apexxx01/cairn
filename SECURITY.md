# Security notes

Plain description of what Cairn stores, where, and what it never touches. Status words: CHECKED-BY-TEST (a test covers it), LIVE-CHECKED-DEV (seen working on the dev site, 10 Dec 2026), ASSUMED (reasoned from docs or code, not yet proven on a real site).

## What Cairn stores
All data stays inside Atlassian (Forge storage, Jira issue properties, a Confluence page property). Nothing is sent anywhere else.

| Where | What | Status |
|---|---|---|
| Forge key-value storage (per installation) | Grant settings per epic (funders, period, metric rules, hand-entered values, task owners), report links, the default space, sample-job progress | CHECKED-BY-TEST (store tests) |
| Jira issue property on the epic | A copy of the grant settings and report links, so the Confluence side can read them | LIVE-CHECKED-DEV |
| Jira issue property on sample tasks | A small marker that says "created by the sample loader" | CHECKED-BY-TEST |
| Confluence page property | Which epic and funder built the page | CHECKED-BY-TEST |

Account ids: the person assigned a gap task is stored as an Atlassian account id on the epic (issue property). Any user who can read the epic's properties through the API can read it. ASSUMED low sensitivity; the privacy page should say it.

## What Cairn never touches
- No external network calls. The manifest declares no external egress, and `src/` has no fetch to non-Atlassian hosts. ASSUMED from the manifest and a grep (docs/FORGE_AUDIT.md).
- No AI model is called by the app. The Rovo agent runs in Atlassian's Rovo; the numbers it can quote come from Cairn's code.
- Issue descriptions, comments and attachments are not read. Cairn reads summary, labels, issue type, status, resolution date, assignee and number fields on the children of one epic.
- No secrets, tokens or passwords are stored or read by the app. Forge supplies the access it uses.

## Input handling
- JQL: values typed in the Measures editor (labels, statuses, issue types, field names) are escaped before they go into JQL. CHECKED-BY-TEST (test/fuzz-jql.test.ts: quotes, backslashes, newlines, lone surrogates, the words AND/OR/NOT/EMPTY/IN). The `\uXXXX` escape for line-separator characters follows Jira's own lexer error text, not an Atlassian doc: ASSUMED until Run proof is tried with such a name on a real site.
- Links: the "Link to the source" box only accepts http and https addresses, rejects credentials in the address, spaces and unparseable hosts, and the same gate applies again when the page is built. CHECKED-BY-TEST (test/fuzz-link.test.ts). Jira text in the report goes into Confluence as structured document nodes, never as raw HTML.
- Regular expressions that read page text are bounded and linear on 100,000-character input. CHECKED-BY-TEST (test/fuzz-render-ci.test.ts).
- Storage keys are built from epic keys, page ids and funder ids. They are unique per installation, and Forge scopes storage per installation. CHECKED-BY-TEST for the key shapes; cross-site isolation of storage is a Forge guarantee (ASSUMED).

## Tenant isolation
Forge can reuse one running process for several sites in a row, so Cairn keeps no site data in module-level variables. The two caches that existed (site address, workflow transition ids) were removed on 10 Dec. A grep of `src/` finds no other mutable module-level state apart from pure lookup tables and a formatter cache keyed by time zone. CHECKED by grep.

## Logging
Logs carry function names, timings, error messages and a short reason from Atlassian's reply. They do not include tokens or full issue bodies. Error text can include a Jira error message that quotes part of a JQL clause, so a report log can mention a label name. ASSUMED fine; no automated redaction test.

## Permissions
Every Jira and Confluence permission the app asks for is listed with a reason in docs/FORGE_AUDIT.md. The two broad Jira ones (manage configuration, manage projects) are used only by the optional sample loader, which runs as the person who clicked it. Actions in a person's name never fall back to the app's own permissions after a 401 or 403, including when creating the Participants field. CHECKED-BY-TEST (test/http.test.ts, test/fuzz-adapters.test.ts).

## Dependencies
`npm audit --omit=dev` (11 Dec) reports 21 findings (13 moderate, 8 high, 0 critical). All come in through Forge's own packages (`@forge/react`, `@forge/bridge`, `@forge/api`, `@forge/kvs`, `@forge/events`) and what they pull in: Atlassian's editor packages (`prosemirror-view` paste handling, `linkify-it` regex cost), `cheerio`, `glob`, `minimatch`, `uuid`. Cairn imports none of them directly and ships no rich-text editor or paste surface. The newest releases (`@forge/react` 12.6.1, `@forge/bridge` 7.5.0) were tried in a scratch copy: types and all tests still passed, but the same 8 high findings remain, so upgrading would only add risk before the feature freeze. Decision: keep the current versions, re-check after Forge publishes patched releases, and say this plainly in the Marketplace security answers. The lockfile is committed.

## Reporting a problem
Email the support address on the site. Please include the step where it happened and, if you can, the Jira site name.
