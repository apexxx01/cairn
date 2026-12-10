import { CAIRN_METRIC_PARAM } from '../contracts';
import type { MetricResult, ReportModel, ReportRow } from '../contracts';
import { rowLabel } from './model';

export interface AdfMark {
  type: 'link' | 'strong' | 'em' | 'textColor';
  attrs?: Record<string, unknown>;
}
export interface AdfNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: AdfNode[];
  text?: string;
  marks?: AdfMark[];
}
export interface AdfDoc {
  type: 'doc';
  version: 1;
  content: AdfNode[];
}

// ---------------------------------------------------------------------------
// Number formatting (lossless within CI tolerance, tidy for humans)
// ---------------------------------------------------------------------------

function groupThousands(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** 1204 -> "1,204"; 12.5 -> "12.5"; never loses more than 1e-9 relative precision. */
export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return String(value);
  const neg = value < 0;
  const abs = Math.abs(value);
  let body: string;
  if (Number.isInteger(abs)) {
    body = groupThousands(BigInt(abs).toString());
  } else {
    let fixed: string | null = null;
    for (let d = 1; d <= 6; d++) {
      const s = abs.toFixed(d);
      if (Math.abs(Number(s) - abs) <= 1e-9 * abs) {
        fixed = s;
        break;
      }
    }
    if (fixed === null) {
      const s = String(abs);
      fixed = s.includes('e') ? abs.toFixed(20).replace(/0+$/, '') : s;
    }
    const [i = '0', f] = fixed.split('.');
    body = f !== undefined && f !== '' ? `${groupThousands(i)}.${f.replace(/0+$/, '') || '0'}` : groupThousands(i);
    if (body.endsWith('.0')) body = body.slice(0, -2);
  }
  return neg ? `-${body}` : body;
}

/** The visible text of an ok value cell: "1,204 children", "12.5%". */
export function valueText(value: number, unit: string | null): string {
  const n = formatNumber(value);
  if (!unit) return n;
  return unit === '%' ? `${n}%` : `${n} ${value === 1 ? singularUnit(unit) : unit}`;
}

const IRREGULAR_SINGULAR: Record<string, string> = { children: 'child', people: 'person' };

/** "volunteers" -> "volunteer", "book drops" -> "book drop", "children" -> "child": so a count of 1 reads right. */
export function singularUnit(unit: string): string {
  const words = unit.split(' ');
  const last = words.pop() as string;
  const irregular = IRREGULAR_SINGULAR[last.toLowerCase()];
  const one = irregular ?? (/s$/i.test(last) && !/ss$/i.test(last) ? last.slice(0, -1) : last);
  return [...words, one].join(' ');
}

// ---------------------------------------------------------------------------
// Link helpers
// ---------------------------------------------------------------------------

/** Append `cairnMetric=<id>` to a URL, before any #fragment, using ? or & as needed. */
export function withMetricParam(url: string, metricId: string): string {
  const hashAt = url.indexOf('#');
  const base = hashAt === -1 ? url : url.slice(0, hashAt);
  const hash = hashAt === -1 ? '' : url.slice(hashAt);
  const sep = base.includes('?') ? (/[?&]$/.test(base) ? '' : '&') : '?';
  return `${base}${sep}${CAIRN_METRIC_PARAM}=${encodeURIComponent(metricId)}${hash}`;
}

/**
 * The one gate for any address that becomes a link mark in the page: plain http(s) only. Returns the normalised
 * address (lower-case scheme and host, characters percent-encoded) or null. Rejects javascript:, data:, vbscript:,
 * file:, relative and scheme-less text, anything with whitespace or control characters inside, embedded
 * user:password@ credentials (a spoofing trick), and addresses over `maxLength`. The default cap is generous because Cairn's own Jira search links can be long (25 labels of 255
 * characters, percent-encoded); the hand-typed link box passes a tighter 500.
 */
