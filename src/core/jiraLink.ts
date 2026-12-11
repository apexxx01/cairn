/**
 * Links from a figure to the Jira work behind it. Pure: no network, no clock.
 *
 * `jiraSearchUrl` is the one place a Jira issue-navigator address is built; the engine calls it with the exact search it
 * counted with, and every screen shows the address the engine produced. Nothing in the UI rebuilds or re-derives a search.
 */
import type { Evidence } from './contracts';

const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

/**
 * The Jira issue navigator for a search: `<site>/issues/?jql=<percent-encoded search>`. Quotes, spaces and non-ASCII text
 * are percent-encoded, so decoding the `jql` parameter gives the search back exactly. A lone surrogate (which cannot be
 * encoded and cannot be shown) becomes U+FFFD instead of throwing. Trailing slashes on the site address are dropped.
 */
export function jiraSearchUrl(siteBaseUrl: string, jql: string): string {
  return `${siteBaseUrl.replace(/\/+$/, '')}/issues/?jql=${encodeURIComponent(jql.replace(LONE_SURROGATE, '�'))}`;
}

export interface EvidenceLink {
  href: string;
  /** "Open in Jira" for a Jira search; "Open the source" for an address a person typed in for a hand-entered figure. */
  label: string;
  /** True when the address is a Jira search (so a reader can see the same count outside Cairn). */
  isJira: boolean;
}

export const OPEN_IN_JIRA = 'Open in Jira';
export const OPEN_THE_SOURCE = 'Open the source';

const isHttp = (u: string): boolean => /^https?:\/\/\S+$/i.test(u);

/**
 * The link to offer next to a figure, or null when there is none. A figure counted from Jira carries its search address
 * (it has `jql`); a hand-entered figure can only carry the source address its owner supplied, and is labeled as that,
 * never as a Jira search.
 */
export function evidenceLink(evidence: Pick<Evidence, 'jql' | 'url'> | null | undefined): EvidenceLink | null {
  if (!evidence || typeof evidence.url !== 'string' || !isHttp(evidence.url)) return null;
  return evidence.jql !== null
    ? { href: evidence.url, label: OPEN_IN_JIRA, isJira: true }
    : { href: evidence.url, label: OPEN_THE_SOURCE, isJira: false };
}
