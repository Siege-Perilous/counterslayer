/**
 * Web Worker for the cup fill physics preview, so settling a few hundred counters
 * does not freeze the UI.
 */
import type { CupCavity } from '#lib/models/cupCapacity.js';
import type { CounterShape } from '#lib/types/project.js';
import { simulateCupFill } from '#lib/utils/cupFillSimulation.js';

export interface CupFillRequest {
  id: number;
  cavity: CupCavity;
  shape: CounterShape;
  seed: number;
}

export type CupFillResponse =
  | { id: number; seed: number; ok: true; count: number; capped: boolean; transforms: Float32Array }
  | { id: number; seed: number; ok: false; error: string };

self.onmessage = async (event: MessageEvent<CupFillRequest>) => {
  const { id, cavity, shape, seed } = event.data;
  try {
    const result = await simulateCupFill(cavity, shape, seed);
    const response: CupFillResponse = { id, seed, ok: true, ...result };
    self.postMessage(response, { transfer: [result.transforms.buffer] });
  } catch (e) {
    const response: CupFillResponse = { id, seed, ok: false, error: e instanceof Error ? e.message : String(e) };
    self.postMessage(response);
  }
};
