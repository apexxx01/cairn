import { describe, expect, it } from 'vitest';
import type { IssueFilter, MetricDef } from '../src/core/contracts';
import {
  METRIC_LIBRARY,
  PROFILES,
  UNIVERSAL_METRIC_IDS,
  defaultGrantConfig,
  getProfile,
  profileMetricIds,
} from '../src/core/profiles';
import { MESSY_LABELS, SAMPLE_GAP_FILL, SAMPLE_PROGRAMME, SAMPLE_VOLUNTEER_LABEL, samplePeriod } from '../src/core/sample';

const SNAKE = /^[a-z][a-z0-9]*(_[a-z0-9]+)+$|^[a-z][a-z0-9]*$/;

function libraryLabels(): Set<string> {
  const out = new Set<string>();
  for (const d of Object.values(METRIC_LIBRARY)) {
    if (d.source.kind === 'manual') continue;
    for (const l of [...(d.source.filter.labelsAny ?? []), ...(d.source.filter.labelsAll ?? [])]) out.add(l);
  }
  return out;
}

function matches(labels: string[], statusCategory: string, f: IssueFilter): boolean {
  if (f.statusCategories && !f.statusCategories.includes(statusCategory as never)) return false;
  if (f.labelsAny && !f.labelsAny.some((l) => labels.includes(l))) return false;
  if (f.labelsAll && !f.labelsAll.every((l) => labels.includes(l))) return false;
  return true;
}

describe('metric library', () => {
  it('keys equal def ids, ids are snake_case, every def has a description', () => {
    for (const [key, def] of Object.entries(METRIC_LIBRARY)) {
      expect(def.id).toBe(key);
      expect(key).toMatch(SNAKE);
      expect(def.description && def.description.length > 10).toBe(true);
      expect(def.label.length).toBeGreaterThan(0);
    }
  });

  it('universal metrics use no labels, types or fields', () => {
    for (const id of UNIVERSAL_METRIC_IDS) {
      const src = METRIC_LIBRARY[id]!.source;
      expect(src.kind).not.toBe('manual');
      if (src.kind === 'manual') continue;
      expect(src.kind).not.toBe('field');
      expect(src.filter.labelsAny).toBeUndefined();
      expect(src.filter.labelsAll).toBeUndefined();
      expect(src.filter.types).toBeUndefined();
    }
  });

  it('uses only the Participants numeric field and default conventions (no issue types)', () => {
    for (const d of Object.values(METRIC_LIBRARY)) {
      if (d.source.kind === 'field') expect(d.source.field).toBe('Participants');
      if (d.source.kind !== 'manual') expect(d.source.filter.types).toBeUndefined();
    }
  });
});

describe('profiles', () => {
  it('has exactly 3 profiles with unique snake_case ids', () => {
    expect(PROFILES.map((p) => p.id)).toEqual(['generic', 'community_foundation', 'city_council']);
    for (const p of PROFILES) expect(p.id).toMatch(SNAKE);
  });

  it('every metric item resolves to the library; item and narrative ids are unique per profile', () => {
    for (const p of PROFILES) {
      const metricIds: string[] = [];
      const narrativeIds: string[] = [];
      for (const s of p.sections) {
        for (const item of s.items) {
          if (item.kind === 'metric') {
            expect(METRIC_LIBRARY[item.metricId], `${p.id}:${item.metricId}`).toBeDefined();
            metricIds.push(item.metricId);
          } else {
            expect(item.id).toMatch(SNAKE);
            narrativeIds.push(item.id);
          }
        }
      }
      expect(new Set(metricIds).size).toBe(metricIds.length);
      expect(new Set(narrativeIds).size).toBe(narrativeIds.length);
    }
  });

  it('generic profile uses only universal metrics and has 2 narratives', () => {
    const g = getProfile('generic')!;
    expect(profileMetricIds(g).every((id) => UNIVERSAL_METRIC_IDS.includes(id))).toBe(true);
    const narratives = g.sections.flatMap((s) => s.items).filter((i) => i.kind === 'narrative');
    expect(narratives.map((n) => n.kind === 'narrative' && n.heading)).toEqual(['What we did', "What's next"]);
  });

  it('community foundation requires reading_level_gains; city council requires schools and tutors', () => {
    const req = (pid: string) =>
      getProfile(pid)!
        .sections.flatMap((s) => s.items)
        .flatMap((i) => (i.kind === 'metric' && i.required ? [i.metricId] : []));
    expect(req('community_foundation')).toContain('reading_level_gains');
    expect(req('city_council')).toEqual(expect.arrayContaining(['schools_partnered', 'volunteer_tutors']));
  });

  it('city council uses different wording and ordering from the foundation', () => {
    const cf = getProfile('community_foundation')!;
    const cc = getProfile('city_council')!;
    expect(cc.sections.map((s) => s.title)).not.toEqual(cf.sections.map((s) => s.title));
    expect(profileMetricIds(cc)[0]).not.toBe(profileMetricIds(cf)[0]);
    const labelOf = (p: typeof cc, id: string) =>
      p.sections.flatMap((s) => s.items).find((i) => i.kind === 'metric' && i.metricId === id);
    expect((labelOf(cc, 'children_enrolled') as { label?: string }).label).not.toBe(
      (labelOf(cf, 'children_enrolled') as { label?: string }).label,
    );
  });

  it('contains no real funder or brand names', () => {
    const text = JSON.stringify(PROFILES).toLowerCase();
    for (const bad of ['lottery', 'esmee', 'wellcome', 'gates', 'unicef', 'jira', 'atlassian']) expect(text).not.toContain(bad);
  });

  it('getProfile returns undefined for unknown ids', () => {
    expect(getProfile('nope')).toBeUndefined();
  });
});

