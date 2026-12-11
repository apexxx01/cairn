import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import Ajv from 'ajv-draft-04';
import schema from '@atlaskit/adf-schema/dist/json-schema/v1/full.json';
import { CAIRN_METRIC_PARAM, EVIDENCE_ISSUE_CAP } from '../src/core/contracts';
import type { EvalContext, IssueLite, MetricDef, MetricResult, ReportModel, StatusCategory } from '../src/core/contracts';
import { evaluate, unclassified } from '../src/core/engine';
import { resolvePeriod } from '../src/core/period';
import { defaultGrantConfig, getProfile, profileMetricIds, PROFILES } from '../src/core/profiles';
import { SAMPLE_PROGRAMME, samplePeriod, type SampleTask } from '../src/core/sample';
import { buildModel } from '../src/core/render/model';
import {
  APPENDIX_SUMMARY_MAX,
  cleanSummary,
  COPY_READY_TITLE,
  copyReadyAnswers,
  EVIDENCE_APPENDIX_TITLE,
  humanDate,
  isSnapshotBlock,
  toAdf,
} from '../src/core/render/adf';
import type { AdfNode } from '../src/core/render/adf';
import { check } from '../src/core/ci';
import { checkNarratives } from '../src/core/ci';
import { extractNarratives } from '../src/core/narrative';

const TODAY = '2026-12-11';
const NOW = '2026-12-11T12:00:00.000+0530';
const TZ = 'Asia/Kolkata';
const SITE = 'https://reading-buddies.atlassian.net';
const EPIC = 'READ-1';
const validate = new Ajv({ strict: false, allErrors: true }).compile(schema as object);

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

function ledger(funderId: string, issues: IssueLite[], narratives: Record<string, string> = {}) {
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
  const defs = profileMetricIds(profile).map((id) => grant.metrics[id]).filter((d): d is MetricDef => !!d);
  const model = buildModel({ grant, profile, results, narratives, unclassified: unclassified(defs, ctx), period, generatedAt: NOW });
  return { model, results, ctx, grant };
}

const base = toIssues(SAMPLE_PROGRAMME.tasks, 2);
const CF = 'community_foundation';

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const blocks = (adf: { content: AdfNode[] }, title: string): AdfNode | undefined =>
  adf.content.find((n) => n.type === 'expand' && n.attrs?.title === title);
function textOf(n: AdfNode | undefined): string {
  if (!n) return '';
  if (n.type === 'text') return n.text ?? '';
  const block = n.type === 'expand' || n.type === 'bulletList' || n.type === 'listItem' || n.type === 'doc';
  return (n.content ?? []).map(textOf).join(block ? '\n' : '');
}
function walk(n: AdfNode, f: (n: AdfNode) => void): void {
  f(n);
  (n.content ?? []).forEach((c) => walk(c, f));
}
/** Replace the first text node whose text satisfies `pick` inside `root`; returns whether one was changed. */
function editText(root: AdfNode, pick: (t: string, n: AdfNode) => boolean, edit: (t: string) => string): boolean {
  let done = false;
  walk(root, (n) => {
    if (!done && n.type === 'text' && typeof n.text === 'string' && pick(n.text, n)) {
      n.text = edit(n.text);
      done = true;
    }
  });
  return done;
}

