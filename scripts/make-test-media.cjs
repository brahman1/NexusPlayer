// Test pictures for the fake Xtream server (scripts/fake-xtream-server.cjs), made locally with ffmpeg:
// a 10-minute transport stream (live channels), the same as HLS, and a 3-minute MP4 (films, episodes).
// Usage: node scripts/make-test-media.cjs   (writes .tmp-tests/media, git-ignored, about 110 MB)
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const out = path.resolve(__dirname, '..', '.tmp-tests', 'media');
fs.mkdirSync(path.join(out, 'hls'), { recursive: true });
const run = (args) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit' });
// A moving test card with a running clock and a tone; one key frame every 2 s, like most providers.
const picture = (seconds) => ['-f', 'lavfi', '-i', `testsrc2=size=1280x720:rate=25:duration=${seconds}`, '-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=48000:duration=${seconds}`,
  '-c:v', 'libx264', '-preset', 'veryfast', '-profile:v', 'main', '-pix_fmt', 'yuv420p', '-b:v', '1200k', '-g', '50', '-keyint_min', '50', '-sc_threshold', '0', '-c:a', 'aac', '-b:a', '96k'];
run([...picture(600), '-f', 'mpegts', path.join(out, 'live.ts')]);
run(['-i', path.join(out, 'live.ts'), '-c', 'copy', '-f', 'hls', '-hls_time', '4', '-hls_playlist_type', 'vod', '-hls_segment_filename', path.join(out, 'hls', 'part%03d.ts'), path.join(out, 'hls', 'live.m3u8')]);
run([...picture(180), '-movflags', '+faststart', path.join(out, 'movie.mp4')]);
for (const file of ['live.ts', 'hls/live.m3u8', 'movie.mp4']) console.log(file, (fs.statSync(path.join(out, file)).size / 1048576).toFixed(1), 'MB');
