/**
 * Native project file (.mlab): one UTF-8 JSON document, the same in the browser and the desktop edition.
 * Contains everything needed to continue work: MIDI data (notes + controllers), tempo map, time signatures, per-channel track
 * state (mute, instrument reference), editing state (grid, split point, position), visualisation settings, and recording takes.
 * Nothing is stored that is not needed; there is no personal data. Unknown extra top-level fields are preserved on round trip.
 * Versioning: `version` is an integer. Older versions are migrated on load; a NEWER version than this app understands is refused
 * with a clear message (never silently dropped).
 */
import type { MidiEvent, NoteEvent } from './midi';

export const PROJECT_FORMAT = 'musica-lab-project';
export const PROJECT_VERSION = 1;
export const PROJECT_MAX_BYTES = 64 * 1024 * 1024;

export class ProjectParseError extends Error {
  constructor(message: string) { super(message); this.name = 'ProjectParseError'; }
}

export interface ProjectTrack { channel: number; muted: boolean; instrument: { id: string } }
export interface ProjectTake { id: string; name: string; createdAt: string; notes: NoteEvent[]; controllers: MidiEvent[]; durationTicks: number; /** tempo the take was recorded at */ uspq?: number }
export interface ProjectFile {
  format: typeof PROJECT_FORMAT;
  version: number;
  app: { name: string; edition: 'web' | 'desktop'; version: string };
  savedAt: string;
  title: string;
  timing: { ppq: number; tempos: { tick: number; uspq: number }[]; timeSigs: { tick: number; num: number; den: number }[] };
  notes: NoteEvent[];
  controllers: MidiEvent[];
  tracks: ProjectTrack[];
  /** `defaultInstrument`: the instrument for channels without their own choice (a catalog id such as "sf-0-0-0", or "basic-voice"). Files from before the instrument library lack it and read as "basic-voice", so they sound as they did. */
  editing: { gridDivisor: number; splitPitch: number; positionSec: number; metronome: MetronomeSettings; defaultInstrument: string };
  visualization: { mode: '2d' | '3d'; viz: Record<string, unknown>; viz2d: Record<string, unknown>; customThemes2d: unknown[] };
  takes: ProjectTake[];
  /** Unknown top-level fields from a file written by a newer minor revision, kept so they are not lost on re-save. */
  extra: Record<string, unknown>;
}
export interface MetronomeSettings { enabled: boolean; volume: number; accentFirstBeat: boolean; countInBars: number; countdownSec: number }
export const DEFAULT_METRONOME: MetronomeSettings = { enabled: false, volume: 0.6, accentFirstBeat: true, countInBars: 1, countdownSec: 3 };

const KNOWN = new Set(['format', 'version', 'app', 'savedAt', 'title', 'timing', 'notes', 'controllers', 'tracks', 'editing', 'visualization', 'takes']);
const EVENT_TYPES = new Set(['noteOn', 'noteOff', 'cc', 'program', 'pitchBend', 'channelPressure', 'polyPressure', 'tempo', 'timeSig', 'meta']);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const int = (v: unknown, lo: number, hi: number, what: string): number => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < lo || v > hi) throw new ProjectParseError(`${what} must be a whole number from ${lo} to ${hi}.`);
  return v;
};
const num = (v: unknown, lo: number, hi: number, what: string): number => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) throw new ProjectParseError(`${what} must be a number from ${lo} to ${hi}.`);
  return v;
};
const str = (v: unknown, max: number, what: string): string => {
  if (typeof v !== 'string' || v.length > max) throw new ProjectParseError(`${what} must be text of at most ${max} characters.`);
  return v;
};
const arr = (v: unknown, max: number, what: string): unknown[] => {
  if (!Array.isArray(v) || v.length > max) throw new ProjectParseError(`${what} must be a list of at most ${max} items.`);
  return v;
};