describe('engine carries the issues behind each figure', () => {
  it('count metric: first issues by key with their summaries, and the full total', () => {
    const { results } = ledger(CF, base);
    const e = results.children_enrolled!.evidence;
    expect(e.issues!.length).toBeLessThanOrEqual(EVIDENCE_ISSUE_CAP);
    expect(e.issues!.length).toBeGreaterThan(0);
    expect(e.totalIssues).toBeGreaterThanOrEqual(e.issues!.length);
    expect(e.issues!.map((i) => i.key)).toEqual(e.issueKeys.slice(0, e.issues!.length));
    for (const i of e.issues!) expect(i.summary.length).toBeGreaterThan(0);
  });

  it('sum metric: each issue says what it contributed, and the contributions add up when all issues are shown', () => {
    const issues = toIssues(SAMPLE_PROGRAMME.tasks, 2).filter((i) => i.labels.includes('enrolment') && typeof i.fields.Participants === 'number').slice(0, 5);
    const def: MetricDef = { id: 'kids', label: 'Kids', unit: 'children', source: { kind: 'field', field: 'Participants', agg: 'sum', filter: {}, windowOn: 'none' } };
    const period = resolvePeriod({ kind: 'grantToDate', start: '2026-10-01' }, TODAY);
    const r = evaluate(def, 'kids', { epicKey: EPIC, issues, period, siteBaseUrl: SITE, parentJql: 'parent', timezone: TZ });
    const shown = r.evidence.issues!;
    expect(r.evidence.totalIssues).toBe(5);
    expect(shown.length).toBe(5);
    expect(shown.reduce((a, i) => a + (i.value ?? 0), 0)).toBe(r.value);
  });

  it('caps stored summaries and issues however many match', () => {
    const issues: IssueLite[] = Array.from({ length: 60 }, (_, i) => ({ ...toIssues(SAMPLE_PROGRAMME.tasks, 2)[0]!, id: String(i), key: `READ-${i + 2}`, summary: 'x'.repeat(5000) }));
    const def: MetricDef = { id: 'n', label: 'N', source: { kind: 'count', filter: {}, windowOn: 'none' } };
    const period = resolvePeriod({ kind: 'grantToDate', start: '2026-10-01' }, TODAY);
    const r = evaluate(def, 'n', { epicKey: EPIC, issues, period, siteBaseUrl: SITE, parentJql: 'parent', timezone: TZ });
    expect(r.evidence.issues!.length).toBe(EVIDENCE_ISSUE_CAP);
    expect(r.evidence.totalIssues).toBe(60);
    expect(r.evidence.issues!.every((i) => i.summary.length <= 200)).toBe(true);
  });
});

