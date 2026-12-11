/**
 * The sample program loader, as UI: used by the Cairn home page and by the Grant card panel.
 *
 * It asks the backend to start the job (loadSample), then polls getJob every 1.5 s. Progress is read from
 * KVS, so closing and reopening the page picks the same job straight back up. When Cairn's background
 * account is refused, "Continue here" lets the browser drive the same job as the user (resumeJob).
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Box, Button, Heading, Inline, Label, LinkButton, ProgressBar, SectionMessage, Select, Spinner, Stack, Text, Link } from '@forge/react';
import { invoke } from '@forge/bridge';
import {
  JOB_POLL_FAILURES,
  JOB_POLL_MS,
  canContinueHere,
  errorHint,
  jobErrorFor,
  jobIsActive,
  jobLeaveNote,
  jobNeedsDriving,
  jobProgressText,
  jobProgressValue,
  jobStepText,
  sampleDoneText,
  toApiError,
} from './copy';
import type { ApiError, ApiResult, JobInfo, SpaceOption } from './copy';
import { accentCard } from './styles';
import { SAMPLE_PROGRAMME } from '../core/sample';

/** Work items in the sample epic (the epic itself is one more). Read from the sample so the copy cannot drift. */
const SAMPLE_ITEMS = SAMPLE_PROGRAMME.tasks.length;

async function call<T = Record<string, never>>(fn: string, payload: Record<string, unknown>): Promise<ApiResult<T>> {
  try {
    const res = (await invoke(fn, payload)) as ApiResult<T> | undefined;
    if (res && typeof res === 'object' && 'ok' in res) return res;
    return { ok: false, error: toApiError(undefined) };
  } catch (e) {
    return { ok: false, error: toApiError(e) };
  }
}

type Opt = { label: string; value: string };

export interface SampleLoaderProps {
  /** A job that already exists on this site (from getHome), so a reload shows its progress. */
  initialJob?: JobInfo | null;
  /** Where the sample goes if Cairn can't make its own project (the panel passes the epic's project). */
  fallbackProjectKey?: string;
  /** Projects a non-admin can choose from; the page asks which one before starting. */
  projects?: Array<{ key: string; name: string }>;
  /** False for non-admins: the dedicated project can't be made, so a project must be chosen. */
  canCreateProject?: boolean;
  spaces?: SpaceOption[];
  lastSpaceId?: string | null;
  /** Called once when the job reaches done, so the page can refresh its list. */
  onDone?: (job: JobInfo) => void;
  /** Shown on the start button. */
  startLabel?: string;
  appearance?: 'primary' | 'subtle';
  /** The panel already has its own explanation; the home page shows more. */
  showBlurb?: boolean;
}

function ErrorBanner({ error, onRetry, children }: { error: ApiError; onRetry?: () => void; children?: React.ReactNode }) {
  return (
    <SectionMessage appearance="error" title={error.message}>
      <Stack space="space.100">
        <Text>{errorHint(error)}</Text>
        <Inline space="space.100" shouldWrap>
          {onRetry ? (
            <Button onClick={onRetry} iconBefore="retry">
              Try again
            </Button>
          ) : null}
          {children}
        </Inline>
      </Stack>
    </SectionMessage>
  );
}

