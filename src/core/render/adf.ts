import { CAIRN_METRIC_PARAM } from '../contracts';
import { EVIDENCE_ISSUE_CAP } from '../contracts';
import type { EvidenceIssue, MetricResult, ReportModel, ReportRow } from '../contracts';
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

/** The rule in words for a figure: its own evidence note, or a plain fallback. */
function evidenceNote(r: MetricResult): string {
  return (
    r.evidence.note ??
    (r.status === 'ok'
      ? r.evidence.issueKeys.length > 0
        ? `${r.evidence.issueKeys.length}${r.evidence.truncated ? '+' : ''} Jira issues`
        : r.evidence.jql === null
          ? 'Entered by hand'
          : 'Counted from Jira'
      : 'No evidence yet')
  );
}

// ---------------------------------------------------------------------------
// Snapshot blocks: "Copy-ready answers" and "Evidence appendix"
//
// Both are top-level `expand` blocks with these exact titles. They repeat numbers (values, counts, dates, issue keys)
// that a funder or grant writer reads or pastes, and they are a SNAPSHOT of build time. Report CI and the narrative
// reader must NOT treat them as figures to verify, so both skip any block recognised by isSnapshotBlock():
//   - ci.ts scan() does not descend into them, so no occurrence or table row inside can match, mismatch or hide a
//     measure (a deleted main-table row is still reported missing even though the appendix repeats its number);
//   - narrative.ts already ends a written answer at the next `expand`, so nothing in them is read as an answer.
// Choice for a hand-edit INSIDE a snapshot block: it is ignored, not flagged. The block is labelled as a build-time
// snapshot, CI's job is the live headline figures in the main table, and flagging would double-count a figure that
// the table already checks. Refreshing the report rewrites both blocks from Jira.
// ---------------------------------------------------------------------------

export const COPY_READY_TITLE = 'Copy-ready answers';
export const EVIDENCE_APPENDIX_TITLE = 'Evidence appendix';
const SNAPSHOT_TITLES = new Set([COPY_READY_TITLE, EVIDENCE_APPENDIX_TITLE].map((t) => t.toLowerCase()));

/** True for a top-level block Cairn writes as a build-time snapshot, which Report CI leaves alone. */
export function isSnapshotBlock(n: unknown): boolean {
  if (typeof n !== 'object' || n === null) return false;
  const node = n as AdfNode;
  if (node.type !== 'expand' && node.type !== 'nestedExpand') return false;
  const title = node.attrs?.title;
  return typeof title === 'string' && SNAPSHOT_TITLES.has(title.replace(/\s+/g, ' ').trim().toLowerCase());
}

export const APPENDIX_SUMMARY_MAX = 100;
const APPENDIX_LINK_MAX = 8000;

const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;
const INVISIBLE_MARKS = /[\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g;

/**
 * A Jira summary made safe and short for the page: control characters become spaces, invisible and bidi marks and lone
 * surrogates are dropped, runs of whitespace collapse, and anything over `max` characters ends in an ellipsis. Never
 * throws; a missing or blank summary reads "(no summary)".
 */
export function cleanSummary(raw: unknown, max = APPENDIX_SUMMARY_MAX): string {
  if (typeof raw !== 'string') return '(no summary)';
  let truncated = false;
  let s = raw;
  // Bound the work on a pathological summary before touching it.
  if (s.length > max * 4) {
    s = s.slice(0, max * 4);
    truncated = true;
  }
  s = s.replace(LONE_SURROGATE, '').replace(INVISIBLE_MARKS, '').replace(CONTROL, ' ').replace(/\s+/g, ' ').trim();
  const chars = Array.from(s);
  if (truncated || chars.length > max) {
    const kept = chars.slice(0, Math.max(1, max - 1)).join('').trimEnd();
    return kept.length > 0 ? `${kept}\u2026` : '(no summary)';
  }
  return s.length > 0 ? s : '(no summary)';
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-10-01" -> "1 Oct 2026"; anything else is returned as it came. */
export function humanDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  const month = MONTHS[Number(m[2]) - 1];
  return month ? `${Number(m[3])} ${month} ${m[1]}` : iso;
}

/** The last day inside a half-open window ending at `toExclusive`. */
function lastDayBefore(toExclusive: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(toExclusive);
  if (!m) return toExclusive;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) - 1));
  return Number.isNaN(d.getTime()) ? toExclusive : d.toISOString().slice(0, 10);
}

/** Does this figure's own JQL limit it to the reporting period? Unwindowed and manual figures are not period figures. */
const isWindowed = (r: MetricResult): boolean => r.evidence.jql !== null && /\b(?:created|resolved) >= /.test(r.evidence.jql);

/** Each measure once, in report order, only those Jira (or a person) actually gave a value. */
function valuedRows(model: ReportModel): ReportRow[] {
  const seen = new Set<string>();
  const out: ReportRow[] = [];
  for (const s of model.sections)
    for (const row of s.rows) {
      const r = row.result;
      if (seen.has(r.metricId)) continue;
      seen.add(r.metricId);
      if (r.status === 'ok' && r.value !== null && Number.isFinite(r.value)) out.push(row);
    }
  return out;
}

