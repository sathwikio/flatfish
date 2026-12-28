# Flatfish

Flatfish is a local browser workspace for extracting text from documents. Digital PDFs use their embedded text first. Mirage reads scans and images through Cactus WebAssembly or stock Unkernel.

## Run on a Mac

Install Node.js 24 or newer, Python 3, Zig, and the Xcode Command Line Tools. From the repository root, run:

```sh
bash prepare.sh
node serve.mjs
```

Open [the workspace](http://127.0.0.1:8080/workspace/index.html) in Chrome. Preparation downloads the pinned runtime assets and builds the ARM64 guest helpers. It also expands the compressed synthetic RGB fixtures and verifies their original checksums.

The `fixture/` directory includes an image-only scan and a digital supplier invoice. Use the invoice to check PDF text extraction. Its expected total is CAD 242.95, with quantities 24, 8, and 12.

Run the tool-policy tests with `node --test tests/tools.test.mjs`. See [device test notes](DEVICE_TEST.md) and [development benchmark results](RESULTS.md) for the original test setup. The local captures and runtime downloads stay outside Git.

Production remains **NO-GO**. The D1 benchmark correction still needs verification. Invoice decision routing and fx orchestration remain open.

## Public demo

The `public-demo/` directory contains the static browser demo. Build it with:

```sh
cd public-demo
npm install
npm run build
```

The build downloads the pinned Cactus runtime, models and Unkernel library, verifies their
checksums, and writes `public-demo/dist/`. It copies the Unkernel SDK files along with
`LICENSE`, `LICENSE-MIT` and `THIRD-PARTY.md` into `dist/vendor/unkernel/`, and ships
Flatfish's MIT license as `dist/LICENSE.txt`. Run `npm run verify-licenses` inside
`public-demo/` after building to check the notices and that the redistributed Unkernel files
are byte-identical to the pinned npm package.

## Licenses and third-party notices

Flatfish's own source code is licensed under the MIT License (see [LICENSE](LICENSE)). Third-party components and their
license texts are listed in [THIRD-PARTY.md](THIRD-PARTY.md). In particular, the Unkernel
runtime is `MIT AND GPL-2.0-only`: its SDK is MIT-licensed, while its own code and guest GL
renderer (`virgl.mjs`, `virgl.wasm`) are GPL-2.0-or-later. The public demo's
`third-party.txt` lists the notices shipped with the built site.
