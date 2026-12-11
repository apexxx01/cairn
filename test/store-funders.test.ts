import { beforeEach, describe, expect, it, vi } from 'vitest';

const kv = vi.hoisted(() => ({ data: new Map<string, unknown>(), props: new Map<string, unknown>(), failProps: false }));
vi.mock('@forge/kvs', () => ({
  kvs: {
    get: async (k: string) => (kv.data.has(k) ? structuredClone(kv.data.get(k)) : undefined),
    set: async (k: string, v: unknown) => void kv.data.set(k, structuredClone(v)),
  },
}));
vi.mock('../src/adapters/jira', () => ({
  getIssueProperty: async (key: string, p: string) => (kv.props.has(`${key}|${p}`) ? structuredClone(kv.props.get(`${key}|${p}`)) : null),
  setIssueProperty: async (key: string, p: string, v: unknown) => {
    if (kv.failProps) throw new Error('403');
    kv.props.set(`${key}|${p}`, structuredClone(v));
  },
}));
vi.mock('../src/adapters/confluence', () => ({ getPageProperty: async () => null, setPageProperty: async () => undefined }));

import { getCustomFunders, getFunderSnapshot, saveCustomFunders, saveFunderSnapshot } from '../src/adapters/store';
import { MAX_CUSTOM_FUNDERS, validateCustomFunder } from '../src/core/customFunders';
import type { FunderProfile } from '../src/core/contracts';

const make = (n: number): FunderProfile => {
  const v = validateCustomFunder({ name: `Trust ${n}`, measures: [{ metricId: 'work_open' }] }, { id: `custom_${String(n).padStart(8, '0')}` });
  if (!v.ok) throw new Error('bad fixture');
  return v.profile;
};

beforeEach(() => {
  kv.data.clear();
  kv.props.clear();
  kv.failProps = false;
});

describe('site list of added funders (funders:custom)', () => {
  it('round-trips, and starts empty', async () => {
    expect(await getCustomFunders()).toEqual([]);
    await saveCustomFunders([make(1), make(2)]);
    expect((await getCustomFunders()).map((p) => p.name)).toEqual(['Trust 1', 'Trust 2']);
    expect([...kv.data.keys()]).toEqual(['funders:custom']);
  });

  it('refuses to write more than the cap or more than fits one KVS value', async () => {
    await expect(saveCustomFunders(Array.from({ length: MAX_CUSTOM_FUNDERS + 1 }, (_, i) => make(i)))).rejects.toThrow(/At most 10/);
    const fat = { ...make(1), sections: [{ title: 'Figures', items: Array.from({ length: 5000 }, () => ({ kind: 'metric' as const, metricId: 'work_open', required: true })) }] };
    await expect(saveCustomFunders([fat])).rejects.toThrow(/too large/);
    expect(kv.data.size).toBe(0);
  });

  it('a damaged stored value reads as empty, and damaged entries are dropped on read', async () => {
    kv.data.set('funders:custom', { not: 'a list' });
    expect(await getCustomFunders()).toEqual([]);
    kv.data.set('funders:custom', [make(1), { id: 'custom_00000002', name: 'x' }, null]);
    expect((await getCustomFunders()).map((p) => p.id)).toEqual(['custom_00000001']);
  });
});

describe('per-epic copy of a funder', () => {
  it('is written as an issue property and a KVS mirror, and read back', async () => {
    const p = make(7);
    await saveFunderSnapshot('READ-1', p);
    expect([...kv.props.keys()]).toEqual(['READ-1|cairn.funder.custom_00000007']);
    expect(kv.data.has('funder:READ-1:custom_00000007')).toBe(true);
    expect(await getFunderSnapshot('READ-1', p.id)).toEqual(p);
    expect(await getFunderSnapshot('READ-2', p.id)).toBeNull();
  });

  it('falls back to the KVS mirror when the property could not be written, and ignores ids that are not custom', async () => {
    kv.failProps = true;
    const p = make(8);
    await saveFunderSnapshot('READ-1', p);
    expect(await getFunderSnapshot('READ-1', p.id)).toEqual(p);
    expect(await getFunderSnapshot('READ-1', 'generic')).toBeNull();
    expect(await getFunderSnapshot('READ-1', 'custom_../../x')).toBeNull();
    await expect(saveFunderSnapshot('READ-1', { ...p, id: 'generic' })).rejects.toThrow(/Not a custom funder id/);
  });

  it('a copy whose id does not match its slot is not used', async () => {
    const other = make(9);
    kv.props.set('READ-1|cairn.funder.custom_00000007', { cairnAt: 1, value: other });
    expect(await getFunderSnapshot('READ-1', 'custom_00000007')).toBeNull();
  });
});
