/**
 * Funders a charity adds itself ("Add a funder").
 *
 * A custom funder is an ordinary FunderProfile: one section of measures picked from the metric library (with the
 * funder's own wording if the user typed it), and one section of written-answer questions. Everything downstream
 * (engine, render, Report CI, narrative, Rovo) sees the same shape it sees for the built-in funders.
 *
 * Pure: no Forge imports, no clock, no randomness (the caller passes the id). Everything that comes from outside
 * (the form, a stored value, an issue property anyone with edit rights can change) goes through
 * `validateCustomFunder`, which returns a clean profile or a list of plain-language problems. It never throws.
 */
import type { FunderProfile, ProfileMetricItem, ProfileNarrativeItem } from './contracts';
import { METRIC_LIBRARY, PROFILES } from './profiles';

// ---------------------------------------------------------------------------
// Limits (sized so one funder fits a 32 KB issue property many times over, and ten fit one KVS value)
// ---------------------------------------------------------------------------

export const MAX_CUSTOM_FUNDERS = 10;
export const MAX_FUNDER_NAME = 60;
export const MIN_MEASURES = 1;
export const MAX_MEASURES = 12;
export const MAX_LABEL = 80;
export const MAX_QUESTIONS = 6;
export const MAX_QUESTION = 300;
/** A question becomes its own heading on the page; longer questions are cut at a word boundary. */
export const MAX_HEADING = 60;
/** Largest a single stored profile may serialize to, in UTF-8 bytes (an issue property holds 32 KB). */
export const MAX_PROFILE_BYTES = 16_000;
/** Largest the whole site list may serialize to (a KVS value holds 240 KiB). */
export const MAX_LIBRARY_BYTES = 200_000;

export const CUSTOM_ID_PATTERN = /^custom_[a-z0-9]{8}$/;
const ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

export const isCustomFunderId = (id: unknown): id is string => typeof id === 'string' && CUSTOM_ID_PATTERN.test(id);

/** A fresh id from any source of numbers in [0, 1). Never collides with a built-in id (they have no digits-only tail). */
export function newCustomFunderId(random: () => number): string {
  let tail = '';
  for (let i = 0; i < 8; i++) tail += ID_ALPHABET[Math.min(ID_ALPHABET.length - 1, Math.floor(random() * ID_ALPHABET.length))];
  return `custom_${tail}`;
}

// ---------------------------------------------------------------------------
// Text cleaning
// ---------------------------------------------------------------------------

// Character classes are built from code points (not written as escapes) so no editor or tool can mangle them.
const ch = (n: number): string => String.fromCodePoint(n);
const classOf = (ranges: ReadonlyArray<readonly [number, number]>): string => ranges.map(([a, b]) => (a === b ? ch(a) : `${ch(a)}-${ch(b)}`)).join('');
const HI = `${String.fromCharCode(0xd800)}-${String.fromCharCode(0xdbff)}`;
const LO = `${String.fromCharCode(0xdc00)}-${String.fromCharCode(0xdfff)}`;
const LONE_SURROGATE = new RegExp(`[${HI}](?![${LO}])|(?<![${HI}])[${LO}]`, 'g');
const CONTROL = new RegExp(`[${classOf([[0x00, 0x1f], [0x7f, 0x9f], [0x2028, 0x2029]])}]`, 'gu');
// Zero-width, bidi, soft hyphen, filler and tag characters: they change how text reads without showing up.
const INVISIBLE = new RegExp(
  `[${classOf([[0xad, 0xad], [0x34f, 0x34f], [0x61c, 0x61c], [0x115f, 0x1160], [0x17b4, 0x17b5], [0x180b, 0x180e], [0x200b, 0x200f], [0x202a, 0x202e], [0x2060, 0x206f], [0x3164, 0x3164], [0xfeff, 0xfeff], [0xffa0, 0xffa0], [0xfff9, 0xfffb], [0xe0000, 0xe007f]])}]`,
  'gu',
);

/** Longest raw input we will even look at; anything past this is rejected before any regex runs. */
const RAW_CAP = 4_000;

/**
 * Makes text safe for a page and a stored value: lone surrogates and invisible marks are dropped, control characters
 * become spaces, whitespace collapses to single spaces, the result is trimmed and NFC-normalized.
 * Returns null when it is not a string or is absurdly long.
 */
export function cleanText(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > RAW_CAP) return null;
  return raw
    .replace(LONE_SURROGATE, '')
    .replace(INVISIBLE, '')
    .replace(CONTROL, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .normalize('NFC');
}

const codePoints = (s: string): number => Array.from(s).length;
const bytesOf = (v: unknown): number => new TextEncoder().encode(JSON.stringify(v)).length;
const fold = (s: string): string => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

export interface CustomFunderMeasureInput {
  metricId?: unknown;
  /** The funder's own wording. Blank or missing keeps Cairn's wording. */
  label?: unknown;
  /** Defaults to true: the funder asks for it, so a gap in it should show as missing. */
  required?: unknown;
}

