/**
 * Cairn Grant card: the Jira Epic panel (UI Kit).
 * States: loading, error, not set up (friendly empty state + setup form), set up
 * (per-funder rows, space picker, "what's missing").
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import ForgeReconciler, {
  Badge,
  Box,
  Button,
  DatePicker,
  EmptyState,
  Heading,
  Inline,
  Label,
  Link,
  Lozenge,
  ProgressBar,
  Select,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  Textfield,
  User,
  UserPicker,
  useProductContext,
  useIssueProperty,
  xcss,
} from '@forge/react';
import { invoke, requestJira } from '@forge/bridge';
import {
  askLabel,
  buildLabel,
  builtAtText,
  errorHint,
  formatReadiness,
  gapsHeading,
  groupGaps,
  neededFor,
  preferredSpaceId,
  unitFor,
  periodOptions,
  periodSpecFor,
  progressValue,
  readyLozenge,
  setupProblem,
  toApiError,
} from './copy';
import { OPEN_IN_JIRA, evidenceLink } from '../core/jiraLink';
import type { ApiError, ApiResult, PanelState, PeriodChoice, PeriodForm, ProfileOption, SpaceOption } from './copy';
import { SampleLoader } from './sample-loader';
import { MeasuresSection } from './measures';
import { FundersSection } from './funders';
import { pickerLabel } from './funders-copy';
import { likelyNeedsNudge } from './measures-copy';

// ---------------------------------------------------------------------------
// Plumbing
// ---------------------------------------------------------------------------

async function call<T = Record<string, never>>(fn: string, payload: Record<string, unknown>): Promise<ApiResult<T>> {
  try {
    const res = (await invoke(fn, payload)) as ApiResult<T> | undefined;
    if (res && typeof res === 'object' && 'ok' in res) return res;
    return { ok: false, error: toApiError(undefined) };
  } catch (e) {
    return { ok: false, error: toApiError(e) };
  }
}

const card = xcss({
  padding: 'space.150',
  borderRadius: 'radius.medium',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderColor: 'color.border',
  backgroundColor: 'elevation.surface',
});
const softCard = xcss({
  padding: 'space.150',
  borderRadius: 'radius.medium',
  backgroundColor: 'color.background.neutral',
});
const accentCard = xcss({
  padding: 'space.150',
  borderRadius: 'radius.medium',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderColor: 'color.border.success',
  backgroundColor: 'color.background.success',
});

type Opt<V = string> = { label: string; value: V };

function ErrorBanner({ error, onRetry, title }: { error: ApiError; onRetry?: () => void; title?: string }) {
  return (
    <SectionMessage appearance="error" title={title ?? error.message}>
      <Stack space="space.100">
        <Text>{title ? `${error.message} ${errorHint(error)}` : errorHint(error)}</Text>
        {onRetry ? (
          <Inline>
            <Button onClick={onRetry} iconBefore="retry">
              Retry
            </Button>
          </Inline>
        ) : null}
      </Stack>
    </SectionMessage>
  );
}

// ---------------------------------------------------------------------------
// Setup form (also used to edit an existing set-up)
// ---------------------------------------------------------------------------

function SetupForm(props: {
  profiles: ProfileOption[];
  today: Date;
  initialName: string;
  initialFunderIds: string[];
  busy: boolean;
  submitLabel: string;
  onSubmit: (v: { funderIds: string[]; period: unknown; programmeName: string }) => void;
  onCancel?: () => void;
  call: typeof call;
  /** Reload the card so the picker lists funders that were just added or removed. */
  onFundersChanged: () => Promise<void>;
}) {
  const { profiles, today } = props;
  const [funders, setFunders] = useState<Opt[]>(
    profiles.filter((p) => props.initialFunderIds.includes(p.id)).map((p) => ({ label: pickerLabel(p), value: p.id })),
  );
  const [name, setName] = useState(props.initialName);
  const [choice, setChoice] = useState<PeriodChoice>('thisQuarter');
  const [grantStart, setGrantStart] = useState(`${today.getUTCFullYear()}-01-01`);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [touched, setTouched] = useState(false);

  // The epic summary arrives a moment after first render; fill the name in if the user hasn't typed.
  useEffect(() => {
    if (!name && props.initialName) setName(props.initialName);
  }, [props.initialName]);

  const funderOptions: Opt[] = profiles.map((p) => ({ label: pickerLabel(p), value: p.id }));
  const pOpts = periodOptions(today);
  const form: PeriodForm = { choice, grantStart, from, to };
  const period = periodSpecFor(form, today);
  const problem = setupProblem(funders.length, name) ?? ('problem' in period ? period.problem : null);

  return (
    <Stack space="space.200">
      <Stack space="space.050">
        <Label labelFor="cairn-funders">Which funders need a report?</Label>
        <Select
          inputId="cairn-funders"
          isMulti
          options={funderOptions}
          value={funders}
          placeholder="Choose one or more funder profiles"
          onChange={(v: Opt[] | null) => setFunders(v ?? [])}
        />
        <FundersSection
          profiles={profiles}
          call={props.call}
          onAdded={(f) => setFunders((cur) => [...cur.filter((o) => o.value !== f.id), { label: `${f.name} (yours)`, value: f.id }])}
          onRemoved={(id) => setFunders((cur) => cur.filter((o) => o.value !== id))}
          onChanged={props.onFundersChanged}
        />
      </Stack>

      <Stack space="space.050">
        <Label labelFor="cairn-period">Reporting period</Label>
        <Select
          inputId="cairn-period"
          options={pOpts}
          value={pOpts.find((o) => o.value === choice)}
          onChange={(o: Opt<PeriodChoice> | null) => o && setChoice(o.value)}
        />
        {choice === 'grantToDate' ? (
          <Stack space="space.050">
            <Label labelFor="cairn-start">Grant started</Label>
            <DatePicker id="cairn-start" value={grantStart} onChange={(v: string) => setGrantStart(v)} />
          </Stack>
        ) : null}
        {choice === 'custom' ? (
          <Inline space="space.100" shouldWrap>
            <Stack space="space.050">
              <Label labelFor="cairn-from">From</Label>
              <DatePicker id="cairn-from" value={from} onChange={(v: string) => setFrom(v)} />
            </Stack>
            <Stack space="space.050">
              <Label labelFor="cairn-to">To</Label>
              <DatePicker id="cairn-to" value={to} onChange={(v: string) => setTo(v)} />
            </Stack>
          </Inline>
        ) : null}
      </Stack>

      <Stack space="space.050">
        <Label labelFor="cairn-name">Program name</Label>
        <Textfield
          id="cairn-name"
          value={name}
          placeholder="e.g. Reading Buddies"
          onChange={(e) => setName(e.target.value)}
        />
        <Text size="small" color="color.text.subtlest">
          This is the name funders will see on the report.
        </Text>
      </Stack>

      {touched && problem ? <Text color="color.text.danger">{problem}</Text> : null}

      <Inline space="space.100" alignBlock="center">
        <Button
          appearance="primary"
          isDisabled={props.busy}
          onClick={() => {
            setTouched(true);
            if (problem || !('spec' in period)) return;
            props.onSubmit({ funderIds: funders.map((f) => f.value), period: period.spec, programmeName: name.trim() });
          }}
        >
          {props.submitLabel}
        </Button>
        {props.onCancel ? (
          <Button appearance="subtle" onClick={props.onCancel} isDisabled={props.busy}>
            Cancel
          </Button>
        ) : null}
        {props.busy ? <Spinner size="small" label="Saving" /> : null}
      </Inline>
    </Stack>
  );
}

