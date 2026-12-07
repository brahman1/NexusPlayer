import { cellAt, cellMoment } from '../services/guideFocus';

const at = (time: string) => Date.parse(`2026-12-07T${time}:00Z`);
const slot = (start: string, end: string) => ({ startsAt: `2026-12-07T${start}:00Z`, endsAt: `2026-12-07T${end}:00Z` });
const windowStart = at('20:00'), windowEnd = at('23:00');

describe('moving down the guide', () => {
  it('keeps the moment of the cell reached sideways', () => {
    expect(cellMoment(slot('20:50', '22:30'), windowStart, at('21:10'))).toBe(at('21:10'));
    expect(cellMoment(slot('22:30', '23:30'), windowStart, at('21:10'))).toBe(at('22:30'));
    expect(cellMoment(slot('19:00', '20:30'), windowStart, at('21:10'))).toBe(windowStart);
  });

  it('lands on the programme covering that moment, row after row, not on a later one', () => {
    // Short cells, then long ones: by their edges, Android goes from 21:10 to 21:30, then 22:00...
    const rows = [
      [slot('20:00', '21:00'), slot('21:00', '21:30'), slot('21:30', '22:00')],
      [slot('20:15', '21:20'), slot('21:20', '23:00')],
      [slot('19:00', '20:50'), slot('20:50', '22:40')],
    ];
    const moment = at('21:10');
    expect(rows.map((row) => cellAt(row, moment, windowStart, windowEnd))).toEqual([1, 0, 1]);
    // No programme at that moment: the closest one in view, never one outside the grid.
    expect(cellAt([slot('18:00', '19:00'), slot('21:40', '22:00'), slot('22:30', '23:00')], moment, windowStart, windowEnd)).toBe(1);
    expect(cellAt([slot('18:00', '19:00')], moment, windowStart, windowEnd)).toBe(-1);
  });
});
