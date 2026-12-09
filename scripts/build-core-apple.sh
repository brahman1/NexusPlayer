#!/usr/bin/env bash
# Builds the Rust core (core/) for iPhone and iPad, or for Apple TV, into
# modules/nexus-core/NexusCoreFramework.xcframework, which NexusCore.podspec links. Needs a Mac with Xcode and rustup.
#
# ubrn's own `build ios` only knows iOS targets, hence this script: one static library per target, then one
# xcframework. The module's TypeScript and C++ bindings are not regenerated here: they are tracked by git
# (`npm run core:android` regenerates them after any change to an exported function).
#
#   EXPO_TV=1                Apple TV (aarch64-apple-tvos); otherwise iPhone and iPad (aarch64-apple-ios).
#   NEXUS_CORE_SIMULATOR=0   no simulator slice (aarch64-apple-ios-sim or aarch64-apple-tvos-sim), as on EAS.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
framework="$root/modules/nexus-core/NexusCoreFramework.xcframework"

# The minimum system of React Native 0.86 (min_ios_version_supported), read by rustc and by the C compiler of SQLite.
if [ "${EXPO_TV:-0}" = "1" ]; then
  device=aarch64-apple-tvos
  simulator=aarch64-apple-tvos-sim
  export TVOS_DEPLOYMENT_TARGET="${TVOS_DEPLOYMENT_TARGET:-15.1}"
else
  device=aarch64-apple-ios
  simulator=aarch64-apple-ios-sim
  export IPHONEOS_DEPLOYMENT_TARGET="${IPHONEOS_DEPLOYMENT_TARGET:-15.1}"
fi

targets=("$device")
if [ "${NEXUS_CORE_SIMULATOR:-1}" = "1" ]; then
  targets+=("$simulator")
fi

if command -v rustup >/dev/null 2>&1; then
  rustup target add "${targets[@]}"
fi

libraries=()
for target in "${targets[@]}"; do
  echo "nexus-core: building for $target"
  cargo build --manifest-path "$root/core/Cargo.toml" --locked --release --target "$target"
  libraries+=(-library "$root/core/target/$target/release/libnexus_core.a")
done

rm -rf "$framework"
xcodebuild -create-xcframework "${libraries[@]}" -output "$framework"
echo "nexus-core: $framework (${targets[*]})"
