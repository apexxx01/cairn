/**
 * Cairn core contracts. FROZEN after 9 Dec 2026: changes go through the integration owner.
 *
 * Everything in src/core is pure TypeScript: no Forge imports, no network, no clock
 * (time is always passed in). Adapters normalise Jira/Confluence data into these shapes.
 */

// ---------------------------------------------------------------------------
// Time
// ---------------------------------------------------------------------------

/** ISO calendar date, "YYYY-MM-DD", interpreted in the site's timezone. */
export type IsoDate = string;
/** ISO 8601 instant with offset, as Jira returns it, e.g. "2026-12-09T13:08:00.000+0530". */
export type IsoDateTime = string;

export type PeriodSpec =
  | { kind: 'fixed'; from: IsoDate; to: IsoDate } // inclusive from, inclusive to (as a human reads it)
  | { kind: 'quarter'; year: number; quarter: 1 | 2 | 3 | 4; fiscalStartMonth?: number } // 1-12, default 1
  | { kind: 'month'; year: number; month: number } // 1-12
  | { kind: 'grantToDate'; start: IsoDate }; // start .. today

/** Resolved, half-open window [from, toExclusive) in site-local calendar dates. */
export interface Period {
  from: IsoDate;
  toExclusive: IsoDate;
  label: string; // "Q3 2026 (Jul 1 – Sep 30)"
}

// ---------------------------------------------------------------------------
// Jira data (normalised)
// ---------------------------------------------------------------------------

export type StatusCategory = 'new' | 'indeterminate' | 'done';

export interface IssueLite {
  id: string;
  key: string;
  summary: string;
  type: string; // issue type name, e.g. "Task", "Session", "Assessment"
  status: string;
  statusCategory: StatusCategory;
  created: IsoDateTime;
  resolved: IsoDateTime | null;
  labels: string[];
  assigneeAccountId: string | null;
  assigneeName: string | null;
  parentKey: string | null;
  /** Numeric/text custom field values keyed by field id ("customfield_10042") or name alias. */
  fields: Record<string, number | string | string[] | null>;
}

/** Which issues a metric looks at. All present conditions are ANDed. */
export interface IssueFilter {
  types?: string[]; // match issue type names, case-insensitive
  statusCategories?: StatusCategory[];
  labelsAny?: string[];
  labelsAll?: string[];
}

/** Which timestamp places an issue inside the reporting period. */
export type WindowOn = 'created' | 'resolved' | 'none';

export type MetricSource =
  | { kind: 'count'; filter: IssueFilter; windowOn: WindowOn }
  | { kind: 'field'; field: string; agg: 'sum' | 'avg' | 'max'; filter: IssueFilter; windowOn: WindowOn }
  | { kind: 'distinctAssignees'; filter: IssueFilter; windowOn: WindowOn }
  | { kind: 'manual' };

export interface MetricDef {
  id: string; // snake_case, stable: "children_enrolled"
  label: string; // "Children enrolled"
  unit?: string; // "children", "sessions", "%"
  description?: string;
  source: MetricSource;
}

export interface ManualValue {
  value: number;
  ownerAccountId: string | null;
  evidenceUrl: string | null;
  note: string | null;
  updatedAt: IsoDateTime;
  /** Display name of whoever typed it in, so the evidence line reads like a person, not an account id. */
  enteredBy?: string | null;
}

// ---------------------------------------------------------------------------
// Funder profiles ("evidence maps", never called templates in the UI)
// ---------------------------------------------------------------------------

export interface ProfileMetricItem {
  kind: 'metric';
  metricId: string;
  label?: string; // funder's own wording overrides MetricDef.label
  required: boolean;
}

export interface ProfileNarrativeItem {
  kind: 'narrative';
  id: string;
  heading: string;
  prompt: string; // what the funder asks, verbatim style
  required: boolean;
}

export interface ProfileSection {
  title: string;
  items: Array<ProfileMetricItem | ProfileNarrativeItem>;
}

export interface FunderProfile {
  id: string; // "community_foundation"
  name: string; // "Community Foundation: quarterly progress"
  shortName: string; // "Community Foundation"
  cadence: 'monthly' | 'quarterly' | 'annual';
  sections: ProfileSection[];
}

// ---------------------------------------------------------------------------
// A grant = one program epic + its funders + how its metrics are measured
// ---------------------------------------------------------------------------

export interface GrantConfig {
  epicKey: string;
  programmeName: string;
  funderIds: string[];
  period: PeriodSpec;
  /** How this organisation measures each metric id. Missing entry => metric is "unmapped". */
  metrics: Record<string, MetricDef>;
  manual: Record<string, ManualValue>;
  /** Who fills a metric when it is missing (Jira accountId). */
  owners: Record<string, string>;
  /** Open gap tasks: metricId -> Jira issue key. */
  gapTasks: Record<string, string>;
  updatedAt: IsoDateTime;
}

// ---------------------------------------------------------------------------
// Engine output
// ---------------------------------------------------------------------------

export type MetricStatus = 'ok' | 'missing';
export type MissingReason = 'unmapped' | 'noData' | 'noValue';

/** One Jira work item behind a figure, as captured at build time (additive; older results may not carry it). */
export interface EvidenceIssue {
  key: string;
  summary: string;
  /** For field aggregates (sum / average / maximum): the number this issue contributed. */
  value?: number;
}

export interface Evidence {
  /** JQL that reproduces this number in Jira's own search (null for manual values). */
  jql: string | null;
  /** Link a human clicks: Jira issue navigator for the JQL, or the manual evidence URL. */
  url: string | null;
  /** Issues behind the number (capped at EVIDENCE_KEY_CAP; see truncated). */
  issueKeys: string[];
  truncated: boolean;
  note: string | null; // e.g. "Sum of Reading level gain over 31 Assessment issues"
  /** First EVIDENCE_ISSUE_CAP matching issues (key order) with their summaries, for the report's evidence appendix. */
  issues?: EvidenceIssue[];
  /** How many issues matched in all, so the appendix can say "and N more". */
  totalIssues?: number;
}