export interface CustomFunderInput {
  name?: unknown;
  measures?: unknown;
  questions?: unknown;
}

export interface FunderProblem {
  /** Where it went wrong: "name", "measures", "measures.2.label", "questions.1" ... for the form to point at. */
  field: string;
  message: string;
}

export type FunderValidation = { ok: true; profile: FunderProfile } | { ok: false; problems: FunderProblem[] };

export interface ValidateContext {
  /** The id the profile will have (see newCustomFunderId), or the stored id when re-checking a stored profile. */
  id: string;
  /** Custom funders that already exist on this site, for the duplicate-name check. Leave out the one being re-checked. */
  existing?: ReadonlyArray<Pick<FunderProfile, 'id' | 'name' | 'shortName'>>;
}

const has = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** "Which of these figures does the funder ask for?" -> a heading that fits a page: whole question, or cut at a word. */
export function headingFor(question: string): string {
  const chars = Array.from(question);
  if (chars.length <= MAX_HEADING) return question;
  const cut = chars.slice(0, MAX_HEADING - 1).join('');
  const atWord = cut.lastIndexOf(' ');
  const kept = (atWord >= 20 ? cut.slice(0, atWord) : cut).replace(/[\s,;:.\-]+$/u, '');
  return `${kept}…`;
}

export function validateCustomFunder(input: unknown, ctx: ValidateContext): FunderValidation {
  const problems: FunderProblem[] = [];
  const add = (field: string, message: string) => problems.push({ field, message });
  const src: CustomFunderInput = isRecord(input) ? input : {};

  if (!CUSTOM_ID_PATTERN.test(ctx.id)) add('id', 'That funder has an invalid id.');

  // ---- name ----
  const name = cleanText(src.name);
  if (name === null || name.length === 0) {
    add('name', 'Give the funder a name.');
  } else if (codePoints(name) > MAX_FUNDER_NAME) {
    add('name', `Keep the funder name to ${MAX_FUNDER_NAME} characters or fewer.`);
  } else {
    const same = (o: { name: string; shortName: string }) => fold(o.name) === fold(name) || fold(o.shortName) === fold(name);
    if (PROFILES.some(same)) add('name', 'A built-in funder already has that name. Add something that tells them apart.');
    else if ((ctx.existing ?? []).some((e) => e.id !== ctx.id && same(e))) add('name', 'You already added a funder with that name.');
  }

  // ---- measures ----
  const measures: ProfileMetricItem[] = [];
  if (!Array.isArray(src.measures)) {
    add('measures', 'Pick at least one measure the funder asks about.');
  } else if (src.measures.length < MIN_MEASURES) {
    add('measures', 'Pick at least one measure the funder asks about.');
  } else if (src.measures.length > MAX_MEASURES) {
    add('measures', `Pick at most ${MAX_MEASURES} measures.`);
  } else {
    const seenIds = new Set<string>();
    const seenLabels = new Map<string, number>();
    src.measures.forEach((raw: unknown, i: number) => {
      const at = `measures.${i}`;
      const m: CustomFunderMeasureInput = isRecord(raw) ? raw : {};
      const id = typeof m.metricId === 'string' ? m.metricId : '';
      if (!id || !has(METRIC_LIBRARY, id)) {
        add(`${at}.metricId`, 'That measure is not one Cairn can count.');
        return;
      }
      if (seenIds.has(id)) {
        add(`${at}.metricId`, `"${(METRIC_LIBRARY[id] as { label: string }).label}" is listed twice.`);
        return;
      }
      seenIds.add(id);
      const def = METRIC_LIBRARY[id] as { label: string };

      let label: string | undefined;
      if (m.label !== undefined && m.label !== null) {
        const cleaned = cleanText(m.label);
        if (cleaned === null) {
          add(`${at}.label`, 'That wording is not text Cairn can use.');
          return;
        }
        if (codePoints(cleaned) > MAX_LABEL) {
          add(`${at}.label`, `Keep each measure's wording to ${MAX_LABEL} characters or fewer.`);
          return;
        }
        if (cleaned.length > 0 && cleaned !== def.label) label = cleaned;
      }
      if (m.required !== undefined && typeof m.required !== 'boolean') {
        add(`${at}.required`, 'Say whether the funder requires this measure.');
        return;
      }

      const shown = fold(label ?? def.label);
      if (seenLabels.has(shown)) {
        add(`${at}.label`, `Two measures would both read "${label ?? def.label}". Use different wording for one of them.`);
        return;
      }
      seenLabels.set(shown, i);
      const required = m.required === undefined ? true : m.required;
      measures.push(label === undefined ? { kind: 'metric', metricId: id, required } : { kind: 'metric', metricId: id, required, label });
    });
  }

  // ---- questions ----
  const narratives: ProfileNarrativeItem[] = [];
  const rawQuestions = src.questions === undefined || src.questions === null ? [] : src.questions;
  if (!Array.isArray(rawQuestions)) {
    add('questions', 'The written questions are not in a form Cairn can read.');
  } else if (rawQuestions.length > MAX_QUESTIONS * 4) {
    // Blank boxes are ignored below, so a few extra are fine; a flood is not.
    add('questions', `Add at most ${MAX_QUESTIONS} written questions.`);
  } else {
    const seenQ = new Set<string>();
    const seenHeadings = new Set<string>();
    rawQuestions.forEach((raw: unknown, i: number) => {
      const at = `questions.${i}`;
      const q = cleanText(raw);
      if (q === null) {
        add(at, 'That question is not text Cairn can use.');
        return;
      }
      if (q.length === 0) return; // an empty box is just not a question
      if (codePoints(q) > MAX_QUESTION) {
        add(at, `Keep each question to ${MAX_QUESTION} characters or fewer.`);
        return;
      }
      const f = fold(q);
      if (seenQ.has(f)) {
        add(at, 'You already added that question.');
        return;
      }
      seenQ.add(f);
      let heading = headingFor(q);
      // Two long questions can start the same way; the page needs headings that tell them apart.
      for (let n = 2; seenHeadings.has(fold(heading)); n++) heading = `${headingFor(q).replace(/…$/u, '')} (${n})`;
      seenHeadings.add(fold(heading));
      narratives.push({ kind: 'narrative', id: `q${narratives.length + 1}`, heading, prompt: q, required: false });
    });
    if (narratives.length > MAX_QUESTIONS) add('questions', `Add at most ${MAX_QUESTIONS} written questions.`);
  }

  if (problems.length > 0 || name === null) return { ok: false, problems };

  const profile: FunderProfile = {
    id: ctx.id,
    name,
    shortName: name,
    cadence: 'quarterly',
    sections: [
      { title: 'Figures', items: measures },
      ...(narratives.length > 0 ? [{ title: 'Written answers', items: narratives }] : []),
    ],
  };
  if (bytesOf(profile) > MAX_PROFILE_BYTES) {
    return { ok: false, problems: [{ field: 'name', message: 'That funder is too large to store. Shorten the wording or the questions.' }] };
  }
  return { ok: true, profile };
}