function readNote(v: unknown, i: number): NoteEvent {
  if (!isObj(v)) throw new ProjectParseError(`Note ${i + 1} is not an object.`);
  return {
    id: str(v.id, 80, `Note ${i + 1} id`), channel: int(v.channel, 0, 15, `Note ${i + 1} channel`), pitch: int(v.pitch, 0, 127, `Note ${i + 1} pitch`),
    velocity: int(v.velocity, 0, 127, `Note ${i + 1} velocity`), releaseVelocity: int(v.releaseVelocity ?? 0, 0, 127, `Note ${i + 1} release velocity`),
    startTick: int(v.startTick, 0, 2 ** 31, `Note ${i + 1} start`), durationTicks: int(v.durationTicks, 1, 2 ** 31, `Note ${i + 1} duration`),
    ...(v.hand === 'left' || v.hand === 'right' ? { hand: v.hand } : {}),
  };
}
function readEvent(v: unknown, i: number): MidiEvent {
  if (!isObj(v)) throw new ProjectParseError(`Controller event ${i + 1} is not an object.`);
  if (typeof v.type !== 'string' || !EVENT_TYPES.has(v.type)) throw new ProjectParseError(`Controller event ${i + 1} has an unknown type.`);
  const e: MidiEvent = { tick: int(v.tick, 0, 2 ** 31, `Controller event ${i + 1} tick`), type: v.type as MidiEvent['type'], channel: int(v.channel ?? 0, 0, 15, `Controller event ${i + 1} channel`) };
  if (v.a !== undefined) e.a = int(v.a, 0, 16383, `Controller event ${i + 1} value`);
  if (v.b !== undefined) e.b = int(v.b, 0, 127, `Controller event ${i + 1} value`);
  return e;
}

export interface ProjectInput {
  app: ProjectFile['app']; title: string; ppq: number;
  tempos: ProjectFile['timing']['tempos']; timeSigs: ProjectFile['timing']['timeSigs'];
  notes: NoteEvent[]; controllers: MidiEvent[]; tracks: ProjectTrack[]; editing: Omit<ProjectFile['editing'], 'defaultInstrument'> & { defaultInstrument?: string };
  visualization: ProjectFile['visualization']; takes?: ProjectTake[]; extra?: Record<string, unknown>; savedAt?: Date;
}
export function createProject(i: ProjectInput): ProjectFile {
  return {
    format: PROJECT_FORMAT, version: PROJECT_VERSION, app: i.app, savedAt: (i.savedAt ?? new Date()).toISOString(), title: i.title,
    timing: { ppq: i.ppq, tempos: i.tempos, timeSigs: i.timeSigs }, notes: i.notes, controllers: i.controllers, tracks: i.tracks, editing: { ...i.editing, defaultInstrument: i.editing.defaultInstrument ?? 'basic-voice' },
    visualization: i.visualization, takes: i.takes ?? [], extra: i.extra ?? {},
  };
}

export function serializeProject(p: ProjectFile): string {
  const { extra, ...rest } = p;
  return JSON.stringify({ ...extra, ...rest }); // compact: long projects stay small; known fields win over extras
}

