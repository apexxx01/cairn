/**
 * Metric engine. Pure: no clock, no network.
 *
 * SELECTION RULE (shared by evaluate() and jqlFor(); their equivalence is what "Run proof" checks):
 *   an issue is selected by a count / field / distinctAssignees source iff
 *     1. it is a DIRECT child of the epic (issue.parentKey === epicKey), and
 *     2. it matches the filter (all present conditions ANDed), and
 *     3. its `created` / `resolved` site-local date lies in the period (windowOn 'none' = no window;
 *        'resolved' with a null resolved timestamp is excluded).
 *   Subtasks and deeper descendants are never counted: `parent = EPIC` cannot reach them in JQL. They
 *   are surfaced by unclassified() instead.
 *
 * EMPTY ARRAYS: an empty `types` / `statusCategories` / `labelsAny` / `labelsAll` is treated as "no
 * condition" in both matchesFilter and jqlFor (JQL `in ()` is a syntax error, so this keeps them equal).
 *
 * ZERO IS A GAP: a count (or any selection) that matches zero issues yields status 'missing' with
 * reason 'noData', not value 0. A funder line reading "0" is almost always a mapping or data-entry
 * problem, so Cairn asks a human to confirm instead of silently reporting it. Same for a field
 * aggregate with no numeric values among the selected issues.
 *
 * FIELD METRICS: the JQL selects the same issues as the in-memory engine (filter + window); it does not
 * add `"Field" is not EMPTY`. The aggregate then skips null / non-numeric values, and evidence.issueKeys
 * lists every selected issue so the evidence set equals the JQL result set. Only finite JS numbers are
 * numeric; numeric-looking strings are skipped (adapters normalise types).
 *
 * KNOWN JQL DIVERGENCES: dates in JQL are interpreted by Jira in the viewing user's timezone, not the
 * site timezone used in memory; Jira may also match labels case-insensitively. Run proof surfaces both.
 */
import {
  EVIDENCE_ISSUE_CAP,
  EVIDENCE_KEY_CAP,
  type Evidence,
  type EvidenceIssue,
  type EvalContext,
  type IssueFilter,
  type IssueLite,
  type ManualValue,
  type MetricDef,
  type MetricResult,
  type MetricSource,
  type MissingReason,
  type Period,
  type StatusCategory,
  type Unclassified,
  type WindowOn,
} from './contracts';
import { inPeriod, localDate } from './period';

type SelectingSource = Exclude<MetricSource, { kind: 'manual' }>;

const STATUS_CATEGORY_JQL: Record<StatusCategory, string> = {
  new: 'To Do',
  indeterminate: 'In Progress',
  done: 'Done',
};

// ---------------------------------------------------------------------------
// Filter
// ---------------------------------------------------------------------------

export function matchesFilter(issue: IssueLite, filter: IssueFilter): boolean {
  if (filter.types && filter.types.length > 0) {
    const t = issue.type.trim().toLowerCase();
    if (!filter.types.some((x) => x.trim().toLowerCase() === t)) return false;
  }
  if (filter.statusCategories && filter.statusCategories.length > 0) {
    if (!filter.statusCategories.includes(issue.statusCategory)) return false;
  }
  if (filter.labelsAny && filter.labelsAny.length > 0) {
    if (!filter.labelsAny.some((l) => issue.labels.includes(l))) return false; // case-sensitive
  }
  if (filter.labelsAll && filter.labelsAll.length > 0) {
    if (!filter.labelsAll.every((l) => issue.labels.includes(l))) return false; // case-sensitive
  }
  return true;
}

function inWindow(issue: IssueLite, windowOn: WindowOn, period: Period, timezone: string): boolean {
  try {
    switch (windowOn) {
      case 'none':
        return true;
      case 'created':
        return inPeriod(issue.created, period, timezone);
      case 'resolved':
        return inPeriod(issue.resolved, period, timezone);
    }
  } catch (e) {
    // A timestamp that cannot be read counts as "no date", like a missing resolved date. Letting the RangeError out would
    // reach the user as "the reporting period is not valid", which is the wrong thing to tell them.
    if (e instanceof RangeError) return false;
    throw e;
  }
}

