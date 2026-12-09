import { beforeEach, describe, expect, it, vi } from 'vitest';

const kv = vi.hoisted(() => ({ data: new Map<string, unknown>() }));
vi.mock('@forge/kvs', () => ({
  kvs: {
    get: async (k: string) => (kv.data.has(k) ? structuredClone(kv.data.get(k)) : undefined),
    set: async (k: string, v: unknown) => void kv.data.set(k, structuredClone(v)),
  },
}));

import { GRANTS_INDEX_MAX, getCurrentSampleJobId, getGrantsIndex, getJob, removeFromGrantsIndex, saveJob, setCurrentSampleJobId, upsertGrantIndex } from '../src/adapters/store';
import { newJob } from '../src/core/sampleJob';

const entry = (epicKey: string, extra: Record<string, unknown> = {}) => ({
  epicKey,
  programmeName: `Programme ${epicKey}`,
  funderIds: ['generic'],
  updatedAt: '2026-12-09T06:30:00.000Z',
  ...extra,
});

beforeEach(() => {
  kv.data.clear();
});

describe('grants index (grants:index)', () => {
  it('starts empty, and an unreadable value is treated as empty', async () => {
    expect(await getGrantsIndex()).toEqual([]);
    kv.data.set('grants:index', 'garbage');
    expect(await getGrantsIndex()).toEqual([]);
  });

  it('adds new epics at the front and updates an existing one in place (no duplicates)', async () => {
    await upsertGrantIndex(entry('READ-1'));
    await upsertGrantIndex(entry('READ-2'));
    await upsertGrantIndex(entry('READ-1', { programmeName: 'Renamed', funderIds: ['generic', 'city_council'] }));
    const all = await getGrantsIndex();
    expect(all.map((e) => e.epicKey)).toEqual(['READ-1', 'READ-2']);
    expect(all[0]).toMatchObject({ programmeName: 'Renamed', funderIds: ['generic', 'city_council'] });
    expect(kv.data.has('grants:index')).toBe(true);
  });

  it('remembers that an epic is the sample, even when a later set-up does not say so', async () => {
    await upsertGrantIndex(entry('RBC-1', { sample: true }));
    await upsertGrantIndex(entry('RBC-1'));
    await upsertGrantIndex(entry('READ-1'));
    const all = await getGrantsIndex();
    expect(all.find((e) => e.epicKey === 'RBC-1')?.sample).toBe(true);
    expect(all.find((e) => e.epicKey === 'READ-1')?.sample).toBe(false);
  });

  it('is capped so the index cannot grow without bound', async () => {
    for (let i = 0; i < GRANTS_INDEX_MAX + 5; i++) await upsertGrantIndex(entry(`E-${i}`));
    const all = await getGrantsIndex();
    expect(all).toHaveLength(GRANTS_INDEX_MAX);
    expect(all[0]?.epicKey).toBe(`E-${GRANTS_INDEX_MAX + 4}`);
  });

  it('removes epics that are gone', async () => {
    await upsertGrantIndex(entry('A-1'));
    await upsertGrantIndex(entry('A-2'));
    await removeFromGrantsIndex(['A-1', 'nope']);
    expect((await getGrantsIndex()).map((e) => e.epicKey)).toEqual(['A-2']);
    await removeFromGrantsIndex([]);
    expect(await getGrantsIndex()).toHaveLength(1);
  });
});

describe('job records (job:<id>)', () => {
  it('round-trips under job:<id> and tracks the current sample job', async () => {
    const job = newJob({ id: 'abc', projectKey: 'RBC', projectName: 'n', projectCreated: true, usedFallback: false, fieldId: null, accountId: 'a', today: '2026-12-09', nowIso: 'T', taskCount: 56 });
    await saveJob(job);
    expect(kv.data.has('job:abc')).toBe(true);
    expect(await getJob('abc')).toMatchObject({ id: 'abc', status: 'queued', total: 57 });
    expect(await getJob('missing')).toBeNull();
    expect(await getCurrentSampleJobId()).toBeNull();
    await setCurrentSampleJobId('abc');
    expect(kv.data.get('sample:current')).toBe('abc');
    expect(await getCurrentSampleJobId()).toBe('abc');
  });
});
