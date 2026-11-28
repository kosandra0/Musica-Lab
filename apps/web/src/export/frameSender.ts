/**
 * Sends rendered RGBA frames to the native side, in order, with one transfer in flight while the next frame is drawn.
 * Transport: a loopback WebSocket to the desktop app (about 2.5x faster than Tauri IPC on this class of PC, and unlike many
 * large fetch bodies it does not make WebView2 retain every frame). If it cannot be opened before any frame has been
 * delivered, the sender falls back to the IPC command for the whole job.
 */
export type Invoke = (cmd: string, args?: unknown) => Promise<unknown>;
export interface BeginResult { path: string; port: number; token: string }
export type Transport = 'http' | 'ipc';

interface Waiter { resolve: () => void; reject: (e: Error) => void }

export class FrameSender {
  /** 'http' is kept as the public name for the local-receiver route (the type is shared with the UI). */
  transport: Transport;
  private inflight: Promise<void> | null = null;
  private delivered = 0;
  private ws: WebSocket | null = null;
  private opening: Promise<void> | null = null;
  private waiters: Waiter[] = [];
  private failure: Error | null = null;

  constructor(private readonly invoke: Invoke, private readonly begin: BeginResult) {
    // Diagnostic override: localStorage 'musica-lab.exportTransport' = 'ipc' forces the slower IPC route (for troubleshooting).
    let forced = '';
    try { forced = localStorage.getItem('musica-lab.exportTransport') ?? ''; } catch { /* storage unavailable */ }
    this.transport = forced !== 'ipc' && begin.port > 0 && begin.token ? 'http' : 'ipc';
  }

  private open(): Promise<void> {
    if (this.opening) return this.opening;
    this.opening = new Promise<void>((resolve, reject) => {
      let ws: WebSocket;
      try { ws = new WebSocket(`ws://127.0.0.1:${this.begin.port}/frames/${this.begin.token}`); } catch (e) { reject(e as Error); return; }
      ws.binaryType = 'arraybuffer';
      let opened = false;
      ws.onopen = () => { opened = true; resolve(); };
      ws.onmessage = (ev) => {
        const msg = String(ev.data);
        if (msg.startsWith('ok')) { this.waiters.shift()?.resolve(); return; }
        this.fail(new Error(`The export engine refused a frame: ${msg.replace(/^err\s*/, '')}`));
      };
      ws.onerror = () => { if (!opened) reject(new TypeError('The local frame receiver could not be reached')); };
      ws.onclose = () => { if (this.waiters.length > 0) this.fail(new Error('The connection to the export engine closed unexpectedly')); };
      this.ws = ws;
    });
    return this.opening;
  }

  private fail(e: Error): void {
    this.failure ??= e;
    for (const w of this.waiters.splice(0)) w.reject(e);
  }

  private async post(buf: Uint8Array): Promise<void> {
    if (this.transport === 'http') {
      try {
        await this.open();
        if (this.failure) throw this.failure;
        const ack = new Promise<void>((resolve, reject) => this.waiters.push({ resolve, reject }));
        this.ws!.send(buf as Uint8Array<ArrayBuffer>);
        await ack;
        this.delivered++;
        return;
      } catch (e) {
        // A network-level failure before anything was delivered means the route is unusable here: use IPC instead.
        if (e instanceof TypeError && this.delivered === 0) { this.transport = 'ipc'; this.close(); }
        else throw e;
      }
    }
    await this.invoke('render_frame', buf);
    this.delivered++;
  }

  /** Waits for the previous frame (so frames stay in order and errors surface), then starts sending this one without waiting for it. */
  async send(buf: Uint8Array): Promise<void> {
    const prev = this.inflight;
    this.inflight = null;
    if (prev) await prev;
    this.inflight = this.post(buf);
    // An unobserved rejection would be reported as unhandled; the next send()/flush() awaits it and rethrows.
    this.inflight.catch(() => undefined);
  }

  /** Waits for the last transfer. Call before finishing or cancelling the native job. */
  async flush(): Promise<void> {
    const prev = this.inflight;
    this.inflight = null;
    if (prev) await prev;
  }

  /** Like flush, but never throws (used while cancelling or after a failure). Also closes the connection. */
  async settle(): Promise<void> {
    try { await this.flush(); } catch { /* the job is being abandoned */ }
    this.close();
  }

  close(): void {
    const ws = this.ws;
    this.ws = null; this.opening = null;
    if (ws) { ws.onclose = null; ws.onmessage = null; try { ws.close(); } catch { /* already closed */ } }
  }
}