describe('defaultGrantConfig', () => {
  const base = {
    epicKey: 'RB-1',
    programmeName: 'Reading Buddies',
    period: samplePeriod('2026-12-10'),
    nowIso: '2026-12-10T09:00:00.000+0000',
  };

  it('maps every metric the chosen profiles need, and nothing else', () => {
    const cfg = defaultGrantConfig({ ...base, funderIds: ['community_foundation', 'city_council'] });
    const needed = new Set([
      ...profileMetricIds(getProfile('community_foundation')!),
      ...profileMetricIds(getProfile('city_council')!),
    ]);
    expect(new Set(Object.keys(cfg.metrics))).toEqual(needed);
    for (const [id, def] of Object.entries(cfg.metrics) as Array<[string, MetricDef]>) expect(def).toEqual(METRIC_LIBRARY[id]);
    expect(cfg.manual).toEqual({});
    expect(cfg.owners).toEqual({});
    expect(cfg.gapTasks).toEqual({});
  });

  it('generic maps only universal metrics, copies defs, and throws on unknown funders', () => {
    const cfg = defaultGrantConfig({ ...base, funderIds: ['generic'] });
    expect(Object.keys(cfg.metrics).sort()).toEqual([...UNIVERSAL_METRIC_IDS].sort());
    cfg.metrics.work_open!.label = 'changed';
    expect(METRIC_LIBRARY.work_open!.label).not.toBe('changed');
    expect(() => defaultGrantConfig({ ...base, funderIds: ['nope'] })).toThrow();
  });
});

describe('sample program', () => {
  const tasks = SAMPLE_PROGRAMME.tasks;
  const libLabels = libraryLabels();

  it('has 45 to 70 tasks, and the epic is labeled as sample data', () => {
    expect(tasks.length).toBeGreaterThanOrEqual(45);
    expect(tasks.length).toBeLessThanOrEqual(70);
    expect(SAMPLE_PROGRAMME.epic.summary).toBe('Reading Buddies: Autumn term');
    expect(SAMPLE_PROGRAMME.epic.description).toMatch(/sample/i);
  });

  it('messy labels are exactly the declared list; all other labels come from the library', () => {
    expect([...MESSY_LABELS].sort()).toEqual(['enrollment', 'misc', 'sesion']);
    for (const l of MESSY_LABELS) expect(libLabels.has(l)).toBe(false);
    const used = new Set(tasks.flatMap((t) => t.labels));
    for (const l of used) expect(libLabels.has(l) || MESSY_LABELS.includes(l) || l === SAMPLE_VOLUNTEER_LABEL, `unexpected label ${l}`).toBe(true);
    for (const l of MESSY_LABELS) expect(used.has(l)).toBe(true);
  });

  it('includes the messy cases: no labels, typo label, unassigned', () => {
    expect(tasks.some((t) => t.labels.length === 0 && t.messy === 'noLabels')).toBe(true);
    expect(tasks.some((t) => t.labels.includes('sesion'))).toBe(true);
    expect(tasks.some((t) => t.assigneeRole === null && t.statusCategory === 'done')).toBe(true);
    for (const t of tasks) if (t.messy === 'typoLabel') expect(t.labels.some((l) => MESSY_LABELS.includes(l))).toBe(true);
  });

  it('only enrolment/workshop tasks carry participants, and enrolment sums to 214', () => {
    for (const t of tasks) if (t.participants !== null) expect(t.labels.some((l) => ['enrolment', 'enrollment', 'workshop'].includes(l))).toBe(true);
    const sum = tasks.filter((t) => t.labels.includes('enrolment')).reduce((a, t) => a + (t.participants ?? 0), 0);
    expect(sum).toBe(214);
  });

  it('reading_level_gains starts empty: no done assessment+improved task at load time', () => {
    const f = (METRIC_LIBRARY.reading_level_gains!.source as { filter: IssueFilter }).filter;
    expect(tasks.filter((t) => matches(t.labels, t.statusCategory, f))).toHaveLength(0);
    expect(tasks.some((t) => t.labels.includes('improved'))).toBe(false);
  });

  it('SAMPLE_GAP_FILL has 3 to 5 tasks that satisfy reading_level_gains', () => {
    expect(SAMPLE_GAP_FILL.length).toBeGreaterThanOrEqual(3);
    expect(SAMPLE_GAP_FILL.length).toBeLessThanOrEqual(5);
    const f = (METRIC_LIBRARY.reading_level_gains!.source as { filter: IssueFilter }).filter;
    for (const t of SAMPLE_GAP_FILL) expect(matches(t.labels, t.statusCategory, f)).toBe(true);
  });

  it('every other program metric has data in the sample (only reading gains is missing)', () => {
    for (const id of ['sessions_delivered', 'children_enrolled', 'volunteer_tutors', 'schools_partnered', 'family_workshops', 'books_distributed', 'volunteers_onboarded']) {
      const src = METRIC_LIBRARY[id]!.source;
      if (src.kind === 'manual') continue;
      expect(tasks.some((t) => matches(t.labels, t.statusCategory, src.kind === 'field' ? src.filter : src.filter)), id).toBe(true);
    }
  });

  it('samplePeriod is grantToDate from the first day of the current quarter (so "now" is always inside it)', () => {
    expect(samplePeriod('2026-12-10')).toEqual({ kind: 'grantToDate', start: '2026-10-01' });
    expect(samplePeriod('2026-10-01')).toEqual({ kind: 'grantToDate', start: '2026-10-01' });
    expect(samplePeriod('2027-01-01')).toEqual({ kind: 'grantToDate', start: '2027-01-01' });
    expect(samplePeriod('2026-06-30')).toEqual({ kind: 'grantToDate', start: '2026-04-01' });
  });

});
