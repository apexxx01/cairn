/**
 * Jira adapter: normalises Jira Cloud REST v3 into the core contracts.
 * Everything here runs as the viewing user unless noted; nothing throws except real failures
 * (ensureParticipantsField never throws).
 */
import { route } from '@forge/api';
import type { IssueLite, StatusCategory } from '../core/contracts';
import { PARTICIPANTS_FIELD } from '../core/profiles';
import { SAMPLE_PROPERTY, type ExistingSampleItem } from '../core/sampleJob';
import { assertIssueKey, assertProjectKey } from './errors';
import { CairnError, isCairnError, jira, type As } from './http';

export { assertIssueKey, assertProjectKey };

// ---------------------------------------------------------------------------
// Site + user
// ---------------------------------------------------------------------------

/**
 * "https://example.atlassian.net" (no trailing slash). Deliberately NOT cached in a module variable: a warm Forge
 * process can serve several sites in a row, so any module-level cache of site data could hand one site's address
 * to another.
 */
export async function siteBaseUrl(): Promise<string> {
  const info = await jira<{ baseUrl?: string }>('/rest/api/3/serverInfo');
  const url = String(info?.baseUrl ?? '').replace(/\/+$/, '');
  if (!url) throw new CairnError('upstream', 500, 'serverInfo returned no baseUrl', 'Could not work out this Jira site address. Try again.');
  return url;
}

export interface CurrentUser {
  accountId: string;
  displayName: string;
  timeZone: string;
}

export async function currentUser(): Promise<CurrentUser> {
  const me = await jira<{ accountId: string; displayName?: string; timeZone?: string }>('/rest/api/3/myself');
  return { accountId: me.accountId, displayName: me.displayName ?? '', timeZone: me.timeZone || 'UTC' };
}

/** Display name for an accountId, or null if it can't be read. Never throws. */
export async function userDisplayName(accountId: string): Promise<string | null> {
  try {
    const u = await jira<{ displayName?: string }>(route`/rest/api/3/user?accountId=${accountId}`);
    return u?.displayName ?? null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

const BASE_FIELDS = ['summary', 'status', 'issuetype', 'created', 'resolutiondate', 'labels', 'assignee', 'parent'];
// The API returns fewer per page when many fields are asked for, so this is a ceiling, not a promise; paging
// by token covers the rest.
const PAGE_SIZE = 250;
const MAX_PAGES = 50;

async function searchJql(jql: string, fields: string[], as: As = 'user', properties?: string[]): Promise<any[]> {
  const out: any[] = [];
  const seenKeys = new Set<string>();
  const seenTokens = new Set<string>();
  let nextPageToken: string | undefined;
  let emptyPages = 0;
  let exhausted = true; // stays true only if the loop ends because MAX_PAGES ran out while Jira had more
  for (let page = 0; page < MAX_PAGES; page++) {
    const body: Record<string, unknown> = { jql, fields, maxResults: PAGE_SIZE };
    if (properties && properties.length > 0) body.properties = properties;
    if (nextPageToken) body.nextPageToken = nextPageToken;
    const res = await jira<{ issues?: any[]; nextPageToken?: string; isLast?: boolean }>(
      '/rest/api/3/search/jql',
      { method: 'POST', json: body, idempotent: true }, // search only reads: safe to retry on a 502/503/504
      as,
    );
    const rows = Array.isArray(res?.issues) ? res.issues : [];
    // An issue appears once however many pages repeat it (a repeated page must not double a count); anything that is
    // not an object with a key is dropped rather than crashing the whole report.
    for (const r of rows) {
      const key = r && typeof r === 'object' ? (r as { key?: unknown }).key : undefined;
      if (typeof key !== 'string' || seenKeys.has(key)) continue;
      seenKeys.add(key);
      out.push(r);
    }
    emptyPages = rows.length === 0 ? emptyPages + 1 : 0;
    const token = res?.nextPageToken;
    if (typeof token !== 'string' || token === '' || res?.isLast === true) {
      exhausted = false;
      break;
    }
    // Stop on a token we have already followed (a loop) and on a run of empty pages (a token that never runs out).
    if (seenTokens.has(token) || emptyPages >= 3) {
      exhausted = false;
      break;
    }
    seenTokens.add(token);
    nextPageToken = token;
  }
  // A number built from a partial list would be quietly too low, which is the one thing Cairn must never do.
  if (exhausted) {
    throw new CairnError(
      'upstream',
      500,
      `search returned more than ${MAX_PAGES * PAGE_SIZE} issues`,
      `This epic has more than ${MAX_PAGES * PAGE_SIZE} work items, which is more than Cairn can count reliably in one go, so it stopped instead of showing a number that could be too low.`,
    );
  }
  return out;
}

/** The issue keys Jira's own search returns for a JQL string (run as the current user). Used by Run proof. */
export async function runJqlKeys(jql: string): Promise<string[]> {
  const rows = await searchJql(jql, ['summary']);
  return rows.map((r) => String(r.key));
}

function statusCategory(raw: unknown): StatusCategory {
  return raw === 'done' || raw === 'indeterminate' ? raw : 'new';
}

function scalar(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const s = o.value ?? o.name ?? o.displayName;
    return typeof s === 'string' ? s : null;
  }
  return null;
}

function fieldValue(v: unknown): number | string | string[] | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return v;
  if (Array.isArray(v)) return v.map(scalar).filter((x): x is string => x !== null);
  return scalar(v);
}

