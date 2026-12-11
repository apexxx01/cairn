/**
 * Cairn Report CI: Confluence byline item (UI Kit). Opens in a small popup, so it stays compact.
 * Checks every number on this page against the live Jira numbers behind it.
 */
import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Button,
  DynamicTable,
  Inline,
  Link,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  useProductContext,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import type { CiNarrative, CiResult, CiRow } from '../core/contracts';
import { evidenceLink } from '../core/jiraLink';
import {
  CI_WORDS_NOTE,
  CI_WRITTEN_TITLE,
  NOT_CAIRN_TEXT,
  ciAbsentNote,
  ciFailBody,
  ciNarrativeFlagLines,
  ciNarrativeOkLine,
  ciRowsByStatus,
  ciUnknownBody,
  ciView,
  errorHint,
  isNotCairnPage,
  jiraSays,
  pageSays,
  toApiError,
} from './copy';
import type { ApiError } from './copy';

type Outcome =
  | { kind: 'running' }
  | { kind: 'notCairn' }
  | { kind: 'error'; error: ApiError }
  | { kind: 'done'; result: CiResult };

/** The backend may return the CiResult spread into the reply or under `result`; accept both. */
async function runCheck(pageId: string): Promise<Outcome> {
  try {
    const res = (await invoke('ciCheck', { pageId })) as
      | (Partial<CiResult> & { ok?: boolean; result?: CiResult; notCairn?: boolean; error?: Partial<ApiError> })
      | undefined;
    if (!res || typeof res !== 'object') return { kind: 'error', error: toApiError(undefined) };
    if (res.ok === false) {
      if (isNotCairnPage(res.error?.code)) return { kind: 'notCairn' };
      return { kind: 'error', error: toApiError(res) };
    }
    if (res.notCairn) return { kind: 'notCairn' };
    const result = (res.result ?? res) as CiResult;
    if (!result || !Array.isArray(result.rows)) return { kind: 'error', error: toApiError(undefined) };
    return { kind: 'done', result };
  } catch (e) {
    return { kind: 'error', error: toApiError(e) };
  }
}

function EvidenceLink({ row }: { row: CiRow }) {
  const link = evidenceLink(row.evidence);
  return link ? (
    <Link href={link.href} openNewTab>
      {link.label}
    </Link>
  ) : (
    <Text color="color.text.subtlest">None</Text>
  );
}

function Table({ rows }: { rows: CiRow[] }) {
  return (
    <DynamicTable
      caption="Numbers on this page compared with Jira"
      rowsPerPage={5}
      head={{
        cells: [
          { key: 'm', content: 'Measure' },
          { key: 'p', content: 'Page says' },
          { key: 'j', content: 'Jira says' },
          { key: 'e', content: 'Evidence' },
        ],
      }}
      rows={rows.map((r) => ({
        key: r.metricId,
        isHighlighted: r.status === 'mismatch',
        cells: [
          { key: 'm', content: <Text weight={r.status === 'mismatch' ? 'bold' : 'regular'}>{r.label}</Text> },
          {
            key: 'p',
            content:
              r.status === 'mismatch' ? (
                <Lozenge appearance="removed" isBold>
                  {pageSays(r)}
                </Lozenge>
              ) : (
                <Text>{pageSays(r)}</Text>
              ),
          },
          { key: 'j', content: <Text weight="bold">{jiraSays(r)}</Text> },
          { key: 'e', content: <EvidenceLink row={r} /> },
        ],
      }))}
    />
  );
}

/** Figures typed into the written answers, checked the same way as the table. Hidden when the page has none. */
function WrittenAnswers({ narrative }: { narrative: CiNarrative | undefined }) {
  if (!narrative) return null;
  const lines = ciNarrativeFlagLines(narrative);
  return (
    <Stack space="space.075">
      {lines.length > 0 ? (
        <>
          <Text weight="bold">{CI_WRITTEN_TITLE}</Text>
          {lines.map((l) => (
            <Text key={l}>{l}</Text>
          ))}
        </>
      ) : narrative.checked > 0 ? (
        <Text size="small" color="color.text.subtle">
          {ciNarrativeOkLine(narrative.checked)}
        </Text>
      ) : null}
      <Text size="small" color="color.text.subtlest">
        {CI_WORDS_NOTE}
      </Text>
    </Stack>
  );
}

function Recheck({ onClick, busy }: { onClick: () => void; busy: boolean }) {
  return (
    <Inline space="space.100" alignBlock="center">
      <Button iconBefore="refresh" isDisabled={busy} onClick={onClick}>
        Re-check
      </Button>
      {busy ? <Spinner size="small" label="Checking" /> : null}
    </Inline>
  );
}

