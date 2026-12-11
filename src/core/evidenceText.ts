/**
 * The plain-English sentence under every number that came from Jira ("evidence note"). Pure: no clock, no network.
 *
 * One source of truth: the engine calls these builders when it evaluates a measure, and the report's Evidence column, the
 * appendix "Rule:" line and the Report CI popover all show that note as written. Every filter that changes the count is
 * stated (labels exactly as spelled in Jira, issue types, status, which date and the range) together with what was left
 * out (issues with no number, issues with nobody assigned). No query language, no field ids.
 */
import type { IssueFilter, MetricSource, Period, StatusCategory } from './contracts';
import { periodRangePhrase } from './period';

type SelectingSource = Exclude<MetricSource, { kind: 'manual' }>;

/** Jira's names for the three status categories. The search the engine builds uses the same words. */
export const STATUS_CATEGORY_NAME: Record<StatusCategory, string> = {
  new: 'To Do',
  indeterminate: 'In Progress',
  done: 'Done',
};

const unique = <T>(xs: readonly T[]): T[] => [...new Set(xs)];
const joinOr = (xs: readonly string[]): string => xs.join(' or ');

function labelClause(f: IssueFilter): string {
  const parts: string[] = [];
  if (f.labelsAny && f.labelsAny.length > 0) parts.push(`labeled ${joinOr(unique(f.labelsAny))}`);
  const all = f.labelsAll && f.labelsAll.length > 0 ? unique(f.labelsAll) : [];
  if (all.length === 1) parts.push(`labeled ${all[0]}`);
  else if (all.length === 2) parts.push(`labeled both ${all[0]} and ${all[1]}`);
  else if (all.length > 2) parts.push(`labeled all of ${all.slice(0, -1).join(', ')} and ${all[all.length - 1]}`);
  return parts.join(' and ');
}

/** "issues", "issue", "Session issues labeled enrolment": the kind of work, never a count. */
function nounPhrase(f: IssueFilter, n: number): string {
  const types = f.types && f.types.length > 0 ? `${joinOr(unique(f.types))} ` : '';
  const labels = labelClause(f);
  return `${types}${n === 1 ? 'issue' : 'issues'}${labels ? ` ${labels}` : ''}`;
}

/** What those issues did, agreeing with how many there are: "were marked Done between 1 Oct and 11 Dec 2026". */
function verbPhrase(source: SelectingSource, n: number, period: Period): string {
  const f = source.filter;
  const one = n === 1;
  const is = one ? 'is' : 'are';
  const was = one ? 'was' : 'were';
  const statuses = f.statusCategories && f.statusCategories.length > 0 ? unique(f.statusCategories) : [];
  const onlyDone = statuses.length === 1 && statuses[0] === 'done';
  const range = source.windowOn === 'none' ? '' : periodRangePhrase(period);
  const parts: string[] = [];
  if (onlyDone && source.windowOn === 'resolved') {
    parts.push(`${was} marked Done ${range}`);
  } else {
    if (onlyDone) parts.push(`${is} marked Done`);
    else if (statuses.length > 0) parts.push(`${is} ${joinOr(statuses.map((c) => STATUS_CATEGORY_NAME[c]))}`);
    if (source.windowOn === 'created') parts.push(`${was} created ${range}`);
    else if (source.windowOn === 'resolved') parts.push(`${was} resolved ${range}`);
  }
  if (parts.length === 0) return `${one ? 'sits' : 'sit'} directly under this epic, regardless of date`;
  const text = parts.join(' and ');
  return source.windowOn === 'none' ? `${text}, regardless of date` : text;
}

/** "4 issues labeled partner-school" or, for none, "No issues labeled partner-school". */
function subject(n: number, f: IssueFilter): string {
  return n === 0 ? `No ${nounPhrase(f, 0)}` : `${n} ${nounPhrase(f, n)}`;
}

function sentence(text: string): string {
  return `${text}.`;
}

/** A count of issues: "4 issues labeled partner-school were marked Done between 1 Oct and 11 Dec 2026." */
export function describeCount(n: number, source: SelectingSource, period: Period): string {
  return sentence(`${subject(n, source.filter)} ${verbPhrase(source, n, period)}`);
}

/**
 * Distinct people. `n` is how many issues were selected, `people` how many different assignees they have and `unassigned`
 * how many of the issues have nobody assigned (they add no one, and the sentence says they were left out).
 */
export function describeAssignees(n: number, people: number, unassigned: number, source: SelectingSource, period: Period): string {
  const verbs = verbPhrase(source, n, period);
  if (n === 0) return sentence(`${subject(0, source.filter)} ${verbs}, so there is no one to count`);
  const issues = `the ${n} ${nounPhrase(source.filter, n)} that ${verbs}`;
  if (people === 0) return sentence(`No one is assigned to ${issues}`);
  const who = people === 1 ? '1 person is' : `${people} different people are`;
  let text = sentence(`${who} assigned to ${issues}`);
  if (unassigned > 0) text += ` ${unassigned} of them had no assignee, so ${unassigned === 1 ? 'it was' : 'they were'} left out.`;
  return text;
}

const AGG_VERB: Record<'sum' | 'avg' | 'max', { done: string; nothing: string }> = {
  sum: { done: 'Added up the {f} number on', nothing: 'add up' },
  avg: { done: 'Averaged the {f} number across', nothing: 'average' },
  max: { done: 'Took the highest {f} number among', nothing: 'compare' },
};

/**
 * A number field. `n` is how many issues were selected and `withNumber` how many of them have a numeric value;
 * the rest are left out, and the sentence says so.
 */
export function describeField(
  fieldName: string,
  agg: 'sum' | 'avg' | 'max',
  n: number,
  withNumber: number,
  source: SelectingSource,
  period: Period,
): string {
  const verbs = verbPhrase(source, n, period);
  const v = AGG_VERB[agg];
  if (n === 0) return sentence(`${subject(0, source.filter)} ${verbs}, so there is nothing to ${v.nothing}`);
  const issues = `the ${n} ${nounPhrase(source.filter, n)} that ${verbs}`;
  if (withNumber === 0) return sentence(`No ${fieldName} number was found on ${issues}, so there is nothing to ${v.nothing}`);
  const skipped = n - withNumber;
  const pool = skipped > 0 ? `${withNumber} of ${issues}` : issues;
  let text = sentence(`${v.done.replace('{f}', fieldName)} ${pool}`);
  if (skipped > 0) text += ` ${skipped} had no number, so ${skipped === 1 ? 'it was' : 'they were'} left out.`;
  return text;
}
