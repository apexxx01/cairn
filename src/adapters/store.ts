/** Forge KVS persistence: grants, report links, page bindings, settings. Plain JSON values. */
import { kvs } from '@forge/kvs';
import { getPageProperty, setPageProperty } from './confluence';
import { getIssueProperty, setIssueProperty } from './jira';
import type { GrantConfig } from '../core/contracts';
import type { SampleJob } from '../core/sampleJob';

export interface ReportLink {
  pageId: string;
  url: string;
  spaceId: string;
  builtAt: string;
  fingerprint: string;
}

export interface PageBinding {
  epicKey: string;
  funderId: string;
}

export interface Settings {
  defaultSpaceId?: string | null;
  participantsFieldId?: string | null;
}

const grantKey = (epicKey: string) => `grant:${epicKey}`;
const linkKey = (epicKey: string, funderId: string) => `report:${epicKey}:${funderId}`;
const bindingKey = (pageId: string) => `page:${pageId}`;
const SETTINGS_KEY = 'settings';
const jobKey = (id: string) => `job:${id}`;
const CURRENT_SAMPLE_KEY = 'sample:current';
const GRANTS_INDEX_KEY = 'grants:index';
export const GRANTS_INDEX_MAX = 50;

// ---------------------------------------------------------------------------
// Why grants, report links and page bindings live in TWO places.
//
// Forge's key-value storage is isolated per product installation: what the Jira panel saves, the Confluence
// byline (Report CI) and a Rovo action run from Confluence can't see. Verified on a real site. So the source of
// truth is something both installations can read through the product APIs:
//   - the epic's issue property `cairn.epic` ({ grant, links }), and
//   - the report page's property `cairn-binding` ({ epicKey, funderId }).
// KVS stays as a fast cache and as the fallback when the user can't edit the epic.
// ---------------------------------------------------------------------------

const EPIC_PROP = 'cairn.epic';
const PAGE_PROP = 'cairn-binding';

interface EpicRecord {
  grant?: GrantConfig;
  links?: Record<string, ReportLink>;
}

async function readEpicRecord(epicKey: string): Promise<EpicRecord | null> {
  try {
    const v = await getIssueProperty<EpicRecord>(epicKey, EPIC_PROP);
    return v && typeof v === 'object' ? v : null;
  } catch {
    return null; // can't read it (no permission, or Jira hiccup): the KVS copy is the fallback
  }
}

async function writeEpicRecord(epicKey: string, patch: (r: EpicRecord) => EpicRecord): Promise<void> {
  try {
    const cur = (await readEpicRecord(epicKey)) ?? {};
    await setIssueProperty(epicKey, EPIC_PROP, patch(cur));
  } catch (e) {
    console.warn('cairn: could not mirror to the epic property', epicKey, e instanceof Error ? e.message : String(e));
  }
}

export async function getGrant(epicKey: string): Promise<GrantConfig | null> {
  const rec = await readEpicRecord(epicKey);
  if (rec?.grant) return rec.grant;
  const cached = (await kvs.get<GrantConfig>(grantKey(epicKey))) ?? null;
  // Saved before the property mirror existed (or the property write failed): mirror it now, so the Confluence
  // side and Rovo-from-Confluence can find it too.
  if (cached) await writeEpicRecord(epicKey, (r) => ({ ...r, grant: cached }));
  return cached;
}

export async function saveGrant(grant: GrantConfig): Promise<void> {
  await kvs.set(grantKey(grant.epicKey), grant);
  await writeEpicRecord(grant.epicKey, (r) => ({ ...r, grant }));
}

export async function getReportLink(epicKey: string, funderId: string): Promise<ReportLink | null> {
  const rec = await readEpicRecord(epicKey);
  const fromProp = rec?.links?.[funderId];
  if (fromProp) return fromProp;
  return (await kvs.get<ReportLink>(linkKey(epicKey, funderId))) ?? null;
}

