// Section 3.2 Long-running jobs: lifecycle, ports, keepalive, cancel, interrupted-job recovery.
import { STORAGE_KEYS } from '../shared/constants.js';
import { redact } from '../shared/redact.js';
import { getLocal, setLocal, getApiKey } from './store.js';
import { generationDone } from './onboarding.js';

const KEY = STORAGE_KEYS.job;
/** In-memory handles for the job running in this worker instance (lost if the worker restarts). */
const live = new Map();
/** @type {Record<string, (params:any, ctx:{signal:AbortSignal, progress:(s:string, data?:object)=>void, jobId:string}) => Promise<any>>} */
const runners = {};

export function registerRunner(kind, fn) {
  runners[kind] = fn;
}

/** Section 3.2: a worker restart mid-job marks the job failed with "Interrupted, run again". */
export async function recoverInterruptedJobs() {
  const job = await getLocal(KEY);
  if (job && (job.status === 'queued' || job.status === 'running') && !live.has(job.id)) {
    await setLocal(KEY, { ...job, status: 'failed', error: 'Interrupted, run again.', finishedAt: Date.now() });
  }
}

let writeTimer = null;
let pending = null;
/** Throttled progress writes (at most every 400 ms). */
function writeJob(job, immediate) {
  pending = job;
  if (immediate) {
    if (writeTimer) { clearTimeout(writeTimer); writeTimer = null; }
    const j = pending; pending = null;
    return setLocal(KEY, j);
  }
  if (!writeTimer) {
    writeTimer = setTimeout(() => {
      writeTimer = null;
      if (pending) { const j = pending; pending = null; setLocal(KEY, j); }
    }, 400);
  }
  return Promise.resolve();
}

/**
 * Start a job. One job runs at a time.
 * @param {string} kind
 * @param {any} params
 * @param {chrome.runtime.Port} [port]
 */
export async function startJob(kind, params, port) {
  const current = await getLocal(KEY);
  if (current && (current.status === 'running' || current.status === 'queued') && live.has(current.id)) {
    return { ok: false, error: 'Another job is running. Wait for it to finish or cancel it.' };
  }
  const runner = runners[kind];
  if (!runner) return { ok: false, error: `Unknown job type "${kind}".` };
  const id = `${kind}-${Date.now()}`;
  const controller = new AbortController();
  live.set(id, { controller, port });
  // `mode` tells the panel which variant ran (GEN-10 'uncovered').
  let job = { id, kind, mode: (params && params.mode) || '', status: 'running', progress: 'Starting...', startedAt: Date.now(), finishedAt: null, error: '' };
  await writeJob(job, true);

  // MV3 keepalive: an extension API call every 20 s resets the worker idle timer while the job runs.
  const keepalive = setInterval(() => { chrome.runtime.getPlatformInfo().catch(() => {}); }, 20000);
  if (port) {
    port.onMessage.addListener((m) => { if (m && m.type === 'cancel') controller.abort(); });
  }

  // GEN-12 progress text plus numbers (characters, cases, batch n of m) for the panel and the tests.
  const progress = (text, data) => {
    job = { ...job, progress: text, progressData: data || null };
    writeJob(job, false);
    if (port) { try { port.postMessage({ type: 'progress', jobId: id, text, data: data || null }); } catch { /* panel closed */ } }
  };

  (async () => {
    try {
      const result = await runner(params, { signal: controller.signal, progress, jobId: id });
      job = { ...job, status: 'done', progress: result && result.summaryText ? result.summaryText : 'Done.', progressData: null, finishedAt: Date.now() };
      // UX-02 / owner decision 60: the durable "generated test cases" milestone, with any provider.
      if (kind === 'generate') await generationDone().catch(() => {});
    } catch (e) {
      const err = /** @type {any} */ (e);
      const key = await getApiKey().catch(() => '');
      if (controller.signal.aborted || (err && err.code === 'cancelled')) {
        job = { ...job, status: 'cancelled', progress: 'Cancelled.', finishedAt: Date.now() };
      } else {
        job = { ...job, status: 'failed', error: redact(err && err.message ? err.message : String(err), [key]), finishedAt: Date.now() };
      }
    } finally {
      clearInterval(keepalive);
      live.delete(id);
      await writeJob(job, true);
      if (port) { try { port.postMessage({ type: 'finished', jobId: id, status: job.status }); } catch { /* panel closed */ } }
    }
  })();

  return { ok: true, jobId: id };
}

/** Cancel the running job (Cancel button in the header). */
export async function cancelJob() {
  for (const { controller } of live.values()) controller.abort();
  const job = await getLocal(KEY);
  if (job && (job.status === 'running' || job.status === 'queued') && !live.size) {
    await setLocal(KEY, { ...job, status: 'cancelled', progress: 'Cancelled.', finishedAt: Date.now() });
  }
  return { ok: true };
}