const App = () => {
  const ctx = useProductContext();
  const pageId = ((ctx?.extension ?? {}) as { content?: { id?: string } }).content?.id ?? '';
  const [out, setOut] = useState<Outcome>({ kind: 'running' });

  const check = useCallback(async () => {
    if (!pageId) return;
    setOut((o) => (o.kind === 'done' ? o : { kind: 'running' }));
    setOut(await runCheck(pageId));
  }, [pageId]);

  useEffect(() => {
    void check();
  }, [check]);

  // Keep showing the previous result while a re-check runs; the button shows the spinner.
  const [rechecking, setRechecking] = useState(false);
  const recheck = async () => {
    setRechecking(true);
    await check();
    setRechecking(false);
  };

  if (out.kind === 'running') {
    return (
      <Inline space="space.100" alignBlock="center">
        <Spinner size="medium" label="Checking" />
        <Text color="color.text.subtle">Checking numbers against Jira…</Text>
      </Inline>
    );
  }

  if (out.kind === 'notCairn') {
    return (
      <Stack space="space.100">
        <Text color="color.text.subtle">{NOT_CAIRN_TEXT}</Text>
        <Text size="small" color="color.text.subtlest">
          Build a report from an epic in Jira and this bar will check it for you.
        </Text>
      </Stack>
    );
  }

  if (out.kind === 'error') {
    return (
      <SectionMessage appearance="error" title={out.error.message}>
        <Stack space="space.100">
          <Text>{errorHint(out.error)}</Text>
          <Recheck onClick={recheck} busy={rechecking} />
        </Stack>
      </SectionMessage>
    );
  }

  const res = out.result;
  const v = ciView(res);
  const mismatched = ciRowsByStatus(res.rows, 'mismatch');
  const matched = ciRowsByStatus(res.rows, 'match');
  const unlinked = ciRowsByStatus(res.rows, 'unlinked');
  const absent = ciRowsByStatus(res.rows, 'missingOnPage');

  if (v.kind === 'fail') {
    return (
      <Stack space="space.150">
        <SectionMessage appearance="error" title={v.headline}>
          <Text>{ciFailBody(mismatched.length + unlinked.length > 0, (res.narrative?.flags.length ?? 0) > 0)}</Text>
        </SectionMessage>
        {mismatched.length + unlinked.length > 0 ? <Table rows={[...mismatched, ...unlinked]} /> : null}
        <WrittenAnswers narrative={res.narrative} />
        {matched.length > 0 ? (
          <Text size="small" color="color.text.subtle">
            {matched.length === 1 ? '1 other number matches Jira.' : `${matched.length} other numbers match Jira.`}
          </Text>
        ) : null}
        {absent.length > 0 ? <Text size="small" color="color.text.subtle">{ciAbsentNote(absent.length)}</Text> : null}
        <Recheck onClick={recheck} busy={rechecking} />
      </Stack>
    );
  }

  if (v.kind === 'unknown') {
    return (
      <Stack space="space.150">
        <SectionMessage appearance="warning" title={v.headline}>
          <Text>{ciUnknownBody(v.unlinked)}</Text>
        </SectionMessage>
        <Table rows={unlinked} />
        {matched.length > 0 ? (
          <Text size="small" color="color.text.subtle">
            {matched.length === 1 ? '1 other number matches Jira.' : `${matched.length} other numbers match Jira.`}
          </Text>
        ) : null}
        <WrittenAnswers narrative={res.narrative} />
        <Recheck onClick={recheck} busy={rechecking} />
      </Stack>
    );
  }

  return (
    <Stack space="space.150">
      <Inline space="space.100" alignBlock="center">
        <Lozenge appearance="success" isBold>
          {v.headline}
        </Lozenge>
      </Inline>
      {matched.length > 0 ? (
        <Stack space="space.075">
          {matched.map((r) => (
            <Inline key={r.metricId} spread="space-between" alignBlock="center" space="space.200">
              <Text>{`${r.label}: ${pageSays(r)}`}</Text>
              <EvidenceLink row={r} />
            </Inline>
          ))}
        </Stack>
      ) : (
        <Text color="color.text.subtle">Add a number from Jira and it will be checked here.</Text>
      )}
      {absent.length > 0 ? <Text size="small" color="color.text.subtle">{ciAbsentNote(absent.length)}</Text> : null}
      <WrittenAnswers narrative={res.narrative} />
      <Recheck onClick={recheck} busy={rechecking} />
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
