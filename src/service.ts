/**
 * Cairn's verbs. Plain JSON in, plain JSON out; no Forge imports here (adapters hold those), so the
 * whole thing is unit tested with the adapters mocked.
 */
import type {
  CiResult,
  EvalContext,
  FunderProfile,
  GrantConfig,
  MetricDef,
  MetricResult,
  ManualValue,
  MetricSource,
  MissingReason,
  PeriodSpec,
  Period,
  ReportModel,
  ReportRow,
} from './core/contracts';
import { check } from './core/ci';
import { evaluate, selectIssues, unclassified as unclassifiedOf } from './core/engine';
import {
  describeMeasureSource,
  parseTypedNumber,
  sameSource,
  scanEpic,
  suggestMappings,
  validateSource,
  type EpicScan,
  type Suggestion,
  type ValidateOptions,
} from './core/measures';
import { localDate, resolvePeriod } from './core/period';
import { compareKeys, summarize, type ProofRow, type ProofSummary } from './core/proof';
import { METRIC_LIBRARY, PARTICIPANTS_FIELD, PROFILES, UNIVERSAL_METRIC_IDS, defaultGrantConfig, getProfile, profileMetricIds } from './core/profiles';
import { MAX_CUSTOM_FUNDERS, capacityProblem, isCustomFunderId, newCustomFunderId, validateCustomFunder } from './core/customFunders';
import { extractNarratives } from './core/narrative';
import { httpUrlOrNull, toAdf, type AdfNode } from './core/render/adf';
import { buildModel, rowLabel } from './core/render/model';
import { SAMPLE_EPIC_LABEL, SAMPLE_GAP_FILL, SAMPLE_PROGRAMME, SAMPLE_PROGRAMME_NAME, SAMPLE_VOLUNTEER_TUTORS, samplePeriod, type SampleTask } from './core/sample';
import { evidenceLink } from './core/jiraLink';
import { toJobView, isActive as isJobActive, type JobView } from './core/sampleJob';
import { getPageAdf, listSpaces as listSpacesAdapter, upsertPage } from './adapters/confluence';
import { CairnError, assertIssueKey, assertProjectKey } from './adapters/errors';
import {
  canAdminister,
  createEpic,
  createTask,
  currentUser,
  ensureParticipantsField,
  fetchEpicTree,
  findEpicByLabel,
  findFieldId,
  getEpic,
  getIssueBrief,
  listCreatableProjects,
  listNumberFields,
  runJqlKeys,
  siteBaseUrl,
  transitionToCategory,
  userDisplayName,
} from './adapters/jira';
import {
  getCurrentSampleJobId,
  getCustomFunders,
  getFunderSnapshot,
  getGrant,
  getGrantsIndex,
  getJob,
  getPageBinding,
  getReportLink,
  getSettings,
  saveCustomFunders,
  saveFunderSnapshot,
  saveGrant,
  saveReportLink,
  savePageBinding,
  removeFromGrantsIndex,
  saveSettings,
  upsertGrantIndex,
  type GrantIndexEntry,
  type PageBinding,
  type ReportLink,
} from './adapters/store';

export const GAP_LABEL = 'cairn-gap';
/** Forge resolver calls die at 25 s; stop creating sample issues before that. */
export const SAMPLE_BUDGET_MS = 18_000;
const SAMPLE_CONCURRENCY = 4;

export const REASON_TEXT: Record<MissingReason, string> = {
  noData: 'no data in Jira yet',
  unmapped: 'no measure defined yet',
  noValue: 'waiting for a value',
};

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const nowIso = (): string => new Date().toISOString();

function safeTimezone(tz: string | undefined): string {
  if (!tz) return 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return tz;
  } catch {
    return 'UTC';
  }
}

async function settled<T>(p: Promise<T>, fallback: T, onError: (e: unknown) => void): Promise<T> {
  try {
    return await p;
  } catch (e) {
    onError(e);
    return fallback;
  }
}

