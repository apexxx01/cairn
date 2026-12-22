import { describe, expect, it } from 'vitest';
import { extractNarratives, isPlaceholderOnly, narrativeText } from '../src/core/narrative';
import { toAdf, type AdfNode } from '../src/core/render/adf';
import { sampleModel, SITE } from './render-fixture';

const items = (m: { sections: ReturnType<typeof sampleModel>['sections'] }) => m.sections.flatMap((s) => s.narratives.map((n) => ({ id: n.item.id, heading: n.item.heading })));
const para = (t: string): AdfNode => ({ type: 'paragraph', content: [{ type: 'text', text: t }] });

/** Put a person's answer under a heading of a freshly rendered page, as typing in Confluence would. */
function typeUnder(doc: { content: AdfNode[] }, heading: string, nodes: AdfNode[]): void {
  const i = doc.content.findIndex((n) => n.type === 'heading' && (n.content ?? []).map((c) => c.text ?? '').join('') === heading);
  expect(i).toBeGreaterThan(-1);
  doc.content.splice(i + 1, 1, ...nodes); // replaces the placeholder paragraph
}

describe('narratives survive a rebuild', () => {
  const base = sampleModel();
  // The shared fixture has an answer filled in; these tests start from a page nobody has written on.
  const m = { ...base, sections: base.sections.map((sec) => ({ ...sec, narratives: sec.narratives.map((n) => ({ ...n, text: null })) })) };
  const list = items(m);

  it('the sample has narrative sections to test with', () => {
    expect(list.length).toBeGreaterThan(0);
  });

  it('a fresh page has nothing to keep', () => {
    expect(extractNarratives(toAdf(m, { siteBaseUrl: SITE }), list)).toEqual({});
  });

  it('keeps what a person typed, formatting included, and puts it back in the rebuilt page', () => {
    const first = list[0] as { id: string; heading: string };
    const live = toAdf(m, { siteBaseUrl: SITE }) as unknown as { content: AdfNode[] };
    const answer: AdfNode[] = [
      para('Amara said the Year 3 group read together for the first time.'),
      { type: 'bulletList', content: [{ type: 'listItem', content: [para('one quote')] }] },
    ];
    typeUnder(live, first.heading, answer);
    const kept = extractNarratives(live, list);
    expect(Object.keys(kept)).toEqual([first.id]);
    const rebuilt = JSON.stringify(toAdf(m, { siteBaseUrl: SITE, keep: kept }));
    expect(rebuilt).toContain('Amara said the Year 3 group read together');
    expect(rebuilt).toContain('one quote');
    // the other narrative still shows its prompt
    expect(rebuilt).toContain('Write your answer here');
  });

  it('two Refreshes in a row keep the answer', () => {
    const first = list[0] as { id: string; heading: string };
    const live = toAdf(m, { siteBaseUrl: SITE }) as unknown as { content: AdfNode[] };
    typeUnder(live, first.heading, [para('Kept twice.')]);
    const once = toAdf(m, { siteBaseUrl: SITE, keep: extractNarratives(live, list) });
    const twice = toAdf(m, { siteBaseUrl: SITE, keep: extractNarratives(once, list) });
    expect(JSON.stringify(twice)).toContain('Kept twice.');
  });

  it('does not read the table or the figures as part of an answer', () => {
    const first = list[0] as { id: string; heading: string };
    const live = toAdf(m, { siteBaseUrl: SITE }) as unknown as { content: AdfNode[] };
    typeUnder(live, first.heading, [para('Only this.')]);
    const kept = extractNarratives(live, list);
    expect(narrativeText(kept[first.id] as AdfNode[])).toBe('Only this.');
  });

  it('typing on the empty line under the prompt box keeps the answer without the prompt, and the rebuilt page does not repeat it', () => {
    const first = list[0] as { id: string; heading: string };
    const live = toAdf(m, { siteBaseUrl: SITE }) as unknown as { content: AdfNode[] };
    const h = live.content.findIndex((n) => n.type === 'heading' && (n.content ?? []).map((c) => c.text ?? '').join('') === first.heading);
    expect(live.content[h + 1]?.type).toBe('panel'); // the prompt
    expect(live.content[h + 2]).toEqual({ type: 'paragraph', content: [] }); // the empty line to type on
    live.content[h + 2] = para('Typed on the empty line.');
    const kept = extractNarratives(live, list);
    expect(narrativeText(kept[first.id] as AdfNode[])).toBe('Typed on the empty line.');
    const rebuilt = JSON.stringify(toAdf(m, { siteBaseUrl: SITE, keep: kept }));
    expect(rebuilt).toContain('Typed on the empty line.');
    expect(rebuilt.split('Typed on the empty line.').length).toBe(2);
    expect(JSON.stringify(kept[first.id])).not.toContain('Write your answer here');
  });

  it('an emptied answer goes back to the prompt', () => {
    expect(isPlaceholderOnly([para('   ')])).toBe(true);
    expect(isPlaceholderOnly([para('Write your answer here. The funder asks: x')])).toBe(true);
    expect(isPlaceholderOnly([para('Real words')])).toBe(false);
  });
});
