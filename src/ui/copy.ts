/**
 * Cairn UI copy and pure helpers. No Forge, React or clock imports: everything here is
 * unit tested (test/ui-copy.test.ts). Tone: plain, warm, never says "template" (it is a
 * "funder profile").
 */
import type { CiNarrative, CiResult, CiRow, MissingReason, PeriodSpec } from '../core/contracts';
import { narrativeFlagSentence } from '../core/narrative';

// ---------------------------------------------------------------------------
// Resolver response shapes (mirror src/index.ts)
// ---------------------------------------------------------------------------

export interface ApiError {
  code: string;
  message: string;
  hint?: string;
}
export type ApiFail = { ok: false; error: ApiError };
export type ApiOk<T> = { ok: true } & T;
export type ApiResult<T> = ApiOk<T> | ApiFail;

export interface ProfileOption {
  id: string;
  name: string;
  shortName: string;
  /** True for funders the user added (see "Add a funder"). */
  custom?: boolean;
  measureCount?: number;
  questionCount?: number;
}
export interface SpaceOption {
  id: string;
  key: string;
  name: string;
}
export interface ReportInfo {
  pageId: string;
  url: string;
  builtAt: string;
  fingerprint: string;
}
export interface MissingItem {
  metricId: string;
  label: string;
  reason: MissingReason | string;
  ownerAccountId: string | null;
  ownerName?: string | null;
  gapTaskKey: string | null;
  /** Jira search behind the figure, for "Open in Jira". Absent for a hand-entered measure. */
  searchUrl?: string | null;
}
export interface ReadinessInfo {
  pct: number;
  requiredOk: number;
  requiredTotal: number;
  missing: MissingItem[];
}
export interface GrantInfo {
  epicKey: string;
  programmeName: string;
  funderIds: string[];
}
export interface PanelState {
  grant: GrantInfo | null;
  profiles: ProfileOption[];
  reports: Record<string, ReportInfo>;
  readiness: Record<string, ReadinessInfo>;
  spaces: SpaceOption[];
  isSample: boolean;
  lastSpaceId?: string | null;
  warnings?: string[];
}

/** Turn anything thrown (or a malformed reply) into the error shape the UI renders. */
export function toApiError(e: unknown): ApiError {
  if (e && typeof e === 'object') {
    const o = e as { error?: Partial<ApiError>; message?: unknown; code?: unknown };
    if (o.error && typeof o.error.message === 'string') {
      return { code: String(o.error.code ?? 'ERROR'), message: o.error.message, hint: o.error.hint };
    }
    if (typeof o.message === 'string' && o.message) {
      return { code: typeof o.code === 'string' ? o.code : 'ERROR', message: o.message };
    }
  }
  return {
    code: 'UNREACHABLE',
    message: "Cairn couldn't reach its service just now.",
    hint: 'Check your connection and try again. Nothing was changed.',
  };
}

export function errorHint(err: ApiError): string {
  return err.hint && err.hint.trim() ? err.hint : 'Try again in a moment. If it keeps happening, tell your Jira admin.';
}

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

export function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}
export const countOf = (n: number, one: string, many: string): string => `${n} ${plural(n, one, many)}`;

