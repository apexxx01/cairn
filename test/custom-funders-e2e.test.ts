import { describe, expect, it } from 'vitest';
import Ajv from 'ajv-draft-04';
import schema from '@atlaskit/adf-schema/dist/json-schema/v1/full.json';
import type { EvalContext, FunderProfile, IssueLite, MetricResult, StatusCategory } from '../src/core/contracts';
import { evaluate, unclassified } from '../src/core/engine';
import { resolvePeriod } from '../src/core/period';
import { METRIC_LIBRARY, defaultGrantConfig, profileMetricIds } from '../src/core/profiles';
import { SAMPLE_GAP_FILL, SAMPLE_PROGRAMME, samplePeriod, type SampleTask } from '../src/core/sample';
import { buildModel } from '../src/core/render/model';
import { toAdf } from '../src/core/render/adf';
import { check } from '../src/core/ci';
import { extractNarratives } from '../src/core/narrative';
import { validateCustomFunder } from '../src/core/customFunders';

// A funder the user added goes through the same pipeline as a built-in one: engine -> model -> ADF -> Report CI.

const TODAY = '2026-12-09';
const NOW = '2026-12-09T12:00:00.000+0530';
const TZ = 'Asia/Kolkata';
const SITE = 'https://reading-buddies.atlassian.net';
const EPIC = 'READ-1';
const validate = new Ajv({ strict: false, allErrors: true }).compile(schema as object);

