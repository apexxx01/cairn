/**
 * Run proof: Cairn's number versus Jira's own search. Pure comparison; the search itself lives in the adapter.
 * Every measure that comes from Jira work has a JQL string. Jira runs that string; Cairn compares the issues Jira
 * returns with the issues it counted. If they are the same set, the number does not depend on trusting Cairn.
 */
export interface ProofRow {
  metricId: string;
  label: string;
  /** How many issues Cairn counted behind the number. */
  cairnCount: number;
  /** How many issues Jira's own search returned for the same query. */
  jiraCount: number;
  agree: boolean;
  /** The number Cairn reports for this measure (a sum or a count of people can differ from the issue count). */
  value: number | null;
  unit: string | null;
  /** At most 5 keys each, for the "why not" explanation. */
  onlyCairn: string[];
  onlyJira: string[];
  /** Cairn only lists the first 200 issues behind a number; when it cut the list, Cairn checks that every listed issue is in Jira's results. */
  comparedByCountOnly: boolean;
  jql: string;
  url: string | null;
}

export interface ProofSummary {
  checked: number;
  agree: number;
  disagree: number;
  skipped: Array<{ metricId: string; label: string; why: string }>;
}

const SAMPLE_CAP = 5;

export function compareKeys(input: {
  metricId: string;
  label: string;
  cairnKeys: string[];
  /** True when Cairn only lists the first 200 issues behind the number. */
  truncated: boolean;
  jiraKeys: string[];
  jql: string;
  url: string | null;
  value?: number | null;
  unit?: string | null;
}): ProofRow {
  const cairn = new Set(input.cairnKeys);
  const jira = new Set(input.jiraKeys);
  const onlyCairn = [...cairn].filter((k) => !jira.has(k));
  const onlyJira = [...jira].filter((k) => !cairn.has(k));
  // With a cut list the only fair test is: everything Cairn listed is in Jira's results, and Jira has at least as many.
  const agree = input.truncated
    ? onlyCairn.length === 0 && jira.size >= cairn.size
    : onlyCairn.length === 0 && onlyJira.length === 0;
  return {
    metricId: input.metricId,
    label: input.label,
    cairnCount: cairn.size,
    jiraCount: jira.size,
    agree,
    value: input.value ?? null,
    unit: input.unit ?? null,
    onlyCairn: onlyCairn.slice(0, SAMPLE_CAP),
    onlyJira: onlyJira.slice(0, SAMPLE_CAP),
    comparedByCountOnly: input.truncated,
    jql: input.jql,
    url: input.url,
  };
}

export function summarize(rows: ProofRow[], skipped: ProofSummary['skipped']): ProofSummary {
  const agree = rows.filter((r) => r.agree).length;
  return { checked: rows.length, agree, disagree: rows.length - agree, skipped };
}

/** One plain sentence per row for the panel. */
export function explainRow(r: ProofRow): string {
  if (r.agree) {
    return r.comparedByCountOnly
      ? `All ${r.cairnCount} issues Cairn lists are in Jira's results (${r.jiraCount} in total).`
      : `Jira's own search returns the same ${r.jiraCount} issue${r.jiraCount === 1 ? '' : 's'} Cairn counted.`;
  }
  const parts: string[] = [];
  if (r.onlyCairn.length > 0) parts.push(`Cairn counted ${r.onlyCairn.join(', ')} but Jira's search did not return them`);
  if (r.onlyJira.length > 0) parts.push(`Jira's search returned ${r.onlyJira.join(', ')} but Cairn did not count them`);
  if (parts.length === 0) parts.push(`Cairn counted ${r.cairnCount} and Jira returned ${r.jiraCount}`);
  return `${parts.join('. ')}. This usually means a date near the edge of the period or a label spelled differently; open the search to see.`;
}