export function toIssueLite(raw: any, extraFieldIds: string[], aliases: Record<string, string>, forceParent?: string): IssueLite {
  const f = raw?.fields ?? {};
  const fields: IssueLite['fields'] = {};
  for (const id of extraFieldIds) {
    const v = fieldValue(f[id]);
    fields[id] = v;
    const alias = aliases[id];
    if (alias) fields[alias] = v;
  }
  return {
    id: String(raw.id),
    key: String(raw.key),
    summary: String(f.summary ?? ''),
    type: String(f.issuetype?.name ?? ''),
    status: String(f.status?.name ?? ''),
    statusCategory: statusCategory(f.status?.statusCategory?.key),
    created: String(f.created ?? ''),
    resolved: f.resolutiondate ? String(f.resolutiondate) : null,
    labels: Array.isArray(f.labels) ? f.labels.map(String) : [],
    assigneeAccountId: f.assignee?.accountId ?? null,
    assigneeName: f.assignee?.displayName ?? null,
    parentKey: forceParent ?? (f.parent?.key ? String(f.parent.key) : null),
    fields,
  };
}

async function inBatches<T, R>(items: T[], size: number, concurrency: number, fn: (batch: T[]) => Promise<R>): Promise<R[]> {
  const batches: T[][] = [];
  for (let i = 0; i < items.length; i += size) batches.push(items.slice(i, i + size));
  const results: R[] = new Array(batches.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < batches.length) {
      const idx = next++;
      results[idx] = await fn(batches[idx] as T[]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, batches.length) }, worker));
  return results;
}

/**
 * Every issue under the epic: direct children (`parent = KEY`, paged), then their subtasks
 * (`parent in (...)` in batches of 50). `aliases` maps a custom field id to the name the engine reads
 * (e.g. { customfield_10042: 'Participants' }). If `parent =` finds nothing, falls back to the classic
 * "Epic Link" field and treats those issues as direct children.
 */
