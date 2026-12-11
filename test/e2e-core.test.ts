import { describe, expect, it } from 'vitest';
import Ajv from 'ajv-draft-04';
import schema from '@atlaskit/adf-schema/dist/json-schema/v1/full.json';
import type { EvalContext, IssueLite, MetricResult, StatusCategory } from '../src/core/contracts';
import { evaluate, unclassified } from '../src/core/engine';
import { resolvePeriod } from '../src/core/period';
import { defaultGrantConfig, getProfile, profileMetricIds, PROFILES } from '../src/core/profiles';
import { SAMPLE_GAP_FILL, SAMPLE_PROGRAMME, samplePeriod, type SampleTask } from '../src/core/sample';
import { buildModel } from '../src/core/render/model';
import { toAdf } from '../src/core/render/adf';
import { check } from '../src/core/ci';

const TODAY = '2026-12-09';
const NOW = '2026-12-09T12:00:00.000+0530';
const TZ = 'Asia/Kolkata';
const SITE = 'https://reading-buddies.atlassian.net';
const EPIC = 'READ-1';

function toIssues(tasks: SampleTask[], startAt: number): IssueLite[] {
  return tasks.map((t, i) => {
    const n = startAt + i;
    const done: StatusCategory = t.statusCategory;
    return {
      id: String(10000 + n),
      key: `READ-${n}`,
      summary: t.summary,
      type: 'Task',
      status: done === 'done' ? 'Done' : done === 'indeterminate' ? 'In Progress' : 'To Do',
      statusCategory: done,
      created: NOW,
      resolved: done === 'done' ? NOW : null,
      labels: t.labels,
      assigneeAccountId: t.assigneeRole ? 'acct-installer' : null,
      assigneeName: t.assigneeRole ? 'Installer' : null,
      parentKey: EPIC,
      fields: { Participants: t.participants },
    };
  });
}

function ledger(funderId: string, issues: IssueLite[]) {
  const profile = getProfile(funderId)!;
  const grant = defaultGrantConfig({
    epicKey: EPIC,
    programmeName: 'Reading Buddies',
    funderIds: PROFILES.map((p) => p.id),
    period: samplePeriod(TODAY),
    nowIso: NOW,
  });
  const period = resolvePeriod(grant.period, TODAY);
  const ctx: EvalContext = { epicKey: EPIC, issues, period, siteBaseUrl: SITE, parentJql: 'parent', timezone: TZ };
  const results: Record<string, MetricResult> = {};
  for (const id of profileMetricIds(profile)) results[id] = evaluate(grant.metrics[id], id, ctx, grant.manual[id]);
  const model = buildModel({
    grant,
    profile,
    results,
    narratives: {},
    unclassified: unclassified(profileMetricIds(profile).map((id) => grant.metrics[id]).filter((d): d is NonNullable<typeof d> => !!d), ctx),
    period,
    generatedAt: NOW,
  });
  return { model, results };
}

const base = toIssues(SAMPLE_PROGRAMME.tasks, 2);
const validate = new Ajv({ strict: false, allErrors: true }).compile(schema as object);

describe('core end to end on the sample program', () => {
  it('produces the story numbers: 214 children enrolled, reading-level gains missing', () => {
    const { results } = ledger('community_foundation', base);
    expect(results.children_enrolled?.value).toBe(214);
    expect(results.children_enrolled?.status).toBe('ok');
    expect(results.reading_level_gains?.status).toBe('missing');
    expect(results.reading_level_gains?.reason).toBe('noData');
  });

  it('turns the red line green once the gap-fill work is logged', () => {
    const filled = [...base, ...toIssues(SAMPLE_GAP_FILL, 2 + base.length)];
    const { results } = ledger('community_foundation', filled);
    expect(results.reading_level_gains?.status).toBe('ok');
    expect(results.reading_level_gains?.value).toBeGreaterThan(0);
  });

  it('lists the messy work instead of silently counting it', () => {
    const { model } = ledger('community_foundation', base);
    expect(model.unclassified.count).toBeGreaterThan(0);
  });

  for (const profile of PROFILES) {
    it(`renders valid Confluence ADF for ${profile.id} (official adf-schema)`, () => {
      const { model } = ledger(profile.id, base);
      const adf = toAdf(model, { siteBaseUrl: SITE });
      const ok = validate(adf);
      if (!ok) console.error(JSON.stringify(validate.errors?.slice(0, 5), null, 2));
      expect(ok).toBe(true);
    });

    it(`marks a ${profile.id} report built from sample data, stays schema-valid and Report CI still passes`, () => {
      const { model } = ledger(profile.id, base);
      const sample = { ...model, isSample: true };
      const adf = toAdf(sample, { siteBaseUrl: SITE });
      expect(JSON.stringify(adf)).toContain('Sample data. ');
      expect(JSON.stringify(adf)).toContain('Evidence appendix');
      expect(JSON.stringify(adf)).toContain('Copy-ready answers');
      expect(JSON.stringify(toAdf(model, { siteBaseUrl: SITE }))).not.toContain('Sample data. ');
      expect(validate(adf)).toBe(true);
      expect(check({ pageAdf: adf, ledger: sample, checkedAt: NOW }).status).toBe('pass');
    });

    it(`Report CI passes on the untouched ${profile.id} page and catches a typed-over number`, () => {
      const { model } = ledger(profile.id, base);
      const adf = toAdf(model, { siteBaseUrl: SITE });
      expect(check({ pageAdf: adf, ledger: model, checkedAt: NOW }).status).toBe('pass');

      const okRow = model.sections.flatMap((s) => s.rows).find((r) => r.result.status === 'ok' && r.result.value !== null);
      expect(okRow).toBeDefined();
      const shown = String(okRow!.result.value);
      const json = JSON.stringify(adf);
      const marker = `cairnMetric=${okRow!.result.metricId}`;
      // Find the text node that carries this metric's marker and overwrite the number, as a human editing the page would.
      const doc = JSON.parse(json);
      let edited = false;
      const walk = (n: any) => {
        if (n?.type === 'text' && n.marks?.some((m: any) => m.type === 'link' && String(m.attrs?.href).includes(marker)) && !edited) {
          n.text = n.text.replace(/[\d,.]+/, String(Number(shown) + 36));
          edited = true;
        }
        (n?.content ?? []).forEach(walk);
      };
      walk(doc);
      expect(edited).toBe(true);
      const ci = check({ pageAdf: doc, ledger: model, checkedAt: NOW });
      expect(ci.status).toBe('fail');
      expect(ci.rows.find((r) => r.metricId === okRow!.result.metricId)?.status).toBe('mismatch');
    });
  }
});
