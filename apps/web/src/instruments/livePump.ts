/** Frames rendered per message to the live audio worklet (one audio quantum). */
export const LIVE_BLOCK = 128;

/**
 * Producer side of live monitoring. The audio worklet asks for sound ("I want frames up to number N") as it plays, and only that is
 * rendered. The queue in front of the speakers can therefore never grow beyond the worklet's small target, however long the producer
 * was busy: a stall is a short silence, never a lasting delay.
 */
export function pumpLive(render: (l: Float32Array, r: Float32Array) => void, send: (l: Float32Array, r: Float32Array) => void): (want: number) => void {
  let produced = 0;
  return want => {
    while (produced < want) {
      const l = new Float32Array(LIVE_BLOCK), r = new Float32Array(LIVE_BLOCK);
      render(l, r); send(l, r); produced += LIVE_BLOCK;
    }
  };
}