/**
 * One paste-ready sentence per measure that has a verified value. Built only from the ledger's own label, value, unit,
 * period and (for hand-entered figures) provenance: no wording is invented, and narrative questions get nothing here.
 */
export function copyReadyAnswers(model: ReportModel): string[] {
  const asOf = humanDate(model.generatedAt.slice(0, 10));
  return valuedRows(model).map((row) => {
    const r = row.result;
    const label = cleanSummary(rowLabel(row), 160);
    const value = valueText(r.value as number, r.unit);
    if (r.evidence.jql === null) return `${label}: ${value} (entered by hand, not counted from Jira, as of ${asOf}).`;
    if (isWindowed(r)) {
      return `${label}: ${value} (${humanDate(model.period.from)} to ${humanDate(lastDayBefore(model.period.toExclusive))}).`;
    }
    return `${label}: ${value} (as of ${asOf}).`;
  });
}

/** The issues to list for a figure: its captured summaries, or bare keys for an older result that has none. */
function appendixIssues(r: MetricResult): { shown: EvidenceIssue[]; total: number } {
  const seen = new Set<string>();
  const source: EvidenceIssue[] = Array.isArray(r.evidence.issues)
    ? r.evidence.issues
    : r.evidence.issueKeys.slice(0, EVIDENCE_ISSUE_CAP).map((key) => ({ key, summary: '' }));
  const shown: EvidenceIssue[] = [];
  for (const i of source) {
    if (!i || typeof i.key !== 'string' || i.key.length === 0 || seen.has(i.key)) continue;
    seen.add(i.key);
    if (shown.length < EVIDENCE_ISSUE_CAP) shown.push(i);
  }
  const known = typeof r.evidence.totalIssues === 'number' && Number.isFinite(r.evidence.totalIssues) ? r.evidence.totalIssues : r.evidence.issueKeys.length;
  return { shown, total: Math.max(known, shown.length) };
}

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
    inline.push(text(evidenceNote(r)));
    const evidenceHref = httpUrlOrNull(r.evidence.url);
    if (evidenceHref) {
      inline.push(text(' '));
      // A hand-entered figure has no Jira search: its link is the source the owner gave, and says so.
      inline.push(text(r.evidence.jql === null ? 'Open the source' : 'View in Jira', [link(evidenceHref)]));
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

  // 3b. Snapshot blocks for readers with no Jira access (see isSnapshotBlock for how Report CI treats them)
  const answers = copyReadyAnswers(model);
  if (answers.length > 0) {
    content.push({
      type: 'expand',
      attrs: { title: COPY_READY_TITLE },
      content: [
        para(text('One plain line per figure Jira backs, ready to paste into a funder portal. Written answers are not drafted here.')),
        ...answers.map((a) => para(text(a))),
      ],
    });
  }
  const appendix = valuedRows(model);
  if (appendix.length > 0) {
    const inner: AdfNode[] = [
      para(
        text(
          `Snapshot taken when this page was built on ${humanDate(model.generatedAt.slice(0, 10))}. The work items listed are the ones that backed each figure then; Report CI checks the live numbers in Jira, not this list. Titles are copied from Jira as written: read them before you share this page outside your team.`,
          [{ type: 'em' }],
        ),
      ),
    ];
    for (const row of appendix) {
      const r = row.result;
      // A very long search link is not repeated here: it is already in the table row, and a page has a size limit.
      const searchHref = httpUrlOrNull(r.evidence.url, APPENDIX_LINK_MAX);
      inner.push(para(text(cleanSummary(rowLabel(row), 160), [{ type: 'strong' }]), text(`: ${valueText(r.value as number, r.unit)}`)));
      const rule: AdfNode[] = [text(`Rule: ${evidenceNote(r)}`)];
      if (searchHref) rule.push(text(' '), text('Open this search in Jira', [link(searchHref)]));
      else if (httpUrlOrNull(r.evidence.url)) rule.push(text(' (the Jira search is linked in the table above)'));
      inner.push(para(...rule));
      const { shown, total } = appendixIssues(r);
      if (shown.length === 0) {
        if (r.evidence.jql !== null) inner.push(para(text('No matching work items.')));
        continue;
      }
      inner.push({
        type: 'bulletList',
        content: shown.map((i) => {
          const href = httpUrlOrNull(browse(i.key));
          const line: AdfNode[] = [text(i.key, href ? [link(href)] : undefined)];
          const summary = i.summary ? cleanSummary(i.summary) : '';
          if (summary) line.push(text(`: ${summary}`));
          if (typeof i.value === 'number' && Number.isFinite(i.value)) line.push(text(` (value ${formatNumber(i.value)})`));
          return { type: 'listItem', content: [para(...line)] };
        }),
      });
      const more = total - shown.length;
      if (more > 0) {
        inner.push(
          para(
            text(searchHref ? `and ${more} more, see the Jira search.` : `and ${more} more, see View in Jira in the table above.`),
          ),
        );
      }
    }
    content.push({ type: 'expand', attrs: { title: EVIDENCE_APPENDIX_TITLE }, content: inner });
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
