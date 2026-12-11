/**
 * Hand-written answers on a report page must survive a Refresh. The page is the only place they live, so before a
 * rebuild we read them back out of the live page and put them under the same headings in the new one.
 */
import type { CiNarrativeFlag } from './contracts';
import { formatNumber } from './render/adf';
import type { AdfNode } from './render/adf';

export const PLACEHOLDER_PREFIX = 'Write your answer here';

/** Invisible characters editors and pasting add: zero-width, bidi marks and embeddings, byte-order mark. */
const INVISIBLE = /[\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g;

/** Heading comparison key: same letters in any Unicode form, no invisible marks, one space, lower case. */
const norm = (s: string): string => s.normalize('NFC').replace(INVISIBLE, '').replace(/\s+/g, ' ').trim().toLowerCase();

const isNode = (n: unknown): n is AdfNode => typeof n === 'object' && n !== null;

/** Child nodes of a node, tolerating a malformed page (null children, a non-array `content`). */
const kids = (n: AdfNode): AdfNode[] => (Array.isArray(n.content) ? n.content.filter(isNode) : []);

function textOf(n: AdfNode): string {
  if (!isNode(n)) return '';
  if (n.type === 'text') return typeof n.text === 'string' ? n.text : '';
  return kids(n).map(textOf).join('');
}

/**
 * Blocks that end a narrative section: the next heading, a rule, the table of figures or an expand box (the snapshot
 * blocks "Copy-ready answers" and "Evidence appendix", and the uncounted-work box). Nothing inside an expand is ever an answer.
 */
const BOUNDARY = new Set(['heading', 'rule', 'table', 'expand']);

function hasWords(n: AdfNode): boolean {
  return textOf(n).trim().length > 0 || kids(n).some((c) => c.type === 'mention' || c.type === 'inlineCard');
}

/** Cairn's own prompt block (a paragraph on older pages, a note panel on new ones). */
export function isPromptBlock(n: AdfNode): boolean {
  return textOf(n).trim().startsWith(PLACEHOLDER_PREFIX);
}

/** True when what is under a heading is still just Cairn's prompt (or nothing): there is no answer to keep. */
export function isPlaceholderOnly(nodes: AdfNode[]): boolean {
  const real = nodes.filter(hasWords);
  if (real.length === 0) return true;
  return real.length === 1 && textOf(real[0] as AdfNode).trim().startsWith(PLACEHOLDER_PREFIX);
}

/**
 * The nodes under each narrative heading of a page, keyed by narrative item id. A heading with only the prompt
 * (or nothing) under it is left out, so the rebuilt page shows the fresh prompt. Headings are matched by their text,
 * in order, so two narratives with the same heading each keep their own answer.
 */
export function extractNarratives(pageAdf: unknown, items: Array<{ id: string; heading: string }>): Record<string, AdfNode[]> {
  const doc = pageAdf as AdfNode | null;
  const blocks = doc && isNode(doc) ? kids(doc) : [];
  const queues = new Map<string, string[]>();
  for (const it of items) {
    const key = norm(it.heading.trim() || 'Narrative');
    queues.set(key, [...(queues.get(key) ?? []), it.id]);
  }
  const kept: Record<string, AdfNode[]> = {};
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i] as AdfNode;
    if (b.type !== 'heading') continue;
    const queue = queues.get(norm(textOf(b)));
    const id = queue?.shift();
    if (!id) continue;
    const body: AdfNode[] = [];
    for (let j = i + 1; j < blocks.length && !BOUNDARY.has((blocks[j] as AdfNode).type); j++) body.push(blocks[j] as AdfNode);
    // The prompt itself is not an answer: a rebuilt page brings its own fresh prompt only when nothing was written.
    if (!isPlaceholderOnly(body)) kept[id] = body.filter((n) => !isPromptBlock(n));
  }
  return kept;
}

/** The plain text of what a person wrote, for checks and for handing to the agent. */
export function narrativeText(nodes: AdfNode[]): string {
  return nodes
    .map((n) => textOf(n).trim())
    .filter((t) => t.length > 0)
    .join('\n\n');
}

/**
 * The sentence a flag is shown as, in the CI summary and the byline popup:
 * "Story of change says 230 children; Jira backs 214 (Children enrolled) or 4 (Reading-level gains)".
 */
export function narrativeFlagSentence(f: CiNarrativeFlag): string {
  const backed = f.backed.map((b) => `${formatNumber(b.value)} (${b.label})`);
  const list = backed.length <= 1 ? backed.join('') : `${backed.slice(0, -1).join(', ')} or ${backed[backed.length - 1]}`;
  const tail = backed.length === 0 ? `Jira has no figure for ${f.unit} yet` : `Jira backs ${list}`;
  return `${f.heading} says ${f.said}; ${tail}`;
}

/** What a person wrote under a heading, without Cairn's own prompt line if it is still sitting there. */
export function writtenText(nodes: AdfNode[]): string {
  return narrativeText(nodes.filter((n) => !textOf(n).trim().startsWith(PLACEHOLDER_PREFIX)));
}