export async function fetchEpicTree(
  epicKey: string,
  extraFieldIds: string[] = [],
  aliases: Record<string, string> = {},
): Promise<IssueLite[]> {
  const key = assertIssueKey(epicKey);
  const fields = [...BASE_FIELDS, 'subtasks', ...extraFieldIds];

  let directRaw = await searchJql(`parent = ${key} ORDER BY key ASC`, fields);
  let direct = directRaw.map((r) => toIssueLite(r, extraFieldIds, aliases));
  if (direct.length === 0) {
    try {
      const legacy = await searchJql(`"Epic Link" = ${key} ORDER BY key ASC`, fields);
      directRaw = legacy;
      direct = legacy.map((r) => toIssueLite(r, extraFieldIds, aliases, key));
    } catch (e) {
      if (!isCairnError(e) || e.code !== 'bad_request') throw e; // no such field on a team-managed site: fine
    }
  }

  const directKeys = new Set(direct.map((i) => i.key));
  // Only look for children-of-children under the issues that have any. `subtasks` comes back with every issue, so
  // an epic of 300 plain tasks needs no second round of queries. If Jira ever omits the field, ask about everything.
  const withChildren = directRaw
    .filter((r) => !Array.isArray(r?.fields?.subtasks) || r.fields.subtasks.length > 0)
    .map((r) => String(r.key));
  const batches = await inBatches(withChildren, 50, 3, (batch) =>
    searchJql(`parent in (${batch.join(', ')}) ORDER BY key ASC`, fields),
  );
  const seen = new Set<string>(directKeys);
  const subs: IssueLite[] = [];
  for (const raw of batches.flat()) {
    const lite = toIssueLite(raw, extraFieldIds, aliases);
    if (seen.has(lite.key) || lite.key === key) continue;
    seen.add(lite.key);
    subs.push(lite);
  }
  return [...direct, ...subs];
}

/** Issue labeled `label` of type Epic in a project, if any (used for sample idempotency). */
export async function findEpicByLabel(projectKey: string, label: string): Promise<{ key: string; summary: string } | null> {
  const pk = assertProjectKey(projectKey);
  const safe = label.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const rows = await searchJql(`project = ${pk} AND issuetype = Epic AND labels = "${safe}" ORDER BY created ASC`, ['summary']);
  const first = rows[0];
  return first ? { key: String(first.key), summary: String(first.fields?.summary ?? '') } : null;
}

// ---------------------------------------------------------------------------
// Fields
// ---------------------------------------------------------------------------

/**
 * Id of a custom field by exact (case-insensitive) name; prefers a numeric one, then the oldest.
 *
 * Uses the field search endpoint on purpose: `GET /field` leaves out fields created through the API, which made
 * every sample load create another "Participants" field (verified on a real site: four duplicates).
 */
export async function findFieldId(name: string): Promise<string | null> {
  const want = name.trim().toLowerCase();
  const matches: Array<{ id: string; name: string; schema?: { type?: string; customId?: number } }> = [];
  for (let startAt = 0; startAt < 500; startAt += 50) {
    const r = await jira<{ values?: typeof matches; isLast?: boolean }>(
      route`/rest/api/3/field/search?query=${name}&type=custom&startAt=${String(startAt)}&maxResults=50`,
    );
    const values = Array.isArray(r?.values) ? r.values : [];
    matches.push(...values.filter((f) => typeof f?.name === 'string' && f.name.trim().toLowerCase() === want));
    if (r?.isLast !== false || values.length === 0) break;
  }
  if (matches.length === 0) return null;
  const byAge = (x: { schema?: { customId?: number } }) => x.schema?.customId ?? Number.MAX_SAFE_INTEGER;
  const sorted = [...matches].sort((x, y) => byAge(x) - byAge(y));
  return (sorted.find((f) => f.schema?.type === 'number') ?? sorted[0])!.id;
}

/**
 * The site's number custom fields (id and name), oldest first. Used by Measures so any number field on the board can
 * be summed, not just "Participants". Uses the field search endpoint for the same reason findFieldId does.
 */
