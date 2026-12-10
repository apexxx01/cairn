# Fuzz / break-it pass on the pure core and adapters

Final: `npx vitest run` = 29 files, 631 tests passed (518 existing untouched + 113 new). `npx tsc --noEmit` clean.
package.json and manifest.yml need no changes. contracts.ts untouched. Fuzz suites re-run 6+ times with random seeds: stable.

## New test files (113 tests)
- test/fuzz-period.test.ts (7): period edges +-14h at +05:30, -08:00, +05:45, +14, -12, UTC, plus real DST zone; in-code selection vs a JQL-semantics oracle.
- test/fuzz-jql.test.ts (8): strict JQL reader over hostile labels/types/keys; reserved words; evaluate path.
- test/fuzz-link.test.ts (12): link box and value box.
- test/fuzz-render-ci.test.ts (40): 214/1000/5000 children, empty/ragged/duplicate/unicode, long-link, regex timing, extractNarratives.
- test/fuzz-http.test.ts (18): retries, Retry-After shapes, malformed bodies.
- test/fuzz-adapters.test.ts (28): search paging, Confluence paging, partial failures.

## Bugs found, fix, regression test
1. Lone surrogate (or any unpaired half) in a label/type crashed `evaluate` (encodeURIComponent URIError); control chars, DEL, C1, U+2028/9 were written raw into JQL. Fix: src/core/engine.ts `q()` escapes them as \uXXXX. Tests: fuzz-jql "REGRESSION a lone surrogate...", "REGRESSION control characters...".
2. Hand-entered link check was only `/^https?:\/\//i`: whitespace inside, newline smuggling, `user:pass@` credentials, `https://`, unparseable hosts passed. Fix: new `httpUrlOrNull` in src/core/render/adf.ts (parse with URL, http/https only, no whitespace/control/bidi, no credentials, normalised output), used by `checkedManual` (cap 500) in src/service.ts. Tests: fuzz-link "REGRESSION the old check was only...", "rejects every javascript:...", property test.
3. A stored bad link (old/edited data) became an ADF link mark. Fix: toAdf runs every evidence URL through `httpUrlOrNull`; bad value falls back to the epic browse address so the CI marker survives. Test: fuzz-link "REGRESSION a stored value that already carries a bad link...".
4. (Self-inflicted, caught in review) the shared cap would have dropped real Jira search links for a maximal filter (25 x 255 CJK labels, > 2000 chars encoded): default cap is now 100 000, 500 only for the typed box. Test: fuzz-render-ci "REGRESSION 25 labels of 255 CJK characters...".
5. Value box: whitespace-only text became 0; "37,5" became 375 (comma stripping); "0x10" and "1e3" were accepted. Fix: `parseTypedNumber` in src/core/measures.ts, used by `checkedManual`. Tests: fuzz-link "REGRESSION blank or whitespace-only...", "REGRESSION a decimal comma...".
6. Duplicate issue keys were counted twice by `selectIssues` (Jira search returns each once). Fix: first copy of a key wins, checked before the filter, so it agrees with `unclassified()`. Tests: "REGRESSION duplicate issue keys count once...", "REGRESSION two copies of a key where the first fails the filter...".
7. An unreadable created/resolved timestamp made `inPeriod` throw RangeError, which the resolver shows as INVALID_PERIOD "pick the dates again" (misleading). Fix: engine `inWindow` treats it as no date (excluded, like a null resolved). `inPeriod` itself still throws (period tests keep that). Test: "REGRESSION a child whose timestamps are unreadable...".
8. Quadratic regex in ADF narrative rendering: `p.replace(/\s*\n\s*/g,' ')` took 3.5 s on 100k spaces. Fix: linear split/trim/join in adf.ts. Test: "REGRESSION a narrative of 100k spaces...".
9. Quadratic regex in Report CI: `/([A-Za-z]+)\s*$/` over the text before a figure took ~10 s on 100k letters. Fix: bounded 40-char window in ci.ts `checkNarratives`. Test: "REGRESSION 100k letters before a figure...".
10. extractNarratives lost an answer when the page heading differed only in Unicode form (NFD accents) or carried invisible characters (ZWSP, LRM, RLE, BOM). Fix: narrative.ts `norm` now NFC + strips invisibles. Test: "REGRESSION the same heading typed in a different Unicode form...".
11. extractNarratives and check() threw on malformed pages (null children, non-array content, null marks). Fix: tolerant `kids()` helpers in narrative.ts and ci.ts. Tests: "REGRESSION malformed pages...", "REGRESSION check() survives null children...".
12. http.ts: a GET (or search POST) 502/503/504 failed on the first blip. Fix: retried within the existing 429 budget; new `HttpInit.idempotent` flag set by `searchJql`; other POST/PUT/DELETE never retried on 5xx. Tests: fuzz-http "REGRESSION a GET that meets a 502...", "REGRESSION a read-only POST marked idempotent...", "a POST, PUT or DELETE is NEVER retried...", fuzz-adapters "REGRESSION every search call is marked idempotent...".
13. http.ts: `res.text()` rejecting mid-body leaked a raw error. Fix: wrapped as CairnError('network'). Test: "REGRESSION a body that dies while being read...".
14. jira.ts `searchJql`: a repeated page under a new token doubled every issue; a repeating token or token-with-empty-pages looped to 50 pages; non-array `issues`, null rows or key-less rows crashed. Fix: dedupe by key, stop on a repeated token or 3 consecutive empty pages, skip malformed rows. Tests: three paging REGRESSIONs and the property test in fuzz-adapters.
15. jira.ts `findFieldId` / `listNumberFields` crashed on malformed `values` (non-array, entries without name). Fix: guards. Test: "REGRESSION a malformed field list...".
16. jira.ts `createIssue` treated a 200 with no key as success (key "undefined"). Fix: upstream CairnError. Test: "REGRESSION a create that answers 200 with no key...".
17. confluence.ts `listSpaces`: a next link that points back at itself listed each space up to 5 times; malformed `results` threw. Fix: dedupe by id, stop on a followed link, array guard. Test: "REGRESSION a next link that points back...".
18. confluence.ts page create answering without an id produced page "undefined". Fix: upstream CairnError. Test: "REGRESSION a page create that answers without an id...".

