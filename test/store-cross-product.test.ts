import { beforeEach, describe, expect, it, vi } from 'vitest';

// Forge key-value storage is isolated per product installation (verified on a real site: the Confluence byline
// saw an empty store while the Jira panel held every grant). These tests pin the workaround: epic and page
// properties are the shared copy, KVS is the local copy, both are timestamped and the newer one wins.

const kv = vi.hoisted(() => ({ data: new Map<string, unknown>() }));
const prop = vi.hoisted(() => ({
  issue: new Map<string, unknown>(), // `${issueKey}|${prop}`
  page: new Map<string, unknown>(),
  failRead: false,
  failWrite: false,
  writeDelayMs: 0,
}));
vi.mock('@forge/kvs', () => ({
  kvs: {
    get: async (k: string) => (kv.data.has(k) ? structuredClone(kv.data.get(k)) : undefined),
    set: async (k: string, v: unknown) => void kv.data.set(k, structuredClone(v)),
  },
}));
vi.mock('../src/adapters/jira', () => ({
  getIssueProperty: async (key: string, p: string) => {
    if (prop.failRead) throw new Error('403');
    const k = `${key}|${p}`;
    return prop.issue.has(k) ? structuredClone(prop.issue.get(k)) : null;
  },
  setIssueProperty: async (key: string, p: string, v: unknown) => {
    if (prop.writeDelayMs) await new Promise((r) => setTimeout(r, prop.writeDelayMs));
    if (prop.failWrite) throw new Error('no edit permission');
    prop.issue.set(`${key}|${p}`, structuredClone(v));
  },
}));
vi.mock('../src/adapters/confluence', () => ({
  getPageProperty: async (id: string) => (prop.page.has(id) ? structuredClone(prop.page.get(id)) : null),
  setPageProperty: async (id: string, _k: string, v: unknown) => void prop.page.set(id, structuredClone(v)),
}));

import { getGrant, getPageBinding, getReportLink, saveGrant, savePageBinding, saveReportLink } from '../src/adapters/store';
import type { GrantConfig } from '../src/core/contracts';

const grant = { epicKey: 'RBC-1', programmeName: 'Reading Buddies', funderIds: ['generic'] } as unknown as GrantConfig;
const link = { pageId: '99', url: 'https://x/wiki/99', spaceId: '1', builtAt: '2026-12-09T00:00:00Z', fingerprint: 'f' };

beforeEach(() => {
  kv.data.clear();
  prop.issue.clear();
  prop.page.clear();
  prop.failRead = false;
  prop.failWrite = false;
  prop.writeDelayMs = 0;
  vi.useRealTimers();
});

describe('cross-product storage', () => {
  it('saves a grant to the epic property and to KVS, both stamped', async () => {
    await saveGrant(grant);
    expect(kv.data.get('grant:RBC-1')).toMatchObject({ value: grant, cairnAt: expect.any(Number) });
    expect(prop.issue.get('RBC-1|cairn.grant')).toMatchObject({ value: grant, cairnAt: expect.any(Number) });
  });

  it('a Confluence-side read (empty KVS) still finds the grant through the epic property', async () => {
    await saveGrant(grant);
    kv.data.clear();
    expect(await getGrant('RBC-1')).toEqual(grant);
  });

  it('reads values written before stamping existed (bare KVS and bare property)', async () => {
    kv.data.set('grant:RBC-1', grant);
    expect(await getGrant('RBC-1')).toEqual(grant);
    expect(prop.issue.get('RBC-1|cairn.grant')).toMatchObject({ value: grant }); // mirrored on first read
    kv.data.clear();
    prop.issue.set('RBC-1|cairn.grant', { ...grant, programmeName: 'Bare' });
    expect((await getGrant('RBC-1'))!.programmeName).toBe('Bare');
  });

  it('the newer copy wins, in either direction, and the stale side is brought up to date', async () => {
    kv.data.set('grant:RBC-1', { cairnAt: 100, value: { ...grant, programmeName: 'Old local' } });
    prop.issue.set('RBC-1|cairn.grant', { cairnAt: 200, value: { ...grant, programmeName: 'New shared' } });
    expect((await getGrant('RBC-1'))!.programmeName).toBe('New shared');
    expect(kv.data.get('grant:RBC-1')).toMatchObject({ cairnAt: 200 });

    kv.data.set('grant:RBC-1', { cairnAt: 300, value: { ...grant, programmeName: 'New local' } });
    expect((await getGrant('RBC-1'))!.programmeName).toBe('New local');
    expect(prop.issue.get('RBC-1|cairn.grant')).toMatchObject({ cairnAt: 300, value: { programmeName: 'New local' } });
  });

  it('readable but unwritable shared copy: the edit still shows, instead of the old property winning', async () => {
    await saveGrant({ ...grant, programmeName: 'First' } as GrantConfig);
    prop.failWrite = true; // e.g. the user can read the epic but not edit it
    await new Promise((r) => setTimeout(r, 5));
    await saveGrant({ ...grant, programmeName: 'Second' } as GrantConfig);
    expect((await getGrant('RBC-1'))!.programmeName).toBe('Second');
  });

  it('falls back to KVS when the property can not be read or written at all', async () => {
    prop.failRead = true;
    prop.failWrite = true;
    await expect(saveGrant(grant)).resolves.toBeUndefined();
    expect(await getGrant('RBC-1')).toEqual(grant);
  });

  it('two funders built back to back both keep their link (separate properties, no read-merge-write)', async () => {
    prop.writeDelayMs = 20;
    await Promise.all([saveReportLink('RBC-1', 'generic', link), saveReportLink('RBC-1', 'city_council', { ...link, pageId: '100' })]);
    kv.data.clear(); // a Confluence-side caller
    expect((await getReportLink('RBC-1', 'generic'))!.pageId).toBe('99');
    expect((await getReportLink('RBC-1', 'city_council'))!.pageId).toBe('100');
    expect(await getReportLink('RBC-1', 'nope')).toBeNull();
  });

  it('saving a link and a grant at the same moment drops neither', async () => {
    prop.writeDelayMs = 20;
    await Promise.all([saveGrant(grant), saveReportLink('RBC-1', 'generic', link)]);
    kv.data.clear();
    expect(await getGrant('RBC-1')).toEqual(grant);
    expect((await getReportLink('RBC-1', 'generic'))!.pageId).toBe('99');
  });

  it('a page binding is stored on the page, and read back with an empty KVS', async () => {
    await savePageBinding('3833858', { epicKey: 'RBC-1', funderId: 'generic' });
    kv.data.clear();
    expect(await getPageBinding('3833858')).toEqual({ epicKey: 'RBC-1', funderId: 'generic' });
    expect(await getPageBinding('404')).toBeNull();
  });
});