export async function listNumberFields(): Promise<Array<{ id: string; name: string }>> {
  const found: Array<{ id: string; name: string; customId: number }> = [];
  for (let startAt = 0; startAt < 500; startAt += 50) {
    const r = await jira<{ values?: Array<{ id: string; name: string; schema?: { type?: string; customId?: number } }>; isLast?: boolean }>(
      route`/rest/api/3/field/search?type=custom&startAt=${String(startAt)}&maxResults=50`,
    );
    const values = Array.isArray(r?.values) ? r.values : [];
    for (const f of values) {
      if (f?.schema?.type === 'number' && typeof f.name === 'string' && f.name.trim()) {
        found.push({ id: f.id, name: f.name.trim(), customId: f.schema?.customId ?? Number.MAX_SAFE_INTEGER });
      }
    }
    if (r?.isLast !== false || values.length === 0) break;
  }
  found.sort((a, b) => a.customId - b.customId);
  const seen = new Set<string>();
  return found.filter((f) => (seen.has(f.name.toLowerCase()) ? false : (seen.add(f.name.toLowerCase()), true))).map(({ id, name }) => ({ id, name }));
}

const FLOAT_TYPE = 'com.atlassian.jira.plugin.system.customfieldtypes:float';
const NUMBER_SEARCHER = 'com.atlassian.jira.plugin.system.customfieldtypes:exactnumber';

/**
 * Make sure a numeric "Participants" custom field exists and return its id; null if it can't be
 * found or created (usually: needs a Jira admin). NEVER throws. After creating, tries to put it on the
 * default screen so issues can be created with it (best effort; team-managed projects ignore this).
 */