## User-visible behaviour changes (for review)
- Value box: "37,5", "1,25", "1,2,3", "0x10", "1e3" are now refused with the existing "That is not a number" hint; "1,250" and "1,250,000.5" still work. Blank/whitespace = "nothing typed" (no value saved), not 0.
- Link box: now normalised (scheme and host lower-cased, unicode percent/punycode-encoded) and rejects credentials and inner whitespace.
- Narrative heading matching is more lenient (Unicode form, invisible marks).
- A dated measure silently excludes an issue with an unreadable timestamp rather than failing the whole report.

## Timings (engine only, no API; evaluate + model + ADF + schema validation + CI twice, community_foundation)
214 children ~ 60 ms (cold), 1000 ~ 260 ms, 5000 ~ 290 ms. ADF stays schema-valid at all sizes (rows are per metric, not per child; Work-not-counted list capped at 200).

## Design trade-offs documented in tests, not changed
- JQL dates are read in the viewer's time zone, the engine uses the site zone: counts can differ at period edges when they differ (test "DESIGN TRADE-OFF... viewer is NOT in the site zone"). Equal when viewer zone == site zone (property-tested at +-14h of edges).
- Jira may match labels case-insensitively, the engine is case-sensitive; types are trimmed in memory but sent verbatim in JQL (validateSource trims, so unreachable through the editor).
- searchJql caps at 50 pages x 250 rows = 12,500 issues per search; an epic larger than that is cut silently (test "DESIGN TRADE-OFF: at most 50 pages...").
- extractNarratives stops a narrative's body at the next heading/table/rule/expand, so text a person puts after a table inside their own answer is not carried through a Refresh (unchanged, not tested).

## Left unfixed / risks
- The \uXXXX escape in JQL is not confirmed in a developer.atlassian.com document; the only evidence is Jira's own lexer error text ("use the escape '/'"). Control characters cannot reach it through the Measures editor (validateSource rejects them), so the practical risk is nil, but confirm with Run proof on the demo site using an issue type name containing U+2028 or DEL.
- `service.ts` exports `checkedManual` (was private) so it can be tested; no behaviour change from that.
- UI Kit `<Link href={url}>` in src/ui/ci.tsx, panel.tsx, home.tsx receives URLs built by the app (Jira search, page URLs from Confluence); manual links now pass `httpUrlOrNull` before storage, but old stored values are only neutralised on the page (adf.ts), not in the UI. Not touched (UI files are outside this task).
- 5xx retry on GETs adds up to ~1.5 s (interactive) of waiting inside the 25 s resolver limit.
