export const DEMO_MEDIA = {
  live: {
    id: 'demo-live-big-buck-bunny',
    name: 'Big Buck Bunny · HLS demo',
    streamUrl: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8',
  },
  movies: [
    {
      id: 'demo-movie-big-buck-bunny',
      name: 'Big Buck Bunny',
      streamUrl: 'https://archive.org/download/BigBuckBunny_328/BigBuckBunny_512kb.mp4',
      posterUrl: 'https://archive.org/services/img/BigBuckBunny_328',
      plot: 'Open movie produced by Blender Foundation. Licensed under Creative Commons Attribution 3.0.',
      releaseYear: 2008,
    },
    {
      id: 'demo-movie-sintel',
      name: 'Sintel',
      streamUrl: 'https://download.blender.org/durian/trailer/sintel_trailer-480p.mp4',
      posterUrl: 'https://archive.org/services/img/Sintel',
      plot: 'Open movie produced by Blender Foundation. Licensed under Creative Commons Attribution 3.0.',
      releaseYear: 2010,
    },
  ],
  series: {
    id: 'demo-series-blender-open-movies',
    name: 'Blender Open Movies',
    posterUrl: 'https://archive.org/services/img/ElephantsDream',
    plot: 'A demonstration collection of openly licensed Blender Foundation films.',
    episodes: [
      ['demo-episode-bbb', 1, 'Big Buck Bunny', 'https://archive.org/download/BigBuckBunny_328/BigBuckBunny_512kb.mp4'],
      ['demo-episode-elephants-dream', 2, 'Elephants Dream', 'https://archive.org/download/ElephantsDream/ed_1024_512kb.mp4'],
      ['demo-episode-sintel', 3, 'Sintel', 'https://download.blender.org/durian/trailer/sintel_trailer-480p.mp4'],
    ] as const,
  },
} as const;