/** 1234.5 -> "1,234.5", null -> an em dash. */
export function formatValue(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return Number.isInteger(v) ? v.toLocaleString('en-US') : v.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

/** "1 volunteers" reads wrong: the library's units are plural words, so give the singular for exactly one. */
const IRREGULAR_SINGULAR: Record<string, string> = { children: 'child', people: 'person' };
export function unitFor(value: number | null | undefined, unit: string | null | undefined): string {
  if (!unit) return '';
  if (value !== 1) return unit;
  const words = unit.split(' ');
  const last = words[words.length - 1] as string;
  const lower = last.toLowerCase();
  const single = IRREGULAR_SINGULAR[lower] ?? (lower.endsWith('s') && !lower.endsWith('ss') ? last.slice(0, -1) : last);
  return [...words.slice(0, -1), single].join(' ');
}

// ---------------------------------------------------------------------------
// Grant card
// ---------------------------------------------------------------------------

export function formatReadiness(requiredOk: number, requiredTotal: number): string {
  if (requiredTotal <= 0) return 'Nothing required yet';
  return `${requiredOk} of ${requiredTotal} ready`;
}

/** 0..1 for ProgressBar. A funder that requires nothing has nothing missing, so it reads as full. */
export function progressValue(requiredOk: number, requiredTotal: number): number {
  if (requiredTotal <= 0) return 1;
  return Math.max(0, Math.min(1, requiredOk / requiredTotal));
}

export type ReadyLozenge = { label: 'Ready' | 'Gaps'; appearance: 'success' | 'moved' };
export function readyLozenge(requiredOk: number, requiredTotal: number): ReadyLozenge {
  return requiredOk >= requiredTotal
    ? { label: 'Ready', appearance: 'success' }
    : { label: 'Gaps', appearance: 'moved' };
}

const REASONS: Record<string, string> = {
  noData: 'No data in Jira yet',
  unmapped: "Jira isn't tracking this yet",
  noValue: 'Waiting for someone to enter it',
};
/** Plain reason for a missing measure. Unknown codes fall back to something kind, never a raw code. */
export function reasonText(reason: string | null | undefined): string {
  if (!reason) return REASONS.noData as string;
  if (REASONS[reason]) return REASONS[reason] as string;
  return /\s/.test(reason) ? reason : (REASONS.noData as string);
}

export function askLabel(ownerName?: string | null, hasOwner = false): string {
  const who = ownerName && ownerName.trim() ? ownerName.trim() : hasOwner ? 'them' : 'someone';
  return `Ask ${who} to log it`;
}

export function buildLabel(hasReport: boolean): string {
  return hasReport ? 'Refresh' : 'Build report';
}

/** "just now", "12 min ago", "3 h ago", "yesterday", else "9 Dec". `now` is passed in. */
export function builtAtText(iso: string, now: Date): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return 'built earlier';
  const mins = Math.floor((now.getTime() - t) / 60000);
  if (mins < 1) return 'built just now';
  if (mins < 60) return `built ${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `built ${hours} h ago`;
  if (hours < 48) return 'built yesterday';
  const d = new Date(t);
  const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()];
  return `built ${d.getUTCDate()} ${month}`;
}

export interface GapGroup {
  metricId: string;
  label: string;
  reason: string;
  ownerAccountId: string | null;
  ownerName: string | null;
  gapTaskKey: string | null;
  searchUrl: string | null;
  /** Funder ids that need this measure; the first one is used to file the task. */
  funderIds: string[];
}
/** One entry per missing measure across all funders, in the order they first appear. */
export function groupGaps(funderIds: string[], readiness: Record<string, ReadinessInfo>): GapGroup[] {
  const byId = new Map<string, GapGroup>();
  for (const fid of funderIds) {
    for (const m of readiness[fid]?.missing ?? []) {
      const g = byId.get(m.metricId);
      if (g) {
        g.funderIds.push(fid);
        g.gapTaskKey = g.gapTaskKey ?? m.gapTaskKey ?? null;
        g.ownerAccountId = g.ownerAccountId ?? m.ownerAccountId ?? null;
        g.ownerName = g.ownerName ?? m.ownerName ?? null;
        g.searchUrl = g.searchUrl ?? m.searchUrl ?? null;
      } else {
        byId.set(m.metricId, {
          metricId: m.metricId,
          label: m.label,
          reason: reasonText(m.reason),
          ownerAccountId: m.ownerAccountId ?? null,
          ownerName: m.ownerName ?? null,
          gapTaskKey: m.gapTaskKey ?? null,
          searchUrl: m.searchUrl ?? null,
          funderIds: [fid],
        });
      }
    }
  }
  return [...byId.values()];
}

export function neededFor(names: string[]): string {
  if (names.length === 0) return '';
  if (names.length === 1) return `Needed for ${names[0]}`;
  if (names.length === 2) return `Needed for ${names[0]} and ${names[1]}`;
  return `Needed for ${names[0]}, ${names[1]} and ${names.length - 2} more`;
}

export function gapsHeading(n: number): string {
  return n === 0 ? 'Nothing missing' : `What's missing (${n})`;
}

// ---------------------------------------------------------------------------
// Period picker
// ---------------------------------------------------------------------------

export type PeriodChoice = 'thisQuarter' | 'lastQuarter' | 'grantToDate' | 'custom';

export interface PeriodForm {
  choice: PeriodChoice;
  grantStart: string; // YYYY-MM-DD
  from: string;
  to: string;
}

