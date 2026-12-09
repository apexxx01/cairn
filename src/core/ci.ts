import { CAIRN_METRIC_PARAM } from './contracts';
import type { CiResult, CiRow, ReportModel, ReportRow } from './contracts';
import { formatNumber } from './render/adf';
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
  for (const mk of node.marks ?? []) {
    if (mk.type !== 'link') continue;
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

function textOf(n: Json): string {
  if (n.type === 'text') return n.text ?? '';
  if (n.type === 'status') return String(n.attrs?.text ?? '');
  return (n.content ?? []).map(textOf).join('');
}
const hasMissingStatus = (n: Json): boolean =>
  (n.type === 'status' && /^missing$/i.test(String(n.attrs?.text ?? '').trim())) ||
  (n.content ?? []).some(hasMissingStatus);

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
      if (id !== null) out.push({ id, text: n.text ?? '' });
    }
    (n.content ?? []).forEach((c) => collect(c, out));
  };
  const walk = (n: Json) => {
    if (!n || typeof n !== 'object') return;
    if (n.type === 'tableRow') {
      const cells = n.content ?? [];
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
      if (id !== null) occ.push({ metricId: id, text: n.text ?? '', missing: false });
      return;
    }
    (n.content ?? []).forEach(walk);
  };
  walk(root as Json);
  return { occ, rows };
}

function equal(ledger: number, page: number): boolean {
  if (Number.isInteger(ledger)) return page === ledger;
  return Math.abs(page - ledger) <= 1e-9 * Math.max(Math.abs(ledger), Math.abs(page));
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

  const mismatches = out.filter((r) => r.status === 'mismatch').length;
  const checked = out.filter((r) => r.status === 'match' || r.status === 'mismatch').length;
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

  return { status, checked, mismatches, rows: out, checkedAt: input.checkedAt, summary: parts.join(' ') };
}
