import { beforeEach, describe, expect, it, vi } from 'vitest';

// Forge key-value storage is isolated per product installation (verified on a real site: the Confluence byline
// saw an empty store while the Jira panel held every grant). These tests pin the workaround: the epic's issue
// property and the page's property are the source of truth, KVS is the cache and the fallback.

const kv = vi.hoisted(() => ({ data: new Map<string, unknown>() }));
const prop = vi.hoisted(() => ({
  issue: new Map<string, unknown>(),
  page: new Map<string, unknown>(),
  failIssueWrite: false,
  failIssueRead: false,
}));
vi.mock('@forge/kvs', () => ({
  kvs: {
    get: async (k: string) => (kv.data.has(k) ? structuredClone(kv.data.get(k)) : undefined),
    set: async (k: string, v: unknown) => void kv.data.set(k, structuredClone(v)),
  },
}));
vi.mock('../src/adapters/jira', () => ({
  getIssueProperty: async (key: string) => {
    if (prop.failIssueRead) throw new Error('403');
    return prop.issue.has(key) ? structuredClone(prop.issue.get(key)) : null;
  },
  setIssueProperty: async (key: string, _p: string, v: unknown) => {
    if (prop.failIssueWrite) throw new Error('no edit permission');
    prop.issue.set(key, structuredClone(v));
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
  prop.failIssueRead = false;
  prop.failIssueWrite = false;
});

describe('cross-product storage', () => {
  it('saves a grant to the epic property and to KVS', async () => {
    await saveGrant(grant);
    expect(kv.data.get('grant:RBC-1')).toEqual(grant);
    expect(prop.issue.get('RBC-1')).toMatchObject({ grant });
  });

  it('a Confluence-side read (empty KVS) still finds the grant through the epic property', async () => {
    prop.issue.set('RBC-1', { grant });
    expect(kv.data.size).toBe(0);
    expect(await getGrant('RBC-1')).toEqual(grant);
  });

  it('a grant that only exists in KVS (saved before the mirror) is mirrored to the property on first read', async () => {
    kv.data.set('grant:RBC-1', grant);
    expect(await getGrant('RBC-1')).toEqual(grant);
    expect(prop.issue.get('RBC-1')).toMatchObject({ grant });
  });

  it('the property wins over a stale KVS copy', async () => {
    kv.data.set('grant:RBC-1', { ...grant, programmeName: 'Old' });
    prop.issue.set('RBC-1', { grant });
    expect((await getGrant('RBC-1'))!.programmeName).toBe('Reading Buddies');
  });

  it('falls back to KVS when the property can not be read or written (no edit rights on the epic)', async () => {
    prop.failIssueRead = true;
    prop.failIssueWrite = true;
    await expect(saveGrant(grant)).resolves.toBeUndefined();
    expect(await getGrant('RBC-1')).toEqual(grant);
  });

  it('report links for two funders live side by side in one record', async () => {
    await saveReportLink('RBC-1', 'generic', link);
    await saveReportLink('RBC-1', 'city_council', { ...link, pageId: '100' });
    kv.data.clear(); // a Confluence-side caller
    expect((await getReportLink('RBC-1', 'generic'))!.pageId).toBe('99');
    expect((await getReportLink('RBC-1', 'city_council'))!.pageId).toBe('100');
    expect(await getReportLink('RBC-1', 'nope')).toBeNull();
  });

  it('saving a link does not drop the grant already on the property', async () => {
    await saveGrant(grant);
    await saveReportLink('RBC-1', 'generic', link);
    expect(prop.issue.get('RBC-1')).toMatchObject({ grant, links: { generic: link } });
  });

  it('a page binding is stored on the page, and read back with an empty KVS', async () => {
    await savePageBinding('3833858', { epicKey: 'RBC-1', funderId: 'generic' });
    kv.data.clear();
    expect(await getPageBinding('3833858')).toEqual({ epicKey: 'RBC-1', funderId: 'generic' });
    expect(await getPageBinding('404')).toBeNull();
  });
});
