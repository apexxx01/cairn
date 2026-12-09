/**
 * Forge async-event consumer for the sample loader (manifest: sample-consumer, queue sample-queue,
 * timeoutSeconds 900). It has no user context, so everything runs as the app.
 *
 * The work is resumable, so there is nothing to lose when time runs short or a call fails: the handler asks
 * Forge to call it again in a few seconds and the next run plans only what is still missing.
 */
import { InvocationError, InvocationErrorCode } from '@forge/events';
import { runAsApp } from './adapters/http';
import { getJob, saveJob } from './adapters/store';
import { moveJob } from './core/sampleJob';
import { CONSUMER_BUDGET_MS, runSampleJob, toJobError } from './sampleJob';

/** Forge retries use backoff up to ~15 minutes; stop asking after this many so a stuck job ends as failed. */
export const MAX_RETRIES = 12;
export const RETRY_AFTER_SECONDS = 5;

interface ConsumerEvent {
  body?: { jobId?: unknown };
  retryContext?: { retryCount?: number };
}

export async function handler(event: ConsumerEvent): Promise<InvocationError | void> {
  const jobId = typeof event?.body?.jobId === 'string' ? event.body.jobId : null;
  if (!jobId) {
    console.error('cairn: sample consumer got an event without a jobId');
    return;
  }
  const retryCount = event.retryContext?.retryCount ?? 0;
  try {
    const r = await runAsApp(() => runSampleJob(jobId, { budgetMs: CONSUMER_BUDGET_MS, mode: 'queue', retry: !!event.retryContext }));
    if (r.more) {
      if (retryCount >= MAX_RETRIES) {
        await markFailed(jobId, 'The sample loader kept running out of time.');
        return;
      }
      return new InvocationError({ retryAfter: RETRY_AFTER_SECONDS, retryReason: InvocationErrorCode.FUNCTION_RETRY_REQUEST });
    }
  } catch (e) {
    // runSampleJob records its own failures; reaching here means Jira or KVS blew up around it.
    console.error('cairn: sample consumer error', e);
    if (retryCount >= MAX_RETRIES) {
      await markFailed(jobId, e instanceof Error ? e.message : String(e));
      return;
    }
    return new InvocationError({ retryAfter: RETRY_AFTER_SECONDS * (retryCount + 1), retryReason: InvocationErrorCode.FUNCTION_RETRY_REQUEST });
  }
}

async function markFailed(jobId: string, message: string): Promise<void> {
  try {
    const job = await getJob(jobId);
    if (!job || job.status === 'done') return;
    const err = toJobError(new Error(message));
    await saveJob(moveJob(job, 'failed', new Date().toISOString(), { step: 'Stopped', error: { ...err, hint: 'Press Try again: Cairn picks up where it left off.' } }));
  } catch (e) {
    console.error('cairn: could not mark the sample job failed', e);
  }
}
