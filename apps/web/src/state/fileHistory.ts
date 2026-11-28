/** Date ranges and filtering for My Files. Pure, so it can be tested; "days" are the calendar days of this computer. */
export type FileKind = 'mlab' | 'midi' | 'video2d' | 'video3d' | 'video';
export interface FileItem { path: string; name: string; folder: string; kind: FileKind; time: number; size: number; exists: boolean }
export type RangeId = 'all' | 'today' | 'yesterday' | 'week' | 'last7' | 'month' | 'lastMonth' | 'last30' | 'year' | 'custom';
export const RANGES: { value: RangeId; label: string }[] = [
  { value: 'all', label: 'All time' }, { value: 'today', label: 'Today' }, { value: 'yesterday', label: 'Yesterday' }, { value: 'week', label: 'This week' },
  { value: 'last7', label: 'Last 7 days' }, { value: 'month', label: 'This month' }, { value: 'lastMonth', label: 'Last month' }, { value: 'last30', label: 'Last 30 days' },
  { value: 'year', label: 'This year' }, { value: 'custom', label: 'Custom range' },
];
export type TypeId = 'all' | 'mlab' | 'midi' | 'video2d' | 'video3d';
export const TYPES: { value: TypeId; label: string }[] = [
  { value: 'all', label: 'All' }, { value: 'mlab', label: 'Projects (.mlab)' }, { value: 'midi', label: 'MIDI' }, { value: 'video2d', label: '2D videos' }, { value: 'video3d', label: '3D videos' },
];
export const KIND_LABEL: Record<FileKind, string> = { mlab: 'Project', midi: 'MIDI', video2d: '2D video', video3d: '3D video', video: 'Video' };

/** 'YYYY-MM-DD' as local midnight, or null. */
function day(text: string): Date | null {
  const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(text);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}
/** [from, to) in milliseconds. Weeks start on Monday. A custom range includes both of its days; a missing end is open. */
export function rangeBounds(range: RangeId, now: Date, from = '', to = ''): [number, number] {
  const y = now.getFullYear(), m = now.getMonth(), d = now.getDate();
  const at = (yy: number, mm: number, dd: number) => new Date(yy, mm, dd).getTime();
  const tomorrow = at(y, m, d + 1);
  switch (range) {
    case 'all': return [-Infinity, Infinity];
    case 'today': return [at(y, m, d), tomorrow];
    case 'yesterday': return [at(y, m, d - 1), at(y, m, d)];
    case 'week': return [at(y, m, d - ((now.getDay() + 6) % 7)), tomorrow];
    case 'last7': return [at(y, m, d - 6), tomorrow];
    case 'month': return [at(y, m, 1), tomorrow];
    case 'lastMonth': return [at(y, m - 1, 1), at(y, m, 1)];
    case 'last30': return [at(y, m, d - 29), tomorrow];
    case 'year': return [at(y, 0, 1), tomorrow];
    case 'custom': {
      let a = day(from), b = day(to);
      if (a && b && a > b) [a, b] = [b, a];
      return [a ? a.getTime() : -Infinity, b ? at(b.getFullYear(), b.getMonth(), b.getDate() + 1) : Infinity];
    }
  }
}
/** Files in the range whose name contains `query`, newest first (all types: the page counts them before narrowing to one). */
export function inRange(items: readonly FileItem[], range: RangeId, now: Date, from: string, to: string, query = ''): FileItem[] {
  const [a, b] = rangeBounds(range, now, from, to), q = query.trim().toLowerCase();
  return items.filter(i => i.time >= a && i.time < b && (!q || i.name.toLowerCase().includes(q))).sort((x, y) => y.time - x.time);
}
export const ofType = (items: readonly FileItem[], type: TypeId): FileItem[] => (type === 'all' ? [...items] : items.filter(i => i.kind === type));
export const sizeText = (n: number): string => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`);