function quarterOf(d: Date): { year: number; quarter: 1 | 2 | 3 | 4 } {
  return { year: d.getUTCFullYear(), quarter: (Math.floor(d.getUTCMonth() / 3) + 1) as 1 | 2 | 3 | 4 };
}
function previousQuarter(q: { year: number; quarter: 1 | 2 | 3 | 4 }): { year: number; quarter: 1 | 2 | 3 | 4 } {
  return q.quarter === 1 ? { year: q.year - 1, quarter: 4 } : { year: q.year, quarter: (q.quarter - 1) as 1 | 2 | 3 };
}

export function periodOptions(today: Date): Array<{ label: string; value: PeriodChoice }> {
  const q = quarterOf(today);
  const p = previousQuarter(q);
  return [
    { label: `This quarter (Q${q.quarter} ${q.year})`, value: 'thisQuarter' },
    { label: `Last quarter (Q${p.quarter} ${p.year})`, value: 'lastQuarter' },
    { label: 'Grant to date', value: 'grantToDate' },
    { label: 'Custom dates', value: 'custom' },
  ];
}

export const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Returns the spec, or a plain-words problem the form can show. */
export function periodSpecFor(form: PeriodForm, today: Date): { spec: PeriodSpec } | { problem: string } {
  const q = quarterOf(today);
  switch (form.choice) {
    case 'thisQuarter':
      return { spec: { kind: 'quarter', ...q } };
    case 'lastQuarter':
      return { spec: { kind: 'quarter', ...previousQuarter(q) } };
    case 'grantToDate':
      if (!ISO_DATE.test(form.grantStart)) return { problem: 'Pick the date the grant started.' };
      return { spec: { kind: 'grantToDate', start: form.grantStart } };
    case 'custom':
      if (!ISO_DATE.test(form.from) || !ISO_DATE.test(form.to)) return { problem: 'Pick both a start and an end date.' };
      if (form.from > form.to) return { problem: 'The end date is before the start date.' };
      return { spec: { kind: 'fixed', from: form.from, to: form.to } };
  }
}

export function setupProblem(funderCount: number, programmeName: string): string | null {
  if (funderCount === 0) return 'Pick at least one funder profile.';
  if (!programmeName.trim()) return 'Give the program a name.';
  return null;
}

// ---------------------------------------------------------------------------
// Report CI
// ---------------------------------------------------------------------------

export function ciRowsByStatus(rows: CiRow[], status: CiRow['status']): CiRow[] {
  return rows.filter((r) => r.status === status);
}

/** The pass line. "All 1 numbers" is never shown. */
export function ciPassHeadline(checked: number): string {
  if (checked <= 0) return 'No numbers to check yet';
  if (checked === 1) return '✓ The 1 number matches Jira';
  return `✓ All ${checked} numbers match Jira`;
}

export function ciFailTitle(mismatches: number): string {
  return mismatches === 1
    ? "1 number on this page isn't backed by Jira"
    : `${mismatches} numbers on this page aren't backed by Jira`;
}

export function ciUnknownTitle(unlinked: number): string {
  return unlinked === 1
    ? '1 number lost its Jira link when edited'
    : `${unlinked} numbers lost their Jira link when edited`;
}

export function ciUnknownBody(unlinked: number): string {
  return unlinked === 1
    ? "Cairn can't tell where it came from, so it can't vouch for it. Re-build the report, or paste the number back in from the Jira-linked figure."
    : "Cairn can't tell where they came from, so it can't vouch for them. Re-build the report, or paste the numbers back in from the Jira-linked figures.";
}

export function ciAbsentNote(n: number): string {
  return n === 1 ? '1 measure from Jira is no longer on this page.' : `${n} measures from Jira are no longer on this page.`;
}

/** Said once, under the written-answers section: only digits followed by a known unit are compared. */
export const CI_WORDS_NOTE = "Numbers written as words aren't checked.";
export const CI_WRITTEN_TITLE = 'Written answers';

export function ciNarrativeOkLine(checked: number): string {
  return checked === 1 ? '1 figure in the written answers matches Jira.' : `${checked} figures in the written answers match Jira.`;
}

/** One line per flag: the heading it is under and what Jira backs instead. */
export function ciNarrativeFlagLines(n: Pick<CiNarrative, 'flags'> | undefined): string[] {
  return (n?.flags ?? []).map(narrativeFlagSentence);
}

