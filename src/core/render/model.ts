import type {
  FunderProfile,
  GrantConfig,
  IsoDateTime,
  MetricResult,
  Period,
  ProfileMetricItem,
  ReportModel,
  ReportRow,
  ReportSection,
  Unclassified,
} from '../contracts';

/** Label shown for a metric row: the funder's own wording wins over the metric definition. */
export function rowLabel(row: ReportRow): string {
  return row.item.label ?? row.result.label;
}

/** "Q3 2026 (Jul 1 – Sep 30)" -> "Q3 2026". */
export function shortPeriodLabel(label: string): string {
  const short = label.replace(/\s*\([^)]*\)\s*$/, '').trim();
  return short.length > 0 ? short : label;
}

/** FNV-1a 32-bit over the UTF-8 bytes of `input`, as 8 lowercase hex chars. */
export function fnv1a32(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let h = 0x811c9dc5;
  for (const b of bytes) {
    h ^= b;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

function placeholderResult(item: ProfileMetricItem): MetricResult {
  return {
    metricId: item.metricId,
    label: item.label ?? item.metricId,
    unit: null,
    value: null,
    status: 'missing',
    reason: 'unmapped',
    evidence: { jql: null, url: null, issueKeys: [], truncated: false, note: null },
    ownerAccountId: null,
    gapTaskKey: null,
  };
}

export function buildModel(input: {
  grant: GrantConfig;
  profile: FunderProfile;
  results: Record<string, MetricResult>;
  narratives: Record<string, string>;
  unclassified: Unclassified;
  period: Period;
  generatedAt: IsoDateTime;
}): ReportModel {
  const { grant, profile, results, narratives, unclassified, period, generatedAt } = input;

  const sections: ReportSection[] = profile.sections.map((section) => {
    const rows: ReportRow[] = [];
    const narr: ReportSection['narratives'] = [];
    for (const item of section.items) {
      if (item.kind === 'metric') {
        const base = results[item.metricId] ?? placeholderResult(item);
        const result: MetricResult = {
          ...base,
          ownerAccountId: base.ownerAccountId ?? grant.owners[item.metricId] ?? null,
          gapTaskKey: base.gapTaskKey ?? grant.gapTasks[item.metricId] ?? null,
        };
        rows.push({ item, result });
      } else {
        const raw = narratives[item.id];
        narr.push({ item, text: typeof raw === 'string' && raw.trim().length > 0 ? raw : null });
      }
    }
    return { title: section.title, rows, narratives: narr };
  });

  const allRows = sections.flatMap((s) => s.rows);
  const required = allRows.filter((r) => r.item.required);
  const requiredOk = required.filter((r) => r.result.status === 'ok').length;
  const requiredTotal = required.length;
  const pct = requiredTotal === 0 ? 100 : Math.round((100 * requiredOk) / requiredTotal);
  const missing = required.filter((r) => r.result.status === 'missing').map((r) => r.result);

  return {
    schemaVersion: 1,
    title: `${grant.programmeName}: ${profile.shortName} report, ${shortPeriodLabel(period.label)}`,
    programmeName: grant.programmeName,
    epicKey: grant.epicKey,
    funder: { id: profile.id, name: profile.name, shortName: profile.shortName },
    period,
    generatedAt,
    sections,
    readiness: { pct, requiredTotal, requiredOk, missing },
    unclassified,
    fingerprint: fingerprint(allRows),
  };
}

function fingerprint(rows: ReportRow[]): string {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const { result } of rows) {
    if (seen.has(result.metricId)) continue;
    seen.add(result.metricId);
    lines.push(`${result.metricId}=${result.value === null ? '∅' : String(result.value)}`);
  }
  lines.sort();
  return fnv1a32(lines.join('\n'));
}
