/**
 * Measure mapping: let a user point each funder measure at their own labels, issue types, statuses or
 * number field. Pure: no Forge imports, no clock, no network. Rule-based and deterministic.
 *
 * Everything here works on the epic tree Cairn already reads, so it needs no new scopes or endpoints.
 * A mapping is just a MetricSource; the engine evaluates it and writes the equivalent JQL, so a custom
 * measure is traced to a Jira search exactly like a built-in one.
 *
 * Suggestions are only ever proposed when the engine itself evaluates them to a real number, so the
 * "matches" count on a suggestion is the number the preview and the report will show.
 */
import {
  type EvalContext,
  type IssueFilter,
  type IssueLite,
  type MetricDef,
  type MetricSource,
  type StatusCategory,
  type WindowOn,
} from './contracts';
import { evaluate, selectIssues } from './engine';
import { resolvePeriod } from './period';

export type SelectingSource = Exclude<MetricSource, { kind: 'manual' }>;

// ---------------------------------------------------------------------------
// Canonical form: one way to compare sources
// ---------------------------------------------------------------------------

const CATEGORY_ORDER: StatusCategory[] = ['new', 'indeterminate', 'done'];

function uniq<T>(xs: readonly T[]): T[] {
  return [...new Set(xs)];
}

function sortedUnique(xs: readonly string[] | undefined, lower = false): string[] {
  return uniq((xs ?? []).map((x) => (lower ? x.trim().toLowerCase() : x))).sort();
}

/** Sorted, deduplicated; all three categories is the same as no status condition, so it reads as none. */
function categories(xs: readonly StatusCategory[] | undefined): StatusCategory[] {
  const present = CATEGORY_ORDER.filter((c) => (xs ?? []).includes(c));
  return present.length === CATEGORY_ORDER.length ? [] : present;
}

/**
 * A stable string for a source: arrays sorted and deduplicated, empty arrays treated as absent, issue
 * types lower-cased (the engine matches types case-insensitively; labels stay case-sensitive).
 * Two sources with the same canonical form select exactly the same issues.
 */
export function canonicalSource(source: MetricSource): string {
  if (source.kind === 'manual') return JSON.stringify({ kind: 'manual' });
  const f = source.filter;
  const filter = {
    types: sortedUnique(f.types, true),
    statusCategories: categories(f.statusCategories),
    labelsAny: sortedUnique(f.labelsAny),
    labelsAll: sortedUnique(f.labelsAll),
  };
  if (source.kind === 'field') {
    return JSON.stringify({ kind: 'field', field: source.field, agg: source.agg, filter, windowOn: source.windowOn });
  }
  return JSON.stringify({ kind: source.kind, filter, windowOn: source.windowOn });
}

export function sameSource(a: MetricSource, b: MetricSource): boolean {
  return canonicalSource(a) === canonicalSource(b);
}

// ---------------------------------------------------------------------------
// describeSource: the plain-language sentence
// ---------------------------------------------------------------------------

const CATEGORY_WORD: Record<StatusCategory, string> = { new: 'to do', indeterminate: 'in progress', done: 'done' };

function orList(xs: string[]): string {
  return xs.join(' or ');
}

function andList(xs: string[]): string {
  return xs.join(' and ');
}

function statusWord(cats: StatusCategory[]): string {
  if (cats.length === 0) return '';
  if (cats.length === 2 && cats[0] === 'new' && cats[1] === 'indeterminate') return 'open';
  return orList(cats.map((c) => CATEGORY_WORD[c]));
}

function capitalize(s: string): string {
  return s.length === 0 ? s : s.charAt(0).toUpperCase() + s.slice(1);
}

/** "done Session items labeled session or tutor" (lower-case start; callers capitalize when needed). */
function subjectOf(filter: IssueFilter): string {
  const cats = categories(filter.statusCategories);
  const types = uniq((filter.types ?? []).map((t) => t.trim()).filter(Boolean));
  const any = uniq(filter.labelsAny ?? []);
  const all = uniq(filter.labelsAll ?? []);
  const parts: string[] = [];
  const status = statusWord(cats);
  if (status) parts.push(status);
  parts.push(types.length > 0 ? `${orList(types)} items` : 'items');
  let subject = parts.join(' ');
  if (all.length > 0) subject += ` labeled ${andList(all)}`;
  if (any.length > 0) subject += all.length > 0 ? ` and one of ${orList(any)}` : ` labeled ${orList(any)}`;
  if (!status && types.length === 0 && all.length === 0 && any.length === 0) subject = 'all items';
  return subject;
}