/** What to do about a failing page, depending on whether the table, the written answers, or both are off. */
export function ciFailBody(tableIssues: boolean, writtenIssues: boolean): string {
  if (tableIssues && writtenIssues) {
    return 'Fix the figures below and in the written answers, or rebuild the report from the program epic. Each table figure links to the Jira work it should come from.';
  }
  if (writtenIssues) {
    return 'A figure in the written answers does not match the work in Jira. Edit the text, or rebuild the report from the program epic.';
  }
  return 'Fix the figures below, or rebuild the report from the program epic. Each one links to the Jira work it should come from.';
}

export type CiView = {
  kind: 'pass' | 'fail' | 'unknown';
  headline: string;
  matched: number;
  mismatched: number;
  unlinked: number;
  absent: number;
};
/** One place that decides what the byline popup says. Fail beats unknown beats pass. */
export function ciView(res: Pick<CiResult, 'status' | 'checked' | 'mismatches' | 'rows'>): CiView {
  const unlinked = ciRowsByStatus(res.rows, 'unlinked').length;
  const absent = ciRowsByStatus(res.rows, 'missingOnPage').length;
  const matched = ciRowsByStatus(res.rows, 'match').length;
  const mismatched = res.mismatches;
  if (res.status === 'fail') return { kind: 'fail', headline: ciFailTitle(mismatched), matched, mismatched, unlinked, absent };
  if (res.status === 'unknown') return { kind: 'unknown', headline: ciUnknownTitle(unlinked), matched, mismatched, unlinked, absent };
  return { kind: 'pass', headline: ciPassHeadline(res.checked), matched, mismatched, unlinked, absent };
}

/** Short "the page says" text; a missing/empty cell reads as a dash, not "null". */
export function pageSays(row: Pick<CiRow, 'pageText' | 'pageValue'>): string {
  if (row.pageText && row.pageText.trim()) return row.pageText.trim();
  return formatValue(row.pageValue);
}

export function jiraSays(row: Pick<CiRow, 'ledgerValue'>): string {
  return row.ledgerValue === null ? 'No value yet' : formatValue(row.ledgerValue);
}

/** Error codes the backend uses (or may use) for a page that Cairn didn't build. */
export function isNotCairnPage(code: string | undefined): boolean {
  return !!code && /NOT_?(A_)?CAIRN|NO_?(CAIRN_)?REPORT|UNKNOWN_PAGE|NOT_TRACKED/i.test(code);
}

export const NOT_CAIRN_TEXT = "This page wasn't built by Cairn, so there's nothing to check against Jira.";

// ---------------------------------------------------------------------------
// Sample loader and the Cairn home page
// ---------------------------------------------------------------------------

export type JobStatusName = 'queued' | 'running' | 'done' | 'failed';
/** Mirror of the resolver's job view (src/core/sampleJob.ts JobView). */
export interface JobInfo {
  id: string;
  status: JobStatusName;
  created: number;
  total: number;
  epicKey: string | null;
  projectKey: string;
  projectName: string;
  usedFallback: boolean;
  warnings: string[];
  error?: { code: string; message: string; hint?: string };
  step: string;
  mode: 'queue' | 'inline';
}

export interface HomeFunderInfo {
  id: string;
  shortName: string;
  pct: number;
  requiredOk: number;
  requiredTotal: number;
  reportUrl: string | null;
}
export interface HomeGrantInfo {
  epicKey: string;
  programmeName: string;
  sample: boolean;
  funders: HomeFunderInfo[] | null;
  problem?: string;
}
export interface HomeState {
  sampleJob: JobInfo | null;
  grants: HomeGrantInfo[];
  spaces: SpaceOption[];
  lastSpaceId: string | null;
  canCreateProject: boolean;
  projects: Array<{ key: string; name: string }>;
  warnings: string[];
}

/** How often the page asks how the loader is getting on. */
export const JOB_POLL_MS = 1500;
/** Polls that fail in a row before the page stops pretending it is still working. */
export const JOB_POLL_FAILURES = 4;

export const jobIsActive = (j: Pick<JobInfo, 'status'>): boolean => j.status === 'queued' || j.status === 'running';

/** "Created 23 of 57 work items…" */
export function jobProgressText(j: Pick<JobInfo, 'created' | 'total'>): string {
  const total = Math.max(0, j.total);
  const created = Math.max(0, Math.min(j.created, total || j.created));
  return `Created ${created} of ${total} work items…`;
}

/** 0..1 for ProgressBar; an empty job reads as just started, never NaN. */
export function jobProgressValue(j: Pick<JobInfo, 'created' | 'total'>): number {
  if (j.total <= 0) return 0;
  return Math.max(0, Math.min(1, j.created / j.total));
}