export async function ensureParticipantsField(): Promise<string | null> {
  try {
    const existing = await findFieldId(PARTICIPANTS_FIELD);
    if (existing) return existing;
  } catch {
    return null;
  }
  const body = {
    name: PARTICIPANTS_FIELD,
    description: 'Number of people reached by this item. Created by Cairn; used for "children enrolled" style totals. Also used by Cairn\'s sample data.',
    type: FLOAT_TYPE,
    searcherKey: NUMBER_SEARCHER,
  };
  // Only ever as the person who clicked. A 401/403 is never retried as the app: that would let a user who may not
  // create a site-wide field make Cairn do it for them. (Without a user context at all, jira() itself falls back.)
  for (const as of ['user'] as const) {
    try {
      const created = await jira<{ id?: string }>('/rest/api/3/field', { method: 'POST', json: body }, as);
      if (created?.id) {
        try {
          await jira(route`/rest/api/3/screens/addToDefault/${created.id}`, { method: 'POST' }, as);
        } catch {
          /* best effort */
        }
        return created.id;
      }
    } catch (e) {
      if (isCairnError(e) && e.code === 'bad_request') {
        // "A field with this name already exists" (race, or hidden from the list): look again.
        try {
          const again = await findFieldId(PARTICIPANTS_FIELD);
          if (again) return again;
        } catch {
          /* fall through */
        }
      }
      if (!(isCairnError(e) && (e.code === 'forbidden' || e.code === 'unauthorized'))) return null;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Issues
// ---------------------------------------------------------------------------

export interface EpicBrief {
  key: string;
  summary: string;
  projectKey: string;
  labels: string[];
  issueType: string;
}

export async function getEpic(epicKey: string): Promise<EpicBrief> {
  const key = assertIssueKey(epicKey);
  const r = await jira<any>(route`/rest/api/3/issue/${key}?fields=summary,project,issuetype,labels`);
  return {
    key: String(r.key),
    summary: String(r.fields?.summary ?? key),
    projectKey: String(r.fields?.project?.key ?? key.split('-')[0]),
    labels: Array.isArray(r.fields?.labels) ? r.fields.labels.map(String) : [],
    issueType: String(r.fields?.issuetype?.name ?? ''),
  };
}

/** Status of one issue, or null if it no longer exists. */
export async function getIssueBrief(issueKey: string): Promise<{ key: string; statusCategory: StatusCategory } | null> {
  const key = assertIssueKey(issueKey);
  try {
    const r = await jira<any>(route`/rest/api/3/issue/${key}?fields=status`);
    return { key: String(r.key), statusCategory: statusCategory(r.fields?.status?.statusCategory?.key) };
  } catch (e) {
    if (isCairnError(e) && e.code === 'not_found') return null;
    throw e;
  }
}

/** Plain text -> ADF paragraphs (one per line; blank lines dropped). */
export function textToAdf(text: string): unknown {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0);
  return {
    type: 'doc',
    version: 1,
    content: (lines.length > 0 ? lines : [' ']).map((l) => ({ type: 'paragraph', content: [{ type: 'text', text: l }] })),
  };
}

export interface CreateIssueInput {
  projectKey: string;
  issueType: string; // "Task" | "Epic"
  summary: string;
  descriptionText?: string;
  labels?: string[];
  assigneeAccountId?: string | null;
  parentKey?: string | null;
  /** Participants custom field (id + value); dropped silently if Jira refuses it. */
  participants?: { fieldId: string; value: number } | null;
  /** Issue properties written at creation (hidden from the Jira UI). */
  properties?: Array<{ key: string; value: unknown }>;
}

export interface CreatedIssue {
  key: string;
  id: string;
  /** False when a Participants value was requested but Jira refused it (field not on the screen). */
  participantsSet: boolean;
  assigneeSet: boolean;
}

export async function createIssue(input: CreateIssueInput): Promise<CreatedIssue> {
  const fields: Record<string, unknown> = {
    project: { key: assertProjectKey(input.projectKey) },
    issuetype: { name: input.issueType },
    summary: input.summary.slice(0, 250),
  };
  if (input.descriptionText) fields.description = textToAdf(input.descriptionText);
  if (input.labels && input.labels.length > 0) fields.labels = input.labels;
  if (input.parentKey) fields.parent = { key: assertIssueKey(input.parentKey) };
  const properties = input.properties && input.properties.length > 0 ? input.properties : undefined;
  const wantAssignee = !!input.assigneeAccountId;
  if (wantAssignee) fields.assignee = { accountId: input.assigneeAccountId };
  const wantParticipants = !!input.participants;
  if (input.participants) fields[input.participants.fieldId] = input.participants.value;

  const attempt = async (): Promise<{ key: string; id: string }> =>
    jira('/rest/api/3/issue', { method: 'POST', json: properties ? { fields, properties } : { fields } });

  const created = (r: { key?: unknown; id?: unknown } | null): { key: string; id: string } => {
    if (!r || typeof r.key !== 'string' || r.key === '') {
      throw new CairnError('upstream', 200, 'Jira created an issue but returned no key', 'Atlassian sent an unexpected response. Check the project before trying again.');
    }
    return { key: r.key, id: String(r.id ?? '') };
  };
  try {
    const r = created(await attempt());
    return { key: r.key, id: r.id, participantsSet: wantParticipants, assigneeSet: wantAssignee };
  } catch (e) {
    // A 400 about the assignee or the custom field: retry without the optional parts.
    if (isCairnError(e) && e.status === 400 && (wantAssignee || wantParticipants)) {
      let participantsSet = wantParticipants;
      let assigneeSet = wantAssignee;
      const msg = e.message;
      if (wantParticipants && input.participants && msg.includes(input.participants.fieldId)) {
        delete fields[input.participants.fieldId];
        participantsSet = false;
      }
      if (wantAssignee && /assignee/i.test(msg)) {
        delete fields.assignee;
        assigneeSet = false;
      }
      if (participantsSet === wantParticipants && assigneeSet === wantAssignee) throw e; // nothing we could drop
      const r = created(await attempt());
      return { key: r.key, id: r.id, participantsSet, assigneeSet };
    }
    throw e;
  }
}

export interface CreateTaskInput {
  projectKey: string;
  epicKey: string;
  summary: string;
  assigneeAccountId?: string | null;
  descriptionText?: string;
  labels?: string[];
  participants?: { fieldId: string; value: number } | null;
  properties?: Array<{ key: string; value: unknown }>;
}

export function createTask(input: CreateTaskInput): Promise<CreatedIssue> {
  return createIssue({
    projectKey: input.projectKey,
    issueType: 'Task',
    summary: input.summary,
    descriptionText: input.descriptionText,
    labels: input.labels,
    assigneeAccountId: input.assigneeAccountId,
    parentKey: input.epicKey,
    participants: input.participants,
    properties: input.properties,
  });
}

export function createEpic(input: {
  projectKey: string;
  summary: string;
  descriptionText?: string;
  labels?: string[];
  properties?: Array<{ key: string; value: unknown }>;
}): Promise<CreatedIssue> {
  return createIssue({ ...input, issueType: 'Epic' });
}

// ---------------------------------------------------------------------------
// Transitions
// ---------------------------------------------------------------------------

interface RawTransition {
  id: string;
  name?: string;
  to?: { statusCategory?: { key?: string } };
}

async function listTransitions(key: string): Promise<RawTransition[]> {
  const r = await jira<{ transitions?: RawTransition[] }>(route`/rest/api/3/issue/${key}/transitions`);
  return r?.transitions ?? [];
}

async function doTransition(key: string, id: string, category: StatusCategory): Promise<boolean> {
  const url = route`/rest/api/3/issue/${key}/transitions`;
  try {
    await jira(url, { method: 'POST', json: { transition: { id } } });
    return true;
  } catch (e) {
    // A transition screen that demands a resolution.
    if (category === 'done' && isCairnError(e) && e.status === 400) {
      try {
        await jira(url, { method: 'POST', json: { transition: { id }, fields: { resolution: { name: 'Done' } } } });
        return true;
      } catch {
        return false;
      }
    }
    if (isCairnError(e) && e.status === 400) return false;
    throw e;
  }
}

/**
 * Move an issue to the first workflow transition that lands in `category`. Workflows that don't allow
 * To Do -> Done directly are handled by going via In Progress. Returns false when no path exists.
 * Nothing is cached between calls (a module-level cache could leak between sites on a warm Forge process).
 */
export async function transitionToCategory(issueKey: string, category: StatusCategory): Promise<boolean> {
  const key = assertIssueKey(issueKey);

  for (let hop = 0; hop < 2; hop++) {
    const all = await listTransitions(key);
    const direct = all.find((t) => t.to?.statusCategory?.key === category);
    if (direct) {
      return doTransition(key, direct.id, category);
    }
    if (category !== 'done') return false;
    const step = all.find((t) => t.to?.statusCategory?.key === 'indeterminate');
    if (!step || !(await doTransition(key, step.id, 'indeterminate'))) return false;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Sample loader: what already exists under the sample epic
// ---------------------------------------------------------------------------

/**
 * Direct children of the sample epic with their `cairn.sample` identity (the issue property the loader
 * writes on creation) and current status category. Used to resume without ever duplicating a task.
 */
export async function listSampleItems(epicKey: string): Promise<ExistingSampleItem[]> {
  const key = assertIssueKey(epicKey);
  const rows = await searchJql(`parent = ${key} ORDER BY key ASC`, ['summary', 'status'], 'user', [SAMPLE_PROPERTY]);
  return rows.map((r) => {
    const n = r?.properties?.[SAMPLE_PROPERTY]?.n;
    return {
      key: String(r.key),
      n: typeof n === 'number' && Number.isInteger(n) ? n : null,
      summary: String(r.fields?.summary ?? ''),
      statusCategory: statusCategory(r.fields?.status?.statusCategory?.key),
    };
  });
}

// ---------------------------------------------------------------------------
// Projects (the dedicated sample project)
// ---------------------------------------------------------------------------

export interface ProjectLite {
  id: string;
  key: string;
  name: string;
  /** True for team-managed projects. */
  teamManaged: boolean;
}

function toProjectLite(p: any): ProjectLite {
  return { id: String(p.id), key: String(p.key), name: String(p.name ?? p.key), teamManaged: p.simplified === true };
}

/** A project with exactly this name (case-insensitive), or null. Never throws on a plain "not visible". */
export async function findProjectByName(name: string): Promise<ProjectLite | null> {
  const r = await jira<{ values?: any[] }>(route`/rest/api/3/project/search?query=${name}&maxResults=50`);
  const want = name.trim().toLowerCase();
  const hit = (r?.values ?? []).find((p) => String(p.name ?? '').trim().toLowerCase() === want);
  return hit ? toProjectLite(hit) : null;
}

/** The first visible project whose name matches `re` (searching Jira for `query` first), or null. */
export async function findProjectByNamePattern(query: string, re: RegExp): Promise<ProjectLite | null> {
  const r = await jira<{ values?: any[] }>(route`/rest/api/3/project/search?query=${query}&maxResults=50`);
  const hit = (r?.values ?? []).find((p) => re.test(String(p.name ?? '').trim()));
  return hit ? toProjectLite(hit) : null;
}

/** The project with this key, or null if there is none (or it isn't visible to the caller). */
export async function getProjectByKey(projectKey: string): Promise<ProjectLite | null> {
  const key = assertProjectKey(projectKey);
  try {
    return toProjectLite(await jira<any>(route`/rest/api/3/project/${key}`));
  } catch (e) {
    if (isCairnError(e) && e.code === 'not_found') return null;
    throw e;
  }
}

export interface CreateProjectInput {
  key: string;
  name: string;
  description?: string;
  projectTypeKey: 'software' | 'business';
  projectTemplateKey: string;
  leadAccountId: string;
}

/** Creates a company-managed project from a template. Needs a Jira admin; throws CairnError('forbidden') otherwise. */
export async function createProject(input: CreateProjectInput): Promise<{ id: string; key: string }> {
  const r = await jira<{ id: string | number; key: string }>('/rest/api/3/project', {
    method: 'POST',
    json: {
      key: assertProjectKey(input.key),
      name: input.name,
      description: input.description,
      projectTypeKey: input.projectTypeKey,
      projectTemplateKey: input.projectTemplateKey,
      leadAccountId: input.leadAccountId,
      assigneeType: 'PROJECT_LEAD',
    },
  });
  return { id: String(r.id), key: String(r.key) };
}

/** True when the caller is a Jira administrator (so project and field creation can work). Never throws. */
export async function canAdminister(): Promise<boolean> {
  try {
    const r = await jira<{ permissions?: Record<string, { havePermission?: boolean }> }>(
      '/rest/api/3/mypermissions?permissions=ADMINISTER',
    );
    return r?.permissions?.ADMINISTER?.havePermission === true;
  } catch {
    return false;
  }
}

/** Projects the caller can create issues in (up to 30, by name). Never throws. */
export async function listCreatableProjects(): Promise<Array<{ key: string; name: string }>> {
  try {
    const r = await jira<{ values?: any[] }>('/rest/api/3/project/search?action=create&orderBy=name&maxResults=30');
    return (r?.values ?? []).map((p) => ({ key: String(p.key), name: String(p.name ?? p.key) }));
  } catch {
    return [];
  }
}

export interface ScreenResult {
  ok: boolean;
  /** Screens the field was added to just now. */
  added: number;
  reason?: 'team-managed' | 'forbidden' | 'error';
  message?: string;
}

/**
 * Put a custom field on the project's create, edit and default screens so issues can be made with a value
 * in it. Company-managed projects only (their screens come from an issue type screen scheme). Idempotent:
 * a screen that already shows the field is left alone. NEVER throws; the result says what happened.
 */
export async function addFieldToProjectScreens(projectKey: string, fieldId: string): Promise<ScreenResult> {
  try {
    const project = await getProjectByKey(projectKey);
    if (!project) return { ok: false, added: 0, reason: 'error', message: `Project ${projectKey} not found` };
    const schemes = await jira<{ values?: Array<{ issueTypeScreenScheme?: { id?: string } }> }>(
      route`/rest/api/3/issuetypescreenscheme/project?projectId=${project.id}`,
    );
    const itssId = schemes?.values?.[0]?.issueTypeScreenScheme?.id;
    if (!itssId) return { ok: false, added: 0, reason: 'team-managed' };

    const mappings = await jira<{ values?: Array<{ screenSchemeId?: string }> }>(
      route`/rest/api/3/issuetypescreenscheme/mapping?issueTypeScreenSchemeId=${itssId}&maxResults=100`,
    );
    const schemeIds = [...new Set((mappings?.values ?? []).map((m) => String(m.screenSchemeId ?? '')).filter(Boolean))];
    const screenIds = new Set<string>();
    for (const sid of schemeIds) {
      const sch = await jira<{ values?: Array<{ screens?: { create?: number; edit?: number; default?: number } }> }>(
        route`/rest/api/3/screenscheme?id=${sid}`,
      );
      for (const v of sch?.values ?? []) {
        for (const k of ['create', 'edit', 'default'] as const) {
          const id = v.screens?.[k];
          if (id !== undefined && id !== null) screenIds.add(String(id));
        }
      }
    }
    if (screenIds.size === 0) return { ok: false, added: 0, reason: 'error', message: 'No screens found for the project' };

    let added = 0;
    for (const screenId of screenIds) {
      const tabs = (await jira<Array<{ id: number | string }>>(route`/rest/api/3/screens/${screenId}/tabs`)) ?? [];
      let has = false;
      for (const tab of tabs) {
        const fields = (await jira<Array<{ id: string }>>(route`/rest/api/3/screens/${screenId}/tabs/${String(tab.id)}/fields`)) ?? [];
        if (fields.some((f) => f.id === fieldId)) {
          has = true;
          break;
        }
      }
      if (has) continue;
      const first = tabs[0];
      if (!first) continue;
      await jira(route`/rest/api/3/screens/${screenId}/tabs/${String(first.id)}/fields`, { method: 'POST', json: { fieldId } });
      added++;
    }
    return { ok: true, added };
  } catch (e) {
    if (isCairnError(e) && (e.code === 'forbidden' || e.code === 'unauthorized')) {
      return { ok: false, added: 0, reason: 'forbidden', message: e.message };
    }
    return { ok: false, added: 0, reason: 'error', message: e instanceof Error ? e.message : String(e) };
  }
}


// ---------------------------------------------------------------------------
// Issue properties: site-wide storage that both the Jira and the Confluence installation can read
// (Forge's own key-value storage is isolated per product installation, so it can't carry data between them).
// ---------------------------------------------------------------------------

/** The value of an issue property, or null if the issue has none (or it can't be read). */
export async function getIssueProperty<T = unknown>(issueKey: string, prop: string, as: As = 'user'): Promise<T | null> {
  const key = assertIssueKey(issueKey);
  try {
    const r = await jira<{ value?: T }>(route`/rest/api/3/issue/${key}/properties/${prop}`, {}, as);
    return (r?.value ?? null) as T | null;
  } catch (e) {
    if (isCairnError(e) && e.code === 'not_found') return null;
    throw e;
  }
}

/** Create or replace an issue property. Needs permission to edit the issue. */
export async function setIssueProperty(issueKey: string, prop: string, value: unknown, as: As = 'user'): Promise<void> {
  const key = assertIssueKey(issueKey);
  await jira(route`/rest/api/3/issue/${key}/properties/${prop}`, { method: 'PUT', json: value }, as);
}