/** The one definition of "issues this source counts". */
export function selectIssues(source: SelectingSource, ctx: EvalContext): IssueLite[] {
  // An issue is one issue however many times a paged fetch repeated it: Jira's own search returns each key once, and
  // unclassified() also takes the first copy of a key, so both agree on which copy that is.
  const seen = new Set<string>();
  return ctx.issues.filter((i) => {
    if (seen.has(i.key)) return false;
    seen.add(i.key);
    return i.parentKey === ctx.epicKey && matchesFilter(i, source.filter) && inWindow(i, source.windowOn, ctx.period, ctx.timezone);
  });
}

// ---------------------------------------------------------------------------
// JQL
// ---------------------------------------------------------------------------

/**
 * Control characters, DEL and C1, the Unicode line separators, and lone surrogates (which make encodeURIComponent
 * throw when the JQL goes into an evidence link). All are written as \uXXXX escapes, never raw.
 */
const UNSAFE_CHAR = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

/** Quote a JQL string literal: double quotes, backslash-escaping backslashes, quotes and unsafe characters. */
function q(value: string): string {
  const escaped = value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(UNSAFE_CHAR, (c) => {
      if (c === '\n') return '\\n';
      if (c === '\r') return '\\r';
      if (c === '\t') return '\\t';
      return `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`;
    });
  return `"${escaped}"`;
}

const PLAIN_KEY = /^[A-Za-z][A-Za-z0-9_]*-\d+$/;

function keyLiteral(key: string): string {
  return PLAIN_KEY.test(key) ? key : q(key);
}

function unique<T>(xs: T[]): T[] {
  return [...new Set(xs)];
}

export function jqlFor(
  source: SelectingSource,
  ctx: { epicKey: string; period: Period; parentJql: 'parent' | 'epicLink' },
): string {
  const clauses: string[] = [
    ctx.parentJql === 'parent' ? `parent = ${keyLiteral(ctx.epicKey)}` : `"Epic Link" = ${keyLiteral(ctx.epicKey)}`,
  ];
  const f = source.filter;
  if (f.types && f.types.length > 0) {
    clauses.push(`issuetype in (${unique(f.types).map(q).join(', ')})`);
  }
  if (f.statusCategories && f.statusCategories.length > 0) {
    clauses.push(`statusCategory in (${unique(f.statusCategories).map((c) => q(STATUS_CATEGORY_JQL[c])).join(', ')})`);
  }
  if (f.labelsAny && f.labelsAny.length > 0) {
    clauses.push(`labels in (${unique(f.labelsAny).map(q).join(', ')})`);
  }
  if (f.labelsAll && f.labelsAll.length > 0) {
    for (const l of unique(f.labelsAll)) clauses.push(`labels = ${q(l)}`);
  }
  if (source.windowOn !== 'none') {
    // Jira interprets these dates in the viewing user's timezone.
    clauses.push(`${source.windowOn} >= ${q(ctx.period.from)}`);
    clauses.push(`${source.windowOn} < ${q(ctx.period.toExclusive)}`);
  }
  return clauses.join(' AND ');
}

// ---------------------------------------------------------------------------
// Evidence helpers
// ---------------------------------------------------------------------------

function keyNumber(key: string): number {
  const m = /-(\d+)$/.exec(key);
  return m ? Number(m[1]) : Number.POSITIVE_INFINITY;
}

function compareKeys(a: string, b: string): number {
  const d = keyNumber(a) - keyNumber(b);
  if (d !== 0 && !Number.isNaN(d)) return d;
  return a < b ? -1 : a > b ? 1 : 0;
}

function sortedKeys(issues: Array<{ key: string }>): string[] {
  return issues.map((i) => i.key).sort(compareKeys);
}

function capKeys(keys: string[]): { keys: string[]; truncated: boolean } {
  return keys.length > EVIDENCE_KEY_CAP
    ? { keys: keys.slice(0, EVIDENCE_KEY_CAP), truncated: true }
    : { keys, truncated: false };
}

