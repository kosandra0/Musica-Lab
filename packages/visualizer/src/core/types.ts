import type { PreparedScene } from '../state';

/**
 * Common surface of every visualizer renderer (2D Classic and 3D Perspective).
 * Renderers own NO clock: callers pass the time (audio clock for live preview, frame / fps for export).
 */
export interface VisualizerRenderer {
  setScene(scene: PreparedScene): void;
  resize(cssWidth: number, cssHeight: number, dpr?: number): void;
  /** Draw the state at time `t` seconds. With `fps`, t is snapped to its frame time. */
  renderAt(t: number, opts?: { fps?: number }): unknown;
  /** Deterministic frame entry point: evaluates t = frameIndex / fps exactly. */
  renderFrame(frameIndex: number, fps: number): unknown;
  dispose(): void;
}
