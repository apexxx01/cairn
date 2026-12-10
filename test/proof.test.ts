import { describe, expect, it } from 'vitest';
import { compareKeys, explainRow, summarize } from '../src/core/proof';

const base = { metricId: 'm', label: 'Sessions', jql: 'parent = A-1', url: null };

describe('Run proof comparison', () => {
  it('agrees when both sides return the same set, in any order', () => {
    const r = compareKeys({ ...base, cairnKeys: ['A-3', 'A-2'], jiraKeys: ['A-2', 'A-3'], truncated: false });
    expect(r.agree).toBe(true);
    expect(explainRow(r)).toContain('same 2 issues');
  });
  it('flags a key only one side has, and names it', () => {
    const r = compareKeys({ ...base, cairnKeys: ['A-2', 'A-9'], jiraKeys: ['A-2', 'A-3'], truncated: false });
    expect(r.agree).toBe(false);
    expect(r.onlyCairn).toEqual(['A-9']);
    expect(r.onlyJira).toEqual(['A-3']);
    expect(explainRow(r)).toContain('A-9');
    expect(explainRow(r)).toContain('A-3');
  });
  it('with a cut list, requires every listed key in Jira and Jira at least as large', () => {
    const cairnKeys = Array.from({ length: 200 }, (_, i) => `A-${i + 2}`);
    const ok = compareKeys({ ...base, cairnKeys, jiraKeys: [...cairnKeys, 'A-999'], truncated: true });
    expect(ok.agree).toBe(true);
    expect(ok.comparedByCountOnly).toBe(true);
    const bad = compareKeys({ ...base, cairnKeys, jiraKeys: cairnKeys.slice(1), truncated: true });
    expect(bad.agree).toBe(false);
  });
  it('two empty sets agree', () => {
    expect(compareKeys({ ...base, cairnKeys: [], jiraKeys: [], truncated: false }).agree).toBe(true);
  });
  it('summarizes', () => {
    const a = compareKeys({ ...base, cairnKeys: ['A-2'], jiraKeys: ['A-2'], truncated: false });
    const b = compareKeys({ ...base, cairnKeys: ['A-2'], jiraKeys: [], truncated: false });
    expect(summarize([a, b], [])).toMatchObject({ checked: 2, agree: 1, disagree: 1 });
  });
});