describe('evidence appendix on the page', () => {
  it('lists the measures with their issues, links, snapshot note, build date and the rule in words', () => {
    const { model } = ledger(CF, base);
    const adf = toAdf(model, { siteBaseUrl: SITE });
    const app = blocks(adf, EVIDENCE_APPENDIX_TITLE)!;
    expect(app).toBeDefined();
    const t = textOf(app);
    expect(t).toContain('Snapshot taken when this page was built on 11 Dec 2026');
    expect(t).toContain('Report CI checks the live numbers in Jira');
    const enrolled = model.sections.flatMap((s) => s.rows).find((r) => r.result.metricId === 'children_enrolled')!.result;
    expect(t).toContain(`: ${enrolled.value} children`);
    expect(t).toContain(`Rule: ${enrolled.evidence.note}`);
    const first = enrolled.evidence.issues![0]!;
    expect(t).toContain(`${first.key}: ${first.summary}`);
    // keys link to Jira
    const hrefs: string[] = [];
    walk(app, (n) => (n.marks ?? []).forEach((m) => m.type === 'link' && hrefs.push(String(m.attrs?.href))));
    expect(hrefs).toContain(`${SITE}/browse/${first.key}`);
    expect(hrefs.every((h) => /^https?:\/\//.test(h))).toBe(true);
  });

  it('says "and N more, see the Jira search" when a figure has more than the cap', () => {
    const { model } = ledger(CF, base);
    const over = model.sections.flatMap((s) => s.rows).filter((r) => r.result.status === 'ok' && (r.result.evidence.totalIssues ?? 0) > EVIDENCE_ISSUE_CAP);
    expect(over.length).toBeGreaterThan(0); // the sample is big enough to need it
    const t = textOf(blocks(toAdf(model, { siteBaseUrl: SITE }), EVIDENCE_APPENDIX_TITLE));
    const first = over[0]!.result.evidence;
    expect(t).toContain(`and ${first.totalIssues! - EVIDENCE_ISSUE_CAP} more, see the Jira search.`);
    // never more than the cap per measure
    const app = blocks(toAdf(model, { siteBaseUrl: SITE }), EVIDENCE_APPENDIX_TITLE)!;
    for (const n of app.content!) if (n.type === 'bulletList') expect(n.content!.length).toBeLessThanOrEqual(EVIDENCE_ISSUE_CAP);
  });

  it('lists only measures that have a value, never a missing one', () => {
    const { model } = ledger(CF, base);
    const t = textOf(blocks(toAdf(model, { siteBaseUrl: SITE }), EVIDENCE_APPENDIX_TITLE));
    expect(t).not.toContain('Reading-level');
    expect(t).not.toContain('reading level');
  });

  it('omits both blocks when nothing has a value', () => {
    const { model } = ledger(CF, []);
    const adf = toAdf(model, { siteBaseUrl: SITE });
    expect(blocks(adf, EVIDENCE_APPENDIX_TITLE)).toBeUndefined();
    expect(blocks(adf, COPY_READY_TITLE)).toBeUndefined();
    expect(validate(adf)).toBe(true);
  });

  it('sits after the written answers and before the Work-not-counted box', () => {
    const { model } = ledger(CF, base);
    const adf = toAdf(model, { siteBaseUrl: SITE });
    const idx = (pred: (n: AdfNode) => boolean) => adf.content.findIndex(pred);
    const lastHeading3 = adf.content.map((n, i) => (n.type === 'heading' && n.attrs?.level === 3 ? i : -1)).reduce((a, b) => Math.max(a, b), -1);
    const app = idx((n) => n.attrs?.title === EVIDENCE_APPENDIX_TITLE);
    const notCounted = idx((n) => String(n.attrs?.title).startsWith('Work not counted'));
    expect(lastHeading3).toBeGreaterThan(-1);
    expect(app).toBeGreaterThan(lastHeading3);
    expect(notCounted).toBeGreaterThan(app);
  });
});

describe('copy-ready answers', () => {
  it('one plain sentence per valued measure, from verified values only', () => {
    const { model } = ledger(CF, base);
    const lines = copyReadyAnswers(model);
    expect(lines).toContain(`Children enrolled this quarter: 214 children (1 Oct 2026 to 11 Dec 2026).`);
    const valued = new Set(model.sections.flatMap((s) => s.rows).filter((r) => r.result.status === 'ok').map((r) => r.result.metricId));
    expect(lines.length).toBe(valued.size);
    expect(lines.every((l) => l.endsWith('.'))).toBe(true);
    expect(lines.join('\n')).not.toMatch(/reading.level gain/i);
  });

  it('gives no prose for the narrative questions', () => {
    const { model } = ledger(CF, base);
    const prompts = model.sections.flatMap((s) => s.narratives.map((n) => n.item.prompt));
    expect(prompts.length).toBeGreaterThan(0);
    const t = textOf(blocks(toAdf(model, { siteBaseUrl: SITE }), COPY_READY_TITLE));
    for (const p of prompts) expect(t).not.toContain(p);
    const heads = model.sections.flatMap((s) => s.narratives.map((n) => n.item.heading));
    for (const h of heads) expect(t).not.toContain(h);
  });

  it('a hand-entered figure says so and does not claim the reporting period', () => {
    const { model } = ledger(CF, base);
    const rows = model.sections.flatMap((s) => s.rows);
    const row = rows.find((r) => r.result.status === 'ok')!;
    const manual: ReportModel = {
      ...model,
      sections: [{ title: 'S', narratives: [], rows: [{ ...row, result: { ...row.result, value: 7, unit: 'sessions', evidence: { jql: null, url: null, issueKeys: [], truncated: false, note: 'Entered by hand' } } }] }],
    };
    expect(copyReadyAnswers(manual)).toEqual([`${row.item.label ?? row.result.label}: 7 sessions (entered by hand, not counted from Jira, as of 11 Dec 2026).`]);
  });

  it('humanDate reads ISO dates and leaves anything else alone', () => {
    expect(humanDate('2026-10-01')).toBe('1 Oct 2026');
    expect(humanDate('2026-12-31T10:00:00')).toBe('31 Dec 2026');
    expect(humanDate('soon')).toBe('soon');
    expect(humanDate('2026-13-01')).toBe('2026-13-01');
  });
});

describe('Report CI and the snapshot blocks', () => {
  const { model } = ledger(CF, base);
  const pristine = toAdf(model, { siteBaseUrl: SITE });

  it('structure: snapshot blocks have no tables and no Cairn metric links, so CI has nothing to misread', () => {
    for (const title of [COPY_READY_TITLE, EVIDENCE_APPENDIX_TITLE]) {
      const b = blocks(pristine, title)!;
      expect(isSnapshotBlock(b)).toBe(true);
      walk(b, (n) => {
        expect(['table', 'tableRow', 'tableCell', 'tableHeader', 'heading']).not.toContain(n.type);
        for (const m of n.marks ?? []) expect(String(m.attrs?.href ?? '')).not.toContain(CAIRN_METRIC_PARAM);
      });
    }
    expect(isSnapshotBlock({ type: 'expand', attrs: { title: 'Work not counted in any measure (2)' } })).toBe(false);
    expect(isSnapshotBlock({ type: 'panel', attrs: { title: EVIDENCE_APPENDIX_TITLE } })).toBe(false);
    expect(isSnapshotBlock(null)).toBe(false);
  });

  it('(a) built page then Report CI: pass, every number matches, nothing unlinked or absent', () => {
    const ci = check({ pageAdf: pristine, ledger: model, checkedAt: NOW });
    expect(ci.status).toBe('pass');
    expect(ci.mismatches).toBe(0);
    expect(ci.rows.every((r) => r.status === 'match' || r.ledgerValue === null)).toBe(true);
    expect(ci.checked).toBe(new Set(model.sections.flatMap((s) => s.rows).map((r) => r.result.metricId)).size);
    expect(ci.summary).toMatch(/^All \d+ numbers match Jira\./);
  });

  it('(a) also passes once written answers are present', () => {
    const answered = ledger(CF, base, { story: 'Our 214 children made real progress.' }).model;
    const adf = toAdf(answered, { siteBaseUrl: SITE });
    const ci = check({ pageAdf: adf, ledger: answered, checkedAt: NOW });
    expect(ci.status).toBe('pass');
  });

  it('(b) typing 250 over the headline 214 in the main table fails on that figure and only that figure', () => {
    const doc = clone(pristine);
    const table = doc.content.find((n) => n.type === 'table')!;
    const edited = editText(table, (t, n) => t.startsWith('214') && (n.marks ?? []).some((m) => m.type === 'link'), (t) => t.replace('214', '250'));
    expect(edited).toBe(true);
    const ci = check({ pageAdf: doc, ledger: model, checkedAt: NOW });
    expect(ci.status).toBe('fail');
    expect(ci.mismatches).toBe(1);
    const bad = ci.rows.filter((r) => r.status !== 'match' && r.ledgerValue !== null);
    expect(bad.map((r) => [r.metricId, r.status, r.pageValue, r.ledgerValue])).toEqual([['children_enrolled', 'mismatch', 250, 214]]);
    expect(ci.summary).toContain('Children enrolled this quarter says 250, Jira says 214');
    // the untouched appendix still says 214 and does not rescue or double-count it
    expect(textOf(blocks(doc, EVIDENCE_APPENDIX_TITLE))).toContain(': 214 children');
  });

  it('(c) a number edited inside the appendix is ignored: it is a labelled build-time snapshot, the table is what CI checks', () => {
    const doc = clone(pristine);
    const app = blocks(doc, EVIDENCE_APPENDIX_TITLE)!;
    expect(editText(app, (t) => t.startsWith(': 214 children'), (t) => t.replace('214', '999'))).toBe(true);
    const copy = blocks(doc, COPY_READY_TITLE)!;
    expect(editText(copy, (t) => t.startsWith('Children enrolled this quarter: 214'), (t) => t.replace('214', '888'))).toBe(true);
    expect(textOf(app)).toContain('999');
    const ci = check({ pageAdf: doc, ledger: model, checkedAt: NOW });
    expect(ci.status).toBe('pass');
    expect(ci.mismatches).toBe(0);
  });

  it('(c) even a forged Cairn marker link placed inside the appendix is not read as a figure', () => {
    const doc = clone(pristine);
    const app = blocks(doc, EVIDENCE_APPENDIX_TITLE)!;
    app.content!.push({
      type: 'paragraph',
      content: [{ type: 'text', text: '999 children', marks: [{ type: 'link', attrs: { href: `${SITE}/issues/?${CAIRN_METRIC_PARAM}=children_enrolled` } }] }],
    });
    expect(check({ pageAdf: doc, ledger: model, checkedAt: NOW }).status).toBe('pass');
  });

  it('the appendix repeating a figure cannot hide a deleted main-table row', () => {
    const doc = clone(pristine);
    for (const t of doc.content.filter((n) => n.type === 'table')) {
      t.content = t.content!.filter((row) => !textOf(row).startsWith('Children enrolled this quarter'));
    }
    const ci = check({ pageAdf: doc, ledger: model, checkedAt: NOW });
    expect(ci.rows.find((r) => r.metricId === 'children_enrolled')?.status).toBe('missingOnPage');
    expect(ci.summary).toContain("isn't on this page");
  });

  it('written answers: a wrong figure is still caught, and appendix text never counts as an answer', () => {
    const answered = ledger(CF, base, { story: 'placeholder' }).model;
    const adf = clone(toAdf(answered, { siteBaseUrl: SITE }));
    // type an answer under the last narrative heading, which sits right before the snapshot blocks
    const headings = adf.content.map((n, i) => (n.type === 'heading' && n.attrs?.level === 3 ? i : -1)).filter((i) => i >= 0);
    const last = headings[headings.length - 1]!;
    adf.content.splice(last + 1, adf.content.findIndex((n, i) => i > last && n.type === 'expand') - last - 1, {
      type: 'paragraph',
      content: [{ type: 'text', text: 'We reached 230 children this term.' }],
    });
    const items = answered.sections.flatMap((s) => s.narratives.map((n) => ({ id: n.item.id, heading: n.item.heading })));
    const kept = extractNarratives(adf, items);
    const text = JSON.stringify(Object.values(kept));
    expect(text).toContain('230 children');
    expect(text).not.toContain('Snapshot taken');
    expect(text).not.toContain('Children enrolled this quarter: 214');
    const flags = checkNarratives({ pageAdf: adf, ledger: answered })!.flags;
    expect(flags.map((f) => f.said)).toEqual(['230 children']);
    expect(check({ pageAdf: adf, ledger: answered, checkedAt: NOW }).mismatches).toBe(1);
  });

  it('a refreshed page keeps written answers: the appendix does not leak into what is carried over', () => {
    const answered = ledger(CF, base, { story: 'placeholder' }).model;
    const adf = clone(toAdf(answered, { siteBaseUrl: SITE }));
    const items = answered.sections.flatMap((s) => s.narratives.map((n) => ({ id: n.item.id, heading: n.item.heading })));
    // nothing written yet: only Cairn's own prompts and the snapshot blocks follow the headings
    expect(extractNarratives(adf, items)).toEqual({});
  });
});

describe('schema validity on every profile', () => {
  for (const profile of PROFILES) {
    it(`${profile.id}: the page with both snapshot blocks is valid Confluence ADF, sample banner or not`, () => {
      const { model } = ledger(profile.id, base);
      for (const m of [model, { ...model, isSample: true }]) {
        const adf = toAdf(m, { siteBaseUrl: SITE });
        const ok = validate(adf);
        if (!ok) console.error(JSON.stringify(validate.errors?.slice(0, 5), null, 2));
        expect(ok).toBe(true);
        expect(blocks(adf, EVIDENCE_APPENDIX_TITLE)).toBeDefined();
        expect(check({ pageAdf: adf, ledger: m, checkedAt: NOW }).status).toBe('pass');
      }
    });
  }
});

describe('edge cases', () => {
  const withEvidence = (patch: Partial<MetricResult['evidence']>): ReportModel => {
    const m = ledger(CF, base).model;
    const first = m.sections.flatMap((s) => s.rows).find((r) => r.result.metricId === 'children_enrolled')!;
    first.result = { ...first.result, evidence: { ...first.result.evidence, ...patch } };
    return m;
  };
  const appendixText = (m: ReportModel) => textOf(blocks(toAdf(m, { siteBaseUrl: SITE }), EVIDENCE_APPENDIX_TITLE));

  it('a valued measure with zero matching issues says so and does not crash', () => {
    const m = withEvidence({ issues: [], issueKeys: [], totalIssues: 0 });
    const adf = toAdf(m, { siteBaseUrl: SITE });
    expect(textOf(blocks(adf, EVIDENCE_APPENDIX_TITLE))).toContain('No matching work items.');
    expect(validate(adf)).toBe(true);
    expect(check({ pageAdf: adf, ledger: m, checkedAt: NOW }).status).toBe('pass');
  });

  it('an older result with only keys (no summaries) still lists the keys', () => {
    const m = withEvidence({ issues: undefined, totalIssues: undefined, issueKeys: ['READ-5', 'READ-6'] });
    const t = appendixText(m);
    expect(t).toContain('READ-5');
    expect(t).toContain('READ-6');
    expect(validate(toAdf(m, { siteBaseUrl: SITE }))).toBe(true);
  });

  it('duplicate keys are listed once', () => {
    const issue = { key: 'READ-5', summary: 'Same item' };
    const m = withEvidence({ issues: [issue, issue, { ...issue, summary: 'again' }], totalIssues: 3 });
    const t = appendixText(m);
    expect(t.split('READ-5: Same item').length - 1).toBe(1);
    expect(t).not.toContain('again');
    expect(validate(toAdf(m, { siteBaseUrl: SITE }))).toBe(true);
  });

  it('odd characters, control characters and bidi marks are cleaned; a very long summary ends in an ellipsis', () => {
    const odd = 'Zoë 子供 \u202eevil\u202c \u0000bell\u0007 tab\there\nnewline <b>&amp;</b> "q" \ud800 lone';
    const long = 'long '.repeat(500);
    const m = withEvidence({
      issues: [{ key: 'READ-5', summary: odd }, { key: 'READ-6', summary: long }, { key: 'READ-7', summary: '' }, { key: 'READ-8', summary: '   \u200b  ' }],
      totalIssues: 4,
    });
    const adf = toAdf(m, { siteBaseUrl: SITE });
    const t = textOf(blocks(adf, EVIDENCE_APPENDIX_TITLE));
    expect(t).toContain('READ-5: Zoë 子供 evil bell tab here newline <b>&amp;</b> "q" lone');
    expect(t).not.toMatch(/[\u0000-\u0008\u000b-\u001f\u202e\ud800]/);
    const longLine = t.split('\n').find((l) => l.startsWith('READ-6: '))!;
    expect(longLine.endsWith('…')).toBe(true);
    expect(Array.from(longLine.slice('READ-6: '.length)).length).toBeLessThanOrEqual(APPENDIX_SUMMARY_MAX);
    expect(t.split('\n')).toContain('READ-7'); // a blank summary shows the key alone
    expect(t).toContain('READ-8: (no summary)');
    expect(validate(adf)).toBe(true);
    expect(check({ pageAdf: adf, ledger: m, checkedAt: NOW }).status).toBe('pass');
  });

  it('a long search link is not repeated in the appendix; a bad site address renders without issue links', () => {
    const m = withEvidence({ url: `${SITE}/issues/?jql=${'a'.repeat(9000)}` });
    const t = appendixText(m);
    expect(t).toContain('the Jira search is linked in the table above');
    const bad = toAdf(ledger(CF, base).model, { siteBaseUrl: 'not a url' });
    expect(validate(bad)).toBe(true);
  });

  it('cleanSummary: examples', () => {
    expect(cleanSummary('  a \n\n b  ')).toBe('a b');
    expect(cleanSummary(undefined)).toBe('(no summary)');
    expect(cleanSummary(42)).toBe('(no summary)');
    expect(cleanSummary('abcdef', 4)).toBe('abc…');
    expect(cleanSummary('abcd', 4)).toBe('abcd');
    expect(cleanSummary('😀'.repeat(10), 5)).toBe('😀😀😀😀…');
  });

  it('property: any summary is cleaned, bounded, never throws and keeps the page valid and CI-clean', () => {
    fc.assert(
      fc.property(fc.array(fc.oneof(fc.string({ maxLength: 400 }), fc.fullUnicodeString({ maxLength: 300 }), fc.constant('x'.repeat(2000))), { minLength: 1, maxLength: 12 }), (summaries) => {
        for (const s of summaries) {
          const c = cleanSummary(s);
          expect(Array.from(c).length).toBeLessThanOrEqual(APPENDIX_SUMMARY_MAX);
          expect(c).not.toMatch(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/);
          expect(c).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/);
          expect(c.length).toBeGreaterThan(0);
          expect(c).toBe(c.trim());
        }
        const m = withEvidence({
          issues: summaries.map((summary, i) => ({ key: `READ-${(i % 5) + 2}`, summary })), // repeats on purpose
          totalIssues: summaries.length,
        });
        const adf = toAdf(m, { siteBaseUrl: SITE });
        expect(validate(adf)).toBe(true);
        expect(check({ pageAdf: adf, ledger: m, checkedAt: NOW }).status).toBe('pass');
      }),
      { numRuns: 60 },
    );
  });
});
