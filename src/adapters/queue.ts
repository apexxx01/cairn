/** Forge async events: the queue the sample loader's consumer listens on (manifest: sample-queue). */
import { Queue } from '@forge/events';

export const SAMPLE_QUEUE_KEY = 'sample-queue';

const queue = new Queue({ key: SAMPLE_QUEUE_KEY });

/** Hands a job to the consumer. Returns the Forge event job id (not Cairn's job id). */
export async function enqueueSampleJob(jobId: string, delayInSeconds?: number): Promise<string> {
  const r = await queue.push({ body: { jobId }, ...(delayInSeconds ? { delayInSeconds } : {}) });
  return r.jobId;
}
