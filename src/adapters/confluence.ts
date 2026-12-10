/** Confluence adapter (REST v2): spaces, page upsert with version bump, read a page's ADF. */
import { assumeTrustedRoute, route } from '@forge/api';
import { CairnError, confluence, isCairnError } from './http';
import { siteBaseUrl } from './jira';

export interface SpaceLite {
  id: string;
  key: string;
  name: string;
  type: string;
}

export interface UpsertedPage {
  pageId: string;
  url: string;
  title: string;
  version: number;
  created: boolean;
}

export interface PageAdf {
  adf: unknown;
  title: string;
  version: number;
  url: string;
  spaceId: string;
}

function assertPageId(id: unknown): string {
  if (typeof id !== 'string' || !/^\d+$/.test(id)) {
    throw new CairnError('invalid_input', 400, `Not a page id: ${String(id)}`, "That doesn't look like a Confluence page.");
  }
  return id;
}

async function webUrl(raw: any, pageId: string): Promise<string> {
  const base = raw?._links?.base;
  const webui = raw?._links?.webui;
  if (typeof base === 'string' && typeof webui === 'string') return `${base.replace(/\/+$/, '')}${webui}`;
  const site = await siteBaseUrl();
  return typeof webui === 'string' ? `${site}/wiki${webui}` : `${site}/wiki/pages/viewpage.action?pageId=${pageId}`;
}

/** Spaces the current user can see (global and personal), name order. Pages through up to 5 x 100. */
export async function listSpaces(): Promise<SpaceLite[]> {
  const out: SpaceLite[] = [];
  let next: string | null = null;
  const seenIds = new Set<string>();
  const followed = new Set<string>();
  for (let page = 0; page < 5; page++) {
    const res: any = await confluence(
      next ? assumeTrustedRoute(next) : route`/wiki/api/v2/spaces?limit=100&status=current&sort=name`,
    );
    for (const s of Array.isArray(res?.results) ? res.results : []) {
      if (!s || typeof s !== 'object' || s.type === 'knowledge_base' || s.type === 'system') continue;
      const id = String(s.id);
      if (seenIds.has(id)) continue; // a repeated page must not list a space twice
      seenIds.add(id);
      out.push({ id, key: String(s.key), name: String(s.name ?? s.key), type: String(s.type ?? 'global') });
    }
    const link: unknown = res?._links?.next;
    next = typeof link === 'string' && link.startsWith('/wiki/') && !followed.has(link) ? link : null;
    if (!next) break;
    followed.add(next);
  }
  return out;
}

function pageBody(adf: unknown): { representation: 'atlas_doc_format'; value: string } {
  return { representation: 'atlas_doc_format', value: JSON.stringify(adf) };
}

const TITLE_TAKEN = /already exists|same title|title.*(exist|taken|unique)/i;

async function createPage(spaceId: string, title: string, adf: unknown): Promise<UpsertedPage> {
  for (let n = 1; n <= 4; n++) {
    const t = n === 1 ? title : `${title} (${n})`;
    try {
      const r: any = await confluence('/wiki/api/v2/pages', {
        method: 'POST',
        json: { spaceId, status: 'current', title: t, body: pageBody(adf) },
      });
      if (!r || (typeof r.id !== 'string' && typeof r.id !== 'number')) {
        throw new CairnError('upstream', 200, 'Confluence created a page but returned no id', 'Atlassian sent an unexpected response. Try again.');
      }
      const id = String(r.id);
      return { pageId: id, url: await webUrl(r, id), title: String(r.title ?? t), version: Number(r.version?.number ?? 1), created: true };
    } catch (e) {
      const clash = isCairnError(e) && (e.status === 400 || e.status === 409) && TITLE_TAKEN.test(e.message);
      if (!clash || n === 4) throw e;
    }
  }
  throw new CairnError('conflict', 409, 'unreachable', 'Could not choose a page title.');
}

/**
 * Create the page, or update `pageId` in place (GET its version, PUT version + 1). If the page was
 * deleted (404 / trashed), or lives in a different space than the one now requested, a fresh page is
 * created instead. A title clash on create adds " (2)", " (3)" rather than touching someone else's page.
 */
