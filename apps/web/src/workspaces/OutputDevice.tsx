import { useState } from 'react';
import { BASIC_VOICE_ID } from '@musica-lab/instruments';
import { Button } from '../ui/kit';
import { isDesktop } from '../state/settings';
import { useStudio } from '../state/studio';

type PickerDevices = MediaDevices & { selectAudioOutput?: () => Promise<MediaDeviceInfo> };
type SinkContext = AudioContext & { setSinkId?: (id: string) => Promise<void> };

/**
 * Where the sound goes. No microphone permission is ever requested.
 *  - A browser with the standard speaker picker (`selectAudioOutput` plus `AudioContext.setSinkId`) can switch directly.
 *  - Otherwise (including the Windows app: its web view hides speaker names unless a microphone permission is granted) the choice
 *    is made in Windows, which can route this app alone to any output; the desktop app opens that settings page.
 * (Speakers are audio outputs; MIDI output ports are something else and are not listed here.)
 */
export function OutputDevice() {
  const s = useStudio();
  const [name, setName] = useState('');
  const [problem, setProblem] = useState('');
  const devices = typeof navigator !== 'undefined' ? (navigator.mediaDevices as PickerDevices | undefined) : undefined;
  const canPick = !isDesktop() && !!devices?.selectAudioOutput && typeof AudioContext !== 'undefined' && 'setSinkId' in AudioContext.prototype;
  const apply = async (id: string, label: string) => {
    const ctx = s.synth.context() as SinkContext;
    try { await ctx.setSinkId!(id); setName(label); setProblem(''); }
    catch (e) { setName(''); setProblem(`That output could not be used (${e instanceof Error ? e.message : String(e)}). Sound stays on the system default.`); try { await ctx.setSinkId!(''); } catch { /* already default */ } }
  };
  const choose = async () => { try { const d = await devices!.selectAudioOutput!(); await apply(d.deviceId, d.label || 'Chosen output'); } catch { /* picker closed */ } };
  const openWindows = async () => {
    const invoke = (window as unknown as { __TAURI_INTERNALS__?: { invoke: (c: string) => Promise<unknown> } }).__TAURI_INTERNALS__?.invoke;
    try { if (!invoke) throw new Error('only available in Musica-Lab Desktop'); await invoke('open_sound_settings'); setProblem(''); }
    catch (e) { setProblem(`Windows sound settings could not be opened (${e instanceof Error ? e.message : String(e)}). Open Settings > System > Sound yourself.`); }
  };
  return (
    <div className="stack" style={{ gap: 8 }} role="group" aria-label="Output device">
      <div>Output device: <b>{name || 'System default'}</b></div>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        {canPick && <Button onClick={() => void choose()}>Choose speakers…</Button>}
        {canPick && name && <Button variant="ghost" onClick={() => void apply('', '')}>Use system default</Button>}
        {isDesktop() && <Button onClick={() => void openWindows()}>Choose in Windows (volume mixer)</Button>}
        <Button icon="volume" disabled={s.previewing !== null} onClick={() => void s.previewInstrument(BASIC_VOICE_ID)}>Play test chord</Button>
      </div>
      {problem && <div className="chip warn" role="alert">{problem}</div>}
      <p className="dim" style={{ fontSize: '0.82em' }}>
        {isDesktop() ? 'In the Windows volume mixer, pick an output device for “Musica-Lab” (or its “Microsoft Edge WebView2” entry) while sound is playing. Choosing devices inside the app is not possible here without a microphone permission, which Musica-Lab does not ask for. If the device is unplugged, Windows moves the sound back to its default.'
          : canPick ? 'The choice applies to this visit. If the device is unplugged, the browser returns to the system default.' : 'This browser has no speaker picker that works without a microphone permission, so sound goes to the system default. Change it in your system sound settings.'}
      </p>
    </div>
  );
}
