/** Forge KVS persistence: grants, report links, page bindings, settings. Plain JSON values. */
import { kvs } from '@forge/kvs';
import type { GrantConfig } from '../core/contracts';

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