/** Summaries travel with the figure for the appendix, so keep what is stored modest; the renderer trims further. */
const STORED_SUMMARY_MAX = 200;

function evidenceIssues(selected: IssueLite[], field: string | null): EvidenceIssue[] {
  return [...selected]
    .sort((a, b) => compareKeys(a.key, b.key))
    .slice(0, EVIDENCE_ISSUE_CAP)
    .map((i) => {
      const v = field === null ? undefined : i.fields[field];
      return {
        key: i.key,
        summary: typeof i.summary === 'string' ? i.summary.slice(0, STORED_SUMMARY_MAX) : '',
        ...(isNumber(v) ? { value: v } : {}),
      };
    });
}

function emptyEvidence(note: string | null): Evidence {
  return { jql: null, url: null, issueKeys: [], truncated: false, note };
}

function plural(n: number, singular: string): string {
  return `${n} ${singular}${n === 1 ? '' : 's'}`;
}

function joinOr(xs: string[]): string {
  return xs.join(' or ');
}

/** "Assessment issues labeled enrolment, in status Done, created in Q3 2026 (1 Jul – 30 Sep)". */
function describeSelection(n: number, source: SelectingSource, period: Period): string {
  const f = source.filter;
  const types = f.types && f.types.length > 0 ? `${joinOr(unique(f.types))} ` : '';
  let text = types ? `${n} ${types}${n === 1 ? 'issue' : 'issues'}` : plural(n, 'issue');
  if (f.labelsAny && f.labelsAny.length > 0) text += ` labeled ${joinOr(unique(f.labelsAny))}`;
  if (f.labelsAll && f.labelsAll.length > 0) text += ` labeled ${unique(f.labelsAll).join(' and ')}`;
  if (f.statusCategories && f.statusCategories.length > 0) {
    text += `, in status ${joinOr(unique(f.statusCategories).map((c) => STATUS_CATEGORY_JQL[c]))}`;
  }
  if (source.windowOn !== 'none') text += `, ${source.windowOn} in ${period.label}`;
  return text;
}

function missing(def: MetricDef | undefined, metricId: string, reason: MissingReason, evidence: Evidence, owner: string | null): MetricResult {
  return {
    metricId,
    label: def?.label ?? metricId,
    unit: def?.unit ?? null,
    value: null,
    status: 'missing',
    reason,
    evidence,
    ownerAccountId: owner,
    gapTaskKey: null,
  };
}

function isNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function isoDay(instant: string, timezone: string): string {
  try {
    return localDate(instant, timezone);
  } catch {
    return instant;
  }
}

// ---------------------------------------------------------------------------
// Evaluate
// ---------------------------------------------------------------------------

/**
 * ownerAccountId on the result is only known for manual values (ManualValue.ownerAccountId); gapTaskKey is
 * always null. The service layer fills both from GrantConfig.owners / gapTasks.
 */
