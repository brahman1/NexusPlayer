import { deduplicateXtreamCatalog, fetchXtreamCatalog, readXtreamAccount, fetchXtreamSeriesEpisodes, fetchXtreamVodInfo, normalizeXtreamServer, xtreamArtwork, xtreamMediaUrl, xtreamRating, xtreamTimestamp } from '../services/xtreamClient';

describe('Xtream client', () => {
  const credentials = { username: 'user@example.com', password: 'p@ss word' };
  afterEach(() => jest.restoreAllMocks());

  it('rejects non-HTTP servers', () => {
    expect(() => normalizeXtreamServer('file:///private/source')).toThrow();
  });

  it('rejects expired, suspended and malformed accounts before importing, saying why', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch');
    const expected = [['Expired', /expiré|expired/], ['Banned', /suspendu|suspended/], [123, /refusé|refused/], [{}, /refusé|refused/]] as const;
    for (const [status, reason] of expected) {
      fetchMock.mockResolvedValue(new Response(JSON.stringify({ user_info: { auth: 1, status } })));
      await expect(fetchXtreamCatalog('https://example.test', credentials)).rejects.toThrow(reason);
    }
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('hands the account answer over before reading the catalog', async () => {
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => new Response(String(input).includes('action=') ? '[]'
      : JSON.stringify({ user_info: { auth: 1, status: 'Active', exp_date: '1804809600', max_connections: '2', active_cons: '1', is_trial: '0' } })));
    const onAccount = jest.fn();
    await fetchXtreamCatalog('https://example.test', credentials, onAccount);
    expect(onAccount).toHaveBeenCalledWith(expect.objectContaining({ state: 'active', expiresAt: 1804809600000, maxConnections: 2, activeConnections: 1 }));
  });

  it('asks a slow server for the account a second time instead of failing the refresh', async () => {
    jest.useFakeTimers();
    try {
      const fetchMock = jest.spyOn(globalThis, 'fetch')
        .mockImplementationOnce(() => new Promise(() => {}))
        .mockResolvedValueOnce(new Response(JSON.stringify({ user_info: { auth: 1, status: 'Active' } })));
      const account = readXtreamAccount('https://example.test', credentials);
      await jest.advanceTimersByTimeAsync(30_000);
      await expect(account).resolves.toEqual(expect.objectContaining({ state: 'active' }));
      expect(fetchMock).toHaveBeenCalledTimes(2);
      fetchMock.mockImplementation(() => new Promise(() => {}));
      const again = readXtreamAccount('https://example.test', credentials);
      const failure = expect(again).rejects.toThrow(/Délai|timed out/);
      await jest.advanceTimersByTimeAsync(60_000);
      await failure;
      expect(fetchMock).toHaveBeenCalledTimes(4);
    } finally { jest.useRealTimers(); }
  });

  it('rejects HTML and non-array catalogs instead of replacing local content', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('<html>bad gateway</html>'));
    await expect(fetchXtreamCatalog('https://example.test', credentials)).rejects.toThrow(/invalide|Invalid/);
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ user_info: { auth: 1 } })))
      .mockImplementation(async () => new Response(JSON.stringify({ error: 'provider unavailable' })));
    await expect(fetchXtreamCatalog('https://example.test', credentials)).rejects.toThrow(/invalide|invalid/);
  });

  it('normalise le serveur sans conserver de secret', () => {
    expect(normalizeXtreamServer('https://login:secret@example.com:8080/path/?token=bad')).toBe('https://example.com:8080/path');
  });

  it('validates required IDs and normalizes inconsistent optional metadata', async () => {
    const responses: unknown[] = [{ user_info: { auth: 1 } }, [], [], [], [{ stream_id: '42', name: 'Film', genre: {}, releaseDate: 2025, added: 1700000000 }], [], []];
    jest.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify(responses.shift())));
    const catalog = await fetchXtreamCatalog('https://example.test', credentials);
    expect(catalog.vodStreams[0]).toMatchObject({ stream_id: '42', releaseDate: '2025', added: '1700000000' });
    expect(catalog.vodStreams[0]?.genre).toBeUndefined();
    responses.push({ user_info: { auth: 1 } }, [], [{ name: 'Missing ID' }], [], [], [], []);
    await expect(fetchXtreamCatalog('https://example.test', credentials)).rejects.toThrow(/invalide|invalid/);
  });

  it('rejects damaged episode payloads and deduplicates valid IDs', async () => {
    const fetcher = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ episodes: { 1: 'bad' } })));
    await expect(fetchXtreamSeriesEpisodes('https://example.test', credentials, '1')).rejects.toThrow(/invalide|invalid/);
    fetcher.mockResolvedValue(new Response(JSON.stringify({ episodes: { 1: [{ id: 1, episode_num: 1 }, { id: 1, episode_num: 1 }] } })));
    await expect(fetchXtreamSeriesEpisodes('https://example.test', credentials, '1')).resolves.toHaveLength(1);
  });

  it('reads movie details from get_vod_info and ignores unsafe values', async () => {
    const fetcher = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ info: { genre: 'Drame / Crime', plot: ' Plot ', rating: '7.4',
      releasedate: '2019-05-01', backdrop_path: ['https://img.example/b.jpg'], cast: 'A, B,C, D, E, F, G, H', director: 'Réalisatrice', duration: '01:52:00' } })));
    await expect(fetchXtreamVodInfo('https://example.test', credentials, '9')).resolves.toEqual({ genre: 'Drame / Crime', plot: 'Plot', rating: 7.4, year: 2019, backdropUrl: 'https://img.example/b.jpg',
      cast: 'A, B, C, D, E, F', director: 'Réalisatrice', durationSeconds: 6720 });
    expect(String(fetcher.mock.calls[0]?.[0])).toContain('action=get_vod_info');
    fetcher.mockResolvedValue(new Response(JSON.stringify({ info: { rating: 'n/a', backdrop_path: 'javascript:x', releasedate: 'soon' } })));
    await expect(fetchXtreamVodInfo('https://example.test', credentials, '9')).resolves.toEqual({ genre: null, plot: null, rating: null, year: null, backdropUrl: null, cast: null, director: null, durationSeconds: null });
    fetcher.mockResolvedValue(new Response(JSON.stringify({ info: { duration_secs: '5400', duration: 'n/a', actors: 'X' } })));
    await expect(fetchXtreamVodInfo('https://example.test', credentials, '9')).resolves.toMatchObject({ cast: 'X', durationSeconds: 5400 });
    fetcher.mockResolvedValue(new Response(JSON.stringify({ info: { duration: '95 min' } })));
    await expect(fetchXtreamVodInfo('https://example.test', credentials, '9')).resolves.toMatchObject({ durationSeconds: 5700 });
    fetcher.mockResolvedValue(new Response(JSON.stringify([])));
    await expect(fetchXtreamVodInfo('https://example.test', credentials, '9')).resolves.toBeNull();
  });

  it('construit les flux uniquement au moment de la lecture', () => {
    expect(xtreamMediaUrl('https://example.com', credentials, 'xtream://live/42.ts'))
      .toBe('https://example.com/live/user%40example.com/p%40ss%20word/42.ts');
    expect(xtreamMediaUrl('https://example.com', credentials, 'xtream://live/42'))
      .toBe('https://example.com/live/user%40example.com/p%40ss%20word/42');
  });

  it('valide le compte puis charge les six catalogues', async () => {
    const responses: unknown[] = [{ user_info: { auth: 1, status: 'Active' } }, [{ category_id: '1', category_name: 'News' }], [{ stream_id: 42, name: 'News' }], [], [], [], []];
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify(responses.shift()), { status: 200 }));
    const result = await fetchXtreamCatalog('https://example.com', credentials);
    expect(result.liveStreams).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(7);
    expect(fetchMock.mock.calls[1]?.[0].toString()).toContain('action=get_live_categories');
    fetchMock.mockRestore();
  });

  it('refuse un compte non autorisé sans charger le catalogue', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ user_info: { auth: 0 } }), { status: 200 }));
    await expect(fetchXtreamCatalog('https://example.com', credentials)).rejects.toThrow(/mot de passe refusé|password refused/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fetchMock.mockRestore();
  });

  it('déduplique les identifiants répétés fournis par certains serveurs', () => {
    const catalog = deduplicateXtreamCatalog({
      liveCategories: [{ category_id: '1', category_name: 'Live' }, { category_id: '1', category_name: 'Doublon' }],
      liveStreams: [{ stream_id: 7, name: 'A' }, { stream_id: 7, name: 'A bis' }],
      vodCategories: [],
      vodStreams: [{ stream_id: 42, name: 'Film A' }, { stream_id: 42, name: 'Film A copie' }],
      seriesCategories: [],
      series: [{ series_id: 9, name: 'Série' }, { series_id: 9, name: 'Série copie' }],
    });
    expect(catalog.liveCategories).toHaveLength(1);
    expect(catalog.liveStreams).toHaveLength(1);
    expect(catalog.vodStreams).toHaveLength(1);
    expect(catalog.series).toHaveLength(1);
  });

  it('normalise sans inventer les métadonnées éditoriales facultatives', () => {
    expect(xtreamArtwork(['', 'https://images.example/backdrop.jpg'])).toBe('https://images.example/backdrop.jpg');
    expect(xtreamRating('8.4')).toBe(8.4);
    expect(xtreamRating('99')).toBeNull();
    expect(xtreamTimestamp('1700000000')).toMatch(/^2023-/);
    expect(xtreamTimestamp(undefined)).toBeNull();
  });

  it('convertit les épisodes Xtream et envoie series_id séparément', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ episodes: { '1': [{ id: 88, episode_num: 2, title: 'Suite', container_extension: 'mkv', info: { duration_secs: 1500 } }] } }), { status: 200 }));
    const episodes = await fetchXtreamSeriesEpisodes('https://example.com', credentials, '99');
    expect(episodes[0]).toMatchObject({ id: '88', season: 1, episode: 2, extension: 'mkv' });
    const requestUrl = fetchMock.mock.calls[0]?.[0].toString() ?? '';
    expect(requestUrl).toContain('action=get_series_info');
    expect(requestUrl).toContain('series_id=99');
    fetchMock.mockRestore();
  });
});