export function httpUrlOrNull(raw: unknown, maxLength = 100_000): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (s.length === 0 || s.length > maxLength) return null;
  if (!/^https?:\/\//i.test(s)) return null;
  if (/[\s\u0000-\u001f\u007f-\u009f\u2028\u2029\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/.test(s)) return null;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if ((u.protocol !== 'http:' && u.protocol !== 'https:') || u.hostname === '' || u.username !== '' || u.password !== '') return null;
  return u.href;
}

function trimSlash(s: string): string {
  return s.replace(/\/+$/, '');
}

const text = (t: string, marks?: AdfMark[]): AdfNode => {
  const node: AdfNode = { type: 'text', text: t.length > 0 ? t : ' ' };
  if (marks && marks.length > 0) node.marks = marks;
  return node;
};
const link = (href: string): AdfMark => ({ type: 'link', attrs: { href } });
const para = (...content: AdfNode[]): AdfNode =>
  content.length > 0 ? { type: 'paragraph', content } : { type: 'paragraph' };

const MISSING_REASON: Record<string, string> = {
  noData: 'No data in Jira yet',
  unmapped: 'Not measured yet',
  noValue: 'Needs a value',
};

// ---------------------------------------------------------------------------
// Renderer
// ---------------------------------------------------------------------------

/** Shown inside the "Work not counted" box so a funder or a new colleague knows this is not an error. */
export const NOT_COUNTED_EXPLAINER =
  'These work items sit under the program but none of the numbers above counted them. That is not an error: each number counts only the items that match its rule (see its Evidence line). Subtasks, other labels and work still in progress usually land here.';

export function toAdf(model: ReportModel, opts: { siteBaseUrl: string; keep?: Record<string, AdfNode[]> }): AdfDoc {
  const site = trimSlash(opts.siteBaseUrl);
  const browse = (key: string) => `${site}/browse/${encodeURIComponent(key)}`;
  let statusSeq = 0;

  const markerHref = (r: MetricResult): string =>
    withMetricParam(httpUrlOrNull(r.evidence.url) ?? browse(model.epicKey), r.metricId);

  const evidenceCell = (r: MetricResult): AdfNode => {
    const inline: AdfNode[] = [];
    const note =
      r.evidence.note ??
      (r.status === 'ok'
        ? r.evidence.issueKeys.length > 0
          ? `${r.evidence.issueKeys.length}${r.evidence.truncated ? '+' : ''} Jira issues`
          : r.evidence.jql === null
            ? 'Entered by hand'
            : 'Counted from Jira'
        : 'No evidence yet');
    inline.push(text(note));
    const evidenceHref = httpUrlOrNull(r.evidence.url);
    if (evidenceHref) {
      inline.push(text(' '));
      inline.push(text('View in Jira', [link(evidenceHref)]));
    }
    return { type: 'tableCell', content: [para(...inline)] };
  };

  const rowNodes = (row: ReportRow): AdfNode => {
    const r = row.result;
    const label = rowLabel(row);
    const ok = r.status === 'ok' && r.value !== null;
    let labelCell: AdfNode;
    let valueCell: AdfNode;
    if (ok) {
      labelCell = { type: 'tableCell', content: [para(text(label))] };
      valueCell = {
        type: 'tableCell',
        content: [para(text(valueText(r.value as number, r.unit), [link(markerHref(r))]))],
      };
    } else {
      // The label carries the marker so CI can still find a missing row.
      labelCell = { type: 'tableCell', content: [para(text(label, [link(markerHref(r))]))] };
      const inline: AdfNode[] = [
        {
          type: 'status',
          attrs: { text: 'Missing', color: 'red', localId: `cairn-status-${++statusSeq}` },
        },
        text(` ${MISSING_REASON[r.reason ?? 'noValue'] ?? MISSING_REASON.noValue}`),
      ];
      if (r.gapTaskKey) {
        inline.push(text(' · Task '));
        inline.push(text(r.gapTaskKey, [link(browse(r.gapTaskKey))]));
      }
      valueCell = { type: 'tableCell', content: [para(...inline)] };
    }
    return { type: 'tableRow', content: [labelCell, valueCell, evidenceCell(r)] };
  };

  const headerRow: AdfNode = {
    type: 'tableRow',
    content: ['Measure', 'Value', 'Evidence'].map((h) => ({
      type: 'tableHeader',
      content: [para(text(h, [{ type: 'strong' }]))],
    })),
  };

  const content: AdfNode[] = [];

  // 1. Provenance panel
  content.push({
    type: 'panel',
    attrs: { panelType: 'info' },
    content: [
      para(
        text('Built by Cairn from '),
        text(model.epicKey, [link(browse(model.epicKey))]),
        text(
          ` · ${model.period.label} · ${model.readiness.pct}% ready · generated ${model.generatedAt.slice(0, 10)}`,
        ),
      ),
    ],
  });

  if (model.isSample) {
    content.push({
      type: 'panel',
      attrs: { panelType: 'warning' },
      content: [para(text('Sample data. ', [{ type: 'strong' }]), text('This report was built from made-up work in Cairn\u2019s sample program. Do not present it as real.'))],
    });
  }

  // 2 + 3. Sections
  for (const section of model.sections) {
    content.push({
      type: 'heading',
      attrs: { level: 2 },
      content: [text(section.title.trim() || 'Untitled section')],
    });
    if (section.rows.length > 0) {
      content.push({
        type: 'table',
        attrs: { isNumberColumnEnabled: false, layout: 'default' },
        content: [headerRow, ...section.rows.map(rowNodes)],
      });
    }
    for (const n of section.narratives) {
      content.push({
        type: 'heading',
        attrs: { level: 3 },
        content: [text(n.item.heading.trim() || 'Narrative')],
      });
      const kept = opts.keep?.[n.item.id];
      if (kept && kept.length > 0) {
        content.push(...kept);
      } else if (n.text === null) {
        // A note box for the prompt and an empty line under it, so what a person types is plain text
        // instead of inheriting the prompt's grey italics.
        content.push({
          type: 'panel',
          attrs: { panelType: 'note' },
          content: [para(text(`Write your answer here. The funder asks: ${n.item.prompt.trim()}`))],
        });
        content.push({ type: 'paragraph', content: [] });
      } else {
        const paras = n.text
          .split(/\n\s*\n/) // a blank line starts a new paragraph; single line breaks are joined below (linear: no \s*\n regex)
          .map((p) => p.split('\n').map((line) => line.trim()).filter((line) => line.length > 0).join(' '))
          .filter((p) => p.length > 0);
        for (const p of paras) content.push(para(text(p)));
      }
    }
  }

  // 4. Honesty about messy boards
  const u = model.unclassified;
  if (u.count > 0) {
    content.push({ type: 'rule' });
    const inner: AdfNode[] = [
      para(text(NOT_COUNTED_EXPLAINER)),
    ];
    if (u.issueKeys.length > 0) {
      inner.push({
        type: 'bulletList',
        content: u.issueKeys.map((k) => ({
          type: 'listItem',
          content: [para(text(k, [link(browse(k))]))],
        })),
      });
    }
    if (u.truncated || u.issueKeys.length < u.count) {
      inner.push(para(text(`Showing ${u.issueKeys.length} of ${u.count} issues.`)));
    }
    content.push({
      type: 'expand',
      attrs: { title: `Work not counted in any measure (${u.count})` },
      content: inner,
    });
  }

  return { type: 'doc', version: 1, content };
}
