/** Forge KVS persistence: grants, report links, page bindings, settings. Plain JSON values. */
import { kvs } from '@forge/kvs';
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

export async function getGrant(epicKey: string): Promise<GrantConfig | null> {
  return (await kvs.get<GrantConfig>(grantKey(epicKey))) ?? null;
}

export async function saveGrant(grant: GrantConfig): Promise<void> {
  await kvs.set(grantKey(grant.epicKey), grant);
}

export async function getReportLink(epicKey: string, funderId: string): Promise<ReportLink | null> {
  return (await kvs.get<ReportLink>(linkKey(epicKey, funderId))) ?? null;
}

export async function saveReportLink(epicKey: string, funderId: string, link: ReportLink): Promise<void> {
  await kvs.set(linkKey(epicKey, funderId), link);
}

export async function getPageBinding(pageId: string): Promise<PageBinding | null> {
  return (await kvs.get<PageBinding>(bindingKey(pageId))) ?? null;
}

export async function savePageBinding(pageId: string, binding: PageBinding): Promise<void> {
  await kvs.set(bindingKey(pageId), binding);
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