/** Parses and validates a project file. Throws ProjectParseError with a message fit to show to the user. */
export function parseProject(text: string): ProjectFile {
  if (text.length > PROJECT_MAX_BYTES) throw new ProjectParseError('The project file is larger than the 64 MB limit.');
  let raw: unknown;
  try { raw = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text); } catch { throw new ProjectParseError('This is not a Musica-Lab project (the file is not valid JSON).'); }
  if (!isObj(raw) || raw.format !== PROJECT_FORMAT) throw new ProjectParseError('This is not a Musica-Lab project file.');
  const version = int(raw.version, 1, 1_000_000, 'Project version');
  if (version > PROJECT_VERSION) throw new ProjectParseError(`This project was saved by a newer version of Musica-Lab (file version ${version}; this app understands up to ${PROJECT_VERSION}). Update the app to open it.`);
  // (migrations from older versions would be applied here, one step at a time; version 1 is the first.)
  const app = isObj(raw.app) ? raw.app : {};
  const timing = isObj(raw.timing) ? raw.timing : (() => { throw new ProjectParseError('The project has no timing information.'); })();
  const ppq = int(timing.ppq, 1, 9600, 'Resolution (PPQ)');
  const tempos = arr(timing.tempos ?? [], 100_000, 'Tempo list').map((t, k) => { if (!isObj(t)) throw new ProjectParseError(`Tempo ${k + 1} is invalid.`); return { tick: int(t.tick, 0, 2 ** 31, `Tempo ${k + 1} tick`), uspq: int(t.uspq, 60_000, 6_000_000, `Tempo ${k + 1} value`) }; });
  const timeSigs = arr(timing.timeSigs ?? [{ tick: 0, num: 4, den: 4 }], 100_000, 'Time-signature list').map((t, k) => { if (!isObj(t)) throw new ProjectParseError(`Time signature ${k + 1} is invalid.`); return { tick: int(t.tick, 0, 2 ** 31, `Time signature ${k + 1} tick`), num: int(t.num, 1, 64, `Time signature ${k + 1} numerator`), den: int(t.den, 1, 64, `Time signature ${k + 1} denominator`) }; });
  const notes = arr(raw.notes ?? [], 2_000_000, 'Note list').map(readNote);
  const ids = new Set<string>(); for (const n of notes) { if (ids.has(n.id)) throw new ProjectParseError(`Two notes share the id "${n.id}".`); ids.add(n.id); }
  const controllers = arr(raw.controllers ?? [], 2_000_000, 'Controller list').map(readEvent);
  const tracks = arr(raw.tracks ?? [], 16, 'Track list').map((t, k): ProjectTrack => {
    if (!isObj(t)) throw new ProjectParseError(`Track ${k + 1} is invalid.`);
    const inst = isObj(t.instrument) ? t.instrument : {};
    return { channel: int(t.channel, 0, 15, `Track ${k + 1} channel`), muted: t.muted === true, instrument: { id: typeof inst.id === 'string' ? str(inst.id, 80, 'Instrument id') : 'basic-voice' } };
  });
  const ed = isObj(raw.editing) ? raw.editing : {};
  const met = isObj(ed.metronome) ? ed.metronome : {};
  const editing: ProjectFile['editing'] = {
    gridDivisor: ed.gridDivisor === undefined ? 4 : int(ed.gridDivisor, 1, 64, 'Grid division'), splitPitch: ed.splitPitch === undefined ? 60 : int(ed.splitPitch, 0, 127, 'Split pitch'),
    positionSec: ed.positionSec === undefined ? 0 : num(ed.positionSec, 0, 1e6, 'Position'),
    defaultInstrument: ed.defaultInstrument === undefined ? 'basic-voice' : str(ed.defaultInstrument, 80, 'Default instrument'),
    metronome: {
      enabled: met.enabled === true, volume: met.volume === undefined ? DEFAULT_METRONOME.volume : num(met.volume, 0, 1, 'Metronome volume'), accentFirstBeat: met.accentFirstBeat !== false,
      countInBars: met.countInBars === undefined ? DEFAULT_METRONOME.countInBars : int(met.countInBars, 0, 8, 'Count-in bars'), countdownSec: met.countdownSec === undefined ? DEFAULT_METRONOME.countdownSec : int(met.countdownSec, 0, 30, 'Recording countdown'),
    },
  };
  const vis = isObj(raw.visualization) ? raw.visualization : {};
  const visualization: ProjectFile['visualization'] = {
    mode: vis.mode === '3d' ? '3d' : '2d', viz: isObj(vis.viz) ? vis.viz : {}, viz2d: isObj(vis.viz2d) ? vis.viz2d : {}, customThemes2d: Array.isArray(vis.customThemes2d) ? vis.customThemes2d.slice(0, 200) : [],
  };
  const takes = arr(raw.takes ?? [], 200, 'Take list').map((t, k): ProjectTake => {
    if (!isObj(t)) throw new ProjectParseError(`Take ${k + 1} is invalid.`);
    return { id: str(t.id, 80, `Take ${k + 1} id`), name: str(t.name ?? `Take ${k + 1}`, 120, `Take ${k + 1} name`), createdAt: str(t.createdAt ?? '', 40, `Take ${k + 1} date`), notes: arr(t.notes ?? [], 2_000_000, `Take ${k + 1} notes`).map(readNote), controllers: arr(t.controllers ?? [], 2_000_000, `Take ${k + 1} controllers`).map(readEvent), durationTicks: int(t.durationTicks ?? 0, 0, 2 ** 31, `Take ${k + 1} length`), ...(t.uspq === undefined ? {} : { uspq: int(t.uspq, 60_000, 6_000_000, `Take ${k + 1} tempo`) }) };
  });
  const extra: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) if (!KNOWN.has(k)) extra[k] = v;
  return {
    format: PROJECT_FORMAT, version, app: { name: typeof app.name === 'string' ? app.name.slice(0, 40) : 'Musica-Lab', edition: app.edition === 'desktop' ? 'desktop' : 'web', version: typeof app.version === 'string' ? app.version.slice(0, 20) : '' },
    savedAt: typeof raw.savedAt === 'string' ? raw.savedAt.slice(0, 40) : '', title: typeof raw.title === 'string' ? raw.title.slice(0, 120) : 'Untitled', timing: { ppq, tempos, timeSigs },
    notes, controllers, tracks, editing, visualization, takes, extra,
  };
}