export async function upsertPage(input: { spaceId: string; title: string; adf: unknown; pageId?: string | null }): Promise<UpsertedPage> {
  const { spaceId, title, adf } = input;
  if (!input.pageId) return createPage(spaceId, title, adf);
  const pageId = assertPageId(input.pageId);

  let current: any;
  try {
    current = await confluence(route`/wiki/api/v2/pages/${pageId}`);
  } catch (e) {
    if (isCairnError(e) && e.code === 'not_found') return createPage(spaceId, title, adf);
    throw e;
  }
  if (current?.status && current.status !== 'current') return createPage(spaceId, title, adf);
  if (current?.spaceId && String(current.spaceId) !== String(spaceId)) return createPage(spaceId, title, adf);

  let version = Number(current?.version?.number ?? 1);

  // When the page was created, a title clash may have made us call it "Title (2)". Keep that on refresh, or the
  // plain title would clash with the very page that forced the suffix. If a clash still happens, walk the suffixes.
  const currentTitle = String(current?.title ?? '');
  const first = currentTitle.replace(/ \(\d+\)$/, '') === title ? currentTitle : title;
  const candidates = [first, ...[2, 3, 4].map((n) => `${title} (${n})`)].filter((t, i, all) => all.indexOf(t) === i);

  let lastClash: unknown = null;
  for (const candidate of candidates) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const r: any = await confluence(route`/wiki/api/v2/pages/${pageId}`, {
          method: 'PUT',
          json: {
            id: pageId,
            status: 'current',
            title: candidate,
            body: pageBody(adf),
            version: { number: version + 1, message: 'Refreshed from Jira by Cairn' },
          },
        });
        return { pageId, url: await webUrl(r, pageId), title: String(r.title ?? candidate), version: Number(r.version?.number ?? version + 1), created: false };
      } catch (e) {
        if (isCairnError(e) && e.code === 'conflict' && attempt === 0 && !TITLE_TAKEN.test(e.message)) {
          const again: any = await confluence(route`/wiki/api/v2/pages/${pageId}`);
          version = Number(again?.version?.number ?? version + 1);
          continue;
        }
        if (isCairnError(e) && e.code === 'not_found') return createPage(spaceId, title, adf);
        if (isCairnError(e) && (e.status === 400 || e.status === 409) && TITLE_TAKEN.test(e.message)) {
          lastClash = e;
          break; // try the next title
        }
        throw e;
      }
    }
  }
  if (lastClash) throw lastClash;
  throw new CairnError('conflict', 409, 'version conflict', 'Someone changed this at the same moment. Try again.');
}

export async function getPageAdf(pageId: string): Promise<PageAdf> {
  const id = assertPageId(pageId);
  const r: any = await confluence(route`/wiki/api/v2/pages/${id}?body-format=atlas_doc_format`);
  const raw = r?.body?.atlas_doc_format?.value ?? r?.body?.value;
  let adf: unknown = null;
  if (typeof raw === 'string') {
    try {
      adf = JSON.parse(raw);
    } catch {
      adf = null;
    }
  } else if (raw && typeof raw === 'object') {
    adf = raw;
  }
  return {
    adf,
    title: String(r?.title ?? ''),
    version: Number(r?.version?.number ?? 1),
    url: await webUrl(r, id),
    spaceId: String(r?.spaceId ?? ''),
  };
}


// ---------------------------------------------------------------------------
// Page properties: how a page remembers which epic and funder built it, readable from either product
// installation (Forge's key-value storage is isolated per installation).
// ---------------------------------------------------------------------------

interface PageProp {
  id: string;
  key: string;
  value: unknown;
  version?: { number?: number };
}

async function findPageProp(pageId: string, key: string): Promise<PageProp | null> {
  const id = assertPageId(pageId);
  const r = await confluence<{ results?: PageProp[] }>(route`/wiki/api/v2/pages/${id}/properties?key=${key}`);
  return (r?.results ?? []).find((p) => p.key === key) ?? null;
}

/** The value of a page property (parsed if Confluence returned it as a JSON string), or null. */
export async function getPageProperty<T = unknown>(pageId: string, key: string): Promise<T | null> {
  const p = await findPageProp(pageId, key);
  if (!p) return null;
  if (typeof p.value === 'string') {
    try {
      return JSON.parse(p.value) as T;
    } catch {
      return p.value as unknown as T;
    }
  }
  return (p.value ?? null) as T | null;
}

/** Create or update a page property. */
export async function setPageProperty(pageId: string, key: string, value: unknown): Promise<void> {
  const id = assertPageId(pageId);
  const existing = await findPageProp(id, key);
  if (!existing) {
    await confluence(route`/wiki/api/v2/pages/${id}/properties`, { method: 'POST', json: { key, value } });
    return;
  }
  await confluence(route`/wiki/api/v2/pages/${id}/properties/${existing.id}`, {
    method: 'PUT',
    json: { key, value, version: { number: (existing.version?.number ?? 1) + 1 } },
  });
}
