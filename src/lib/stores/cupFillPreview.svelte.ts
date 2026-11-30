/**
 * Cup fill simulation results and the pile shown in the 3D view.
 *
 * The cup capacity popup asks for a simulation per counter shape; results are cached by cup and
 * counter dimensions, so reopening the popup is instant. One of those results can be shown as a
 * pile in the tray view. Nothing here is saved to the project.
 */
import { type CupCavity, getStackedTransforms } from '#lib/models/cupCapacity.js';
import type { CounterShape } from '#lib/types/project.js';
import type { CupFillRequest, CupFillResponse } from '#lib/workers/cupFill.worker.js';

export interface CupFillPlacement {
  x: number; // Cup centre X in tray coordinates (mm)
  y: number; // Cup centre Y in tray coordinates (mm)
  z: number; // Cup floor Z in tray coordinates (mm)
}

/** Simulation state for one cup and counter combination. */
export interface CupFillEntry {
  status: 'queued' | 'running' | 'done' | 'error';
  runsDone: number; // Simulation runs finished so far, out of CUP_FILL_RUNS
  count: number; // Count of the median run, which is the pile shown
  countMin: number; // Fewest counters any run fitted
  countMax: number; // Most counters any run fitted
  capped: boolean;
  transforms: Float32Array; // count × 7: x, y, z, qx, qy, qz, qw (see cupFillSimulation.ts)
  error?: string;
}

/** Which simulated pile is shown in the 3D view. */
export interface CupFillTarget {
  trayId: string;
  cupId: string;
  shape: CounterShape; // Snapshot of the counter
  cavity: CupCavity; // Snapshot of the cup
  placement: CupFillPlacement;
  mode: 'loose' | 'stacked'; // Physics pile, or neat columns
}

export type CupFillPreview = CupFillTarget & CupFillEntry;

// Each simulation drops the counters this many times, landing differently each time
export const CUP_FILL_RUNS = 5;
const MAX_CACHED_ENTRIES = 60;

// All results in one record that is replaced on every change, so anything that reads an entry
// re-renders whenever any entry changes (coarse, but there are only a handful of readers)
let results = $state.raw<Record<string, CupFillEntry>>({});
const entries = {
  get(key: string): CupFillEntry | undefined {
    return results[key];
  },
  set(key: string, entry: CupFillEntry): void {
    results = { ...results, [key]: entry };
  },
  evictOldest(limit: number): void {
    const keys = Object.keys(results);
    if (keys.length < limit) return;
    const kept = { ...results };
    let size = keys.length;
    for (const key of keys) {
      if (size < limit) break;
      if (kept[key].status === 'done' || kept[key].status === 'error') {
        delete kept[key];
        size--;
      }
    }
    results = kept;
  }
};
const queue: { key: string; cavity: CupCavity; shape: CounterShape }[] = [];
const workers: Worker[] = [];
let processing = false;
let jobId = 0;
let shown = $state.raw<CupFillTarget | null>(null);

const emptyEntry = (status: CupFillEntry['status']): CupFillEntry => ({
  status,
  runsDone: 0,
  count: 0,
  countMin: 0,
  countMax: 0,
  capped: false,
  transforms: new Float32Array(0)
});

function cupFillKey(cavity: CupCavity, shape: CounterShape): string {
  return [
    cavity.width,
    cavity.depth,
    cavity.height,
    cavity.cornerRadius,
    cavity.scoops,
    shape.baseShape,
    shape.width,
    shape.length,
    shape.thickness
  ].join('|');
}

export function getCupFillEntry(cavity: CupCavity, shape: CounterShape): CupFillEntry | undefined {
  return entries.get(cupFillKey(cavity, shape));
}

/** Simulate this counter in this cup unless that is already done or under way. */
export function requestCupFill(cavity: CupCavity, shape: CounterShape): void {
  const key = cupFillKey(cavity, shape);
  const existing = entries.get(key);
  if (existing && existing.status !== 'error') return;

  // Forget the oldest finished results once the cache is full
  entries.evictOldest(MAX_CACHED_ENTRIES);

  entries.set(key, emptyEntry('queued'));
  queue.push({ key, cavity: { ...cavity }, shape: { ...shape } });
  void processQueue();
}

/** Drop simulations that have not started yet (the popup that wanted them has closed). */
export function cancelQueuedCupFills(): void {
  // The pile being shown still has to finish, so its job stays in the queue
  const shownKey = shown?.mode === 'loose' ? cupFillKey(shown.cavity, shown.shape) : null;
  const cancelled = queue.filter((job) => job.key !== shownKey);
  if (cancelled.length === 0) return;
  queue.splice(0, queue.length, ...queue.filter((job) => job.key === shownKey));
  const kept = { ...results };
  for (const job of cancelled) delete kept[job.key];
  results = kept;
}