// ---------------------------------------------------------------------------
// Round trip: a stored profile back into the form's shape, and a stored value back into a trusted profile
// ---------------------------------------------------------------------------

/** What the form would have sent to produce this profile. */
export function toInput(profile: FunderProfile): { name: string; measures: Array<{ metricId: string; label?: string; required: boolean }>; questions: string[] } {
  const items = profile.sections.flatMap((s) => s.items);
  return {
    name: profile.name,
    measures: items.flatMap((i) => (i.kind === 'metric' ? [{ metricId: i.metricId, required: i.required, ...(i.label !== undefined ? { label: i.label } : {}) }] : [])),
    questions: items.flatMap((i) => (i.kind === 'narrative' ? [i.prompt] : [])),
  };
}

/**
 * A profile read back from storage is data, not trust: anyone who can edit the epic can edit its issue properties.
 * Rebuild it from its parts through the same validator. Returns null when it no longer passes.
 */
export function parseStoredFunder(raw: unknown): FunderProfile | null {
  if (!isRecord(raw) || !isCustomFunderId(raw.id) || !Array.isArray(raw.sections)) return null;
  try {
    const items = (raw.sections as unknown[]).flatMap((s) => (isRecord(s) && Array.isArray(s.items) ? (s.items as unknown[]) : []));
    const measures = items.flatMap((i) => (isRecord(i) && i.kind === 'metric' ? [{ metricId: i.metricId, label: i.label, required: i.required }] : []));
    const questions = items.flatMap((i) => (isRecord(i) && i.kind === 'narrative' ? [i.prompt] : []));
    const v = validateCustomFunder({ name: raw.name, measures, questions }, { id: raw.id as string });
    return v.ok ? v.profile : null;
  } catch {
    return null;
  }
}

/** The whole site list, re-validated: entries that no longer pass are dropped, duplicates by id are dropped. */
export function parseStoredLibrary(raw: unknown): FunderProfile[] {
  if (!Array.isArray(raw)) return [];
  const out: FunderProfile[] = [];
  for (const r of raw) {
    const p = parseStoredFunder(r);
    if (p && !out.some((o) => o.id === p.id)) out.push(p);
    if (out.length >= MAX_CUSTOM_FUNDERS) break;
  }
  return out;
}

/** Can one more funder be added to a list of this size, and will the list still fit its storage? */
export function capacityProblem(existing: readonly FunderProfile[], adding?: FunderProfile): string | null {
  if (existing.length >= MAX_CUSTOM_FUNDERS) {
    return `You can add up to ${MAX_CUSTOM_FUNDERS} funders. Remove one you no longer report to first.`;
  }
  if (adding && bytesOf([...existing, adding]) > MAX_LIBRARY_BYTES) {
    return 'Your added funders take up all the space Cairn has to store them. Remove one first.';
  }
  return null;
}
