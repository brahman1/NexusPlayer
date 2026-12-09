"""First import measured on an Android TV emulator, several times, against the fake Xtream server.

Usage (from the project root, fake server already running on port 8099):
  node scripts/fake-xtream-server.cjs <catalog.json> 8099
  python scripts/device-bench/measure-first-import.py [--runs 3] [--avd NexusPlayer_TV_Bench] [--apk path] [--timeout-min 25] [--m3u]

--m3u imports the server's Live list as an M3U playlist (/bench.m3u) instead of the Xtream account.

Each run ERASES THE APP'S DATA (pm clear) on the emulator: the script refuses any device whose AVD name
is not the one given (a bench AVD, never a device with real data). It types the fake server's bench
account only (bench / bench-local), reads the app's perf marks from logcat and prints each run and the
median of each mark. A single run says little: the guide went from 89 s to 125 s between two runs.
"""
import argparse, json, os, re, statistics, subprocess, sys, time
from datetime import datetime, timedelta

ADB = os.path.expandvars(r'$LOCALAPPDATA/Android/Sdk/platform-tools/adb.exe') if os.name == 'nt' else 'adb'
APP = 'com.nexusplayer.app'
BENCH_URL = 'http://10.0.2.2:8099/get.php?username=bench&password=bench-local&type=m3u_plus'
MARKS = ['live-ready', 'live-aggregation', 'live-organized', 'movies-ready', 'catalog-ready', 'media-ready', 'aggregation', 'searchIndex', 'guide']
# Classified twice: Live alone while movies download, then the whole catalog once it is saved. The first pass is
# reported as live-aggregation; aggregation and searchIndex are the passes that end after catalog-ready.
# Since the « Direct d'abord » plan, Live is organized first (live-organized), then « C'est prêt » asks about films
# and series, after the three « Mon univers » questions: the run skips those and answers with the option the TV
# recommends (load now); films and series then end with media-ready.
AFTER_CATALOG = {'aggregation', 'searchIndex'}
# An M3U playlist: read as it downloads (m3u-read), then saved (m3u-ready), then classified once.
M3U_URL = 'http://10.0.2.2:8099/bench.m3u'
M3U_MARKS = ['m3u-read', 'm3u-ready', 'aggregation', 'searchIndex']
KEYS = {'C': 'DPAD_CENTER', 'D': 'DPAD_DOWN', 'B': 'BACK'}


def adb(*args, **kw):
    return subprocess.run([ADB, *args], capture_output=True, **kw)


def keys(*tokens):
    for token in tokens:
        if isinstance(token, (int, float)): time.sleep(token); continue
        adb('shell', 'input', 'keyevent', 'KEYCODE_' + KEYS[token]); time.sleep(0.45)


def start_import(url):
    adb('shell', 'monkey', '-p', APP, '-c', 'android.intent.category.LEANBACK_LAUNCHER', '1')
    time.sleep(12)
    keys('C', 3, 'C', 1)
    adb('shell', f"input text '{url}'")
    keys(1, 'B', 1, 'D', 1, 'C')


def read_marks(lines, m3u=False):
    """Seconds from the start of the import to the end of each mark, with the mark's own duration."""
    first, ready, marks = ('m3u-read', 'm3u-ready', M3U_MARKS) if m3u else ('account', 'catalog-ready', MARKS)
    if not m3u and any('perf:import:media-ready' in line for line in lines): ready = 'media-ready'
    stamp = lambda line: datetime.strptime(f'{datetime.now().year}-{line[:18]}', '%Y-%m-%d %H:%M:%S.%f')
    start, found = None, {}
    for line in lines:
        match = re.search(r'perf:import:(\S+) (\d+)ms', line)
        if not match: continue
        name, ms = match.group(1), int(match.group(2))
        if name == first and start is None: start = stamp(line) - timedelta(milliseconds=ms)
        if start is None or name not in marks: continue
        mark = {'at': round((stamp(line) - start).total_seconds(), 1), 'took': round(ms / 1000, 1)}
        memory = re.search(r'"heapMb":(\d+).*"rustMb":(\d+)', line)
        if memory: mark.update(heapMb=int(memory.group(1)), rustMb=int(memory.group(2)))
        if name in AFTER_CATALOG:
            if not m3u and name == 'aggregation' and 'live-aggregation' not in found and ready not in found: found['live-aggregation'] = mark
            # A pass with nothing new logs again in a few milliseconds: not the one measured.
            if ready in found and ms >= 1000: found[name] = mark
        elif name not in found: found[name] = mark
    return found


def run_once(timeout_min, m3u):
    adb('shell', 'pm', 'clear', APP)
    adb('logcat', '-c')
    start_import(M3U_URL if m3u else BENCH_URL)
    deadline, lines, answered = time.time() + timeout_min * 60, [], False
    while time.time() < deadline:
        time.sleep(15)
        lines = adb('logcat', '-d', '-v', 'time', 'ReactNativeJS:V', '*:S').stdout.decode('utf-8', 'ignore').splitlines()
        marks = read_marks(lines, m3u)
        # The three « Mon univers » questions (Continue, Continue, Start watching), then « C'est prêt »: OK on the
        # recommended answer (films and series now, on a TV). Each has the focus on that button.
        if not m3u and not answered and 'live-organized' in marks:
            keys(3, 'C', 3, 'C', 3, 'C', 4, 'C'); answered = True
        if 'searchIndex' in marks and ('guide' in marks or m3u):
            # Another pass may follow the one that just ended (series saved during it): read once more.
            time.sleep(45)
            return read_marks(adb('logcat', '-d', '-v', 'time', 'ReactNativeJS:V', '*:S').stdout.decode('utf-8', 'ignore').splitlines(), m3u)
    return read_marks(lines, m3u)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--runs', type=int, default=3)
    parser.add_argument('--avd', default='NexusPlayer_TV_Bench')
    parser.add_argument('--apk')
    parser.add_argument('--timeout-min', type=float, default=25)
    parser.add_argument('--json')
    parser.add_argument('--m3u', action='store_true')
    options = parser.parse_args()
    avd = adb('shell', 'getprop', 'ro.boot.qemu.avd_name').stdout.decode().strip()
    if avd != options.avd: sys.exit(f'Refused: the device is "{avd or "not an emulator"}", not the bench AVD "{options.avd}".')
    if options.apk: print(adb('install', '-r', options.apk).stdout.decode().strip().splitlines()[-1])
    runs = []
    for index in range(options.runs):
        marks = run_once(options.timeout_min, options.m3u)
        runs.append(marks)
        print(f'run {index + 1}: ' + ', '.join(f"{name} {value['at']}s" for name, value in marks.items()), flush=True)
    print('\nmedian (seconds from the start of the import, then the mark\'s own duration):')
    for name in M3U_MARKS if options.m3u else MARKS:
        values = [run[name] for run in runs if name in run]
        if values: print(f"  {name:14s} {statistics.median(v['at'] for v in values):7.1f}  {statistics.median(v['took'] for v in values):7.1f}  ({len(values)} runs)")
    if options.json:
        with open(options.json, 'w', encoding='utf-8') as out: json.dump(runs, out, indent=2)


if __name__ == '__main__':
    main()