async function processQueue(): Promise<void> {
  if (processing) return;
  processing = true;
  try {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const { key, cavity, shape } = job;
      try {
        entries.set(key, await simulate(key, cavity, shape));
      } catch (e) {
        entries.set(key, { ...emptyEntry('error'), error: e instanceof Error ? e.message : String(e) });
      }
    }
  } finally {
    processing = false;
  }
}

async function simulate(key: string, cavity: CupCavity, shape: CounterShape): Promise<CupFillEntry> {
  entries.set(key, emptyEntry('running'));

  // One worker per run where the machine has the cores for it; otherwise they share
  const poolSize = Math.max(1, Math.min(CUP_FILL_RUNS, (navigator.hardwareConcurrency || 2) - 1));
  if (workers.length < poolSize) {
    const WorkerModule = await import('#lib/workers/cupFill.worker?worker');
    while (workers.length < poolSize) workers.push(new WorkerModule.default());
  }

  const id = ++jobId;
  let runsDone = 0;
  const runs = await Promise.all(
    Array.from({ length: CUP_FILL_RUNS }, (_, run) => {
      const worker = workers[run % workers.length];
      const seed = 12345 + run * 7919;
      return new Promise<CupFillResponse>((resolve, reject) => {
        const onMessage = (event: MessageEvent<CupFillResponse>) => {
          if (event.data.id !== id || event.data.seed !== seed) return;
          cleanup();
          entries.set(key, { ...emptyEntry('running'), runsDone: ++runsDone });
          resolve(event.data);
        };
        const onError = (event: ErrorEvent) => {
          cleanup();
          reject(new Error(event.message || 'Cup fill worker failed'));
        };
        const cleanup = () => {
          worker.removeEventListener('message', onMessage);
          worker.removeEventListener('error', onError);
        };
        worker.addEventListener('message', onMessage);
        worker.addEventListener('error', onError);
        const message: CupFillRequest = { id, cavity, shape, seed };
        worker.postMessage(message);
      });
    })
  );

  const failed = runs.find((run) => !run.ok);
  if (failed && !failed.ok) return { ...emptyEntry('error'), error: failed.error };

  const finished = runs.filter((run) => run.ok).sort((a, b) => a.count - b.count);
  const median = finished[Math.floor(finished.length / 2)];
  return {
    status: 'done',
    runsDone: finished.length,
    count: median.count,
    countMin: finished[0].count,
    countMax: finished[finished.length - 1].count,
    capped: finished.some((run) => run.capped),
    transforms: median.transforms
  };
}

/** Show this cup's counters in the 3D view: the simulated pile (run first if needed) or neat stacks. */
export function showCupFillPreview(target: CupFillTarget): void {
  shown = { ...target, shape: { ...target.shape }, cavity: { ...target.cavity } };
  if (shown.mode === 'loose') requestCupFill(shown.cavity, shown.shape);
}

export function clearCupFillPreview(): void {
  shown = null;
}

/** What was last asked to be shown; a new object on every showCupFillPreview call. */
export function getShownCupFillTarget(): CupFillTarget | null {
  return shown;
}

// Stacked arrangement for the shown target, kept so repeated reads hand back the same array
let stackedMemo: { key: string; transforms: Float32Array } | null = null;

/** The counters being shown, with their state, or null. */
export function getCupFillPreview(): CupFillPreview | null {
  if (!shown) return null;
  if (shown.mode === 'stacked') {
    const key = cupFillKey(shown.cavity, shown.shape);
    if (stackedMemo?.key !== key) {
      stackedMemo = { key, transforms: getStackedTransforms(shown.cavity, shown.shape) };
    }
    const count = stackedMemo.transforms.length / 7;
    return {
      ...shown,
      ...emptyEntry('done'),
      count,
      countMin: count,
      countMax: count,
      transforms: stackedMemo.transforms
    };
  }
  return { ...shown, ...(getCupFillEntry(shown.cavity, shown.shape) ?? emptyEntry('queued')) };
}

/** True when the shown pile was simulated for exactly this cup shape (it is stale otherwise). */
export function cupFillPreviewMatches(current: CupFillTarget, cavity: CupCavity, placement: CupFillPlacement): boolean {
  const a = current.cavity;
  const p = current.placement;
  return (
    a.width === cavity.width &&
    a.depth === cavity.depth &&
    a.height === cavity.height &&
    a.cornerRadius === cavity.cornerRadius &&
    a.scoops === cavity.scoops &&
    p.x === placement.x &&
    p.y === placement.y &&
    p.z === placement.z
  );
}
