#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

engine_revision=7a7cdaecce37d83bea9060a1b8be81daba02c00c
engine_url="https://huggingface.co/Cactus-Compute/cactus/resolve/$engine_revision/releases/4.2.2"
wheel=cactus_runtime-4.2.2-py3-none-manylinux2014_aarch64.whl

download() {
    if [[ -f "$2" ]]; then return; fi
    curl -fLsS --retry 2 --connect-timeout 10 --max-time 180 "$1" -o "$2.partial"
    mv "$2.partial" "$2"
}
download "$engine_url/python/$wheel?download=true" "$wheel"
download "$engine_url/linux-arm64/cactus.h" cactus.h
download "https://huggingface.co/Cactus-Compute/mirage/resolve/76c1e9e53381aca8fc3843c636216c96ff220122/mirage.cact?download=true" mirage.cact
download "https://huggingface.co/Cactus-Compute/whistle/resolve/88cb00eeb8928ddbcd410b491584f938ba030b07/whistle.cact?download=true" whistle.cact
download "https://huggingface.co/Cactus-Compute/needle3/resolve/d6c7d6a2e9655505e0f8e23339356dd1705900eb/needle3.cact?download=true" needle3.cact
mkdir -p vendor/cactus
download "$engine_url/wasm/cactus.js?download=true" vendor/cactus/cactus.js
download "$engine_url/wasm/cactus.wasm?download=true" vendor/cactus/cactus.wasm
python3 - "$wheel" <<'PY'
import hashlib
import sys
from pathlib import Path
from zipfile import ZipFile

wheel = Path(sys.argv[1])
checksums = {
    Path('whistle.cact'): 'b6e02f048568ac5d01a2042556c658061e699acbc0aa2a1439f52f3d461dffeb',
    Path('needle3.cact'): 'c9d915eca282ed42d1a09b143b592adb4cc6744ffe2d294adf5cfc5548170c38',
    Path('vendor/cactus/cactus.js'): '5c86183d227d5a4a82f7cc80079fff3d85543841c7086a357953218a4a7f0912',
    Path('vendor/cactus/cactus.wasm'): '97e7cd983709da956bd9a9baf53ca452d4c82c78a128ca04ec5676310e554b39',
    Path('cactus.h'): '79d1afac0ae2945590b55253de71a69c4e8ac79bd4e7d5d53bafd4ece36bab1b',
    wheel: '835f97473f618e9c78d0453c71bada103aa67cdae5f7b12b425414cf8e8bed7d',
    Path('mirage.cact'): '4249a0f7515272ff76b9414bec17d7e7daf84b15b66c7fb4f17fce1e66f9f237',
}
for path, expected in checksums.items():
    if hashlib.sha256(path.read_bytes()).hexdigest() != expected:
        raise SystemExit(f'Checksum mismatch: {path}')
with ZipFile(wheel) as archive:
    Path('libcactus.so').write_bytes(archive.read('cactus/libcactus.so'))
PY
zig cc -target aarch64-linux-gnu -O2 -Wall -Wextra -I . mirage-probe.c -L . -lcactus -o mirage-probe
zig cc -target aarch64-linux-gnu -O2 -Wall -Wextra -I . workspace/guest-bridge.c -L . -lcactus -o guest-bridge
npm ci
node --input-type=module <<'JS'
import { copyFile } from 'node:fs/promises';
import { fetchDistro } from 'unkernel/node';

const path = await fetchDistro('debian');
await copyFile(path, 'debian.erofs');
JS
python3 - <<'PY_CHECKSUM'
import hashlib
from pathlib import Path
import gzip

for compressed in Path('fixture').glob('*.rgb.gz'):
    output = compressed.with_suffix('')
    if not output.exists():
        output.write_bytes(gzip.decompress(compressed.read_bytes()))

for line in Path('fixture/checksums.txt').read_text().splitlines():
    expected, name = line.split(maxsplit=1)
    if hashlib.sha256(Path(name).read_bytes()).hexdigest() != expected:
        raise SystemExit(f'Checksum mismatch: {name}')
    print(f'{name}: OK')
PY_CHECKSUM
