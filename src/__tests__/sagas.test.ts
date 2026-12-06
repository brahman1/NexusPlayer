import { groupSagas, SAGA_MARK_GLOBS, sagaEntry, sagaFilmCount, sagaOf, type SagaMember } from '../services/sagas';

const titles = (...items: [string, number | null][]): SagaMember[] => items.map(([key, year], index) => ({ id: `t${index}`, key, year }));
const names = (members: SagaMember[]) => groupSagas(members).map((saga) => saga.prefix).sort();

describe('sagas from title names only', () => {
  it('groups a numbered saga, copies in other languages counted once per year', () => {
    const [saga] = groupSagas(titles(['john wick', 2014], ['john wick 2', 2017], ['john wick chapter 3 parabellum', 2019], ['john wick 3 implacavel', 2019], ['john wick 4', 2023]));
    expect(saga).toMatchObject({ prefix: 'john wick', films: 4, latest: 2023 });
  });

  it('reads parts at the end of the title, whatever comes between', () => {
    expect(names(titles(['harry potter a l ecole des sorciers', 2001], ['harry potter et la chambre des secrets', 2002],
      ['harry potter et les reliques de la mort partie 1', 2010], ['harry potter et les reliques de la mort partie 2', 2011],
      ['harry potter and the deathly hallows part 1', 2010], ['harry potter and the deathly hallows part 2', 2011]))).toEqual(['harry potter']);
    expect(sagaOf('mission impossible dead reckoning part one')).toMatchObject({ prefix: 'mission impossible', marked: true });
  });

  it('keeps remakes, other films of the same name and numbers inside a title apart', () => {
    // The same bare name over the years is a remake, not a saga.
    expect(names(titles(['robin hood', 1973], ['robin hood', 1991], ['robin hood', 2010], ['robin hood prince of thieves', 1991]))).toEqual([]);
    // A number after another word belongs to another name.
    expect(names(titles(['we are family', 2016], ['we are legends', 2019], ['we are not angels 2', 1999], ['we are marshall', 2006]))).toEqual([]);
    expect(names(titles(['apollo 13', 1995], ['apollo 18', 2011], ['apollo', 2019]))).toEqual([]);
    expect(names(titles(['3 days 2 nights', 2010], ['3 days 3 nights', 2012], ['3 days', 2015]))).toEqual([]);
    // Match replays are numbered by date.
    expect(names(titles(['real madrid', 2020], ['real madrid vs barcelona 2', 2021], ['real madrid as monaco 19 12', 2024], ['real madrid alba berlin 21 11', 2024]))).toEqual([]);
  });

  it('narrows a short name to the one its numbered titles share', () => {
    const [saga] = groupSagas(titles(['back to the future', 1985], ['back to the future part ii', 1989], ['back to the future part iii', 1990], ['back to black', 2024], ['back to school', 1986]));
    expect(saga?.prefix).toBe('back to the future');
    expect(saga?.members.map((member) => member.key)).not.toContain('back to black');
  });

  it('needs three films', () => {
    expect(names(titles(['predator', 1987], ['predator 2', 1990]))).toEqual([]);
    expect(sagaFilmCount(titles(['shrek', 2001], ['shrek', 2001], ['shrek 2', 2004], ['shrek the third', null]))).toBe(3);
  });

  it('opens the first film not watched, a playable copy first', () => {
    const members = titles(['rocky', 1976], ['rocky ii', 1979], ['rocky ii', 1979], ['rocky iii', 1982]);
    expect(sagaEntry(members, new Set())?.id).toBe('t0');
    expect(sagaEntry(members, new Set(['t0']), new Set(['t2']))?.id).toBe('t2');
    expect(sagaEntry(members, new Set(['t0', 't1', 't3']))?.id).toBe('t0');
  });

  it('gives SQLite the same marks to look for', () => {
    expect(SAGA_MARK_GLOBS).toContain('* [2-9] *');
    expect(SAGA_MARK_GLOBS).toContain('* partie *');
  });
});