export interface MetricResult {
  metricId: string;
  label: string;
  unit: string | null;
  value: number | null;
  status: MetricStatus;
  reason: MissingReason | null;
  evidence: Evidence;
  ownerAccountId: string | null;
  gapTaskKey: string | null;
}

export const EVIDENCE_KEY_CAP = 200;
/** How many issues (with summaries) a measure carries into the report's evidence appendix. */
export const EVIDENCE_ISSUE_CAP = 10;

export interface EvalContext {
  epicKey: string;
  /** Every issue in the epic tree (children and grandchildren), already normalised. */
  issues: IssueLite[];
  period: Period;
  siteBaseUrl: string; // "https://example.atlassian.net"
  /** How children are linked to the epic on this project, used when writing evidence JQL. */
  parentJql: 'parent' | 'epicLink';
  timezone: string; // IANA, e.g. "Asia/Kolkata"
}

/** Issues in the epic tree that no mapped metric counted: shown, never hidden. */
export interface Unclassified {
  issueKeys: string[];
  truncated: boolean;
  count: number;
}

// ---------------------------------------------------------------------------
// Report model (renderer input; also what Report CI checks against)
// ---------------------------------------------------------------------------

export interface ReportRow {
  item: ProfileMetricItem;
  result: MetricResult;
}

export interface ReportNarrative {
  item: ProfileNarrativeItem;
  text: string | null; // null until drafted
}

export interface ReportSection {
  title: string;
  rows: ReportRow[];
  narratives: ReportNarrative[];
}

export interface Readiness {
  pct: number; // 0..100, required items that are ok / required items
  requiredTotal: number;
  requiredOk: number;
  missing: MetricResult[]; // required + missing, in profile order
}

export interface ReportModel {
  schemaVersion: 1;
  title: string; // "Reading Buddies: Community Foundation report, Q3 2026"
  programmeName: string;
  epicKey: string;
  funder: { id: string; name: string; shortName: string };
  period: Period;
  generatedAt: IsoDateTime;
  sections: ReportSection[];
  readiness: Readiness;
  unclassified: Unclassified;
  /** Stable hash of (metricId, value) pairs: equal hash => numbers unchanged. */
  fingerprint: string;
  /** True when the epic is Cairn's sample data; the page then says so. */
  isSample?: boolean;
}

// ---------------------------------------------------------------------------
// Report CI
// ---------------------------------------------------------------------------

export type CiRowStatus = 'match' | 'mismatch' | 'unlinked' | 'missingOnPage';

export interface CiRow {
  metricId: string;
  label: string;
  ledgerValue: number | null;
  pageValue: number | null;
  pageText: string | null;
  status: CiRowStatus;
  evidence: Evidence;
}

/** One figure typed in a written answer that Jira does not back. */
export interface CiNarrativeFlag {
  heading: string; // the narrative heading it was written under
  said: string; // number and unit as typed, e.g. "230 children"
  number: number;
  unit: string; // the ledger's unit, e.g. "children"
  backed: Array<{ label: string; value: number }>; // what Jira does back for that unit
}

export interface CiNarrative {
  checked: number; // figures with a recognized unit that were compared with Jira
  flags: CiNarrativeFlag[];
}

export interface CiResult {
  status: 'pass' | 'fail' | 'unknown';
  checked: number;
  mismatches: number;
  rows: CiRow[];
  checkedAt: IsoDateTime;
  summary: string; // "1 number on this page is not in Jira: Children enrolled says 250, Jira says 214"
  /** Only present when the page has written answers. Flags count toward `mismatches` and make the status 'fail'. */
  narrative?: CiNarrative;
}

/** Marker embedded in every number's link on a Cairn page so CI can find it after edits. */
export const CAIRN_METRIC_PARAM = 'cairnMetric';

// ---------------------------------------------------------------------------
// Pure module signatures (implemented in src/core/*)
// ---------------------------------------------------------------------------

export interface PeriodModule {
  resolvePeriod(spec: PeriodSpec, today: IsoDate): Period;
  /** Site-local calendar date of an instant. */
  localDate(instant: IsoDateTime, timezone: string): IsoDate;
  inPeriod(instant: IsoDateTime | null, period: Period, timezone: string): boolean;
}

export interface EngineModule {
  matchesFilter(issue: IssueLite, filter: IssueFilter): boolean;
  /** JQL equivalent of (epic tree AND filter AND window). Must select exactly the issues evaluate() counts. */
  jqlFor(source: Exclude<MetricSource, { kind: 'manual' }>, ctx: Pick<EvalContext, 'epicKey' | 'period' | 'parentJql'>): string;
  evaluate(def: MetricDef | undefined, metricId: string, ctx: EvalContext, manual?: ManualValue): MetricResult;
  unclassified(defs: MetricDef[], ctx: EvalContext): Unclassified;
}

export interface RenderModule {
  buildModel(input: {
    grant: GrantConfig;
    profile: FunderProfile;
    results: Record<string, MetricResult>;
    narratives: Record<string, string>;
    unclassified: Unclassified;
    period: Period;
    generatedAt: IsoDateTime;
  }): ReportModel;
  /** Confluence ADF document (object, not string). */
  toAdf(model: ReportModel, opts: { siteBaseUrl: string }): unknown;
}

export interface CiModule {
  /** Compare a (possibly hand-edited) Cairn page against the live ledger. */
  check(input: { pageAdf: unknown; ledger: ReportModel; checkedAt: IsoDateTime }): CiResult;
}