function toIssues(tasks: SampleTask[], startAt: number): IssueLite[] {
  return tasks.map((t, i) => {
    const done: StatusCategory = t.statusCategory;
    return {
      id: String(10000 + startAt + i),
      key: `READ-${startAt + i}`,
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
const base = toIssues(SAMPLE_PROGRAMME.tasks, 2);

function custom(input: unknown): FunderProfile {
  const v = validateCustomFunder(input, { id: 'custom_ab12cd34' });
  if (!v.ok) throw new Error(JSON.stringify(v.problems));
  return v.profile;
}

function ledger(profile: FunderProfile, issues: IssueLite[] = base, narratives: Record<string, string> = {}) {
  const grant = defaultGrantConfig({ epicKey: EPIC, programmeName: 'Reading Buddies', funderIds: [profile.id], period: samplePeriod(TODAY), nowIso: NOW, extraProfiles: [profile] });
  const period = resolvePeriod(grant.period, TODAY);
  const ctx: EvalContext = { epicKey: EPIC, issues, period, siteBaseUrl: SITE, parentJql: 'parent', timezone: TZ };
  const results: Record<string, MetricResult> = {};
  const ids = profileMetricIds(profile);
  for (const id of ids) results[id] = evaluate(grant.metrics[id], id, ctx, grant.manual[id]);
  const model = buildModel({
    grant,
    profile,
    results,
    narratives,
    unclassified: unclassified(ids.map((id) => grant.metrics[id]).filter((d): d is NonNullable<typeof d> => !!d), ctx),
    period,
    generatedAt: NOW,
  });
  return { model, results, grant };
}

/** What a person typing over a number on the page does: change the text node that carries this measure's link. */
function typeOver(adf: unknown, metricId: string, to: string): unknown {
  const doc = JSON.parse(JSON.stringify(adf));
  let edited = false;
  const walk = (n: any) => {
    if (n?.type === 'text' && !edited && n.marks?.some((mk: any) => mk.type === 'link' && String(mk.attrs?.href).includes(`cairnMetric=${metricId}`))) {
      n.text = n.text.replace(/[\d,.]+/, to);
      edited = true;
    }
    (n?.content ?? []).forEach(walk);
  };
  walk(doc);
  expect(edited).toBe(true);
  return doc;
}

const FUNDER = {
  name: 'Hope Trust annual return',
  measures: [
    { metricId: 'children_enrolled', label: 'Young readers we supported', required: true },
    { metricId: 'sessions_delivered', label: 'One-to-one sessions' },
    { metricId: 'reading_level_gains', required: true },
    { metricId: 'volunteer_tutors', required: false },
  ],
  questions: ['Tell us about one child whose reading grew this year.', 'Which challenges slowed you down?'],
};

describe('a custom funder builds a report through the real core pipeline', () => {
  const profile = custom(FUNDER);

  it('fills the numbers, shows the funder wording, and keeps the red reading-level line', () => {
    const { model, results } = ledger(profile);
    expect(results.children_enrolled?.value).toBe(214);
    expect(results.reading_level_gains?.status).toBe('missing');
    expect(model.title).toMatch(/^Reading Buddies: Hope Trust annual return report, /);
    expect(model.funder).toEqual({ id: 'custom_ab12cd34', name: 'Hope Trust annual return', shortName: 'Hope Trust annual return' });
    expect(model.readiness.missing.map((r) => r.metricId)).toEqual(['reading_level_gains']);
    expect(model.readiness.requiredTotal).toBe(3);
    const text = JSON.stringify(toAdf(model, { siteBaseUrl: SITE }));
    expect(text).toContain('Young readers we supported');
    expect(text).toContain('One-to-one sessions');
    expect(text).toContain('Tell us about one child whose reading grew this year.');
  });

  it('turns green once the gap work is logged', () => {
    const filled = [...base, ...toIssues(SAMPLE_GAP_FILL, 2 + base.length)];
    expect(ledger(profile, filled).results.reading_level_gains?.status).toBe('ok');
  });

  it('renders valid Confluence ADF (official adf-schema), with and without a sample marker', () => {
    const { model } = ledger(profile);
    for (const m of [model, { ...model, isSample: true }]) {
      const adf = toAdf(m, { siteBaseUrl: SITE });
      const ok = validate(adf);
      if (!ok) console.error(JSON.stringify(validate.errors?.slice(0, 5), null, 2));
      expect(ok).toBe(true);
    }
  });

  it('renders valid ADF for the smallest and the largest funder', () => {
    const tiny = custom({ name: 'Tiny', measures: [{ metricId: 'work_open', required: false }] });
    const everything = custom({
      name: 'Everything',
      measures: Object.keys(METRIC_LIBRARY).map((metricId) => ({ metricId })),
      questions: Array.from({ length: 6 }, (_, i) => `Q${i}: ${'Describe your work in detail. '.repeat(10)}`.slice(0, 300)),
    });
    for (const p of [tiny, everything]) {
      const { model } = ledger(p);
      expect(model.readiness.pct).toBeGreaterThanOrEqual(0);
      expect(validate(toAdf(model, { siteBaseUrl: SITE }))).toBe(true);
      expect(check({ pageAdf: toAdf(model, { siteBaseUrl: SITE }), ledger: model, checkedAt: NOW }).status).toBe('pass');
    }
  });

  it('a funder with no required measures reads as fully ready', () => {
    const { model } = ledger(custom({ name: 'Relaxed', measures: [{ metricId: 'reading_level_gains', required: false }] }));
    expect(model.readiness).toMatchObject({ requiredTotal: 0, pct: 100, missing: [] });
  });
});

describe('Report CI on a custom funder page', () => {
  const profile = custom(FUNDER);

  it('passes on the page exactly as Cairn built it', () => {
    const { model } = ledger(profile);
    const r = check({ pageAdf: toAdf(model, { siteBaseUrl: SITE }), ledger: model, checkedAt: NOW });
    expect(r.status).toBe('pass');
    expect(r.mismatches).toBe(0);
    expect(r.checked).toBeGreaterThanOrEqual(3);
  });

  it('fails on the hand-edited headline figure, and on that figure only', () => {
    const { model } = ledger(profile);
    const edited = typeOver(toAdf(model, { siteBaseUrl: SITE }), 'children_enrolled', '250');
    const r = check({ pageAdf: edited, ledger: model, checkedAt: NOW });
    expect(r.status).toBe('fail');
    expect(r.mismatches).toBe(1);
    const mism = r.rows.filter((row) => row.status === 'mismatch');
    expect(mism.map((row) => row.metricId)).toEqual(['children_enrolled']);
    expect(mism[0]).toMatchObject({ ledgerValue: 214, pageValue: 250 });
    expect(r.summary).toContain('250');
    expect(r.summary).toContain('214');
    for (const row of r.rows.filter((x) => x.metricId !== 'children_enrolled' && x.status !== 'match')) {
      // the rows that are not matches must be the honest "missing" ones, never a wrong figure
      expect(row.ledgerValue).toBeNull();
    }
  });

  it('catches a typed-over number even when the funder renamed the measure', () => {
    const { model } = ledger(profile);
    const edited = typeOver(toAdf(model, { siteBaseUrl: SITE }), 'sessions_delivered', '9999');
    const r = check({ pageAdf: edited, ledger: model, checkedAt: NOW });
    expect(r.rows.find((row) => row.metricId === 'sessions_delivered')?.status).toBe('mismatch');
    expect(r.mismatches).toBe(1);
  });

  it('a written answer that contains a figure is checked, and an unedited page still passes', () => {
    // The funder's own question mentions a number and a unit: Cairn's prompt line must not trip the check.
    const p = custom({ ...FUNDER, questions: ['Last year you reached more than 250 children. How did you do it this year?', 'Which challenges slowed you down?'] });
    const { model } = ledger(p);
    const adf = toAdf(model, { siteBaseUrl: SITE });
    expect(check({ pageAdf: adf, ledger: model, checkedAt: NOW }).status).toBe('pass');
    // typed under the heading: a figure Jira does not back is flagged
    const doc = JSON.parse(JSON.stringify(adf));
    const blocks = doc.content as any[];
    const h = blocks.findIndex((b) => b.type === 'heading' && b.content?.[0]?.text?.startsWith('Last year you reached'));
    expect(h).toBeGreaterThan(-1);
    blocks.splice(h + 2, 0, { type: 'paragraph', content: [{ type: 'text', text: 'We supported 300 children.' }] });
    const r = check({ pageAdf: doc, ledger: model, checkedAt: NOW });
    expect(r.status).toBe('fail');
    expect(r.narrative?.flags.map((f) => f.number)).toEqual([300]);
  });

  it('a question worded like a section title does not confuse the page or the check', () => {
    const p = custom({ ...FUNDER, questions: ['Figures', 'Written answers'] });
    const { model } = ledger(p);
    const adf = toAdf(model, { siteBaseUrl: SITE });
    expect(validate(adf)).toBe(true);
    expect(check({ pageAdf: adf, ledger: model, checkedAt: NOW }).status).toBe('pass');
  });

  it('refreshing keeps what a person wrote under a custom funder question', () => {
    const { model } = ledger(profile);
    const adf = JSON.parse(JSON.stringify(toAdf(model, { siteBaseUrl: SITE }))) as { content: any[] };
    const h = adf.content.findIndex((b) => b.type === 'heading' && b.content?.[0]?.text === 'Which challenges slowed you down?');
    expect(h).toBeGreaterThan(-1);
    adf.content.splice(h + 1, 0, { type: 'paragraph', content: [{ type: 'text', text: 'Volunteer travel was the hard part.' }] });
    const items = profile.sections.flatMap((s) => s.items.flatMap((i) => (i.kind === 'narrative' ? [{ id: i.id, heading: i.heading }] : [])));
    const kept = extractNarratives(adf, items);
    expect(Object.keys(kept)).toEqual(['q2']);
    expect(JSON.stringify(kept.q2)).toContain('Volunteer travel was the hard part.');
  });

  it('a different ledger (one more child enrolled in Jira) makes the old page fail on that figure only', () => {
    const { model } = ledger(profile);
    const page = toAdf(model, { siteBaseUrl: SITE });
    const more = [...base, ...toIssues([{ summary: 'Enrol 5 more', labels: ['enrolment'], statusCategory: 'done', participants: 5 } as SampleTask], 2 + base.length)];
    const { model: later } = ledger(profile, more);
    const r = check({ pageAdf: page, ledger: later, checkedAt: NOW });
    expect(r.rows.filter((row) => row.status === 'mismatch').map((row) => row.metricId)).toEqual(['children_enrolled']);
  });
});
