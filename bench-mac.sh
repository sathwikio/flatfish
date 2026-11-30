#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
if [[ "$(uname -s)" != Darwin || "$(uname -m)" != arm64 ]]; then
    echo 'Run this benchmark on an Apple Silicon Mac.' >&2
    exit 2
fi
wheel=cactus_runtime-4.2.2-py3-none-macosx_11_0_arm64.whl
root=https://huggingface.co/Cactus-Compute/cactus/resolve/7a7cdaecce37d83bea9060a1b8be81daba02c00c/releases/4.2.2
mkdir -p mac-assets
if [[ ! -f "mac-assets/$wheel" ]]; then
    curl -fLsS --retry 2 --max-time 180 "$root/python/$wheel?download=true" -o "mac-assets/$wheel.partial"
    mv "mac-assets/$wheel.partial" "mac-assets/$wheel"
fi
python3 - "mac-assets/$wheel" <<'PY'
import hashlib
import sys
from pathlib import Path
from zipfile import ZipFile

wheel = Path(sys.argv[1])
expected = '093fc9d88ca1794d10a6e8e50435d013e2e18c25be571bdbda3da822a886c5a2'
if hashlib.sha256(wheel.read_bytes()).hexdigest() != expected:
    raise SystemExit('macOS Cactus runtime checksum mismatch')
with ZipFile(wheel) as archive:
    Path('mac-assets/libcactus.dylib').write_bytes(archive.read('cactus/libcactus.dylib'))
PY
clang -O2 -Wall -Wextra -I . mirage-probe.c -L mac-assets -lcactus -o mac-assets/mirage-probe
out=$(mktemp -d "results/mac-native.XXXXXX")
sw_vers > "$out/environment.txt"
uname -m >> "$out/environment.txt"
DYLD_LIBRARY_PATH="$PWD/mac-assets" /usr/bin/time -l ./mac-assets/mirage-probe \
    mirage.cact 1190 1684 fixture/page-{1,2,3,4,5}.rgb > "$out/raw.jsonl" 2> "$out/timing.txt"
python3 score.py fixture/reference.json "$out/raw.jsonl" > "$out/accuracy.json"
printf 'Saved benchmark results at %s\n' "$out"
clang -O2 -Wall -Wextra -I . '-DINPUT="mac-assets/input/"' workspace/guest-bridge.c \
    -L mac-assets -lcactus -o mac-assets/model-bridge
DYLD_LIBRARY_PATH="$PWD/mac-assets" python3 bench-native-models.py mac-assets/model-bridge mac-assets/input > "$out/other-models.json"