/** Run fn over items with at most `limit` in flight. Stops starting new items once `shouldStop()`. */
export async function pool<T>(items: T[], limit: number, fn: (item: T, index: number) => Promise<void>, shouldStop: () => boolean = () => false): Promise<void> {
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length && !shouldStop()) {
      const i = next++;
      await fn(items[i] as T, i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

function issueUrl(site: string, key: string): string {
  return `${site}/browse/${key}`;
}

function requireGrant(grant: GrantConfig | null, epicKey: string): GrantConfig {
  if (!grant) {
    throw new CairnError('no_grant', 404, `No Cairn setup for ${epicKey}`, 'Choose your funders in the Cairn panel on this epic first.');
  }
  return grant;
}

/** Every funder a grant uses, by id: the built-in ones, and the ones the user added (read from the epic's copy). */
type Profiles = ReadonlyMap<string, FunderProfile>;

async function loadProfiles(epicKey: string, funderIds: readonly string[]): Promise<Profiles> {
  const out = new Map<string, FunderProfile>();
  await Promise.all(
    funderIds.map(async (id) => {
      const builtIn = getProfile(id);
      if (builtIn) return void out.set(id, builtIn);
      if (!isCustomFunderId(id)) return;
      try {
        const p = await getFunderSnapshot(epicKey, id);
        if (p) out.set(id, p);
      } catch (e) {
        console.warn('cairn: could not read a custom funder', epicKey, id, e instanceof Error ? e.message : String(e));
      }
    }),
  );
  return out;
}

function requireFunder(grant: GrantConfig, funderId: string, profiles: Profiles) {
  const profile = profiles.get(funderId);
  if (!profile || !grant.funderIds.includes(funderId)) {
    const lost = isCustomFunderId(funderId) && grant.funderIds.includes(funderId);
    throw new CairnError(
      'unknown_funder',
      404,
      `Funder ${funderId} is not set up for ${grant.epicKey}`,
      lost
        ? "Cairn can't read this funder's details any more. Open the Cairn panel on the epic, choose the funder again and save."
        : `That funder isn't set up for this epic. Set up: ${grant.funderIds.map((id) => profiles.get(id)?.shortName ?? id).join(', ') || 'none yet'}.`,
    );
  }
  return profile;
}

// ---------------------------------------------------------------------------
// Instructions: what to log so a line turns green
// ---------------------------------------------------------------------------

function joinWords(xs: string[], word: 'and' | 'or'): string {
  if (xs.length <= 1) return xs.join('');
  return `${xs.slice(0, -1).join(', ')} ${word} ${xs[xs.length - 1]}`;
}

const CATEGORY_WORDS = { new: 'To Do', indeterminate: 'In Progress', done: 'Done' } as const;

/** "Create a Task under READ-1 labeled assessment and improved, and move it to Done." */
export function describeLogAction(def: MetricDef | undefined, epicKey: string, periodLabel: string, fallbackLabel = 'this measure'): string {
  if (!def) {
    return `Cairn doesn't know how to measure ${fallbackLabel} for ${epicKey} yet. Add it to this epic's measures, then it can be filled from Jira.`;
  }
  const src = def.source;
  if (src.kind === 'manual') {
    return `Enter a value for ${def.label}: it is a measure someone types in, not one Jira can count.`;
  }
  const f = src.filter;
  const type = f.types && f.types.length > 0 ? (f.types[0] as string) : 'Task';
  const all = f.labelsAll ?? [];
  const any = f.labelsAny ?? [];
  let labels = '';
  if (all.length > 0) labels = `labeled ${joinWords(all, 'and')}`;
  if (any.length > 0) labels += `${labels ? ' and one of ' : 'labeled '}${joinWords(any, 'or')}`;
  let text = `Create a ${type} under ${epicKey}${labels ? ` ${labels}` : ''}`;

  const cats = f.statusCategories ?? [];
  if (cats.length === 1) {
    text += `, and move it to ${CATEGORY_WORDS[cats[0] as keyof typeof CATEGORY_WORDS]}`;
  } else if (cats.length > 1) {
    text += `, and leave it open (${joinWords(cats.map((c) => CATEGORY_WORDS[c]), 'or')})`;
  }
  text += '.';

  if (src.kind === 'field') {
    text += ` Fill in its ${src.field} field with the number involved.`;
  } else if (src.kind === 'distinctAssignees') {
    text += ' Assign it to the person who did the work; Cairn counts the different people.';
  }
  if (src.windowOn !== 'none') {
    text += ` Cairn counts it by the date it is ${src.windowOn === 'resolved' ? 'resolved' : 'created'}, which needs to fall in ${periodLabel}.`;
  }
  return text;
}

// ---------------------------------------------------------------------------
// Ledger
// ---------------------------------------------------------------------------

interface Prep {
  grant: GrantConfig;
  site: string;
  timezone: string;
  today: string;
  now: string;
  period: Period;
  ctx: EvalContext;
  participantsFieldId: string | null;
  profiles: Profiles;
}

const FIELD_RECHECK_MS = 5 * 60 * 1000;

/**
 * The id of the site's "Participants" number field. Remembered, but only trusted for a few minutes: an admin can
 * trash or rename the field at any time, and a stale id would make every enrolment count quietly read as "no data".
 */
async function participantsFieldId(): Promise<string | null> {
  const settings = await getSettings();
  const fresh = typeof settings.participantsFieldCheckedAt === 'number' && Date.now() - settings.participantsFieldCheckedAt < FIELD_RECHECK_MS;
  if (settings.participantsFieldId && fresh) return settings.participantsFieldId;
  try {
    const id = await findFieldId(PARTICIPANTS_FIELD);
    if (id !== (settings.participantsFieldId ?? null) || !fresh) {
      await saveSettings({ participantsFieldId: id, participantsFieldCheckedAt: Date.now() });
    }
    return id;
  } catch {
    // Jira couldn't answer: keep using what we knew rather than blank the numbers.
    return settings.participantsFieldId ?? null;
  }
}

const NO_PARTICIPANTS_WARNING = `This site has no number field called "${PARTICIPANTS_FIELD}", so "Children enrolled" shows as missing. Add a number field with that name (Jira admin: Settings > Work items > Custom fields) and put it on your work item screens.`;

function grantUsesParticipants(grant: GrantConfig): boolean {
  return Object.values(grant.metrics).some((m) => m.source.kind === 'field' && m.source.field === PARTICIPANTS_FIELD);
}

export async function siteClock(): Promise<{ site: string; timezone: string; today: string; now: string; accountId: string }> {
  const [site, me] = await Promise.all([siteBaseUrl(), currentUser()]);
  const timezone = safeTimezone(me.timeZone);
  const now = nowIso();
  return { site, timezone, today: localDate(now, timezone), now, accountId: me.accountId };
}

function resolveGrantPeriod(spec: PeriodSpec, today: string): Period {
  try {
    return resolvePeriod(spec, today);
  } catch (e) {
    if (e instanceof RangeError) {
      throw new CairnError('invalid_period', 400, e.message, 'The reporting period is not valid. Pick the dates again in the Cairn panel.');
    }
    throw e;
  }
}

/** Number fields other than Participants that a saved measure sums. */
function extraFieldNames(grant: GrantConfig): string[] {
  const names = new Set<string>();
  for (const m of Object.values(grant.metrics)) {
    if (m.source.kind === 'field' && m.source.field !== PARTICIPANTS_FIELD) names.add(m.source.field);
  }
  return [...names];
}

/**
 * `allNumberFields` is for the Measures editor: fetch every number field on the site with the epic's issues, so the
 * scan can list them and a preview can use any of them. Otherwise only fields a saved measure sums are fetched.
 */
async function prepare(epicKey: string, grant: GrantConfig, opts: { allNumberFields?: boolean; profiles?: Profiles } = {}): Promise<Prep> {
  const [clock, fieldId, profiles] = await Promise.all([siteClock(), participantsFieldId(), opts.profiles ?? loadProfiles(epicKey, grant.funderIds)]);
  const aliases: Record<string, string> = fieldId ? { [fieldId]: PARTICIPANTS_FIELD } : {};
  const ids: string[] = fieldId ? [fieldId] : [];
  const wanted = extraFieldNames(grant);
  if (opts.allNumberFields || wanted.length > 0) {
    try {
      for (const f of await listNumberFields()) {
        if (f.name === PARTICIPANTS_FIELD || ids.includes(f.id)) continue;
        if (opts.allNumberFields || wanted.some((w) => w.toLowerCase() === f.name.toLowerCase())) {
          ids.push(f.id);
          aliases[f.id] = f.name;
        }
      }
    } catch {
      // Jira couldn't list fields just now: those measures read as "no data" rather than failing the whole card.
    }
  }
  const issues = await fetchEpicTree(epicKey, ids, aliases);
  const period = resolveGrantPeriod(grant.period, clock.today);
  const ctx: EvalContext = { epicKey, issues, period, siteBaseUrl: clock.site, parentJql: 'parent', timezone: clock.timezone };
  return { grant, site: clock.site, timezone: clock.timezone, today: clock.today, now: clock.now, period, ctx, participantsFieldId: fieldId, profiles };
}

function ledgerFor(prep: Prep, funderId: string): ReportModel {
  const { grant, ctx } = prep;
  const profile = requireFunder(grant, funderId, prep.profiles);
  const ids = profileMetricIds(profile);
  const results: Record<string, MetricResult> = {};
  for (const id of ids) {
    const r = evaluate(grant.metrics[id], id, ctx, grant.manual[id]);
    results[id] = { ...r, ownerAccountId: r.ownerAccountId ?? grant.owners[id] ?? null, gapTaskKey: grant.gapTasks[id] ?? null };
  }
  // Unclassified is judged against THIS profile's measures only, so a catch-all universal metric on
  // another profile can't swallow every messy item.
  const defs = ids.map((id) => grant.metrics[id]).filter((d): d is MetricDef => !!d);
  return buildModel({
    grant,
    profile,
    results,
    narratives: {},
    unclassified: unclassifiedOf(defs, ctx),
    period: prep.period,
    generatedAt: prep.now,
  });
}

export async function computeLedger(epicKey: string, funderId: string): Promise<ReportModel> {
  const key = assertIssueKey(epicKey);
  const grant = requireGrant(await getGrant(key), key);
  const profiles = await loadProfiles(key, grant.funderIds);
  requireFunder(grant, funderId, profiles);
  return ledgerFor(await prepare(key, grant, { profiles }), funderId);
}

// ---------------------------------------------------------------------------
// Missing rows
// ---------------------------------------------------------------------------

export interface MissingRow {
  metricId: string;
  label: string;
  /** The measure's own name (not the funder's wording). */
  metricLabel: string;
  required: boolean;
  reason: MissingReason;
  reasonText: string;
  ownerAccountId: string | null;
  ownerName: string | null;
  gapTaskKey: string | null;
  gapTaskUrl: string | null;
  /** The Jira search this figure was (or would be) counted with, so the empty result can be seen in Jira. Null for a hand-entered measure. */
  searchUrl: string | null;
  suggestion: string;
}

/** The Jira search address for a figure, only when it really is a Jira search. */
function searchUrlOf(evidence: MetricResult['evidence']): string | null {
  const link = evidenceLink(evidence);
  return link && link.isJira ? link.href : null;
}

function missingRowsOf(model: ReportModel, grant: GrantConfig, site: string): MissingRow[] {
  const rows: ReportRow[] = model.sections.flatMap((s) => s.rows).filter((r) => r.result.status === 'missing');
  const seen = new Set<string>();
  const out: MissingRow[] = [];
  for (const row of rows) {
    const r = row.result;
    if (seen.has(r.metricId)) continue;
    seen.add(r.metricId);
    const reason: MissingReason = r.reason ?? 'noData';
    out.push({
      metricId: r.metricId,
      label: rowLabel(row),
      metricLabel: r.label,
      required: row.item.required,
      reason,
      reasonText: REASON_TEXT[reason],
      ownerAccountId: r.ownerAccountId,
      ownerName: null,
      gapTaskKey: r.gapTaskKey,
      gapTaskUrl: r.gapTaskKey ? issueUrl(site, r.gapTaskKey) : null,
      searchUrl: searchUrlOf(r.evidence),
      suggestion: describeLogAction(grant.metrics[r.metricId], grant.epicKey, model.period.label, rowLabel(row)),
    });
  }
  out.sort((a, b) => Number(b.required) - Number(a.required));
  return out;
}

async function nameOwners(rows: MissingRow[]): Promise<void> {
  const ids = [...new Set(rows.map((r) => r.ownerAccountId).filter((x): x is string => !!x))];
  const names = new Map<string, string | null>();
  await Promise.all(ids.map(async (id) => names.set(id, await userDisplayName(id))));
  for (const r of rows) r.ownerName = r.ownerAccountId ? (names.get(r.ownerAccountId) ?? null) : null;
}

// ---------------------------------------------------------------------------
// getState
// ---------------------------------------------------------------------------

export interface ReadinessState {
  pct: number;
  requiredOk: number;
  requiredTotal: number;
  unclassifiedCount: number;
  missing: Array<Pick<MissingRow, 'metricId' | 'label' | 'reason' | 'ownerAccountId' | 'ownerName' | 'gapTaskKey' | 'searchUrl'>>;
}

/** One funder as the picker lists it. Funders the user added carry `custom: true` and a short description. */
export interface ProfileOption {
  id: string;
  name: string;
  shortName: string;
  custom?: true;
  measureCount?: number;
  questionCount?: number;
}

const countOfKind = (p: FunderProfile, kind: 'metric' | 'narrative'): number =>
  p.sections.reduce((n, sec) => n + sec.items.filter((i) => i.kind === kind).length, 0);

/** Built-in funders first, then the site's added funders, then any added funder this epic still uses but the site list no longer has. */
function profileOptions(library: readonly FunderProfile[], inUse: Profiles | null): ProfileOption[] {
  const mine = new Map(library.map((p) => [p.id, p] as const));
  if (inUse) for (const p of inUse.values()) if (isCustomFunderId(p.id) && !mine.has(p.id)) mine.set(p.id, p);
  return [
    ...PROFILES.map((p): ProfileOption => ({ id: p.id, name: p.name, shortName: p.shortName })),
    ...[...mine.values()].map(
      (p): ProfileOption => ({ id: p.id, name: p.name, shortName: p.shortName, custom: true, measureCount: countOfKind(p, 'metric'), questionCount: countOfKind(p, 'narrative') }),
    ),
  ];
}

export async function getState(epicKey: string) {
  const key = assertIssueKey(epicKey);
  const warnings: string[] = [];
  const [epic, grant, settings, spaces, library] = await Promise.all([
    getEpic(key),
    getGrant(key),
    getSettings(),
    settled(listSpacesAdapter(), [], () => warnings.push("Couldn't list Confluence spaces. Check that Cairn can read Confluence.")),
    // The funder picker must still work if the list of added funders can't be read just now.
    getCustomFunders().catch((): FunderProfile[] => {
      warnings.push("Couldn't read the funders you added. The built-in funders still work.");
      return [];
    }),
  ]);

  const base = {
    epic: { key: epic.key, summary: epic.summary, projectKey: epic.projectKey },
    profiles: profileOptions(library, null),
    spaces: spaces.map((s) => ({ id: s.id, key: s.key, name: s.name })),
    isSample: epic.labels.includes(SAMPLE_EPIC_LABEL),
    lastSpaceId: settings.defaultSpaceId ?? null,
    warnings,
  };
  if (!grant) return { ...base, grant: null, reports: {} as Record<string, ReportLink>, readiness: {} as Record<string, ReadinessState> };

  const prep = await prepare(key, grant);
  base.profiles = profileOptions(library, prep.profiles);
  if (grantUsesParticipants(grant) && !prep.participantsFieldId) warnings.push(NO_PARTICIPANTS_WARNING);
  const reports: Record<string, ReportLink> = {};
  const readiness: Record<string, ReadinessState> = {};
  await Promise.all(
    grant.funderIds.map(async (fid) => {
      const link = await getReportLink(key, fid);
      if (link) reports[fid] = link;
    }),
  );
  const allMissing: MissingRow[] = [];
  for (const fid of grant.funderIds) {
    const model = ledgerFor(prep, fid);
    const requiredMissing = missingRowsOf(model, grant, prep.site).filter((m) => m.required);
    allMissing.push(...requiredMissing);
    readiness[fid] = {
      pct: model.readiness.pct,
      requiredOk: model.readiness.requiredOk,
      requiredTotal: model.readiness.requiredTotal,
      unclassifiedCount: model.unclassified.count,
      missing: requiredMissing,
    };
  }
  await nameOwners(allMissing);
  return {
    ...base,
    grant: {
      epicKey: grant.epicKey,
      programmeName: grant.programmeName,
      funderIds: grant.funderIds,
      period: grant.period,
      periodLabel: prep.period.label,
    },
    reports,
    readiness,
  };
}

// ---------------------------------------------------------------------------
// Add a funder: create, list, delete
// ---------------------------------------------------------------------------

export interface FunderSummary {
  id: string;
  name: string;
  measureCount: number;
  questionCount: number;
  /** The wording each measure carries on the report, in order. */
  measures: string[];
  questions: string[];
  /** Epics on this site that have this funder set up. */
  usedOn: string[];
}

function summaryOf(p: FunderProfile, index: readonly GrantIndexEntry[]): FunderSummary {
  const items = p.sections.flatMap((s) => s.items);
  return {
    id: p.id,
    name: p.name,
    measureCount: countOfKind(p, 'metric'),
    questionCount: countOfKind(p, 'narrative'),
    measures: items.flatMap((i) => (i.kind === 'metric' ? [i.label ?? METRIC_LIBRARY[i.metricId]?.label ?? i.metricId] : [])),
    questions: items.flatMap((i) => (i.kind === 'narrative' ? [i.prompt] : [])),
    usedOn: index.filter((e) => e.funderIds.includes(p.id)).map((e) => e.epicKey),
  };
}

async function indexOrEmpty(): Promise<GrantIndexEntry[]> {
  try {
    return await getGrantsIndex();
  } catch {
    return [];
  }
}

/** The funders this site added, plus what the "Add a funder" form needs: the measures a funder can ask for. */
export async function listFunders() {
  const [library, index] = await Promise.all([getCustomFunders(), indexOrEmpty()]);
  return {
    funders: library.map((p) => summaryOf(p, index)),
    max: MAX_CUSTOM_FUNDERS,
    measureOptions: Object.values(METRIC_LIBRARY).map((d) => ({
      id: d.id,
      label: d.label,
      unit: d.unit ?? null,
      description: d.description ?? null,
      universal: UNIVERSAL_METRIC_IDS.includes(d.id),
    })),
  };
}

export async function createFunder(input: unknown) {
  const library = await getCustomFunders();
  const full = capacityProblem(library);
  if (full) throw new CairnError('invalid_input', 400, 'Funder limit reached', full);
  let id = newCustomFunderId(Math.random);
  while (library.some((p) => p.id === id)) id = newCustomFunderId(Math.random);
  const v = validateCustomFunder(input, { id, existing: library });
  if (!v.ok) {
    const first = v.problems[0] as { message: string };
    throw new CairnError('invalid_input', 400, first.message, v.problems.map((p) => p.message).join(' '));
  }
  const tooBig = capacityProblem(library, v.profile);
  if (tooBig) throw new CairnError('invalid_input', 400, 'Too much to store', tooBig);
  await saveCustomFunders([...library, v.profile]);
  return { funder: summaryOf(v.profile, []) };
}

/** Removes a funder from the site list. Refused while any epic uses it: they would lose it the next time their set-up is edited. */
export async function deleteFunder(funderId: unknown) {
  if (!isCustomFunderId(funderId)) {
    throw new CairnError('invalid_input', 400, `Not a funder you added: ${String(funderId)}`, 'Only funders you added yourself can be removed.');
  }
  const [library, index] = await Promise.all([getCustomFunders(), indexOrEmpty()]);
  const found = library.find((p) => p.id === funderId);
  if (!found) throw new CairnError('not_found', 404, `No such funder: ${funderId}`, "That funder isn't in your list any more. Reload and try again.");
  const users = index.filter((e) => e.funderIds.includes(funderId)).map((e) => e.epicKey);
  if (users.length > 0) {
    throw new CairnError('conflict', 409, `${found.name} is in use`, `${found.name} is set up on ${users.join(', ')}. Open that epic's Cairn card, change its funders, then remove ${found.name} here.`);
  }
  await saveCustomFunders(library.filter((p) => p.id !== funderId));
  return { removed: funderId, name: found.name };
}

/** Short names for the funders on an epic, for chat replies (Rovo): the added ones come from the epic's own copy. */
export async function funderShortNames(epicKey: string, funderIds: readonly string[]): Promise<Record<string, string>> {
  const profiles = await loadProfiles(assertIssueKey(epicKey), funderIds);
  return Object.fromEntries([...profiles.entries()].map(([id, p]) => [id, p.shortName]));
}

// ---------------------------------------------------------------------------
// setupGrant
// ---------------------------------------------------------------------------

export interface SetupInput {
  funderIds: string[];
  period: PeriodSpec;
  programmeName?: string;
}

async function setupGrantInternal(
  epicKey: string,
  input: SetupInput,
  accountDefaults?: { programmeName?: string; today?: string; sample?: boolean },
) {
  const key = assertIssueKey(epicKey);
  const funderIds = [...new Set(input.funderIds ?? [])];
  if (funderIds.length === 0) throw new CairnError('invalid_input', 400, 'No funders chosen', 'Pick at least one funder profile.');
  const existing = await getGrant(key);
  // Funders the user added come from the site list (or, if since removed from it, from this epic's own copy).
  const custom: FunderProfile[] = [];
  for (const id of funderIds) {
    if (getProfile(id)) continue;
    const found = isCustomFunderId(id)
      ? ((await getCustomFunders()).find((p) => p.id === id) ?? (existing?.funderIds.includes(id) ? await getFunderSnapshot(key, id) : null))
      : null;
    if (!found) throw new CairnError('unknown_funder', 400, `Unknown funder profile: ${id}`, "That funder profile doesn't exist.");
    custom.push(found);
  }
  const clock = accountDefaults?.today ? null : await siteClock();
  const today = accountDefaults?.today ?? (clock as { today: string }).today;
  resolveGrantPeriod(input.period, today); // fail loudly on a bad period before saving anything

  let programmeName = input.programmeName?.trim() || existing?.programmeName || accountDefaults?.programmeName;
  if (!programmeName) programmeName = (await getEpic(key)).summary;

  const fresh = defaultGrantConfig({ epicKey: key, programmeName, funderIds, period: input.period, nowIso: nowIso(), extraProfiles: custom });
  // Keep any customised measure definitions for measures still in use.
  for (const id of Object.keys(fresh.metrics)) {
    const kept = existing?.metrics[id];
    if (kept) fresh.metrics[id] = kept;
  }
  // The sample program has one real user behind every item, so counting different assignees would show 1 tutor. A freshly
  // set-up sample epic counts its volunteer roster instead. Never on a real epic, and never over a definition the user
  // changed themselves.
  const tutors = fresh.metrics[SAMPLE_VOLUNTEER_TUTORS.id];
  if (accountDefaults?.sample && tutors && sameSource(tutors.source, (METRIC_LIBRARY[SAMPLE_VOLUNTEER_TUTORS.id] as MetricDef).source)) {
    fresh.metrics[SAMPLE_VOLUNTEER_TUTORS.id] = structuredClone(SAMPLE_VOLUNTEER_TUTORS);
  }
  fresh.manual = existing?.manual ?? {};
  fresh.owners = existing?.owners ?? {};
  fresh.gapTasks = existing?.gapTasks ?? {};
  // The epic keeps its own copy of each added funder before the grant points at it: Report CI and Rovo read it from there.
  for (const p of custom) await saveFunderSnapshot(key, p);
  await saveGrant(fresh);
  // The Cairn home page lists grants from this index. A failed index write must not undo a saved set-up.
  try {
    await upsertGrantIndex({
      epicKey: key,
      programmeName,
      funderIds,
      updatedAt: nowIso(),
      ...(accountDefaults?.sample !== undefined ? { sample: accountDefaults.sample } : {}),
    });
  } catch (e) {
    console.error('cairn: could not update grants index', e);
  }

  const warnings: string[] = [];
  if (grantUsesParticipants(fresh) && !(await participantsFieldId())) warnings.push(NO_PARTICIPANTS_WARNING);
  return { grant: fresh, warnings };
}

export function setupGrant(epicKey: string, input: SetupInput) {
  return setupGrantInternal(epicKey, input);
}

/** The three funders and the grant period the sample program is set up with. */
export function setupSampleGrant(epicKey: string, today: string) {
  return setupGrantInternal(
    epicKey,
    { funderIds: SAMPLE_FUNDERS, period: samplePeriod(today), programmeName: SAMPLE_PROGRAMME_NAME },
    { today, sample: true },
  );
}

// ---------------------------------------------------------------------------
// getHome: the Cairn global page
// ---------------------------------------------------------------------------

export interface HomeFunder {
  id: string;
  shortName: string;
  pct: number;
  requiredOk: number;
  requiredTotal: number;
  reportUrl: string | null;
}
export interface HomeGrant {
  epicKey: string;
  programmeName: string;
  sample: boolean;
  /** Absent when readiness wasn't computed (too many grants) or couldn't be read. */
  funders: HomeFunder[] | null;
  problem?: string;
}

const HOME_READINESS_LIMIT = 8;

async function homeGrant(entry: GrantIndexEntry): Promise<HomeGrant | 'gone'> {
  const base = { epicKey: entry.epicKey, programmeName: entry.programmeName, sample: entry.sample };
  try {
    const [epic, grant] = await Promise.all([getEpic(entry.epicKey), getGrant(entry.epicKey)]);
    if (!grant) return 'gone';
    const prep = await prepare(entry.epicKey, grant);
    const funders: HomeFunder[] = [];
    for (const fid of grant.funderIds) {
      const model = ledgerFor(prep, fid);
      const link = await getReportLink(entry.epicKey, fid);
      funders.push({
        id: fid,
        shortName: model.funder.shortName,
        pct: model.readiness.pct,
        requiredOk: model.readiness.requiredOk,
        requiredTotal: model.readiness.requiredTotal,
        reportUrl: link?.url ?? null,
      });
    }
    return { ...base, programmeName: grant.programmeName || epic.summary, funders };
  } catch (e) {
    if (e instanceof CairnError && e.code === 'not_found') return 'gone';
    return { ...base, funders: null, problem: "Couldn't read this program just now." };
  }
}

export async function getHome() {
  const warnings: string[] = [];
  const [index, settings, spaces, jobId, admin] = await Promise.all([
    getGrantsIndex(),
    getSettings(),
    settled(listSpacesAdapter(), [], () => warnings.push("Couldn't list Confluence spaces. Check that Cairn can read Confluence.")),
    getCurrentSampleJobId(),
    canAdminister(),
  ]);

  // The sample job, unless it finished and its epic has since been deleted (then the button comes back).
  let sampleJob: JobView | null = null;
  if (jobId) {
    const job = await getJob(jobId);
    if (job) {
      const stale = job.status === 'done' && job.epicKey ? (await settled(getIssueBrief(job.epicKey), undefined, () => undefined)) === null : false;
      if (!stale) sampleJob = toJobView(job);
    }
  }

  const shown = index.slice(0, HOME_READINESS_LIMIT);
  const rest = index.slice(HOME_READINESS_LIMIT);
  const found: Array<HomeGrant | 'gone'> = new Array(shown.length);
  await pool(shown, 3, async (entry, i) => {
    found[i] = await homeGrant(entry);
  });
  const gone = shown.filter((_, i) => found[i] === 'gone').map((e) => e.epicKey);
  if (gone.length > 0) await settled(removeFromGrantsIndex(gone), undefined, () => undefined);
  const grants: HomeGrant[] = [
    ...found.filter((g): g is HomeGrant => g !== 'gone'),
    ...rest.map((e) => ({ epicKey: e.epicKey, programmeName: e.programmeName, sample: e.sample, funders: null })),
  ];

  // Not an admin: the sample can't get its own project, so offer the projects they can work in.
  const projects = admin || (sampleJob && isJobActive(sampleJob.status)) ? [] : await listCreatableProjects();
  return {
    sampleJob,
    grants,
    spaces: spaces.map((sp) => ({ id: sp.id, key: sp.key, name: sp.name })),
    lastSpaceId: settings.defaultSpaceId ?? null,
    canCreateProject: admin,
    projects,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// buildReport
// ---------------------------------------------------------------------------

async function siblingSpaceId(epicKey: string, grant: GrantConfig, exceptFunderId: string): Promise<string | null> {
  const links = await Promise.all(grant.funderIds.filter((f) => f !== exceptFunderId).map((f) => getReportLink(epicKey, f)));
  return links.find((l) => l?.spaceId)?.spaceId ?? null;
}

export async function buildReport(epicKey: string, funderId: string, spaceId?: string | null) {
  const key = assertIssueKey(epicKey);
  const grant = requireGrant(await getGrant(key), key);
  const profiles = await loadProfiles(key, grant.funderIds);
  requireFunder(grant, funderId, profiles);
  const [prep, link, settings, epic] = await Promise.all([prepare(key, grant, { profiles }), getReportLink(key, funderId), getSettings(), getEpic(key)]);
  const model: ReportModel = { ...ledgerFor(prep, funderId), ...(epic.labels.includes(SAMPLE_EPIC_LABEL) ? { isSample: true } : {}) };

  // The remembered default space is in Forge storage, which Jira and Confluence do not share. A build started from
  // Confluence (Rovo chat) would not see it, so fall back to where this epic's other reports already live.
  const target = spaceId || link?.spaceId || settings.defaultSpaceId || (await siblingSpaceId(key, grant, funderId));
  if (!target) throw new CairnError('no_space', 400, 'No space chosen', 'Pick the Confluence space for the report.');

  // A Refresh must not wipe what a person typed under the narrative headings: read it back from the live page.
  let keep: Record<string, AdfNode[]> = {};
  if (link?.pageId) {
    try {
      const live = await getPageAdf(link.pageId);
      keep = extractNarratives(live.adf, model.sections.flatMap((s) => s.narratives.map((n) => ({ id: n.item.id, heading: n.item.heading }))));
    } catch {
      // The old page is gone or unreadable: nothing to carry over.
    }
  }
  const adf = toAdf(model, { siteBaseUrl: prep.site, keep });
  const page = await upsertPage({ spaceId: target, title: model.title, adf, pageId: link?.pageId ?? null });

  await Promise.all([
    saveReportLink(key, funderId, { pageId: page.pageId, url: page.url, spaceId: target, builtAt: prep.now, fingerprint: model.fingerprint }),
    savePageBinding(page.pageId, { epicKey: key, funderId }),
    spaceId && spaceId !== settings.defaultSpaceId ? saveSettings({ defaultSpaceId: spaceId }) : Promise.resolve(),
  ]);
  return { pageUrl: page.url, pageId: page.pageId, model, created: page.created };
}

// ---------------------------------------------------------------------------
// whatsMissing
// ---------------------------------------------------------------------------

export async function whatsMissing(epicKey: string, funderId?: string | null) {
  const key = assertIssueKey(epicKey);
  const grant = requireGrant(await getGrant(key), key);
  const ids = funderId ? [funderId] : grant.funderIds;
  const profiles = await loadProfiles(key, grant.funderIds);
  for (const id of ids) requireFunder(grant, id, profiles);
  const prep = await prepare(key, grant, { profiles });
  const funders = [];
  const every: MissingRow[] = [];
  for (const id of ids) {
    const model = ledgerFor(prep, id);
    const missing = missingRowsOf(model, grant, prep.site);
    every.push(...missing);
    funders.push({
      funderId: id,
      name: model.funder.name,
      shortName: model.funder.shortName,
      periodLabel: model.period.label,
      pct: model.readiness.pct,
      requiredOk: model.readiness.requiredOk,
      requiredTotal: model.readiness.requiredTotal,
      missing,
    });
  }
  await nameOwners(every);
  return { epicKey: key, programmeName: grant.programmeName, funders };
}

// ---------------------------------------------------------------------------
// narrativeFacts: what an agent may use to draft a story of change
// ---------------------------------------------------------------------------

export interface NarrativeFacts {
  epicKey: string;
  funderId: string;
  funderName: string;
  programmeName: string;
  periodLabel: string;
  prompts: Array<{ heading: string; prompt: string }>;
  figures: Array<{ metricId: string; label: string; value: number; unit: string | null; evidenceUrl: string | null }>;
  /** Required measures Jira cannot back yet: say they are missing, never list a number for them. */
  missing: Array<{ metricId: string; label: string; reasonText: string }>;
}

/** The verified figures and the funder's questions from the same ledger the report is built from. */
export async function narrativeFacts(epicKey: string, funderId: string): Promise<NarrativeFacts> {
  const key = assertIssueKey(epicKey);
  const grant = requireGrant(await getGrant(key), key);
  const profiles = await loadProfiles(key, grant.funderIds);
  requireFunder(grant, funderId, profiles);
  const model = ledgerFor(await prepare(key, grant, { profiles }), funderId);
  const figures: NarrativeFacts['figures'] = [];
  const missing: NarrativeFacts['missing'] = [];
  const seen = new Set<string>();
  const prompts: NarrativeFacts['prompts'] = [];
  for (const sec of model.sections) {
    for (const row of sec.rows) {
      const r = row.result;
      if (seen.has(r.metricId)) continue;
      seen.add(r.metricId);
      if (r.status === 'ok' && r.value !== null) {
        figures.push({ metricId: r.metricId, label: rowLabel(row), value: r.value, unit: r.unit, evidenceUrl: r.evidence.url });
      } else if (row.item.required) {
        missing.push({ metricId: r.metricId, label: rowLabel(row), reasonText: REASON_TEXT[r.reason ?? 'noData'] });
      }
    }
    for (const n of sec.narratives) prompts.push({ heading: n.item.heading.trim() || 'Narrative', prompt: n.item.prompt.trim() });
  }
  return {
    epicKey: key,
    funderId,
    funderName: model.funder.name,
    programmeName: model.programmeName,
    periodLabel: model.period.label,
    prompts,
    figures,
    missing,
  };
}

// ---------------------------------------------------------------------------
// createGapTask
// ---------------------------------------------------------------------------

export async function createGapTask(epicKey: string, funderId: string, metricId: string, assigneeAccountId?: string | null) {
  const key = assertIssueKey(epicKey);
  const grant = requireGrant(await getGrant(key), key);
  const profile = requireFunder(grant, funderId, await loadProfiles(key, grant.funderIds));
  const item = profile.sections.flatMap((s) => s.items).find((i) => i.kind === 'metric' && i.metricId === metricId);
  if (!item || item.kind !== 'metric') {
    throw new CairnError('invalid_input', 400, `${metricId} is not in ${funderId}`, "That measure isn't part of this funder's report.");
  }
  const site = await siteBaseUrl();

  // One open gap task per measure: a second click returns the first.
  const existingKey = grant.gapTasks[metricId];
  if (existingKey) {
    const brief = await getIssueBrief(existingKey);
    if (brief && brief.statusCategory !== 'done') {
      return { issueKey: existingKey, issueUrl: issueUrl(site, existingKey), created: false, assigneeAccountId: grant.owners[metricId] ?? null, summary: null as string | null };
    }
  }

  const [epic, clock] = await Promise.all([getEpic(key), siteClock()]);
  const period = resolveGrantPeriod(grant.period, clock.today);
  const def = grant.metrics[metricId];
  const label = item.label ?? def?.label ?? metricId;
  const assignee = assigneeAccountId || grant.owners[metricId] || null;
  const summary = `Cairn: log ${label} for ${profile.shortName}`;
  const description = [
    `Cairn needs this to finish the ${profile.shortName} report for ${grant.programmeName}.`,
    `Missing: ${label}.`,
    `What to log: ${describeLogAction(def, key, period.label, label)}`,
    `When it's logged, rebuild the report from the Cairn panel on ${key} and this line turns green.`,
  ].join('\n');

  const created = await createTask({
    projectKey: epic.projectKey,
    epicKey: key,
    summary,
    assigneeAccountId: assignee,
    descriptionText: description,
    labels: [GAP_LABEL],
  });

  const next: GrantConfig = {
    ...grant,
    gapTasks: { ...grant.gapTasks, [metricId]: created.key },
    owners: assigneeAccountId ? { ...grant.owners, [metricId]: assigneeAccountId } : grant.owners,
    updatedAt: nowIso(),
  };
  await saveGrant(next);
  return { issueKey: created.key, issueUrl: issueUrl(site, created.key), created: true, assigneeAccountId: created.assigneeSet ? assignee : null, summary };
}

// ---------------------------------------------------------------------------
// ciCheck
// ---------------------------------------------------------------------------

export type CiCheckResponse = CiResult & { binding: PageBinding | null; pageTitle?: string };

export async function ciCheck(pageId: string): Promise<CiCheckResponse> {
  const binding = await getPageBinding(pageId);
  const checkedAt = nowIso();
  if (!binding) {
    return { status: 'unknown', checked: 0, mismatches: 0, rows: [], checkedAt, summary: "This page wasn't built by Cairn.", binding: null };
  }
  const [ledger, page] = await Promise.all([computeLedger(binding.epicKey, binding.funderId), getPageAdf(pageId)]);
  const result = check({ pageAdf: page.adf, ledger, checkedAt });
  return { ...result, binding, pageTitle: page.title };
}

// ---------------------------------------------------------------------------
// Sample program
// ---------------------------------------------------------------------------

const SAMPLE_FUNDERS = ['community_foundation', 'city_council', 'generic'];

interface SampleRun {
  created: number;
  warnings: string[];
}

async function createSampleTasks(
  tasks: SampleTask[],
  o: { projectKey: string; epicKey: string; accountId: string; fieldId: string | null; started: number },
): Promise<SampleRun> {
  let created = 0;
  let failures = 0;
  let participantsRefused = 0;
  let transitionFailed = 0;
  let firstError: string | null = null;
  const stop = () => failures >= 5 || Date.now() - o.started > SAMPLE_BUDGET_MS;

  await pool(
    tasks,
    SAMPLE_CONCURRENCY,
    async (t) => {
      try {
        const made = await createTask({
          projectKey: o.projectKey,
          epicKey: o.epicKey,
          summary: t.summary,
          descriptionText: t.description,
          labels: t.labels,
          assigneeAccountId: t.assigneeRole ? o.accountId : null,
          participants: o.fieldId && t.participants !== null ? { fieldId: o.fieldId, value: t.participants } : null,
        });
        created++;
        if (o.fieldId && t.participants !== null && !made.participantsSet) participantsRefused++;
        if (t.statusCategory !== 'new') {
          try {
            if (!(await transitionToCategory(made.key, t.statusCategory))) transitionFailed++;
          } catch {
            transitionFailed++;
          }
        }
      } catch (e) {
        failures++;
        firstError = firstError ?? (e instanceof Error ? e.message : String(e));
      }
    },
    stop,
  );

  const warnings: string[] = [];
  if (created < tasks.length) {
    warnings.push(
      failures >= 5
        ? `Stopped after repeated errors (${firstError}). Created ${created} of ${tasks.length} sample items.`
        : `Ran out of time: created ${created} of ${tasks.length} sample items.`,
    );
  }
  if (participantsRefused > 0) {
    warnings.push(
      `Jira wouldn't accept the "${PARTICIPANTS_FIELD}" field on ${participantsRefused} sample items (it isn't on this project's create screen), so "Children enrolled" will be incomplete.`,
    );
  }
  if (transitionFailed > 0) warnings.push(`${transitionFailed} sample items couldn't be moved to their target status.`);
  return { created, warnings };
}

/**
 * Inline loader: runs inside one resolver call, so it stops at SAMPLE_BUDGET_MS and can end partially.
 * Kept as a small, tested reference; the app itself uses the queued loader in src/sampleJob.ts.
 */
export async function loadSample(projectKey: string) {
  const started = Date.now();
  const pk = assertProjectKey(projectKey);
  const existing = await findEpicByLabel(pk, SAMPLE_EPIC_LABEL);
  const clock = await siteClock();
  const setup = (epicKey: string) =>
    setupGrantInternal(
      epicKey,
      { funderIds: SAMPLE_FUNDERS, period: samplePeriod(clock.today), programmeName: SAMPLE_PROGRAMME_NAME },
      { today: clock.today, sample: true },
    );

  if (existing) {
    const warnings: string[] = [];
    if (!(await getGrant(existing.key))) warnings.push(...(await setup(existing.key)).warnings);
    return { epicKey: existing.key, created: false, warnings };
  }

  const warnings: string[] = [];
  const fieldId = await ensureParticipantsField();
  if (fieldId) await saveSettings({ participantsFieldId: fieldId });
  else {
    warnings.push(
      `Couldn't create the "${PARTICIPANTS_FIELD}" number field (it needs a Jira admin). "Children enrolled" will show as missing until it exists.`,
    );
  }

  const epic = await createEpic({
    projectKey: pk,
    summary: SAMPLE_PROGRAMME.epic.summary,
    descriptionText: SAMPLE_PROGRAMME.epic.description,
    labels: SAMPLE_PROGRAMME.epic.labels,
  });
  const run = await createSampleTasks(SAMPLE_PROGRAMME.tasks, { projectKey: pk, epicKey: epic.key, accountId: clock.accountId, fieldId, started });
  warnings.push(...run.warnings);
  try {
    const setupWarnings = (await setup(epic.key)).warnings;
    if (fieldId) warnings.push(...setupWarnings); // without the field, the warning above already says it
  } catch (e) {
    warnings.push(`Sample items were created, but setting up the funders failed: ${e instanceof Error ? e.message : String(e)}`);
  }
  return { epicKey: epic.key, created: true, warnings };
}

export async function fillSampleGap(epicKey: string) {
  const started = Date.now();
  const key = assertIssueKey(epicKey);
  const epic = await getEpic(key);
  if (!epic.labels.includes(SAMPLE_EPIC_LABEL)) {
    throw new CairnError('not_sample', 400, `${key} is not a sample epic`, 'This button only works on the sample program.');
  }
  const clock = await siteClock();
  const tree = await fetchEpicTree(key, [], {});
  const already = tree.some((i) => i.labels.includes('assessment') && i.labels.includes('improved'));
  if (already) return { epicKey: key, created: 0, warnings: ['The reading assessments are already logged.'] };

  const run = await createSampleTasks(SAMPLE_GAP_FILL, { projectKey: epic.projectKey, epicKey: key, accountId: clock.accountId, fieldId: null, started });
  const warnings = [...run.warnings];

  // Close the gap task(s) the demo created, as the person who logged the work would.
  const grant = await getGrant(key);
  if (grant) {
    for (const gapKey of Object.values(grant.gapTasks)) {
      try {
        await transitionToCategory(gapKey, 'done');
      } catch {
        warnings.push(`Couldn't close ${gapKey}.`);
      }
    }
  }
  return { epicKey: key, created: run.created, warnings };
}

// ---------------------------------------------------------------------------
// Measures: point a funder measure at the user's own labels, types, statuses or number field
// ---------------------------------------------------------------------------

export const MEASURE_REFRESH_NOTE = 'Refresh the report to update the page.';

export interface MeasureRow {
  id: string;
  label: string;
  unit: string | null;
  required: boolean;
  status: 'ok' | 'missing';
  value: number | null;
  /** Why it is missing, when it is. */
  reason: MissingReason | null;
  /** Plain-language definition of what this measure counts. */
  describe: string;
  source: MetricSource;
  evidenceUrl: string | null;
  evidenceJql: string | null;
  suggestions: Suggestion[];
  isCustom: boolean;
}

export interface MeasurePreview {
  status: 'ok' | 'missing';
  value: number | null;
  reason: MissingReason | null;
  /** Items the mapping selects (not capped). */
  count: number;
  /** Up to five of them, lowest key first. */
  sampleKeys: string[];
  evidenceUrl: string | null;
  evidenceJql: string | null;
  describe: string;
  unit: string | null;
}

export interface MeasureSaved extends MeasurePreview {
  isCustom: boolean;
  /** Funders whose Confluence report was built before this change and now needs a refresh. */
  reportsToRefresh: string[];
  note: string;
}

const SAMPLE_KEY_COUNT = 5;

/** Fields and rule shapes the validator accepts even when nothing on this epic shows them yet: the library's own. */
function libraryValidation(): ValidateOptions {
  const sources = Object.values(METRIC_LIBRARY).map((d) => d.source);
  const allowFields = sources.flatMap((s) => (s.kind === 'field' ? [s.field] : []));
  return { allowFields: [...new Set(allowFields)], allowSources: sources };
}

/** The measures a grant's funders report on, in profile order, with whether any funder requires each. */
function grantMeasureIds(grant: GrantConfig, profiles: Profiles): Array<{ id: string; required: boolean }> {
  const out = new Map<string, boolean>();
  for (const fid of grant.funderIds) {
    const profile = profiles.get(fid);
    if (!profile) continue;
    for (const section of profile.sections) {
      for (const item of section.items) {
        if (item.kind === 'metric') out.set(item.metricId, (out.get(item.metricId) ?? false) || item.required);
      }
    }
  }
  return [...out.entries()].map(([id, required]) => ({ id, required }));
}

function requireMeasure(grant: GrantConfig, metricId: string, profiles: Profiles): MetricDef {
  const known = grantMeasureIds(grant, profiles).some((m) => m.id === metricId);
  const base = grant.metrics[metricId] ?? METRIC_LIBRARY[metricId];
  if (!known || !base) {
    throw new CairnError('invalid_input', 400, `${metricId} is not a measure for ${grant.epicKey}`, "That measure isn't part of this epic's funder reports.");
  }
  return base;
}

function boardScan(prep: Prep): EpicScan {
  return scanEpic(prep.ctx.issues.filter((i) => i.parentKey === prep.ctx.epicKey));
}

function previewOf(def: MetricDef, metricId: string, prep: Prep): MeasurePreview {
  const result = evaluate(def, metricId, prep.ctx, prep.grant.manual[metricId]);
  const selected = def.source.kind === 'manual' ? [] : selectIssues(def.source, prep.ctx);
  return {
    status: result.status,
    value: result.value,
    reason: result.reason,
    count: selected.length,
    sampleKeys: result.evidence.issueKeys.slice(0, SAMPLE_KEY_COUNT),
    evidenceUrl: result.evidence.url,
    evidenceJql: result.evidence.jql,
    describe: describeMeasureSource(def.source),
    unit: def.unit ?? null,
  };
}

function checkedSource(source: unknown, scan: EpicScan): MetricSource {
  const v = validateSource(source, scan, libraryValidation());
  if (!v.ok) throw new CairnError('invalid_input', 400, v.message, 'Change the choices above, then press Preview again.');
  return v.source;
}

export async function getMeasures(epicKey: string) {
  const key = assertIssueKey(epicKey);
  const grant = requireGrant(await getGrant(key), key);
  const prep = await prepare(key, grant, { allNumberFields: true });
  const scan = boardScan(prep);
  const ids = grantMeasureIds(grant, prep.profiles);
  const defs: Record<string, MetricDef> = {};
  for (const { id } of ids) {
    const d = grant.metrics[id] ?? METRIC_LIBRARY[id];
    if (d) defs[id] = d;
  }
  const suggestions = suggestMappings({
    issues: prep.ctx.issues,
    defs,
    library: METRIC_LIBRARY,
    ctx: prep.ctx,
    ignoreLabels: [GAP_LABEL, SAMPLE_EPIC_LABEL],
  });
  const measures: MeasureRow[] = [];
  for (const { id, required } of ids) {
    const def = defs[id];
    if (!def) continue;
    const result = evaluate(grant.metrics[id], id, prep.ctx, grant.manual[id]);
    const lib = METRIC_LIBRARY[id];
    measures.push({
      id,
      label: def.label,
      unit: def.unit ?? null,
      required,
      status: result.status,
      value: result.value,
      reason: result.reason,
      describe: describeMeasureSource(def.source),
      source: def.source,
      evidenceUrl: result.evidence.url,
      evidenceJql: result.evidence.jql,
      // Only measures that need help get suggestions: offering alternatives to a number that already works is noise.
      suggestions: result.status === 'missing' ? (suggestions[id] ?? []) : [],
      isCustom: !lib || !sameSource(def.source, lib.source),
    });
  }
  return { epicKey: key, periodLabel: prep.period.label, measures, scan };
}

export async function previewMeasure(epicKey: string, metricId: string, source: unknown): Promise<MeasurePreview> {
  const key = assertIssueKey(epicKey);
  const grant = requireGrant(await getGrant(key), key);
  const profiles = await loadProfiles(key, grant.funderIds);
  const base = requireMeasure(grant, metricId, profiles);
  const prep = await prepare(key, grant, { allNumberFields: true, profiles });
  const clean = checkedSource(source, boardScan(prep));
  return previewOf({ ...base, source: clean }, metricId, prep);
}

async function reportsBuilt(epicKey: string, grant: GrantConfig): Promise<string[]> {
  const links = await Promise.all(grant.funderIds.map(async (f) => ((await getReportLink(epicKey, f)) ? f : null)));
  return links.filter((f): f is string => f !== null);
}

async function saveMeasureDef(grant: GrantConfig, metricId: string, def: MetricDef, prep: Prep): Promise<MeasureSaved> {
  const next: GrantConfig = { ...grant, metrics: { ...grant.metrics, [metricId]: def }, updatedAt: nowIso() };
  await saveGrant(next);
  const lib = METRIC_LIBRARY[metricId];
  const preview = previewOf(def, metricId, { ...prep, grant: next });
  return {
    ...preview,
    isCustom: !lib || !sameSource(def.source, lib.source),
    reportsToRefresh: await reportsBuilt(grant.epicKey, grant),
    note: MEASURE_REFRESH_NOTE,
  };
}

/** A value somebody types in for a measure Jira can't count (a CRM export, a paper sign-in sheet). */
export interface ManualInput {
  value?: unknown;
  note?: unknown;
  evidenceUrl?: unknown;
}

export function checkedManual(input: ManualInput, enteredBy: string | null, accountId: string, now: string): ManualValue | null {
  if (input.value === undefined || input.value === null || (typeof input.value === 'string' && input.value.trim() === '')) return null;
  const value = parseTypedNumber(input.value);
  if (value === null || Math.abs(value) > 1e12) {
    throw new CairnError('invalid_input', 400, 'That is not a number', 'Type a plain number, like 120 or 37.5.');
  }
  const note = typeof input.note === 'string' && input.note.trim() ? input.note.trim().slice(0, 200) : null;
  let evidenceUrl: string | null = null;
  if (typeof input.evidenceUrl === 'string' && input.evidenceUrl.trim()) {
    const safe = httpUrlOrNull(input.evidenceUrl, 500);
    if (!safe) {
      throw new CairnError('invalid_input', 400, 'That link does not look right', 'Paste a full web address that starts with https://.');
    }
    evidenceUrl = safe;
  }
  return { value, ownerAccountId: accountId, enteredBy, evidenceUrl, note, updatedAt: now };
}

export async function setMeasure(epicKey: string, metricId: string, source: unknown, manual?: ManualInput): Promise<MeasureSaved> {
  const key = assertIssueKey(epicKey);
  let grant = requireGrant(await getGrant(key), key);
  const profiles = await loadProfiles(key, grant.funderIds);
  const base = requireMeasure(grant, metricId, profiles);
  const prep = await prepare(key, grant, { allNumberFields: true, profiles });
  const clean = checkedSource(source, boardScan(prep));
  if (clean.kind === 'manual' && manual) {
    const me = await currentUser();
    const entered = checkedManual(manual, me.displayName || null, me.accountId, nowIso());
    if (entered) grant = { ...grant, manual: { ...grant.manual, [metricId]: entered } };
  }
  const lib = METRIC_LIBRARY[metricId];
  // Back to the library rule: store the library's own definition so it stops counting as custom.
  const def: MetricDef =
    lib && sameSource(clean, lib.source) ? structuredClone(lib) : { ...base, source: clean, description: describeMeasureSource(clean) };
  return saveMeasureDef(grant, metricId, def, { ...prep, grant });
}

export async function resetMeasure(epicKey: string, metricId: string): Promise<MeasureSaved> {
  const key = assertIssueKey(epicKey);
  const grant = requireGrant(await getGrant(key), key);
  const profiles = await loadProfiles(key, grant.funderIds);
  requireMeasure(grant, metricId, profiles);
  const lib = METRIC_LIBRARY[metricId];
  if (!lib) {
    throw new CairnError('invalid_input', 400, `No default for ${metricId}`, 'This measure has no default to go back to.');
  }
  const prep = await prepare(key, grant, { profiles });
  return saveMeasureDef(grant, metricId, structuredClone(lib), prep);
}

export async function listSpaces() {
  const spaces = await listSpacesAdapter();
  return { spaces: spaces.map((s) => ({ id: s.id, key: s.key, name: s.name })) };
}

// ---------------------------------------------------------------------------
// runProof: ask Jira's own search to reproduce every number
// ---------------------------------------------------------------------------

export async function runProof(epicKey: string): Promise<{ rows: ProofRow[]; summary: ProofSummary; ranAt: string }> {
  const key = assertIssueKey(epicKey);
  const grant = requireGrant(await getGrant(key), key);
  const prep = await prepare(key, grant);
  const ids = [...new Set(grant.funderIds.flatMap((f) => profileMetricIds(requireFunder(grant, f, prep.profiles))))];
  const skipped: ProofSummary['skipped'] = [];
  const jobs: Array<{ metricId: string; label: string; jql: string; url: string | null; keys: string[]; truncated: boolean; value: number | null; unit: string | null }> = [];
  for (const id of ids) {
    const def = grant.metrics[id];
    if (!def) continue;
    const r = evaluate(def, id, prep.ctx, grant.manual[id]);
    if (!r.evidence.jql) {
      skipped.push({ metricId: id, label: def.label, why: 'Entered by hand, so there is no Jira search to compare.' });
      continue;
    }
    // A zero match is reported as "missing", but Jira's search still runs and should also return nothing.
    jobs.push({
      metricId: id,
      label: def.label,
      jql: r.evidence.jql,
      url: r.evidence.url,
      keys: r.evidence.issueKeys,
      truncated: r.evidence.truncated,
      value: r.value,
      unit: def.unit ?? null,
    });
  }
  const rows: ProofRow[] = [];
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < jobs.length) {
      const j = jobs[next++] as (typeof jobs)[number];
      const jiraKeys = await runJqlKeys(j.jql);
      rows.push(compareKeys({ metricId: j.metricId, label: j.label, cairnKeys: j.keys, truncated: j.truncated, jiraKeys, jql: j.jql, url: j.url, value: j.value, unit: j.unit }));
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, jobs.length) }, worker));
  rows.sort((a, b) => ids.indexOf(a.metricId) - ids.indexOf(b.metricId));
  return { rows, summary: summarize(rows, skipped), ranAt: nowIso() };
}
