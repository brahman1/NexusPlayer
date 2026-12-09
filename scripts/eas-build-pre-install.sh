#!/usr/bin/env bash
# EAS hook (`npm run eas-build-pre-install`), run before `npm install`, `expo prebuild` and `pod install`.
# iOS and Apple TV builds: installs Rust, then builds the core into modules/nexus-core/NexusCoreFramework.xcframework,
# which `pod install` must find. Android builds do nothing here (see docs/RUST_CORE.md).
set -euo pipefail

if [ "${EAS_BUILD_PLATFORM:-}" != "ios" ]; then
  exit 0
fi

# The Rust used on the PC for clippy and the tests: the same compiler everywhere.
toolchain="${NEXUS_RUST_TOOLCHAIN:-1.100.1}"
if ! command -v rustup >/dev/null 2>&1 && [ ! -x "$HOME/.cargo/bin/rustup" ]; then
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain "$toolchain"
fi
export PATH="$HOME/.cargo/bin:$PATH"
rustup toolchain install "$toolchain" --profile minimal
rustup default "$toolchain"

# Device builds only, unless a profile asks for the simulator (`"env": { "NEXUS_CORE_SIMULATOR": "1" }`).
NEXUS_CORE_SIMULATOR="${NEXUS_CORE_SIMULATOR:-0}" bash "$(dirname "$0")/build-core-apple.sh"
