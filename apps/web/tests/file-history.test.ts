import { describe, expect, it } from 'vitest';
import { inRange, ofType, rangeBounds, type FileItem, type RangeId } from '../src/state/fileHistory';

const now = new Date(2026, 10, 28, 15, 0); // Saturday 28 November 2026
const f = (name: string, y: number, m: number, d: number, h = 12, kind: FileItem['kind'] = 'mlab'): FileItem => ({ name, kind, path: name, folder: '', size: 1, exists: true, time: new Date(y, m - 1, d, h).getTime() });
const files = [f('today', 2026, 11, 28, 0), f('yesterday', 2026, 11, 27, 23), f('monday', 2026, 11, 23, 0, 'midi'), f('sunday', 2026, 11, 22, 23), f('first', 2026, 11, 1, 0, 'video2d'), f('october', 2026, 10, 31, 23, 'video3d'), f('january', 2026, 1, 1, 0), f('last-year', 2025, 12, 31, 23)];
const names = (r: RangeId, from = '', to = '') => inRange(files, r, now, from, to).map(x => x.name);

describe('My Files ranges', () => {
  it('today, yesterday and weeks starting on Monday', () => {
    expect(names('today')).toEqual(['today']);
    expect(names('yesterday')).toEqual(['yesterday']);
    expect(names('week')).toEqual(['today', 'yesterday', 'monday']);
    expect(names('last7')).toEqual(['today', 'yesterday', 'monday', 'sunday']);
  });
  it('months, years and all time', () => {
    expect(names('month')).toEqual(['today', 'yesterday', 'monday', 'sunday', 'first']);
    expect(names('lastMonth')).toEqual(['october']);
    expect(names('year')).toHaveLength(7);
    expect(names('all')).toHaveLength(8);
    expect(rangeBounds('lastMonth', new Date(2026, 0, 15))).toEqual([new Date(2025, 11, 1).getTime(), new Date(2026, 0, 1).getTime()]);
  });
  it('a Sunday belongs to the week that began six days before', () => {
    expect(rangeBounds('week', new Date(2026, 10, 29, 10))[0]).toBe(new Date(2026, 10, 23).getTime());
  });
  it('custom range includes both days, accepts either order and an open end', () => {
    expect(names('custom', '2026-11-22', '2026-11-23')).toEqual(['monday', 'sunday']);
    expect(names('custom', '2026-11-23', '2026-11-22')).toEqual(['monday', 'sunday']);
    expect(names('custom', '2026-11-27', '')).toEqual(['today', 'yesterday']);
    expect(names('custom', '', '2026-01-01')).toEqual(['january', 'last-year']);
    expect(names('custom')).toHaveLength(8);
  });
  it('searches by name and narrows by type', () => {
    expect(inRange(files, 'all', now, '', '', 'DAY').map(x => x.name)).toEqual(['today', 'yesterday', 'monday', 'sunday']);
    expect(ofType(files, 'video3d').map(x => x.name)).toEqual(['october']);
    expect(ofType(files, 'all')).toHaveLength(8);
  });
});
