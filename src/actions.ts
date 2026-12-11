/**
 * Rovo actions (manifest: act-build, act-missing). Each returns one short markdown string, under
 * ~1,500 characters, with exact numbers (never computed here) and links to their evidence.
 */
import { isCairnError } from './adapters/errors';
import { getGrant } from './adapters/store';
import { assertIssueKey } from './adapters/errors';
import { getProfile } from './core/profiles';
import { valueText } from './core/render/adf';
import { REASON_TEXT, buildReport, funderShortNames, narrativeFacts, whatsMissing } from './service';

export const MAX_CHARS = 1500;

interface ActionPayload {
  epicKey?: unknown;
  funderId?: unknown;
  context?: { jira?: { issueKey?: string }; issueKey?: string } & Record<string, unknown>;
}

const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');

function epicKeyFrom(p: ActionPayload): string | null {
  const raw =
    (typeof p.epicKey === 'string' && p.epicKey.trim()) || p.context?.jira?.issueKey || p.context?.issueKey || '';
  return raw ? assertIssueKey(String(raw).trim()) : null;
}

/** Match what the user said ("Community Foundation", "city council report") to a funder set up on the epic. */
export function resolveFunder(input: unknown, funderIds: string[], names: Record<string, string> = {}): { id: string } | { ask: string } {
  const options = funderIds.map((id) => ({ id, short: getProfile(id)?.shortName ?? names[id] ?? id }));
  const list = options.map((o) => `${o.short} (${o.id})`).join(', ');
  const said = typeof input === 'string' ? norm(input) : '';
  if (!said) {
    if (options.length === 1) return { id: (options[0] as { id: string }).id };
    return { ask: `Which funder? Set up on this epic: ${list}.` };
  }
  const hit =
    options.find((o) => norm(o.id) === said || norm(o.short) === said) ??
    options.find((o) => said.includes(norm(o.short)) || said.includes(norm(o.id)));
  return hit ? { id: hit.id } : { ask: `I don't see that funder on this epic. Set up: ${list}.` };
}

/** Keep the header, then as many body lines as fit; say how many were left out. */
export function clamp(header: string, lines: string[], max = MAX_CHARS): string {
  let kept = [...lines];
  const compose = (omitted: number): string =>
    [header, ...kept, ...(omitted > 0 ? [`…and ${omitted} more.`] : [])].join('\n');
  while (kept.length > 0 && compose(lines.length - kept.length).length > max) kept = kept.slice(0, -1);
  const out = compose(lines.length - kept.length);
  return out.length > max ? `${out.slice(0, max - 1)}…` : out;
}

function failure(what: string, e: unknown): string {
  if (isCairnError(e)) {
    if (e.code === 'no_space') {
      return `Couldn't ${what}: no Confluence space is chosen yet. Open the Cairn panel on the epic, build once and pick a space; after that I can do it from here.`;
    }
    return `Couldn't ${what}. ${e.hint}`;
  }
  return `Couldn't ${what}. Something went wrong; try again in a moment.`;
}

async function setUp(epicKey: string): Promise<string[] | null> {
  const grant = await getGrant(epicKey);
  return grant ? grant.funderIds : null;
}

/** Names for funders the user added (the built-in ones are known to resolveFunder). Never lets a lookup problem stop a reply. */
async function namesFor(epicKey: string, funderIds: string[]): Promise<Record<string, string>> {
  try {
    return await funderShortNames(epicKey, funderIds);
  } catch {
    return {};
  }
}

const notSetUp = (epicKey: string): string =>
  `Cairn isn't set up on ${epicKey} yet. Open the epic and choose your funders in the Cairn panel.`;

export async function build(payload: ActionPayload): Promise<string> {
  try {
    const epicKey = epicKeyFrom(payload ?? {});
    if (!epicKey) return 'Which epic? Give me its key, like READ-1.';
    const funderIds = await setUp(epicKey);
    if (!funderIds) return notSetUp(epicKey);
    const pick = resolveFunder(payload.funderId, funderIds, await namesFor(epicKey, funderIds));
    if ('ask' in pick) return pick.ask;

    const { model, pageUrl, created } = await buildReport(epicKey, pick.id);
    const { requiredOk, requiredTotal, missing } = model.readiness;
    let header = `${created ? 'Built' : 'Refreshed'} ‘${model.title}’: ${pageUrl}. ${requiredOk} of ${requiredTotal} required measures ready.`;
    if (missing.length > 0) {
      header += ` Missing: ${missing.map((m) => `${m.label} (${REASON_TEXT[m.reason ?? 'noData']})`).join(', ')}.`;
    }
    if (model.unclassified.count > 0) {
      header += ` ${model.unclassified.count} ${model.unclassified.count === 1 ? 'item' : 'items'} in Jira weren't counted.`;
    }
    const seen = new Set<string>();
    const lines: string[] = [];
    for (const s of model.sections) {
      for (const row of s.rows) {
        const r = row.result;
        if (r.status !== 'ok' || r.value === null || seen.has(r.metricId)) continue;
        seen.add(r.metricId);
        const ev = r.evidence.url ? ` ([evidence](${r.evidence.url}))` : '';
        lines.push(`- ${row.item.label ?? r.label}: ${valueText(r.value, r.unit)}${ev}`);
      }
    }
    return clamp(header, lines);
  } catch (e) {
    return failure('build the report', e);
  }
}