export function SampleLoader(props: SampleLoaderProps) {
  const [job, setJob] = useState<JobInfo | null>(props.initialJob ?? null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [project, setProject] = useState<string>('');
  const [building, setBuilding] = useState(false);
  const [built, setBuilt] = useState<{ url: string } | null>(null);
  const [buildError, setBuildError] = useState<ApiError | null>(null);
  const [spaceId, setSpaceId] = useState<string>('');
  const misses = useRef(0);
  const announced = useRef<string | null>(null);

  const spaces = props.spaces ?? [];
  useEffect(() => {
    if (spaces.length === 0 || spaces.some((s) => s.id === spaceId)) return;
    const remembered = props.lastSpaceId && spaces.some((s) => s.id === props.lastSpaceId) ? props.lastSpaceId : null;
    setSpaceId(remembered ?? (spaces[0] as SpaceOption).id);
  }, [spaces.length, props.lastSpaceId]);

  // The page may mount before getHome's job arrives.
  useEffect(() => {
    if (props.initialJob && !job) setJob(props.initialJob);
  }, [props.initialJob]);

  // ---- poll while the job is working ----
  useEffect(() => {
    if (!job || !jobIsActive(job)) return;
    let cancelled = false;
    const drive = jobNeedsDriving(job);
    const timer = setTimeout(
      async () => {
        const res = await call<{ job: JobInfo }>(drive ? 'resumeJob' : 'getJob', { jobId: job.id });
        if (cancelled) return;
        if (res.ok) {
          misses.current = 0;
          setError(null);
          setJob(res.job);
        } else {
          misses.current += 1;
          if (misses.current >= JOB_POLL_FAILURES) {
            setError(res.error);
            misses.current = 0;
            setJob({ ...job, status: 'failed', error: { code: res.error.code, message: res.error.message, hint: res.error.hint } });
          } else {
            setJob({ ...job }); // try again
          }
        }
      },
      drive ? 100 : JOB_POLL_MS,
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [job]);

  // ---- tell the page once when it's done ----
  useEffect(() => {
    if (job && job.status === 'done' && announced.current !== job.id) {
      announced.current = job.id;
      props.onDone?.(job);
    }
  }, [job?.status, job?.id]);

  const needsChoice = props.canCreateProject === false && (props.projects?.length ?? 0) > 0;
  const chosen = project || props.fallbackProjectKey || '';

  const start = useCallback(async () => {
    setStarting(true);
    setError(null);
    setBuilt(null);
    misses.current = 0;
    const res = await call<{ job: JobInfo }>('loadSample', chosen ? { projectKey: chosen } : {});
    setStarting(false);
    if (!res.ok) return setError(res.error);
    setJob(res.job);
  }, [chosen]);

  // Hand the same job to the browser: the poll loop below then runs it, one short slice at a time, as the user.
  const continueHere = () => {
    if (!job) return;
    setError(null);
    misses.current = 0;
    setJob({ ...job, status: 'running', mode: 'inline', error: undefined });
  };

  const buildFirst = async () => {
    if (!job?.epicKey) return;
    setBuilding(true);
    setBuildError(null);
    const res = await call<{ pageUrl: string }>('buildReport', { epicKey: job.epicKey, funderId: 'community_foundation', spaceId });
    setBuilding(false);
    if (!res.ok) return setBuildError(res.error);
    setBuilt({ url: res.pageUrl });
  };

  // ---- done ----
  if (job && job.status === 'done') {
    const spaceOpts: Opt[] = spaces.map((s) => ({ label: `${s.name} (${s.key})`, value: s.id }));
    return (
      <Stack space="space.150">
        <Box xcss={accentCard}>
          <Stack space="space.150">
            <Heading size="small" as="h3">
              Your sample program is ready
            </Heading>
            <Text>{sampleDoneText(job)}</Text>
            <Inline space="space.100" alignBlock="center" shouldWrap>
              {job.epicKey ? (
                <LinkButton href={`/browse/${job.epicKey}`}>Open the program epic</LinkButton>
              ) : null}
              <Button appearance="primary" isDisabled={building || !spaceId || !!built} onClick={() => void buildFirst()}>
                {building ? 'Building…' : built ? 'Report built' : 'Build the first report'}
              </Button>
              {building ? <Spinner size="small" label="Building the report" /> : null}
            </Inline>
            {spaceOpts.length > 1 && !built ? (
              <Stack space="space.050">
                <Label labelFor="cairn-sample-space">Put the report in</Label>
                <Select
                  inputId="cairn-sample-space"
                  options={spaceOpts}
                  value={spaceOpts.find((o) => o.value === spaceId)}
                  onChange={(o: Opt | null) => o && setSpaceId(o.value)}
                />
              </Stack>
            ) : null}
            {spaces.length === 0 ? (
              <Text size="small" color="color.text.subtle">
                Cairn can't see a Confluence space yet, so it can't build a report. Open the epic once a space is available to you.
              </Text>
            ) : null}
            {built ? (
              <Text>
                The Community Foundation report is ready.{' '}
                <Link href={built.url} openNewTab>
                  Open it
                </Link>
              </Text>
            ) : null}
          </Stack>
        </Box>
        {buildError ? <ErrorBanner error={buildError} onRetry={() => void buildFirst()} /> : null}
        {job.warnings.length > 0 ? (
          <SectionMessage appearance="warning" title="Worth knowing">
            <Stack space="space.075">
              {job.warnings.map((w) => (
                <Text key={w}>{w}</Text>
              ))}
            </Stack>
          </SectionMessage>
        ) : null}
      </Stack>
    );
  }

  // ---- failed ----
  if (job && job.status === 'failed') {
    return (
      <Stack space="space.150">
        <ErrorBanner error={error ?? jobErrorFor(job)} onRetry={() => void start()}>
          {canContinueHere(job) ? (
            <Button appearance="primary" onClick={continueHere}>
              Continue here
            </Button>
          ) : null}
        </ErrorBanner>
        {job.created > 0 ? (
          <Text size="small" color="color.text.subtlest">
            {`${job.created} of ${job.total} work items are already in ${job.projectKey}. Nothing is repeated when you try again.`}
          </Text>
        ) : null}
      </Stack>
    );
  }

  // ---- working ----
  if (job && jobIsActive(job)) {
    return (
      <Stack space="space.100">
        <ProgressBar value={jobProgressValue(job)} ariaLabel="Sample program progress" />
        <Inline space="space.100" alignBlock="center">
          <Spinner size="small" label="Loading the sample" />
          <Text weight="bold">{jobProgressText(job)}</Text>
        </Inline>
        <Text size="small" color="color.text.subtle">
          {jobStepText(job)}
        </Text>
        <Text size="small" color="color.text.subtlest">
          {jobLeaveNote(job)}
        </Text>
      </Stack>
    );
  }

  // ---- starting (before the first job record exists) ----
  if (starting) {
    return (
      <Inline space="space.100" alignBlock="center">
        <Spinner size="medium" label="Setting up" />
        <Stack space="space.025">
          <Text weight="bold">Setting up the sample project…</Text>
          <Text size="small" color="color.text.subtle">
            Cairn is making a project for it and getting Jira ready. This takes a few seconds.
          </Text>
        </Stack>
      </Inline>
    );
  }

  // ---- ready to start ----
  const projectOpts: Opt[] = (props.projects ?? []).map((p) => ({ label: `${p.name} (${p.key})`, value: p.key }));
  return (
    <Stack space="space.150">
      {props.showBlurb !== false ? (
        <Text color="color.text.subtle">
          {needsChoice
            ? `Cairn makes its own sample project when a Jira admin loads this. You can use a project you work in instead: it adds one clearly labeled sample epic with about ${SAMPLE_ITEMS} work items.`
            : `Cairn creates a project called "Reading Buddies (Cairn sample)" with a made-up reading program in it: about ${SAMPLE_ITEMS + 1} work items, three funders set up, and one gap left for you to fill. It takes about a minute, and running it twice never makes duplicates.`}
        </Text>
      ) : null}
      {needsChoice ? (
        <Stack space="space.050">
          <Label labelFor="cairn-sample-project">Where should the sample go?</Label>
          <Select
            inputId="cairn-sample-project"
            options={projectOpts}
            value={projectOpts.find((o) => o.value === project)}
            placeholder="Choose a project"
            onChange={(o: Opt | null) => setProject(o?.value ?? '')}
          />
        </Stack>
      ) : null}
      {error ? <ErrorBanner error={error} /> : null}
      <Inline space="space.100" alignBlock="center">
        <Button appearance={props.appearance ?? 'primary'} isDisabled={needsChoice && !chosen} onClick={() => void start()}>
          {props.startLabel ?? 'Load the sample program'}
        </Button>
      </Inline>
    </Stack>
  );
}
