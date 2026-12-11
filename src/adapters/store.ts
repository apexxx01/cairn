/** Forge KVS persistence: grants, report links, page bindings, settings. Plain JSON values. */
import { kvs } from '@forge/kvs';
import { getPageProperty, setPageProperty } from './confluence';
import { getIssueProperty, setIssueProperty } from './jira';
import type { FunderProfile, GrantConfig } from '../core/contracts';
import { MAX_CUSTOM_FUNDERS, MAX_LIBRARY_BYTES, isCustomFunderId, parseStoredFunder, parseStoredLibrary } from '../core/customFunders';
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
  /** ms since epoch when `participantsFieldId` was last confirmed against Jira. */
  participantsFieldCheckedAt?: number;
}

const grantKey = (epicKey: string) => `grant:${epicKey}`;
const linkKey = (epicKey: string, funderId: string) => `report:${epicKey}:${funderId}`;
const bindingKey = (pageId: string) => `page:${pageId}`;
const SETTINGS_KEY = 'settings';
const jobKey = (id: string) => `job:${id}`;
const CURRENT_SAMPLE_KEY = 'sample:current';
const GRANTS_INDEX_KEY = 'grants:index';
const CUSTOM_FUNDERS_KEY = 'funders:custom';
const funderSnapshotKey = (epicKey: string, funderId: string) => `funder:${epicKey}:${funderId}`;
export const GRANTS_INDEX_MAX = 50;

// ---------------------------------------------------------------------------
// Why grants and report links live in TWO places.
//
// Forge's key-value storage is isolated per product installation: what the Jira panel saves, the Confluence
// byline (Report CI) and a Rovo action run from Confluence can't see. Verified on a real site. So the shared
// copy is something both installations can read through the product APIs: Jira issue properties on the epic
// (`cairn.grant`, and one `cairn.link.<funderId>` per funder, so a save is a single PUT and two saves never
// overwrite each other), plus a page property for the page binding. KVS stays as the fast local copy and as
// the fallback when the user can't edit the epic.
//
// Both copies carry the time they were written. A read returns the newer one, and if the shared copy is the
// stale one it is brought up to date, so a failed property write can never leave a stale value winning.
// ---------------------------------------------------------------------------

const GRANT_PROP = 'cairn.grant';
const linkProp = (funderId: string) => `cairn.link.${funderId}`;
const funderProp = (funderId: string) => `cairn.funder.${funderId}`;
const PAGE_PROP = 'cairn-binding';

interface Stamped<T> {
  cairnAt: number;
  value: T;
}

const isStamped = <T>(v: unknown): v is Stamped<T> =>
  !!v && typeof v === 'object' && typeof (v as Stamped<T>).cairnAt === 'number' && 'value' in (v as object);

/** Reads a value written either stamped (current) or bare (written by an earlier version: oldest possible). */
function unstamp<T>(v: unknown): Stamped<T> | null {
  if (v === null || v === undefined) return null;
  return isStamped<T>(v) ? v : { cairnAt: 0, value: v as T };
}

async function readProp<T>(epicKey: string, prop: string): Promise<Stamped<T> | null> {
  try {
    return unstamp<T>(await getIssueProperty<unknown>(epicKey, prop));
  } catch {
    return null; // can't read it (no permission, or Jira hiccup): the KVS copy is the fallback
  }
}

async function writeProp<T>(epicKey: string, prop: string, rec: Stamped<T>): Promise<void> {
  try {
    await setIssueProperty(epicKey, prop, rec);
  } catch (e) {
    console.warn('cairn: could not write the shared copy', epicKey, prop, e instanceof Error ? e.message : String(e));
  }
}

/** Read both copies, return the newer, and freshen whichever side is behind (best effort). */
async function readNewest<T>(epicKey: string, prop: string, kvKey: string): Promise<T | null> {
  const [shared, local] = await Promise.all([readProp<T>(epicKey, prop), kvs.get<unknown>(kvKey).then((v) => unstamp<T>(v))]);
  if (!shared && !local) return null;
  if (shared && (!local || shared.cairnAt >= local.cairnAt)) {
    if (!local || shared.cairnAt > local.cairnAt) await kvs.set(kvKey, shared);
    return shared.value;
  }
  const winner = local as Stamped<T>;
  if (!shared || shared.cairnAt < winner.cairnAt) await writeProp(epicKey, prop, winner);
  return winner.value;
}

async function writeBoth<T>(epicKey: string, prop: string, kvKey: string, value: T): Promise<void> {
  const rec: Stamped<T> = { cairnAt: Date.now(), value };
  await kvs.set(kvKey, rec);
  await writeProp(epicKey, prop, rec);
}

export async function getGrant(epicKey: string): Promise<GrantConfig | null> {
  return readNewest<GrantConfig>(epicKey, GRANT_PROP, grantKey(epicKey));
}

export async function saveGrant(grant: GrantConfig): Promise<void> {
  await writeBoth(grant.epicKey, GRANT_PROP, grantKey(grant.epicKey), grant);
}

export async function getReportLink(epicKey: string, funderId: string): Promise<ReportLink | null> {
  return readNewest<ReportLink>(epicKey, linkProp(funderId), linkKey(epicKey, funderId));
}

export async function saveReportLink(epicKey: string, funderId: string, link: ReportLink): Promise<void> {
  await writeBoth(epicKey, linkProp(funderId), linkKey(epicKey, funderId), link);
}

// ---------------------------------------------------------------------------
// Funders the user added ("Add a funder")
//
// Two layers, for the same reason grants have two copies:
//   * the SITE LIST, in this installation's KVS (`funders:custom`): what the funder picker offers. Only the Jira
//     panel and the Cairn home page use it, so the per-installation isolation does not matter.
//   * a per-epic SNAPSHOT of each custom funder a grant uses (`cairn.funder.<id>` on the epic + a KVS mirror, written
//     the same way as report links). Report CI and Rovo run from Confluence, where the site list is invisible, and
//     a report keeps working after its funder is removed from the list.
// Everything read back is re-validated: an issue property can be edited by anyone who can edit the epic.
// ---------------------------------------------------------------------------

export async function getCustomFunders(): Promise<FunderProfile[]> {
  return parseStoredLibrary(await kvs.get<unknown>(CUSTOM_FUNDERS_KEY));
}

/** Writes the whole list. Refuses past the site cap or the storage budget, so a caller can't overflow a KVS value. */
export async function saveCustomFunders(list: FunderProfile[]): Promise<void> {
  if (list.length > MAX_CUSTOM_FUNDERS) throw new Error(`At most ${MAX_CUSTOM_FUNDERS} custom funders`);
  if (new TextEncoder().encode(JSON.stringify(list)).length > MAX_LIBRARY_BYTES) throw new Error('Custom funders are too large to store');
  await kvs.set(CUSTOM_FUNDERS_KEY, list);
}

export async function getFunderSnapshot(epicKey: string, funderId: string): Promise<FunderProfile | null> {
  if (!isCustomFunderId(funderId)) return null;
  const raw = await readNewest<unknown>(epicKey, funderProp(funderId), funderSnapshotKey(epicKey, funderId));
  const profile = parseStoredFunder(raw);
  return profile && profile.id === funderId ? profile : null;
}

export async function saveFunderSnapshot(epicKey: string, profile: FunderProfile): Promise<void> {
  if (!isCustomFunderId(profile.id)) throw new Error(`Not a custom funder id: ${profile.id}`);
  await writeBoth(epicKey, funderProp(profile.id), funderSnapshotKey(epicKey, profile.id), profile);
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

/** Id of the job that owns this site's sample program (one per site), if any. */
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