function windowPhrase(w: WindowOn): string {
  if (w === 'resolved') return 'counted by the date they were resolved';
  if (w === 'created') return 'counted by the date they were created';
  return 'regardless of date';
}

const AGG_WORD = { sum: 'Sum', avg: 'Average', max: 'Highest value' } as const;

export function describeMeasureSource(source: MetricSource): string {
  if (source.kind === 'manual') return 'Entered by hand. Cairn does not count this from Jira.';
  const subject = subjectOf(source.filter);
  const tail = `, ${windowPhrase(source.windowOn)}.`;
  if (source.kind === 'count') return `${capitalize(subject)}${tail}`;
  if (source.kind === 'distinctAssignees') return `Different people assigned to ${subject}${tail}`;
  return `${AGG_WORD[source.agg]} of ${source.field} across ${subject}${tail}`;
}

/** Plain-language sentence for what a measure counts, e.g. "Done items labeled session or tutor, counted by the date they were resolved." */
export function describeSource(def: MetricDef): string {
  return describeMeasureSource(def.source);
}

// ---------------------------------------------------------------------------
// scanEpic
// ---------------------------------------------------------------------------

export interface EpicScan {
  labels: Array<{ label: string; count: number }>;
  types: Array<{ type: string; count: number }>;
  numericFields: Array<{ field: string; count: number }>;
}