// ---------------------------------------------------------------------------
// The card
// ---------------------------------------------------------------------------

type Phase = { kind: 'loading' } | { kind: 'error'; error: ApiError } | { kind: 'ready'; state: PanelState };

const App = () => {
  const ctx = useProductContext();
  const extension = (ctx?.extension ?? {}) as { issue?: { key?: string }; project?: { key?: string } };
  const epicKey = extension.issue?.key ?? '';
  const projectKey = extension.project?.key ?? epicKey.split('-')[0] ?? '';

  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [summary, setSummary] = useState('');
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [spaceId, setSpaceId] = useState<string>('');
  const [lastSpace, setLastSpace] = useIssueProperty<string>('cairn.lastSpaceId', '');
  const [building, setBuilding] = useState<string | null>(null);
  const [proof, setProof] = useState<ProofView | null>(null);
  const [proving, setProving] = useState(false);
  const [asking, setAsking] = useState<string | null>(null);
  // Who the user picked to log each missing measure (accountId), before the task exists.
  const [pickedOwner, setPickedOwner] = useState<Record<string, string>>({});
  const [filling, setFilling] = useState(false);
  const [made, setMade] = useState<Record<string, { key: string; url: string }>>({});
  const [notice, setNotice] = useState<{ text: string; href?: string; linkText?: string } | null>(null);
  const [actionError, setActionError] = useState<{ error: ApiError; retry: () => void } | null>(null);

  const today = useMemo(() => new Date(), []);

  const load = useCallback(async () => {
    if (!epicKey) return;
    const res = await call<Omit<PanelState, 'isSample'> & { isSample?: boolean }>('getState', { epicKey });
    if (res.ok) {
      const { ok: _ok, ...rest } = res;
      setPhase({ kind: 'ready', state: { ...rest, isSample: !!rest.isSample, reports: rest.reports ?? {}, readiness: rest.readiness ?? {}, spaces: rest.spaces ?? [], profiles: rest.profiles ?? [] } });
    } else {
      setPhase({ kind: 'error', error: res.error });
    }
  }, [epicKey]);

  const retry = useCallback(() => {
    setPhase({ kind: 'loading' });
    void load();
  }, [load]);

  useEffect(() => {
    void load();
  }, [load]);

  // Default the program name to the epic summary.
  useEffect(() => {
    if (!epicKey) return;
    requestJira(`/rest/api/3/issue/${epicKey}?fields=summary`)
      .then((r) => r.json())
      .then((j: { fields?: { summary?: string } }) => setSummary(j.fields?.summary ?? ''))
      .catch(() => undefined);
  }, [epicKey]);

  // Pick the report space: last used (if still visible), else the backend's hint, else the first.
  const spaces: SpaceOption[] = phase.kind === 'ready' ? phase.state.spaces : [];
  useEffect(() => {
    if (spaces.length === 0 || spaces.some((s) => s.id === spaceId)) return;
    const remembered = [lastSpace, phase.kind === 'ready' ? phase.state.lastSpaceId : null].find(
      (id) => id && spaces.some((s) => s.id === id),
    );
    setSpaceId(
      (remembered as string | undefined) ??
        preferredSpaceId(spaces, [summary, projectKey ?? '']) ??
        (spaces[0] as SpaceOption).id,
    );
  }, [spaces.length, lastSpace]);

  // ---- actions -----------------------------------------------------------

  const setup = async (v: { funderIds: string[]; period: unknown; programmeName: string }) => {
    setSaving(true);
    setActionError(null);
    const res = await call('setupGrant', { epicKey, ...v });
    setSaving(false);
    if (!res.ok) return setActionError({ error: res.error, retry: () => void setup(v) });
    setEditing(false);
    setPhase({ kind: 'loading' });
    await load();
  };

  const build = async (funderId: string) => {
    setBuilding(funderId);
    setActionError(null);
    setNotice(null);
    const res = await call<{ pageUrl: string }>('buildReport', { epicKey, funderId, spaceId });
    setBuilding(null);
    if (!res.ok) return setActionError({ error: res.error, retry: () => void build(funderId) });
    void setLastSpace(spaceId);
    setNotice({ text: 'Report is ready.', href: res.pageUrl, linkText: 'Open it' });
    await load();
  };

  const prove = async () => {
    setProving(true);
    setActionError(null);
    const res = await call<ProofView>('runProof', { epicKey });
    setProving(false);
    if (!res.ok) return setActionError({ error: res.error, retry: () => void prove() });
    setProof({ rows: res.rows, summary: res.summary });
  };

  const askToLog = async (funderId: string, metricId: string) => {
    setAsking(metricId);
    setActionError(null);
    const res = await call<{ key: string; url: string }>('createGapTask', {
      epicKey,
      funderId,
      metricId,
      assigneeAccountId: pickedOwner[metricId],
    });
    setAsking(null);
    if (!res.ok) return setActionError({ error: res.error, retry: () => void askToLog(funderId, metricId) });
    setMade((m) => ({ ...m, [metricId]: { key: res.key, url: res.url } }));
  };

  // Sample program only: stand in for Amara so the red line can turn green without leaving the page.
  const fillGap = async () => {
    setFilling(true);
    setActionError(null);
    const res = await call<{ created: number }>('fillSampleGap', { epicKey });
    setFilling(false);
    if (!res.ok) return setActionError({ error: res.error, retry: () => void fillGap() });
    setMade({});
    setNotice({ text: 'The sample reading assessments are logged in Jira. Build the report again to see that line turn green.' });
    await load();
  };

  // ---- render ------------------------------------------------------------

  if (phase.kind === 'loading') {
    return (
      <Inline space="space.100" alignBlock="center">
        <Spinner size="medium" label="Loading" />
        <Text color="color.text.subtle">Reading this program's work…</Text>
      </Inline>
    );
  }

  if (phase.kind === 'error') {
    return <ErrorBanner error={phase.error} onRetry={retry} />;
  }

  const state = phase.state;
  const errorBlock = actionError ? <ErrorBanner error={actionError.error} onRetry={actionError.retry} /> : null;

  // ---- Not set up (or editing the set-up) -------------------------------
  if (!state.grant || editing) {
    const editingGrant = !!state.grant;
    return (
      <Stack space="space.200">
        {errorBlock}
        {!editingGrant ? (
          <EmptyState
            header="Turn this epic into funder reports"
            description="Pick the funders you report to. Cairn reads the work already tracked under this epic, builds each funder's report in Confluence, and links every number to the Jira work behind it."
            width="narrow"
          />
        ) : (
          <Heading size="small" as="h3">
            Change this program's set-up
          </Heading>
        )}
        <Box xcss={card}>
          <SetupForm
            profiles={state.profiles}
            today={today}
            initialName={state.grant?.programmeName ?? summary}
            initialFunderIds={state.grant?.funderIds ?? []}
            busy={saving}
            submitLabel={editingGrant ? 'Save' : 'Set up'}
            onSubmit={setup}
            onCancel={editingGrant ? () => setEditing(false) : undefined}
            call={call}
            onFundersChanged={load}
          />
        </Box>
        {!editingGrant ? (
          <SampleLoader
            fallbackProjectKey={projectKey}
            spaces={state.spaces}
            lastSpaceId={state.lastSpaceId}
            startLabel="Try it with a sample program"
            appearance="subtle"
            showBlurb={false}
          />
        ) : null}
      </Stack>
    );
  }

  // ---- Set up -------------------------------------------------------------
  const grant = state.grant;
  const nameOf = (id: string) => state.profiles.find((p) => p.id === id)?.shortName ?? id;
  const gaps = groupGaps(grant.funderIds, state.readiness);
  const spaceOpts: Opt[] = spaces.map((s) => ({ label: `${s.name} (${s.key})`, value: s.id }));
  const now = new Date();

  return (
    <Stack space="space.200">
      {errorBlock}
      {(state.warnings ?? []).map((w) => (
        <SectionMessage key={w} appearance="warning">
          <Text>{w}</Text>
        </SectionMessage>
      ))}
      {notice ? (
        <SectionMessage appearance="success">
          <Text>
            {notice.text}{' '}
            {notice.href ? <Link href={notice.href} openNewTab>{notice.linkText ?? 'Open'}</Link> : null}
          </Text>
        </SectionMessage>
      ) : null}

      <Inline spread="space-between" alignBlock="center" shouldWrap>
        <Stack space="space.025">
          <Inline space="space.100" alignBlock="center">
            <Heading size="medium" as="h2">
              {grant.programmeName}
            </Heading>
            {state.isSample ? <Lozenge appearance="discovery">Sample program</Lozenge> : null}
          </Inline>
          <Text size="small" color="color.text.subtlest">
            Funder reports, built from the work in this epic
          </Text>
        </Stack>
        <Button appearance="subtle" iconBefore="edit" onClick={() => setEditing(true)}>
          Edit
        </Button>
      </Inline>

      <Stack space="space.050">
        <Label labelFor="cairn-space">Reports go to</Label>
        {spaceOpts.length > 0 ? (
          <Select
            inputId="cairn-space"
            options={spaceOpts}
            value={spaceOpts.find((o) => o.value === spaceId)}
            onChange={(o: Opt | null) => o && setSpaceId(o.value)}
          />
        ) : (
          <SectionMessage appearance="warning" title="No Confluence space to put reports in">
            <Text>Cairn can't see a Confluence space yet. Ask an admin to make one available, then reload.</Text>
          </SectionMessage>
        )}
      </Stack>

      <Stack space="space.100">
        {grant.funderIds.map((fid) => {
          const r = state.readiness[fid] ?? { pct: 0, requiredOk: 0, requiredTotal: 0, missing: [] };
          const report = state.reports[fid];
          const lz = readyLozenge(r.requiredOk, r.requiredTotal);
          const isBuilding = building === fid;
          return (
            <Box key={fid} xcss={lz.label === 'Ready' ? accentCard : card}>
              <Stack space="space.100">
                <Inline spread="space-between" alignBlock="center">
                  <Heading size="small" as="h3">
                    {nameOf(fid)}
                  </Heading>
                  <Lozenge appearance={lz.appearance} isBold={lz.label === 'Ready'}>
                    {lz.label}
                  </Lozenge>
                </Inline>
                <ProgressBar
                  value={progressValue(r.requiredOk, r.requiredTotal)}
                  appearance={lz.label === 'Ready' ? 'success' : 'default'}
                  ariaLabel={`${nameOf(fid)} readiness`}
                />
                <Inline spread="space-between" alignBlock="center" shouldWrap>
                  <Badge appearance={lz.label === 'Ready' ? 'added' : 'primary'}>
                    {formatReadiness(r.requiredOk, r.requiredTotal)}
                  </Badge>
                  <Inline space="space.100" alignBlock="center">
                    {isBuilding ? <Spinner size="small" label="Building" /> : null}
                    <Button
                      appearance={report ? 'default' : 'primary'}
                      isDisabled={isBuilding || !spaceId}
                      onClick={() => void build(fid)}
                    >
                      {isBuilding ? 'Building…' : buildLabel(!!report)}
                    </Button>
                  </Inline>
                </Inline>
                {report ? (
                  <Inline space="space.100" alignBlock="center">
                    <Link href={report.url} openNewTab>
                      Open report
                    </Link>
                    <Text size="small" color="color.text.subtlest">
                      {builtAtText(report.builtAt, now)}
                    </Text>
                  </Inline>
                ) : null}
              </Stack>
            </Box>
          );
        })}
      </Stack>

      <Stack space="space.100">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Button appearance="subtle" isDisabled={proving} onClick={() => void prove()}>
            {proof ? 'Check against Jira again' : 'Check these numbers against Jira'}
          </Button>
          {proving ? <Spinner size="small" label="Asking Jira" /> : null}
        </Inline>
        {proof ? <ProofResult proof={proof} /> : null}
      </Stack>

      <Stack space="space.100">
        <Heading size="small" as="h3">
          {gapsHeading(gaps.length)}
        </Heading>
        {gaps.length === 0 ? (
          <Text color="color.text.subtle">Every required number has Jira work behind it. Nice.</Text>
        ) : (
          gaps.map((g) => {
            const task = made[g.metricId]?.key ?? g.gapTaskKey;
            const url = made[g.metricId]?.url ?? (g.gapTaskKey ? `/browse/${g.gapTaskKey}` : '');
            return (
              <Box key={g.metricId} xcss={softCard}>
                <Stack space="space.100">
                  <Stack space="space.025">
                    <Text weight="bold">{g.label}</Text>
                    <Text size="small" color="color.text.subtle">
                      {g.reason}
                    </Text>
                    <Text size="small" color="color.text.subtlest">
                      {neededFor(g.funderIds.map(nameOf))}
                    </Text>
                    {g.searchUrl ? (
                      <Link href={g.searchUrl} openNewTab>
                        {OPEN_IN_JIRA}
                      </Link>
                    ) : null}
                  </Stack>
                  {task ? (
                    <Inline space="space.100" alignBlock="center">
                      <Lozenge appearance="inprogress">Task open</Lozenge>
                      <Link href={url} openNewTab>
                        {task}
                      </Link>
                    </Inline>
                  ) : (
                    <Stack space="space.100">
                      {g.ownerAccountId ? null : (
                        <UserPicker
                          label="Who usually logs this?"
                          name={`owner-${g.metricId}`}
                          placeholder="Pick a teammate (optional)"
                          onChange={(u: unknown) => {
                            const id = typeof u === 'string' ? u : ((u as { id?: string } | null)?.id ?? '');
                            setPickedOwner((o) => {
                              const next = { ...o };
                              if (id) next[g.metricId] = id;
                              else delete next[g.metricId];
                              return next;
                            });
                          }}
                        />
                      )}
                      <Inline space="space.100" alignBlock="center" shouldWrap>
                        {g.ownerAccountId ? <User accountId={g.ownerAccountId} /> : null}
                        <Button
                          isDisabled={asking === g.metricId}
                          onClick={() => void askToLog(g.funderIds[0] as string, g.metricId)}
                        >
                          {askLabel(g.ownerName, !!g.ownerAccountId || !!pickedOwner[g.metricId])}
                        </Button>
                        {asking === g.metricId ? <Spinner size="small" label="Creating the task" /> : null}
                      </Inline>
                    </Stack>
                  )}
                  {state.isSample ? (
                    <Inline space="space.100" alignBlock="center" shouldWrap>
                      <Button appearance="subtle" isDisabled={filling} onClick={() => void fillGap()}>
                        Sample only: fill this gap
                      </Button>
                      {filling ? <Spinner size="small" label="Logging the sample assessments" /> : null}
                    </Inline>
                  ) : null}
                </Stack>
              </Box>
            );
          })
        )}
      </Stack>

      <MeasuresSection epicKey={epicKey} call={call} likelyNudge={likelyNeedsNudge(state.readiness)} onChanged={load} />
    </Stack>
  );
};