export async function saveReportLink(epicKey: string, funderId: string, link: ReportLink): Promise<void> {
  await kvs.set(linkKey(epicKey, funderId), link);
  await writeEpicRecord(epicKey, (r) => ({ ...r, links: { ...(r.links ?? {}), [funderId]: link } }));
}

export async function getPageBinding(pageId: string): Promise<PageBinding | null> {
  try {
    const v = await getPageProperty<PageBinding>(pageId, PAGE_PROP);
    if (v && typeof v === 'object' && (v as PageBinding).epicKey) return v as PageBinding;
  } catch {
    /* fall through to the cache */
  }
  return (await kvs.get<PageBinding>(bindingKey(pageId))) ?? null;
}

export async function savePageBinding(pageId: string, binding: PageBinding): Promise<void> {
  await kvs.set(bindingKey(pageId), binding);
  try {
    await setPageProperty(pageId, PAGE_PROP, binding);
  } catch (e) {
    console.warn('cairn: could not store the binding on the page', pageId, e instanceof Error ? e.message : String(e));
  }
}

export async function getSettings(): Promise<Settings> {
  return (await kvs.get<Settings>(SETTINGS_KEY)) ?? {};
}

/** Merges into the stored settings. */
export async function saveSettings(patch: Settings): Promise<Settings> {
  const next = { ...(await getSettings()), ...patch };
  await kvs.set(SETTINGS_KEY, next);
  return next;
}

// ---------------------------------------------------------------------------
// Sample loader jobs
// ---------------------------------------------------------------------------

export async function getJob(jobId: string): Promise<SampleJob | null> {
  return (await kvs.get<SampleJob>(jobKey(jobId))) ?? null;
}

export async function saveJob(job: SampleJob): Promise<void> {
  await kvs.set(jobKey(job.id), job);
}

/** Id of the job that owns this site's sample programme (one per site), if any. */
export async function getCurrentSampleJobId(): Promise<string | null> {
  return (await kvs.get<string>(CURRENT_SAMPLE_KEY)) ?? null;
}

export async function setCurrentSampleJobId(jobId: string): Promise<void> {
  await kvs.set(CURRENT_SAMPLE_KEY, jobId);
}

// ---------------------------------------------------------------------------
// Grants index: every epic that has been set up on this site, for the Cairn home page
// ---------------------------------------------------------------------------

export interface GrantIndexEntry {
  epicKey: string;
  programmeName: string;
  funderIds: string[];
  sample: boolean;
  updatedAt: string;
}

export async function getGrantsIndex(): Promise<GrantIndexEntry[]> {
  const v = await kvs.get<GrantIndexEntry[]>(GRANTS_INDEX_KEY);
  return Array.isArray(v) ? v : [];
}

export async function saveGrantsIndex(entries: GrantIndexEntry[]): Promise<void> {
  await kvs.set(GRANTS_INDEX_KEY, entries.slice(0, GRANTS_INDEX_MAX));
}

/** Insert or update one entry (newest first, capped). `sample` is kept from the old entry when not given. */
export async function upsertGrantIndex(entry: Omit<GrantIndexEntry, 'sample'> & { sample?: boolean }): Promise<GrantIndexEntry[]> {
  const all = await getGrantsIndex();
  const old = all.find((e) => e.epicKey === entry.epicKey);
  const next: GrantIndexEntry = { ...entry, sample: entry.sample ?? old?.sample ?? false };
  const out = [next, ...all.filter((e) => e.epicKey !== entry.epicKey)];
  await saveGrantsIndex(out);
  return out.slice(0, GRANTS_INDEX_MAX);
}

export async function removeFromGrantsIndex(epicKeys: string[]): Promise<void> {
  if (epicKeys.length === 0) return;
  const all = await getGrantsIndex();
  await saveGrantsIndex(all.filter((e) => !epicKeys.includes(e.epicKey)));
}
