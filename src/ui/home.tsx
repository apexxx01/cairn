/**
 * Cairn home: the Apps menu page (jira:globalPage, UI Kit).
 * What Cairn does, the sample program loader with live progress, and the programs set up on this site.
 * States: loading, error (with retry), empty (no programs yet), populated.
 */
import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Badge,
  Box,
  Button,
  Heading,
  Inline,
  Link,
  LinkButton,
  Lozenge,
  ProgressBar,
  SectionMessage,
  Spinner,
  Stack,
  Strong,
  Text,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { FIRST_RUN_STEPS, HOME_INTRO, errorHint, formatReadiness, grantSummary, progressValue, readyLozenge, toApiError } from './copy';
import type { ApiError, ApiResult, HomeGrantInfo, HomeState } from './copy';
import { SampleLoader } from './sample-loader';
import { card } from './styles';

async function call<T = Record<string, never>>(fn: string, payload: Record<string, unknown> = {}): Promise<ApiResult<T>> {
  try {
    const res = (await invoke(fn, payload)) as ApiResult<T> | undefined;
    if (res && typeof res === 'object' && 'ok' in res) return res;
    return { ok: false, error: toApiError(undefined) };
  } catch (e) {
    return { ok: false, error: toApiError(e) };
  }
}

function GrantCard({ grant }: { grant: HomeGrantInfo }) {
  return (
    <Box xcss={card}>
      <Stack space="space.150">
        <Inline spread="space-between" alignBlock="center" shouldWrap>
          <Stack space="space.025">
            <Inline space="space.100" alignBlock="center">
              <Heading size="small" as="h3">
                {grant.programmeName}
              </Heading>
              {grant.sample ? <Lozenge appearance="discovery">Sample program</Lozenge> : null}
            </Inline>
            <Text size="small" color="color.text.subtlest">
              {grantSummary(grant)}
            </Text>
          </Stack>
          <LinkButton appearance="subtle" href={`/browse/${grant.epicKey}`}>
            {`Open ${grant.epicKey}`}
          </LinkButton>
        </Inline>
        {(grant.funders ?? []).map((f) => {
          const lz = readyLozenge(f.requiredOk, f.requiredTotal);
          return (
            <Stack key={f.id} space="space.050">
              <Inline spread="space-between" alignBlock="center" shouldWrap>
                <Inline space="space.100" alignBlock="center">
                  <Text weight="bold">{f.shortName}</Text>
                  <Lozenge appearance={lz.appearance} isBold={lz.label === 'Ready'}>
                    {lz.label}
                  </Lozenge>
                </Inline>
                <Inline space="space.100" alignBlock="center">
                  <Badge appearance={lz.label === 'Ready' ? 'added' : 'primary'}>{formatReadiness(f.requiredOk, f.requiredTotal)}</Badge>
                  {f.reportUrl ? (
                    <Link href={f.reportUrl} openNewTab>
                      Open report
                    </Link>
                  ) : null}
                </Inline>
              </Inline>
              <ProgressBar
                value={progressValue(f.requiredOk, f.requiredTotal)}
                appearance={lz.label === 'Ready' ? 'success' : 'default'}
                ariaLabel={`${f.shortName} readiness`}
              />
            </Stack>
          );
        })}
      </Stack>
    </Box>
  );
}

type Phase = { kind: 'loading' } | { kind: 'error'; error: ApiError } | { kind: 'ready'; home: HomeState };

const App = () => {
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async (quiet = false) => {
    if (quiet) setRefreshing(true);
    const res = await call<Omit<HomeState, 'warnings'> & { warnings?: string[] }>('getHome');
    setRefreshing(false);
    if (res.ok) {
      const { ok: _ok, ...rest } = res;
      setPhase({
        kind: 'ready',
        home: { ...rest, grants: rest.grants ?? [], spaces: rest.spaces ?? [], projects: rest.projects ?? [], warnings: rest.warnings ?? [] } as HomeState,
      });
    } else {
      setPhase({ kind: 'error', error: res.error });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const header = (
    <Stack space="space.100">
      <Heading size="large" as="h1">
        Cairn
      </Heading>
      <Stack space="space.050">
        {HOME_INTRO.map((line) => (
          <Text key={line} color="color.text.subtle">
            {line}
          </Text>
        ))}
      </Stack>
    </Stack>
  );

  if (phase.kind === 'loading') {
    return (
      <Stack space="space.300">
        {header}
        <Inline space="space.100" alignBlock="center">
          <Spinner size="medium" label="Loading" />
          <Text color="color.text.subtle">Looking at your site…</Text>
        </Inline>
      </Stack>
    );
  }

  if (phase.kind === 'error') {
    return (
      <Stack space="space.300">
        {header}
        <SectionMessage appearance="error" title={phase.error.message}>
          <Stack space="space.100">
            <Text>{errorHint(phase.error)}</Text>
            <Inline>
              <Button
                iconBefore="retry"
                onClick={() => {
                  setPhase({ kind: 'loading' });
                  void load();
                }}
              >
                Try again
              </Button>
            </Inline>
          </Stack>
        </SectionMessage>
      </Stack>
    );
  }

  const { home } = phase;
  return (
    <Stack space="space.300">
      {header}

      {home.warnings.map((w) => (
        <SectionMessage key={w} appearance="warning">
          <Text>{w}</Text>
        </SectionMessage>
      ))}

      <Box xcss={card}>
        <Stack space="space.150">
          <Heading size="small" as="h2">
            Try it with a sample program
          </Heading>
          <SampleLoader
            initialJob={home.sampleJob}
            canCreateProject={home.canCreateProject}
            projects={home.projects}
            spaces={home.spaces}
            lastSpaceId={home.lastSpaceId}
            onDone={() => void load(true)}
          />
        </Stack>
      </Box>

      <Stack space="space.150">
        <Inline spread="space-between" alignBlock="center">
          <Heading size="small" as="h2">
            Programs on this site
          </Heading>
          <Inline space="space.100" alignBlock="center">
            {refreshing ? <Spinner size="small" label="Refreshing" /> : null}
            <Button appearance="subtle" iconBefore="refresh" isDisabled={refreshing} onClick={() => void load(true)}>
              Refresh
            </Button>
          </Inline>
        </Inline>
        {home.grants.length === 0 ? (
          <Stack space="space.150">
            <Heading size="small" as="h3">
              How it works
            </Heading>
            <Stack space="space.100">
              {FIRST_RUN_STEPS.map((step, i) => (
                <Text key={step.title}>
                  <Strong>{`Step ${i + 1}: ${step.title}.`}</Strong> {step.body}
                </Text>
              ))}
            </Stack>
            <Text color="color.text.subtle">No programs yet. Open an epic, or load the sample program above to see these steps on made-up data.</Text>
          </Stack>
        ) : (
          <Stack space="space.150">
            {home.grants.map((g) => (
              <GrantCard key={g.epicKey} grant={g} />
            ))}
          </Stack>
        )}
      </Stack>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
