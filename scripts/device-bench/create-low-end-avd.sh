#!/bin/bash
# A low-end Android TV emulator: 1 GB of memory and 2 cores, like a Fire TV Stick Lite. It stands in for
# the reference boxes nobody buys. It brings the memory pressure of such a box, not its speed: an x86
# core of a PC stays several times faster than a box's Cortex-A53, so its times are a lower bound.
# Usage: bash scripts/device-bench/create-low-end-avd.sh [source AVD=NexusPlayer_TV_Bench]
set -e
SOURCE=${1:-NexusPlayer_TV_Bench}
NAME=NexusPlayer_TV_LowEnd
AVD_HOME="$HOME/.android/avd"
[ -f "$AVD_HOME/$SOURCE.avd/config.ini" ] || { echo "No AVD $SOURCE"; exit 1; }
[ -e "$AVD_HOME/$NAME.avd" ] && { echo "$NAME exists already"; exit 0; }
mkdir -p "$AVD_HOME/$NAME.avd"
sed -E -e 's/^hw\.ramSize=.*/hw.ramSize=1024/' -e 's/^hw\.cpu\.ncore=.*/hw.cpu.ncore=2/' -e "s/^AvdId=.*/AvdId=$NAME/" -e "s/^avd\.ini\.displayname=.*/avd.ini.displayname=$NAME/" \
  "$AVD_HOME/$SOURCE.avd/config.ini" > "$AVD_HOME/$NAME.avd/config.ini"
# Its folder is here, whatever the source's .ini says (a path of another disk may no longer exist).
DIR=$(cd "$AVD_HOME/$NAME.avd" && (cygpath -w "$PWD" 2>/dev/null || pwd))
sed -E -e "s#$SOURCE#$NAME#g" -e '/^path=/d' "$AVD_HOME/$SOURCE.ini" > "$AVD_HOME/$NAME.ini"
echo "path=$DIR" >> "$AVD_HOME/$NAME.ini"
grep -E '^hw\.(ramSize|cpu\.ncore)=' "$AVD_HOME/$NAME.avd/config.ini"
echo "Created $NAME. Start it with: emulator -avd $NAME"
