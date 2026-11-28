import { studio } from '../../state/studio';

/** Enters or leaves fullscreen for an element. Browsers may refuse (no permission, embedded view): say so instead of failing silently. */
export function toggleFullscreen(el: HTMLElement | null): void {
  if (!el) return;
  if (document.fullscreenElement) { void document.exitFullscreen().catch(() => { /* already left */ }); return; }
  if (!el.requestFullscreen) { studio.toast('info', 'Fullscreen is not supported in this window.'); return; }
  el.requestFullscreen().catch(() => studio.toast('warn', 'The browser did not allow fullscreen here. Try again, or use the browser or window fullscreen key (F11).'));
}