export async function missing(payload: ActionPayload): Promise<string> {
  try {
    const epicKey = epicKeyFrom(payload ?? {});
    if (!epicKey) return 'Which epic? Give me its key, like READ-1.';
    const funderIds = await setUp(epicKey);
    if (!funderIds) return notSetUp(epicKey);
    let only: string | undefined;
    if (typeof payload.funderId === 'string' && payload.funderId.trim()) {
      const pick = resolveFunder(payload.funderId, funderIds, await namesFor(epicKey, funderIds));
      if ('ask' in pick) return pick.ask;
      only = pick.id;
    }

    const res = await whatsMissing(epicKey, only);
    const parts: string[] = [];
    const lines: string[] = [];
    for (const f of res.funders) {
      parts.push(`${f.shortName}: ${f.requiredOk} of ${f.requiredTotal} required measures ready (${f.periodLabel})`);
      const required = f.missing.filter((m) => m.required);
      const optional = f.missing.length - required.length;
      if (required.length === 0) {
        lines.push(`**${f.shortName}**: nothing required is missing.`);
        continue;
      }
      lines.push(`**${f.shortName}**`);
      for (const m of required) {
        const owner = m.ownerName ? ` Owner: ${m.ownerName}.` : '';
        const task = m.gapTaskKey ? ` Task: [${m.gapTaskKey}](${m.gapTaskUrl}).` : '';
        lines.push(`- ${m.metricLabel}: ${m.reasonText}.${owner}${task} ${m.suggestion}`);
      }
      if (optional > 0) lines.push(`(${optional} optional ${optional === 1 ? 'measure is' : 'measures are'} also empty.)`);
    }
    return clamp(`${parts.join('. ')}.`, lines);
  } catch (e) {
    return failure("check what's missing", e);
  }
}

const PROMPT_CHARS = 220;
const shorten = (t: string): string => (t.length > PROMPT_CHARS ? `${t.slice(0, PROMPT_CHARS - 1).trimEnd()}…` : t);

/**
 * Facts for drafting a story of change: the verified figures and the funder's questions, nothing else. The agent
 * writes the prose; Report CI later flags any figure Jira does not back.
 */
export async function narrative(payload: ActionPayload): Promise<string> {
  try {
    const epicKey = epicKeyFrom(payload ?? {});
    if (!epicKey) return 'Which epic? Give me its key, like READ-1.';
    const funderIds = await setUp(epicKey);
    if (!funderIds) return notSetUp(epicKey);
    const pick = resolveFunder(payload.funderId, funderIds, await namesFor(epicKey, funderIds));
    if ('ask' in pick) return pick.ask;

    const facts = await narrativeFacts(epicKey, pick.id);
    const period = facts.periodLabel.replace(/\s*[\u2013\u2014]\s*/g, ' to ');
    const header = `Use only these figures for ${facts.programmeName}, ${period}; do not write any other number:`;
    const lines: string[] = [];
    if (facts.figures.length === 0 && facts.missing.length === 0) lines.push('- No figures are available for this funder yet.');
    for (const f of facts.figures) lines.push(`- ${f.label}: ${valueText(f.value, f.unit)}`);
    for (const m of facts.missing) lines.push(`- ${m.label}: missing (${m.reasonText}); do not write a figure for it`);
    if (facts.prompts.length > 0) {
      lines.push(`The ${getProfile(pick.id)?.shortName ?? (await namesFor(epicKey, funderIds))[pick.id] ?? 'funder'} report asks:`);
      for (const p of facts.prompts) lines.push(`- ${p.heading}: ${shorten(p.prompt)}`);
    } else {
      lines.push('This funder has no written questions; offer a short narrative only if the user asks.');
    }
    return clamp(header, lines);
  } catch (e) {
    return failure('gather the figures for the story', e);
  }
}
