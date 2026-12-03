// Deterministic synthetic Xtream catalog shared by the import bench and the local fake server.
// scale=1: 44,167 live / 131,030 movies / 28,335 series. No real names, URLs or credentials.
// Deterministic generator (mulberry32) with realistic provider-style names.
function rng(seed) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const rand = rng(20261203);
const pick = list => list[Math.floor(rand() * list.length)];
const countries = ['FR', 'UK', 'US', 'DE', 'ES', 'IT', 'AR', 'TR', 'PT', 'NL', 'BE', 'MA'];
const genres = ['SPORT', 'NEWS', 'KIDS', 'MOVIES', 'MUSIC', 'DOCS', 'ENTERTAINMENT', 'CINEMA'];
// ~60 words, 3 per title: mostly unique titles with a realistic share of duplicates/remakes.
const words = ['Night', 'Star', 'River', 'Shadow', 'Ocean', 'Empire', 'Code', 'Storm', 'Dream', 'Legacy', 'Fire', 'City', 'Secret', 'Last', 'Golden', 'Silent', 'Broken', 'Wild', 'Iron', 'Crystal', 'Hidden', 'Lost', 'Dark', 'Bright', 'Frozen', 'Royal', 'Desert', 'Winter', 'Summer', 'Echo', 'Blade', 'Ghost', 'Heart', 'Kingdom', 'Island', 'Road', 'Moon', 'Sun', 'Wolf', 'Eagle', 'Tiger', 'Garden', 'Mirror', 'Signal', 'Harbor', 'Valley', 'Thunder', 'Velvet', 'Atlas', 'Orbit', 'Paper', 'Stone', 'Glass', 'Crown', 'Dragon', 'Phoenix', 'Raven', 'Saint', 'Hunter', 'Angel'];
const qualities = ['HD', 'FHD', '4K', 'SD', ''];
function categories(n, prefix) { return Array.from({ length: n }, (_, i) => ({ category_id: String(i + 1), category_name: `${pick(countries)} | ${prefix} ${pick(genres)} ${i + 1}`, parent_id: 0 })); }
function catalog(s) {
  const live = Math.round(44167 * s), movies = Math.round(131030 * s), series = Math.round(28335 * s);
  const liveCategories = categories(Math.max(1, Math.round(900 * s)), 'TV');
  const vodCategories = categories(Math.max(1, Math.round(600 * s)), 'VOD');
  const seriesCategories = categories(Math.max(1, Math.round(300 * s)), 'SERIES');
  const title = () => `${pick(words)} ${pick(words)} ${pick(words)}`;
  return {
    liveCategories, vodCategories, seriesCategories,
    liveStreams: Array.from({ length: live }, (_, i) => ({ num: i + 1, stream_id: 100000 + i, name: `${pick(countries)}: ${title()} ${pick(qualities)}`.trim(), stream_type: 'live', stream_icon: `https://logo.example.test/${i}.png`, epg_channel_id: `ch${i}.example`, category_id: pick(liveCategories).category_id, tv_archive: rand() < 0.1 ? 1 : 0, tv_archive_duration: 7 })),
    vodStreams: Array.from({ length: movies }, (_, i) => ({ num: i + 1, stream_id: 500000 + i, name: `${title()} (${1970 + Math.floor(rand() * 56)})`, stream_type: 'movie', stream_icon: `https://img.example.test/m${i}.jpg`, rating: (rand() * 10).toFixed(1), category_id: pick(vodCategories).category_id, container_extension: pick(['mp4', 'mkv']), added: String(1700000000 + i) })),
    series: Array.from({ length: series }, (_, i) => ({ num: i + 1, series_id: 900000 + i, name: `${title()} ${rand() < 0.3 ? `S${1 + Math.floor(rand() * 5)}` : ''}`.trim(), cover: `https://img.example.test/s${i}.jpg`, plot: 'Synthetic plot.', genre: pick(genres), releaseDate: `${1990 + Math.floor(rand() * 36)}-01-01`, rating: (rand() * 10).toFixed(1), category_id: pick(seriesCategories).category_id })),
  };
}
module.exports = { catalog };