interface ProofView {
  rows: Array<{
    metricId: string;
    label: string;
    cairnCount: number;
    jiraCount: number;
    agree: boolean;
    value: number | null;
    unit: string | null;
    jql: string;
    url: string | null;
    explain?: string;
  }>;
  summary: { checked: number; agree: number; disagree: number; skipped: Array<{ label: string; why: string }> };
}

const ProofResult = ({ proof }: { proof: ProofView }) => {
  const { summary } = proof;
  const allAgree = summary.checked > 0 && summary.disagree === 0;
  return (
    <Stack space="space.075">
      <SectionMessage appearance={allAgree ? 'success' : summary.checked === 0 ? 'information' : 'warning'}>
        <Text>
          {summary.checked === 0
            ? 'Nothing to check yet: no number here comes from Jira work.'
            : allAgree
              ? `Jira's own search agrees with all ${summary.checked} numbers.`
              : `Jira's own search agrees with ${summary.agree} of ${summary.checked} numbers.`}
        </Text>
      </SectionMessage>
      {proof.rows.map((r) => (
        <Stack key={r.metricId} space="space.025">
          <Text weight="bold">
            {r.label}
            {r.value !== null ? `: ${r.value}${r.unit ? ` ${unitFor(r.value, r.unit)}` : ''}` : ''}
          </Text>
          <Text size="small" color="color.text.subtle">
            {r.agree
              ? `Jira's search returns the same ${r.jiraCount} issue${r.jiraCount === 1 ? '' : 's'} Cairn counted.`
              : `Cairn counted ${r.cairnCount} issue${r.cairnCount === 1 ? '' : 's'}; Jira's search returns ${r.jiraCount}.`}
          </Text>
          <Inline space="space.100" alignBlock="center" shouldWrap>
            <Lozenge appearance={r.agree ? 'success' : 'removed'}>{r.agree ? 'Match' : 'Differs'}</Lozenge>
            {evidenceLink({ jql: r.jql, url: r.url }) ? (
              <Link href={r.url as string} openNewTab>
                {OPEN_IN_JIRA}
              </Link>
            ) : null}
          </Inline>
          {!r.agree && r.explain ? (
            <Text size="small" color="color.text.subtle">
              {r.explain}
            </Text>
          ) : null}
        </Stack>
      ))}
      {summary.skipped.map((k) => (
        <Text key={k.label} size="small" color="color.text.subtle">
          {k.label}: {k.why}
        </Text>
      ))}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
