"""Refresh of an Xtream source measured on an Android TV emulator, against the fake Xtream server.

Usage (from the project root, after measure-first-import.py left an imported source on the bench AVD):
  python scripts/device-bench/measure-refresh.py [--runs 3] [--avd NexusPlayer_TV_Bench] [--apk path]

Keeps the app's data: `--apk` installs over the app (`install -r`), so two builds refresh the same stored
catalog. Opens the Sources screen (nexusplayer://library), then Manage and Refresh on the first source,
and reads the `perf:import:refresh-*` marks and the memory marks from logcat. Refuses any device whose
AVD name is not the bench one.
"""
import argparse, json, os, re, statistics, subprocess, sys, time

ADB = os.path.expandvars(r'$LOCALAPPDATA/Android/Sdk/platform-tools/adb.exe') if os.name == 'nt' else 'adb'
APP = 'com.nexusplayer.app'
MARKS = ['refresh-downloaded', 'refresh-episodes', 'refresh-saved', 'refresh-done']


def adb(*args, **kw):
    return subprocess.run([ADB, *args], capture_output=True, **kw)


def key(name, pause=1.0):
    adb('shell', 'input', 'keyevent', 'KEYCODE_' + name)
    time.sleep(pause)


def logcat():
    return adb('logcat', '-d', '-v', 'time', 'ReactNativeJS:V', '*:S').stdout.decode('utf-8', 'ignore').splitlines()


def run_once(timeout_min):
    adb('shell', 'am', 'force-stop', APP)
    adb('shell', 'monkey', '-p', APP, '-c', 'android.intent.category.LEANBACK_LAUNCHER', '1')
    # Startup work (catalog, guide) settles before the refresh starts.
    time.sleep(40)
    adb('logcat', '-c')
    adb('shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', 'nexusplayer://library', APP)
    time.sleep(5)
    key('DPAD_RIGHT'); key('DPAD_CENTER', 2)   # Manage
    key('DPAD_RIGHT'); key('DPAD_CENTER')      # Refresh
    deadline, found, heap, rust = time.time() + timeout_min * 60, {}, 0, 0
    while time.time() < deadline and 'refresh-done' not in found:
        time.sleep(5)
        for line in logcat():
            match = re.search(r'perf:import:(refresh-[a-z]+) (\d+)ms(.*)', line)
            if match and match.group(1) in MARKS: found[match.group(1)] = {'took': round(int(match.group(2)) / 1000, 1), 'detail': match.group(3).strip()}
            memory = re.search(r'"heapMb":(\d+).*"rustMb":(\d+)', line)
            if memory: heap, rust = max(heap, int(memory.group(1))), max(rust, int(memory.group(2)))
        if any('Unable to sync' in line or 'Synchronisation Xtream impossible' in line for line in logcat()): break
    found['peak'] = {'heapMb': heap, 'rustMb': rust}
    return found


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--runs', type=int, default=3)
    parser.add_argument('--avd', default='NexusPlayer_TV_Bench')
    parser.add_argument('--apk')
    parser.add_argument('--timeout-min', type=float, default=10)
    parser.add_argument('--json')
    options = parser.parse_args()
    avd = adb('shell', 'getprop', 'ro.boot.qemu.avd_name').stdout.decode().strip()
    if avd != options.avd: sys.exit(f'Refused: the device is "{avd or "not an emulator"}", not the bench AVD "{options.avd}".')
    if options.apk: print(adb('install', '-r', options.apk).stdout.decode().strip().splitlines()[-1])
    runs = []
    for index in range(options.runs):
        marks = run_once(options.timeout_min)
        runs.append(marks)
        print(f'run {index + 1}: ' + ', '.join(f"{name} {value['took']}s" for name, value in marks.items() if name in MARKS) + f"; peak {marks['peak']}", flush=True)
        if 'refresh-saved' in marks: print(f"  {marks['refresh-saved']['detail']}")
    print('\nmedian (seconds; refresh-saved is the writing alone, refresh-done the whole refresh):')
    for name in MARKS:
        values = [run[name]['took'] for run in runs if name in run]
        if values: print(f'  {name:18s} {statistics.median(values):7.1f}  ({len(values)} runs)')
    if options.json:
        with open(options.json, 'w', encoding='utf-8') as out: json.dump(runs, out, indent=2)


if __name__ == '__main__':
    main()
