import { CAIRN_METRIC_PARAM } from './contracts';
import type { CiNarrative, CiNarrativeFlag, CiResult, CiRow, ReportModel, ReportRow } from './contracts';
import { extractNarratives, narrativeFlagSentence, writtenText } from './narrative';
import { formatNumber, isSnapshotBlock, singularUnit } from './render/adf';
import type { AdfNode } from './render/adf';
import { rowLabel } from './render/model';

type Json = { type?: string; text?: string; content?: Json[]; marks?: { type: string; attrs?: Record<string, unknown> }[]; attrs?: Record<string, unknown> };

const MARKER_RE = new RegExp(`[?&]${CAIRN_METRIC_PARAM}=([^&#]*)`);
const STOP_WORDS = new Set(['or', 'and', 'of', 'to', 'vs', 'versus', 'from', 'out', 'about', 'approx', 'around']);
const NUM_RE =
  /^([+-])?\s?[$£€₹]?(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d{1,3}(?: \d{3})+(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+)\s?(%|[A-Za-z][A-Za-z'.\-/ ]*)?$/;

/** Parse the visible number out of cell text; null when ambiguous. */
export function parseNumber(raw: string): number | null {
  const t = raw
    .normalize('NFKC')
    .replace(/[−‒–]/g, '-')
    .trim();
  const m = NUM_RE.exec(t);
  if (!m) return null;
  const unit = (m[3] ?? '').trim();
  if (unit && unit !== '%') {
    const words = unit.split(/\s+/);
    if (words.length > 3 || words.some((w) => STOP_WORDS.has(w.toLowerCase()))) return null;
  }
  const n = Number((m[2] as string).replace(/[, ]/g, ''));
  if (!Number.isFinite(n)) return null;
  return m[1] === '-' ? -n : n;
}

function markerOf(node: Json): string | null {
  for (const mk of Array.isArray(node.marks) ? node.marks : []) {
    if (!mk || mk.type !== 'link') continue;
    const href = mk.attrs?.href;
    if (typeof href !== 'string') continue;
    const m = MARKER_RE.exec(href);
    if (m) {
      try {
        return decodeURIComponent(m[1] as string);
      } catch {
        return m[1] as string;
      }
    }
  }
  return null;
}

/** Child nodes, tolerating a malformed page (null children, a non-array `content`): a bad page is "not matched", never a crash. */
const kids = (n: Json): Json[] => (Array.isArray(n.content) ? n.content.filter((c): c is Json => typeof c === 'object' && c !== null) : []);

function textOf(n: Json): string {
  if (typeof n !== 'object' || n === null) return '';
  if (n.type === 'text') return typeof n.text === 'string' ? n.text : '';
  if (n.type === 'status') return String(n.attrs?.text ?? '');
  return kids(n).map(textOf).join('');
}
const hasMissingStatus = (n: Json): boolean =>
  (n.type === 'status' && /^missing$/i.test(String(n.attrs?.text ?? '').trim())) || kids(n).some(hasMissingStatus);

interface Occurrence {
  metricId: string;
  text: string;
  missing: boolean;
}
interface PageRow {
  label: string;
  valueText: string;
  missing: boolean;
  isHeader: boolean;
}
const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

function scan(root: unknown): { occ: Occurrence[]; rows: PageRow[] } {
  const occ: Occurrence[] = [];
  const rows: PageRow[] = [];
  const collect = (n: Json, out: { id: string; text: string }[]) => {
    if (n.type === 'text') {
      const id = markerOf(n);
      if (id !== null) out.push({ id, text: typeof n.text === 'string' ? n.text : '' });
    }
    kids(n).forEach((c) => collect(c, out));
  };
  const walk = (n: Json) => {
    if (!n || typeof n !== 'object') return;
    // "Copy-ready answers" and "Evidence appendix" are build-time snapshots that repeat figures: never read them as the page's numbers.
    if (isSnapshotBlock(n)) return;
    if (n.type === 'tableRow') {
      const cells = kids(n);
      const first = cells[0];
      rows.push({
        label: first ? textOf(first) : '',
        valueText: cells[1] ? textOf(cells[1]) : '',
        missing: hasMissingStatus(n),
        isHeader: cells.some((c) => c.type === 'tableHeader'),
      });
      const missing = hasMissingStatus(n);
      const byMetric = new Map<string, { cell0: boolean; texts: string[] }>();
      cells.forEach((cell, i) => {
        const found: { id: string; text: string }[] = [];
        collect(cell, found);
        for (const f of found) {
          const e = byMetric.get(f.id) ?? { cell0: true, texts: [] };
          if (i !== 0) e.cell0 = false;
          e.texts.push(f.text);
          byMetric.set(f.id, e);
        }
      });
      for (const [id, e] of byMetric) {
        // Marker on the label (missing rows): read the value cell instead.
        const t = e.cell0 && cells[1] ? textOf(cells[1]) : e.texts.join('');
        occ.push({ metricId: id, text: t, missing });
      }
      return;
    }
    if (n.type === 'text') {
      const id = markerOf(n);
      if (id !== null) occ.push({ metricId: id, text: typeof n.text === 'string' ? n.text : '', missing: false });
      return;
    }
    kids(n).forEach(walk);
  };
  walk(root as Json);
  return { occ, rows };
}

function equal(ledger: number, page: number): boolean {
  if (Number.isInteger(ledger)) return page === ledger;
  return Math.abs(page - ledger) <= 1e-9 * Math.max(Math.abs(ledger), Math.abs(page));
}

// ---------------------------------------------------------------------------
// Written answers
// ---------------------------------------------------------------------------

/**
 * Figures typed into the narrative answers are checked too: "230 children" in a story of change must be a number Jira
 * backs. Only a digit number immediately followed by a unit word the report uses is looked at. Numbers written as words
 * ("two workshops") are deliberately NOT checked: reading them reliably is guesswork, and the popup says so.
 */
const NUMBER_SRC = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?`;
/**
 * A word before the number that makes it a label, not a count: "Year 3 children" is a class, not 3 children.
 * Capitalized label words always count as labels ("Term 2 volunteers"). Lowercase ones only for the small numbers a
 * label would carry ("year 3 children"), so "this term 230 children" is still checked.
 */
const LABEL_WORDS = new Set([
  'year', 'grade', 'class', 'term', 'week', 'level', 'form', 'stage', 'phase', 'group', 'page', 'step', 'number',
  'no', 'day', 'room', 'table', 'quarter', 'q', 'tier', 'cohort', 'module', 'unit', 'session', 'version', 'ward',
]);
const SMALL_LABEL_MAX = 13;

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

interface UnitFamily {
  key: string; // singular, lower case
  display: string; // the ledger's own wording, e.g. "children"
}

function unitFamilies(ledger: ReportModel): Map<string, UnitFamily> {
  const byWord = new Map<string, UnitFamily>();
  for (const s of ledger.sections)
    for (const r of s.rows) {
      const unit = r.result.unit?.trim();
      if (!unit || unit === '%') continue;
      const fam: UnitFamily = { key: singularUnit(unit).toLowerCase(), display: unit };
      for (const w of [unit.toLowerCase(), fam.key]) if (!byWord.has(w)) byWord.set(w, fam);
    }
  return byWord;
}

const yearLike = (raw: string, n: number): boolean => !raw.includes(',') && Number.isInteger(n) && n >= 1900 && n <= 2100;

/** Compare every figure typed under a narrative heading with the ledger's measures that share its unit. */
export function checkNarratives(input: { pageAdf: unknown; ledger: ReportModel }): CiNarrative | undefined {
  let adf = input.pageAdf;
  if (typeof adf === 'string') {
    try {
      adf = JSON.parse(adf);
    } catch {
      return undefined;
    }
  }
  const items = input.ledger.sections.flatMap((s) => s.narratives.map((n) => ({ id: n.item.id, heading: n.item.heading.trim() || 'Narrative' })));
  if (items.length === 0) return undefined;
  const kept = extractNarratives(adf, items);
  const families = unitFamilies(input.ledger);
  if (families.size === 0 && Object.keys(kept).length === 0) return undefined;

  // Longest unit words first, so "book drops" wins over a shorter word it contains.
  const words = [...families.keys()].sort((a, b) => b.length - a.length);
  const re =
    words.length === 0
      ? null
      : new RegExp(`(?<![\\w.,/:+\\-$£€₹#])(${NUMBER_SRC})[ \u00a0](${words.map(escapeRe).join('|')})(?![\\p{L}\\p{N}])`, 'giu');

  let checked = 0;
  let sawText = false;
  const flags: CiNarrativeFlag[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const nodes = kept[item.id];
    if (!nodes) continue;
    const text = writtenText(nodes as AdfNode[]);
    if (!text) continue;
    sawText = true;
    if (!re) continue;
    for (const m of text.matchAll(re)) {
      const raw = m[1] as string;
      const n = Number(raw.replace(/,/g, ''));
      const fam = families.get((m[2] as string).toLowerCase());
      if (!fam || !Number.isFinite(n)) continue;
      // A bounded window: label words are short, and an unbounded `([A-Za-z]+)\s*$` scan is quadratic on a long run of letters.
      const before = /([A-Za-z]+)\s*$/.exec(text.slice(Math.max(0, m.index - 40), m.index))?.[1];
      if (before && LABEL_WORDS.has(before.toLowerCase()) && !raw.includes(',')) {
        if (/^[A-Z]/.test(before) || (Number.isInteger(n) && n <= SMALL_LABEL_MAX)) continue;
      }

      const backed: Array<{ label: string; value: number }> = [];
      const bySeen = new Set<string>();
      for (const s of input.ledger.sections)
        for (const r of s.rows) {
          const res = r.result;
          if (res.status !== 'ok' || res.value === null || !res.unit || bySeen.has(res.metricId)) continue;
          if (singularUnit(res.unit).toLowerCase() !== fam.key) continue;
          bySeen.add(res.metricId);
          backed.push({ label: rowLabel(r), value: res.value });
        }
      const isBacked = backed.some((b) => equal(b.value, n));
      // A bare year ("in 2026 sessions ran...") is a date, not a count, unless it happens to be a figure Jira backs.
      if (!isBacked && yearLike(raw, n)) continue;
      checked++;
      if (isBacked) continue;
      const k = `${item.id}|${n}|${fam.key}`;
      if (seen.has(k)) continue;
      seen.add(k);
      flags.push({ heading: item.heading, said: `${raw} ${m[2]}`, number: n, unit: fam.display, backed });
    }
  }
  return sawText ? { checked, flags } : undefined;
}

export function check(input: { pageAdf: unknown; ledger: ReportModel; checkedAt: string }): CiResult {
  let adf = input.pageAdf;
  if (typeof adf === 'string') {
    try {
      adf = JSON.parse(adf);
    } catch {
      adf = null;
    }
  }
  const { occ, rows: pageRows } = scan(adf);

  const seen = new Set<string>();
  const ledgerRows: ReportRow[] = [];
  for (const s of input.ledger.sections)
    for (const r of s.rows)
      if (!seen.has(r.result.metricId)) {
        seen.add(r.result.metricId);
        ledgerRows.push(r);
      }

  const out: CiRow[] = [];
  const details: string[] = [];
  const unlinked: string[] = [];
  const absent: string[] = [];
  const show = (v: number | null, t: string | null) => (v !== null ? formatNumber(v) : `"${t ?? ''}"`);

  for (const lr of ledgerRows) {
    const r = lr.result;
    const label = rowLabel(lr);
    const ledgerOk = r.status === 'ok' && r.value !== null;
    const ledgerValue = ledgerOk ? (r.value as number) : null;
    const base = { metricId: r.metricId, label, ledgerValue, evidence: r.evidence };
    const mine = occ.filter((o) => o.metricId === r.metricId);

    if (mine.length > 0) {
      const evals = mine.map((o) => {
        const v = o.missing ? null : parseNumber(o.text);
        let good: boolean;
        if (!ledgerOk) good = o.missing;
        else good = v !== null && equal(ledgerValue as number, v);
        return { o, v, good };
      });
      const pick = evals.find((e) => !e.good) ?? evals[0]!;
      const pageText = pick.o.missing ? 'Missing' : pick.o.text;
      if (pick.good) {
        out.push({ ...base, pageValue: pick.v, pageText, status: 'match' });
      } else {
        out.push({ ...base, pageValue: pick.v, pageText, status: 'mismatch' });
        const says = pick.o.missing ? 'Missing' : show(pick.v, pick.o.text.trim());
        const jira = ledgerOk ? formatNumber(ledgerValue as number) : 'no value yet';
        details.push(`${label} says ${says}, Jira says ${jira}`);
      }
      continue;
    }

    const found = pageRows.find((p) => !p.isHeader && norm(p.label) === norm(label));
    if (found) {
      const v = found.missing ? null : parseNumber(found.valueText);
      if (ledgerOk && v !== null && !equal(ledgerValue as number, v)) {
        out.push({ ...base, pageValue: v, pageText: found.valueText, status: 'mismatch' });
        details.push(`${label} says ${formatNumber(v)}, Jira says ${formatNumber(ledgerValue as number)}`);
      } else {
        out.push({ ...base, pageValue: v, pageText: found.valueText, status: 'unlinked' });
        unlinked.push(label);
      }
    } else if (ledgerOk) {
      out.push({ ...base, pageValue: null, pageText: null, status: 'missingOnPage' });
      absent.push(label);
    }
  }

  const tableMismatches = out.filter((r) => r.status === 'mismatch').length;
  const checked = out.filter((r) => r.status === 'match' || r.status === 'mismatch').length;
  const narrative = checkNarratives({ pageAdf: adf, ledger: input.ledger });
  const flags = narrative?.flags ?? [];
  const mismatches = tableMismatches + flags.length;
  for (const f of flags) details.push(narrativeFlagSentence(f));
  const status: CiResult['status'] = mismatches > 0 ? 'fail' : unlinked.length > 0 ? 'unknown' : 'pass';

  const parts: string[] = [];
  if (mismatches > 0) {
    parts.push(
      mismatches === 1
        ? `1 number on this page isn't backed by Jira: ${details.join('; ')}.`
        : `${mismatches} numbers on this page aren't backed by Jira: ${details.join('; ')}.`,
    );
  } else if (unlinked.length === 0) {
    parts.push(
      checked === 0
        ? 'No numbers to check on this page.'
        : checked === 1
          ? 'The 1 number on this page matches Jira.'
          : `All ${checked} numbers match Jira.`,
    );
  }
  if (unlinked.length > 0) {
    parts.push(
      `${unlinked.length} ${unlinked.length === 1 ? 'number' : 'numbers'} could not be verified because the Jira link was removed: ${unlinked.join(', ')}.`,
    );
  }
  if (absent.length > 0) {
    parts.push(
      `${absent.length} ${absent.length === 1 ? 'measure' : 'measures'} from the report ${absent.length === 1 ? "isn't" : "aren't"} on this page: ${absent.join(', ')}.`,
    );
  }
  if (narrative && flags.length === 0 && narrative.checked > 0) {
    const n = narrative.checked;
    parts.push(`${n} ${n === 1 ? 'figure' : 'figures'} in the written answers ${checked > 0 ? 'also ' : ''}${n === 1 ? 'matches' : 'match'} Jira.`);
  }

  return {
    status,
    checked,
    mismatches,
    rows: out,
    checkedAt: input.checkedAt,
    summary: parts.join(' '),
    ...(narrative ? { narrative } : {}),
  };
}
