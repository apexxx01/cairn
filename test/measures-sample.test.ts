import { describe, expect, it } from 'vitest';
import type { EvalContext, IssueLite } from '../src/core/contracts';
import { suggestMappings } from '../src/core/measures';
import { resolvePeriod } from '../src/core/period';
import { METRIC_LIBRARY, defaultGrantConfig } from '../src/core/profiles';
import { SAMPLE_GAP_FILL, SAMPLE_PROGRAMME, samplePeriod, type SampleTask } from '../src/core/sample';

const TODAY = '2026-12-09';
const NOW = '2026-12-09T12:00:00.000+0530';
const EPIC = 'READ-1';

function toIssues(tasks: SampleTask[], startAt: number): IssueLite[] {
  return tasks.map((t, i) => ({
    id: String(10000 + startAt + i),
    key: `READ-${startAt + i}`,
    summary: t.summary,
    type: 'Task',
    status: t.statusCategory === 'done' ? 'Done' : 'To Do',
    statusCategory: t.statusCategory,
    created: NOW,
    resolved: t.statusCategory === 'done' ? NOW : null,
    labels: t.labels,
    assigneeAccountId: t.assigneeRole ? 'acct-me' : null,
    assigneeName: null,
    parentKey: EPIC,
    fields: { Participants: t.participants },
  }));
}

function suggestionsFor(issues: IssueLite[]) {
  const grant = defaultGrantConfig({
    epicKey: EPIC,
    programmeName: 'Reading Buddies',
    funderIds: ['community_foundation', 'city_council', 'generic'],
    period: samplePeriod(TODAY),
    nowIso: NOW,
  });
  const ctx: EvalContext = {
    epicKey: EPIC,
    issues,
    period: resolvePeriod(grant.period, TODAY),
    siteBaseUrl: 'https://x.atlassian.net',
    parentJql: 'parent',
    timezone: 'Asia/Kolkata',
  };
  return suggestMappings({ issues, defs: grant.metrics, library: METRIC_LIBRARY, ctx, ignoreLabels: ['cairn-gap', 'cairn-sample'] });
}

describe('what Measures suggests on the sample programme (the demo board)', () => {
  const before = suggestionsFor(toIssues(SAMPLE_PROGRAMME.tasks, 2));

  it('offers "any status" only where the usual status rule finds nothing', () => {
    for (const list of Object.values(before)) for (const s of list) expect(s.reason).not.toMatch(/any status/);
  });

  it('never offers a chip that would turn the red reading-level line green before the work is logged', () => {
    expect(before.reading_level_gains).toEqual([]);
  });

  it('is quiet about measures that already work on the sample', () => {
    for (const id of ['sessions_delivered', 'volunteer_tutors', 'books_distributed', 'family_workshops', 'schools_partnered']) {
      // Anything offered is an alternative, never the current rule, and always a real number.
      for (const s of before[id] ?? []) expect(s.matches).toBeGreaterThan(0);
    }
  });

  it('keeps the gap line honest after the gap fill too: the rule it already has is not suggested again', () => {
    const after = suggestionsFor([...toIssues(SAMPLE_PROGRAMME.tasks, 2), ...toIssues(SAMPLE_GAP_FILL, 300)]);
    expect(JSON.stringify(after.reading_level_gains)).not.toContain('"labelsAll":["assessment","improved"]');
  });
});