/** The line under the progress bar: the loader's own step, with a calm fallback. */
export function jobStepText(j: Pick<JobInfo, 'status' | 'step' | 'mode'>): string {
  if (j.status === 'queued' && j.mode === 'queue') return 'Waiting for Jira to pick this up. It usually takes a few seconds.';
  return j.step && j.step.trim() ? `${j.step.trim()}.` : 'Working on it.';
}

/** What to tell people about leaving the page. */
export function jobLeaveNote(j: Pick<JobInfo, 'mode'>): string {
  return j.mode === 'inline'
    ? 'Keep this page open until it finishes.'
    : 'You can leave this page. It carries on in the background.';
}

/** The browser drives the job (as the user) when it was handed over with "Continue here". */
export const jobNeedsDriving = (j: Pick<JobInfo, 'status' | 'mode'>): boolean => j.mode === 'inline' && (j.status === 'queued' || j.status === 'running');

/** A failure only the user's own permissions can get past: Cairn's background account was refused. */
export const canContinueHere = (j: Pick<JobInfo, 'status' | 'mode' | 'error'>): boolean =>
  j.status === 'failed' && j.mode === 'queue' && j.error?.code === 'forbidden';

export function jobErrorFor(j: Pick<JobInfo, 'error'>): ApiError {
  return {
    code: (j.error?.code ?? 'ERROR').toUpperCase(),
    message: j.error?.message ?? 'The sample program stopped before it finished.',
    hint: j.error?.hint ?? 'Press Try again: Cairn picks up where it left off.',
  };
}

export function sampleDoneText(j: Pick<JobInfo, 'projectName' | 'projectKey' | 'usedFallback'>): string {
  return j.usedFallback
    ? `Reading Buddies is one epic in ${j.projectKey}, labeled as sample data, with its funders already set up.`
    : `Reading Buddies is in ${j.projectName} (${j.projectKey}), with its funders already set up. Delete the project whenever you like.`;
}

/** "3 of 4 ready" across a program's funders, or why there's nothing to show. */
export function grantSummary(g: Pick<HomeGrantInfo, 'funders' | 'problem'>): string {
  if (g.problem) return g.problem;
  if (!g.funders) return 'Open the epic to see how ready each report is.';
  if (g.funders.length === 0) return 'No funders chosen yet.';
  const ready = g.funders.filter((f) => f.requiredOk >= f.requiredTotal).length;
  return `${ready} of ${countOf(g.funders.length, 'report', 'reports')} ready`;
}

export const HOME_INTRO = [
  'Cairn turns the work your team already tracks in Jira into funder reports in Confluence.',
  'Every number links back to the Jira items behind it, and Cairn tells you what is missing before the funder does.',
];

const TEMPLATE_LIKE = /\b(onboarding|template|sandbox|playground|getting started)\b/i;

/**
 * Which space Cairn should offer first when nothing was remembered: the space whose name or key shares a word with
 * the program or project (best overlap wins), otherwise the first space that does not look like a template space.
 */
export function preferredSpaceId(
  spaces: Array<{ id: string; key: string; name: string }>,
  hints: string[],
): string | null {
  if (spaces.length === 0) return null;
  const words = new Set(
    hints
      .join(' ')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 4),
  );
  let best: { id: string; score: number } | null = null;
  for (const s of spaces) {
    const tokens = `${s.name} ${s.key}`.toLowerCase().split(/[^a-z0-9]+/);
    const score = tokens.filter((t) => words.has(t)).length;
    if (score > 0 && (!best || score > best.score)) best = { id: s.id, score };
  }
  if (best) return best.id;
  return (spaces.find((s) => !TEMPLATE_LIKE.test(s.name)) ?? spaces[0])!.id;
}

/** The three steps shown on the home page until the first program exists. Plain words, no product jargon. */
export const FIRST_RUN_STEPS: ReadonlyArray<{ title: string; body: string }> = [
  { title: 'Pick a program', body: 'Open any epic in Jira and use the Cairn card to choose which funders get a report.' },
  { title: 'Build the report', body: 'Cairn writes it in Confluence. Every number links to the Jira work behind it, and a red line means Jira has nothing for it yet.' },
  { title: 'Fill the gap, then check', body: 'One click files a Jira task for the person who knows. Report CI on the page flags any number that no longer matches Jira.' },
];