export function evaluate(def: MetricDef | undefined, metricId: string, ctx: EvalContext, manual?: ManualValue): MetricResult {
  if (!def) {
    return missing(undefined, metricId, 'unmapped', emptyEvidence('No measure is defined for this metric yet'), null);
  }
  const src = def.source;

  if (src.kind === 'manual') {
    const owner = manual?.ownerAccountId ?? null;
    if (!manual || !isNumber(manual.value)) {
      return missing(def, metricId, 'noValue', emptyEvidence('Waiting for a manually entered value'), owner);
    }
    const who = manual.enteredBy || manual.ownerAccountId || 'someone';
    let note = `Entered by hand by ${who} on ${isoDay(manual.updatedAt, ctx.timezone)}, not counted from Jira`;
    if (manual.note) note += `: ${manual.note}`;
    return {
      metricId,
      label: def.label,
      unit: def.unit ?? null,
      value: manual.value,
      status: 'ok',
      reason: null,
      evidence: { jql: null, url: manual.evidenceUrl, issueKeys: [], truncated: false, note },
      ownerAccountId: owner,
      gapTaskKey: null,
    };
  }

  const selected = selectIssues(src, ctx);
  const jql = jqlFor(src, ctx);
  const url = `${ctx.siteBaseUrl.replace(/\/+$/, '')}/issues/?jql=${encodeURIComponent(jql)}`;
  const { keys, truncated } = capKeys(sortedKeys(selected));
  const issues = evidenceIssues(selected, src.kind === 'field' ? src.field : null);
  const evidence = (note: string): Evidence => ({ jql, url, issueKeys: keys, truncated, note, issues, totalIssues: selected.length });
  const ok = (value: number, note: string): MetricResult => ({
    metricId,
    label: def.label,
    unit: def.unit ?? null,
    value,
    status: 'ok',
    reason: null,
    evidence: evidence(note),
    ownerAccountId: null,
    gapTaskKey: null,
  });
  const noData = (note: string): MetricResult => missing(def, metricId, 'noData', evidence(note), null);

  if (src.kind === 'count') {
    if (selected.length === 0) return noData(`Found ${describeSelection(0, src, ctx.period)}`);
    return ok(selected.length, `Count of ${describeSelection(selected.length, src, ctx.period)}`);
  }

  if (src.kind === 'distinctAssignees') {
    const people = new Set<string>();
    for (const i of selected) if (i.assigneeAccountId) people.add(i.assigneeAccountId);
    if (people.size === 0) {
      return noData(`No assignees found across ${describeSelection(selected.length, src, ctx.period)}`);
    }
    return ok(people.size, `Distinct assignees across ${describeSelection(selected.length, src, ctx.period)}`);
  }

  // field
  const fieldName = /^customfield_\d+$/.test(src.field) ? def.label : src.field;
  const values: number[] = [];
  for (const i of selected) {
    const v = i.fields[src.field];
    if (isNumber(v)) values.push(v);
  }
  const aggName = { sum: 'Sum', avg: 'Average', max: 'Maximum' }[src.agg];
  if (values.length === 0) {
    return noData(`No numeric ${fieldName} values across ${describeSelection(selected.length, src, ctx.period)}`);
  }
  let value: number;
  if (src.agg === 'sum') value = values.reduce((a, b) => a + b, 0);
  else if (src.agg === 'avg') value = values.reduce((a, b) => a + b, 0) / values.length;
  else value = values.reduce((a, b) => (b > a ? b : a), -Infinity);
  let note = `${aggName} of ${fieldName} over ${describeSelection(values.length, src, ctx.period)}`;
  const skipped = selected.length - values.length;
  if (skipped > 0) note += ` (${plural(skipped, 'matching issue')} without a numeric value skipped)`;
  return ok(value, note);
}

// ---------------------------------------------------------------------------
// Unclassified
// ---------------------------------------------------------------------------

/**
 * Issues in the tree that no mapped metric covers: direct children matching none of the count / field /
 * distinctAssignees filters, plus every non-direct descendant (subtasks are never counted). Manual
 * metrics do not classify anything. Classification is by FILTER only, ignoring the period window: a
 * mapped-type issue from last quarter is out of this report's period, not unclassified. The epic itself
 * is excluded. Capped like evidence keys; `count` is the full total.
 */
export function unclassified(defs: MetricDef[], ctx: EvalContext): Unclassified {
  const filters: IssueFilter[] = [];
  for (const d of defs) if (d.source.kind !== 'manual') filters.push(d.source.filter);
  const seen = new Set<string>();
  const stray: IssueLite[] = [];
  for (const i of ctx.issues) {
    if (i.key === ctx.epicKey || seen.has(i.key)) continue;
    seen.add(i.key);
    const direct = i.parentKey === ctx.epicKey;
    if (direct && filters.some((f) => matchesFilter(i, f))) continue;
    stray.push(i);
  }
  const { keys, truncated } = capKeys(sortedKeys(stray));
  return { issueKeys: keys, truncated, count: stray.length };
}