function tally(keys: string[]): Array<[string, number]> {
  const m = new Map<string, number>();
  for (const k of keys) m.set(k, (m.get(k) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

/** What is on the board: labels, issue types and number fields with how many issues carry each, most common first. */
export function scanEpic(issues: IssueLite[]): EpicScan {
  const labels: string[] = [];
  const types: string[] = [];
  const fields: string[] = [];
  for (const i of issues) {
    labels.push(...uniq(i.labels));
    if (i.type) types.push(i.type);
    for (const [name, v] of Object.entries(i.fields)) {
      // The adapter stores each value under its raw id and again under its name; list only the name.
      if (/^customfield_\d+$/.test(name)) continue;
      if (typeof v === 'number' && Number.isFinite(v)) fields.push(name);
    }
  }
  return {
    labels: tally(labels).map(([label, count]) => ({ label, count })),
    types: tally(types).map(([type, count]) => ({ type, count })),
    numericFields: tally(fields).map(([field, count]) => ({ field, count })),
  };
}

// ---------------------------------------------------------------------------
// Word matching ("stemming-lite")
// ---------------------------------------------------------------------------

/** Generic words that say nothing about WHICH work a measure is about. */
const STOP_WORDS = new Set([
  'work', 'item', 'items', 'people', 'person', 'total', 'number', 'count', 'new', 'still', 'done', 'the', 'and', 'for', 'of',
  'delivered', 'held', 'completed', 'distributed', 'added', 'open', 'involved', 'this', 'quarter', 'year',
]);

const SUFFIXES = ['ments', 'ment', 'ings', 'ing', 'ers', 'er', 'ed', 'es', 's'];

/** Lower-case, strip a common ending (plural, -ed, -ing, -ment) as long as 4+ letters remain. */
export function stemWord(raw: string): string {
  const w = raw.toLowerCase();
  if (w.endsWith('ss')) return w;
  for (const suf of SUFFIXES) {
    if (w.endsWith(suf) && w.length - suf.length >= 4) return w.slice(0, -suf.length);
  }
  return w;
}

function wordsOf(text: string): string[] {
  return text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 0);
}

/** Small fixed table of near-synonyms for the words funder measures use. Each row is one idea. */
const SYNONYM_GROUPS: string[][] = [
  ['child', 'children', 'kid', 'pupil', 'student', 'learner', 'participant', 'attendee', 'beneficiar', 'youth', 'enrol', 'enroll'],
  ['volunteer', 'tutor', 'mentor', 'helper', 'buddy'],
  ['onboard', 'signup', 'register', 'recruit', 'induct', 'train', 'sign'],
  ['session', 'lesson', 'class', 'sitting'],
  ['workshop', 'event', 'seminar', 'clinic'],
  ['school', 'academy', 'college', 'setting'],
  ['book', 'library', 'resource'],
  ['gain', 'improv', 'progress', 'growth'],
  ['assess', 'test', 'evaluation', 'check'],
];

const SYNONYM_OF = new Map<string, number>();
SYNONYM_GROUPS.forEach((group, idx) => {
  for (const w of group) SYNONYM_OF.set(stemWord(w), idx);
});

type Quality = 0 | 1 | 2 | 3; // 0 none, 1 synonym, 2 prefix, 3 exact

function wordQuality(a: string, b: string): Quality {
  if (a === b) return 3;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (short.length >= 4 && long.startsWith(short) && short.length >= 0.6 * long.length) return 2;
  const ga = SYNONYM_OF.get(a);
  if (ga !== undefined && ga === SYNONYM_OF.get(b)) return 1;
  return 0;
}

interface Match {
  quality: Quality;
  word: string; // the measure's word that matched
}

/** Words that identify a measure (from its id and label), generic words removed. */
function measureWords(def: MetricDef): Array<{ raw: string; stem: string }> {
  const seen = new Set<string>();
  const out: Array<{ raw: string; stem: string }> = [];
  for (const raw of [...wordsOf(def.id), ...wordsOf(def.label)]) {
    if (STOP_WORDS.has(raw)) continue;
    const stem = stemWord(raw);
    if (STOP_WORDS.has(stem) || seen.has(stem)) continue;
    seen.add(stem);
    out.push({ raw, stem });
  }
  return out;
}

function matchName(name: string, words: Array<{ raw: string; stem: string }>): Match {
  let best: Match = { quality: 0, word: '' };
  for (const nw of wordsOf(name)) {
    const ns = stemWord(nw);
    if (STOP_WORDS.has(nw) || STOP_WORDS.has(ns)) continue;
    for (const w of words) {
      const q = wordQuality(ns, w.stem);
      if (q > best.quality) best = { quality: q, word: w.raw };
    }
  }
  return best;
}

const CONFIDENCE = { 3: 'high', 2: 'medium', 1: 'low' } as const;
const CONFIDENCE_RANK = { high: 3, medium: 2, low: 1 } as const;

// ---------------------------------------------------------------------------
// suggestMappings
// ---------------------------------------------------------------------------

export interface Suggestion {
  source: MetricSource;
  reason: string;
  /** Items the source selects right now (the number the preview and the report will show). */
  matches: number;
  confidence: 'high' | 'medium' | 'low';
}

export interface SuggestInput {
  issues: IssueLite[];
  defs: Record<string, MetricDef>;
  library: Record<string, MetricDef>;
  /**
   * Evaluation context (epic key, period, timezone). When given, only direct children of the epic are
   * considered and the reporting period applies, so `matches` equals what the report will count. When
   * absent, `issues` are treated as direct children and no date window applies.
   */
  ctx?: EvalContext;
  /** Labels never to suggest (Cairn's own bookkeeping labels). */
  ignoreLabels?: string[];
}

export const MAX_SUGGESTIONS = 3;

function syntheticCtx(issues: IssueLite[]): EvalContext {
  const epicKey = '__epic__';
  return {
    epicKey,
    issues: issues.map((i) => ({ ...i, parentKey: epicKey })),
    period: resolvePeriod({ kind: 'fixed', from: '1970-01-01', to: '2999-12-31' }, '2026-01-01'),
    siteBaseUrl: 'https://example.invalid',
    parentJql: 'parent',
    timezone: 'UTC',
  };
}

interface Candidate {
  source: SelectingSource;
  quality: Quality;
  reason: string;
}

const q = (s: string): string => `"${s}"`;

export function suggestMappings(input: SuggestInput): Record<string, Suggestion[]> {
  const ctx = input.ctx ?? syntheticCtx(input.issues);
  const direct = ctx.issues.filter((i) => i.parentKey === ctx.epicKey);
  const ignore = new Set(input.ignoreLabels ?? []);
  const scan = scanEpic(direct);
  const labels = scan.labels.map((l) => l.label).filter((l) => !ignore.has(l));
  const types = scan.types.map((t) => t.type);
  const numeric = scan.numericFields.map((f) => f.field);

  const out: Record<string, Suggestion[]> = {};
  for (const [id, def] of Object.entries(input.defs)) {
    out[id] = [];
    const template = input.library[id] ?? def;
    const tsrc = template.source;
    if (tsrc.kind === 'manual') continue;
    const tf = tsrc.filter;
    const hasConvention = (tf.labelsAny?.length ?? 0) + (tf.labelsAll?.length ?? 0) + (tf.types?.length ?? 0) > 0;
    // Universal measures (no label, type or field convention) already work on any epic.
    if (!hasConvention && tsrc.kind !== 'field') continue;

    const words = measureWords({ ...template, id: def.id, label: def.label });
    const wordsAlt = measureWords(template);
    const allWords = [...words, ...wordsAlt.filter((w) => !words.some((x) => x.stem === w.stem))];

    const labelHits = labels
      .map((name) => ({ name, m: matchName(name, allWords) }))
      .filter((x) => x.m.quality > 0)
      .sort((a, b) => b.m.quality - a.m.quality);
    const typeHits = types
      .map((name) => ({ name, m: matchName(name, allWords) }))
      .filter((x) => x.m.quality > 0)
      .sort((a, b) => b.m.quality - a.m.quality);

    const candidates: Candidate[] = [];
    const base = (selector: IssueFilter, status: StatusCategory[] | undefined): IssueFilter => ({
      ...selector,
      ...(status && status.length > 0 ? { statusCategories: [...status] } : {}),
    });

    // Selectors: each matching label alone, each matching type alone, and all matching labels together.
    interface Selector {
      filter: IssueFilter;
      quality: Quality;
      reason: string;
    }
    const selectors: Selector[] = [];
    for (const h of labelHits) {
      selectors.push({
        filter: { labelsAny: [h.name] },
        quality: h.m.quality,
        reason: `The label ${q(h.name)} looks like ${q(h.m.word)} in the name of this measure.`,
      });
    }
    for (const h of typeHits) {
      selectors.push({
        filter: { types: [h.name] },
        quality: h.m.quality,
        reason: `The issue type ${q(h.name)} looks like ${q(h.m.word)} in the name of this measure.`,
      });
    }
    if (labelHits.length > 1) {
      selectors.push({
        filter: { labelsAny: labelHits.map((h) => h.name) },
        quality: Math.min(...labelHits.map((h) => h.m.quality)) as Quality,
        reason: `The labels ${labelHits.map((h) => q(h.name)).join(', ')} all look like this measure.`,
      });
    }

    if (tsrc.kind === 'field') {
      const fieldHits = numeric
        .map((name) => ({ name, m: matchName(name, allWords) }))
        .filter((x) => x.m.quality > 0)
        .sort((a, b) => b.m.quality - a.m.quality);
      let fieldCands: Array<{ name: string; quality: Quality; reason: string }> = fieldHits.map((h) => ({
        name: h.name,
        quality: h.m.quality,
        reason: `The number field ${q(h.name)} looks like ${q(h.m.word)} in the name of this measure.`,
      }));
      if (fieldCands.length === 0 && numeric.length === 1) {
        fieldCands = [{ name: numeric[0] as string, quality: 1, reason: `${q(numeric[0] as string)} is the only number field on this board.` }];
      }
      // A field can be summed over everything, or only over items that look like this measure.
      const filters: Selector[] = [{ filter: {}, quality: 3, reason: '' }, ...selectors.slice(0, 2)];
      for (const f of fieldCands) {
        for (const sel of filters) {
          candidates.push({
            source: { kind: 'field', field: f.name, agg: tsrc.agg, filter: base(sel.filter, tf.statusCategories), windowOn: tsrc.windowOn },
            quality: f.quality,
            reason: sel.reason ? `${f.reason} ${sel.reason}` : f.reason,
          });
        }
      }
    } else {
      for (const sel of selectors) {
        const strict = { kind: tsrc.kind, filter: base(sel.filter, tf.statusCategories), windowOn: tsrc.windowOn } as SelectingSource;
        candidates.push({ source: strict, quality: sel.quality, reason: sel.reason });
        // Only when the usual status rule finds nothing (a board that never moves work to Done) is it worth
        // offering the same selector in any status.
        const strictOk = evaluate({ id: def.id, label: def.label, source: strict }, id, ctx).status === 'ok';
        if (!strictOk && (tf.statusCategories?.length ?? 0) > 0) {
          candidates.push({
            source: {
              kind: tsrc.kind,
              filter: base(sel.filter, undefined),
              windowOn: tsrc.windowOn === 'resolved' ? 'created' : tsrc.windowOn,
            } as SelectingSource,
            quality: Math.max(1, sel.quality - 1) as Quality,
            reason: `${sel.reason} Counted in any status.`,
          });
        }
      }
    }

    const current = canonicalSource(def.source);
    const seen = new Set<string>([current]);
    const kept: Suggestion[] = [];
    for (const c of candidates) {
      const key = canonicalSource(c.source);
      if (seen.has(key)) continue;
      seen.add(key);
      const result = evaluate({ id: def.id, label: def.label, ...(def.unit ? { unit: def.unit } : {}), source: c.source }, id, ctx);
      if (result.status !== 'ok') continue; // never offer something that would still read as missing
      const matches = selectIssues(c.source, ctx).length;
      if (matches <= 0) continue;
      kept.push({ source: c.source, reason: c.reason, matches, confidence: CONFIDENCE[c.quality as 1 | 2 | 3] });
    }
    kept.sort(
      (a, b) =>
        CONFIDENCE_RANK[b.confidence] - CONFIDENCE_RANK[a.confidence] ||
        b.matches - a.matches ||
        (canonicalSource(a.source) < canonicalSource(b.source) ? -1 : 1),
    );
    out[id] = kept.slice(0, MAX_SUGGESTIONS);
  }
  return out;
}

// ---------------------------------------------------------------------------
// A number somebody typed into a box
// ---------------------------------------------------------------------------

const PLAIN_NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;
const GROUPED_NUMBER = /^[+-]?\d{1,3}(?:,\d{3})+(?:\.\d*)?$/;

/**
 * A figure typed by hand: "120", "1,250", "37.5", -4. Returns null for anything else, including blank text (which
 * Number() would read as 0), hex or exponent forms, "1,2,3", and "37,5" (a decimal comma that stripping commas would
 * silently turn into 375). Thousands commas are only accepted in proper groups of three.
 */
export function parseTypedNumber(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== 'string') return null;
  const t = raw.trim();
  if (!PLAIN_NUMBER.test(t) && !GROUPED_NUMBER.test(t)) return null;
  const n = Number(t.replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

// ---------------------------------------------------------------------------
// validateSource
// ---------------------------------------------------------------------------

export const MAX_LABEL_LENGTH = 255;
export const MAX_TYPE_LENGTH = 60;
export const MAX_FIELD_LENGTH = 120;
export const MAX_LIST_ITEMS = 25;

export type ValidateResult = { ok: true; source: MetricSource } | { ok: false; message: string };

export interface ValidateOptions {
  /** Number-field names accepted even when no issue carries a value yet (e.g. the library's "Participants"). */
  allowFields?: string[];
  /** Sources accepted even without a filter condition (the library defaults, such as "people involved"). */
  allowSources?: MetricSource[];
}

function fail(message: string): ValidateResult {
  return { ok: false, message };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

type StringList = { ok: true; value: string[] } | { ok: false; message: string };

function stringList(v: unknown, what: string, max: number, noSpaces: boolean): StringList {
  if (v === undefined || v === null) return { ok: true, value: [] };
  if (!Array.isArray(v)) return { ok: false, message: `${capitalize(what)} must be a list.` };
  const out: string[] = [];
  for (const item of v) {
    if (typeof item !== 'string') return { ok: false, message: `Each of the ${what} must be text.` };
    const t = item.trim();
    if (t.length === 0) return { ok: false, message: `The ${what} can't include an empty entry.` };
    if (t.length > max) return { ok: false, message: `One of the ${what} is longer than ${max} characters.` };
    if (/[\u0000-\u001f]/.test(t)) return { ok: false, message: `One of the ${what} has a character that isn't allowed.` };
    if (noSpaces && /\s/.test(t)) return { ok: false, message: `Labels can't contain spaces, so "${t}" would never match. Check the label name.` };
    out.push(t);
  }
  const unique = uniq(out);
  if (unique.length > MAX_LIST_ITEMS) return { ok: false, message: `Pick at most ${MAX_LIST_ITEMS} ${what}.` };
  return { ok: true, value: unique };
}

const WINDOWS: WindowOn[] = ['created', 'resolved', 'none'];

/**
 * Check a mapping that came from outside (the form, a stored value) and return a clean copy: unknown keys
 * dropped, strings trimmed, duplicates removed, empty lists removed.
 */
export function validateSource(source: unknown, scan: EpicScan, opts: ValidateOptions = {}): ValidateResult {
  if (!isRecord(source)) return fail('This measure has no definition. Choose how to count it.');
  const kind = source.kind;
  if (kind === 'manual') return { ok: true, source: { kind: 'manual' } };
  if (kind !== 'count' && kind !== 'field' && kind !== 'distinctAssignees') {
    return fail('Choose how to count this measure: items, a number field, people, or entered by hand.');
  }

  const windowOn = source.windowOn;
  if (typeof windowOn !== 'string' || !WINDOWS.includes(windowOn as WindowOn)) {
    return fail('Choose which date places an item in the reporting period: created, resolved, or none.');
  }

  const filterIn = source.filter === undefined || source.filter === null ? {} : source.filter;
  if (!isRecord(filterIn)) return fail('The filter is not valid.');

  const types = stringList(filterIn.types, 'issue types', MAX_TYPE_LENGTH, false);
  if (!types.ok) return fail(types.message);
  const labelsAny = stringList(filterIn.labelsAny, 'labels', MAX_LABEL_LENGTH, true);
  if (!labelsAny.ok) return fail(labelsAny.message);
  const labelsAll = stringList(filterIn.labelsAll, 'labels', MAX_LABEL_LENGTH, true);
  if (!labelsAll.ok) return fail(labelsAll.message);

  let statusCategories: StatusCategory[] = [];
  if (filterIn.statusCategories !== undefined && filterIn.statusCategories !== null) {
    if (!Array.isArray(filterIn.statusCategories)) return fail('The status choice is not valid.');
    for (const c of filterIn.statusCategories) {
      if (c !== 'new' && c !== 'indeterminate' && c !== 'done') return fail('The status choice is not valid.');
    }
    statusCategories = categories(filterIn.statusCategories as StatusCategory[]);
  }

  const filter: IssueFilter = {};
  if (types.value.length > 0) filter.types = types.value;
  if (statusCategories.length > 0) filter.statusCategories = statusCategories;
  if (labelsAny.value.length > 0) filter.labelsAny = labelsAny.value;
  if (labelsAll.value.length > 0) filter.labelsAll = labelsAll.value;
  const hasCondition = Object.keys(filter).length > 0;

  let clean: SelectingSource;
  if (kind === 'field') {
    const field = typeof source.field === 'string' ? source.field.trim() : '';
    if (!field) return fail('Choose the number field to add up.');
    if (field.length > MAX_FIELD_LENGTH) return fail(`The field name is longer than ${MAX_FIELD_LENGTH} characters.`);
    const known = scan.numericFields.some((f) => f.field === field) || (opts.allowFields ?? []).includes(field);
    if (!known) return fail(`Cairn didn't find a number field called "${field}" on this epic's items.`);
    const agg = source.agg === undefined ? 'sum' : source.agg;
    if (agg !== 'sum' && agg !== 'avg' && agg !== 'max') return fail('Choose total, average or highest for the number field.');
    clean = { kind: 'field', field, agg, filter, windowOn: windowOn as WindowOn };
  } else {
    clean = { kind, filter, windowOn: windowOn as WindowOn };
  }

  // "Count everything, whenever" is almost never what someone means for a count: ask for a condition.
  if ((kind === 'count' || kind === 'distinctAssignees') && !hasCondition && windowOn === 'none') {
    const allowed = (opts.allowSources ?? []).some((s) => sameSource(s, clean));
    if (!allowed) return fail('Add at least one condition (issue type, status or label), or count by a date.');
  }
  return { ok: true, source: clean };
}

// ---------------------------------------------------------------------------
// The edit form <-> source (kept pure so the round trip is tested)
// ---------------------------------------------------------------------------

export type FormHow = 'count' | 'field' | 'people' | 'manual';
/** 'keep' preserves a status rule the form can't express (for example "To Do only"). */
export type FormStatus = 'done' | 'open' | 'any' | 'keep';

export interface MeasureForm {
  how: FormHow;
  types: string[];
  status: FormStatus;
  keepStatus: StatusCategory[];
  labels: string[];
  labelMode: 'any' | 'all';
  /** Required labels carried over from a rule that has both "any of" and "all of" labels. */
  keepLabelsAll: string[];
  field: string;
  agg: 'sum' | 'avg' | 'max';
  window: WindowOn;
}

export function emptyForm(): MeasureForm {
  return {
    how: 'count',
    types: [],
    status: 'any',
    keepStatus: [],
    labels: [],
    labelMode: 'any',
    keepLabelsAll: [],
    field: '',
    agg: 'sum',
    window: 'resolved',
  };
}

export function sourceToForm(source: MetricSource): MeasureForm {
  const form = emptyForm();
  if (source.kind === 'manual') return { ...form, how: 'manual', window: 'none' };
  const f = source.filter;
  const cats = categories(f.statusCategories);
  let status: FormStatus = 'keep';
  if (cats.length === 0) status = 'any';
  else if (cats.length === 1 && cats[0] === 'done') status = 'done';
  else if (cats.length === 2 && cats[0] === 'new' && cats[1] === 'indeterminate') status = 'open';
  const any = uniq(f.labelsAny ?? []);
  const all = uniq(f.labelsAll ?? []);
  return {
    ...form,
    how: source.kind === 'count' ? 'count' : source.kind === 'field' ? 'field' : 'people',
    types: uniq(f.types ?? []),
    status,
    keepStatus: status === 'keep' ? cats : [],
    labels: any.length > 0 ? any : all,
    labelMode: any.length === 0 && all.length > 0 ? 'all' : 'any',
    keepLabelsAll: any.length > 0 ? all : [],
    field: source.kind === 'field' ? source.field : '',
    agg: source.kind === 'field' ? source.agg : 'sum',
    window: source.windowOn,
  };
}

export function formToSource(form: MeasureForm): MetricSource {
  if (form.how === 'manual') return { kind: 'manual' };
  const filter: IssueFilter = {};
  if (form.types.length > 0) filter.types = [...form.types];
  if (form.status === 'done') filter.statusCategories = ['done'];
  else if (form.status === 'open') filter.statusCategories = ['new', 'indeterminate'];
  else if (form.status === 'keep' && form.keepStatus.length > 0) filter.statusCategories = [...form.keepStatus];
  if (form.labelMode === 'all') {
    const all = uniq([...form.keepLabelsAll, ...form.labels]);
    if (all.length > 0) filter.labelsAll = all;
  } else {
    if (form.labels.length > 0) filter.labelsAny = [...form.labels];
    if (form.keepLabelsAll.length > 0) filter.labelsAll = [...form.keepLabelsAll];
  }
  if (form.how === 'field') return { kind: 'field', field: form.field, agg: form.agg, filter, windowOn: form.window };
  if (form.how === 'people') return { kind: 'distinctAssignees', filter, windowOn: form.window };
  return { kind: 'count', filter, windowOn: form.window };
}
