# Third-party notices — Flatfish

Flatfish's own source code is not licensed by this file; no project-wide license has been
granted yet. This file lists the third-party components that Flatfish uses or redistributes
and where their license texts are kept.

## Components

| Component | Version / revision | License | Source | License text |
| --- | --- | --- | --- | --- |
| PDF.js (`pdfjs-dist`) | 5.4.624 | Apache-2.0 | https://github.com/mozilla/pdf.js | `licenses/Apache-2.0.txt` |
| Cactus Runtime | 4.2.2 (engine revision `7a7cdaecce37d83bea9060a1b8be81daba02c00c`) | Apache-2.0 | https://github.com/cactus-compute/cactus · https://huggingface.co/Cactus-Compute/cactus | `licenses/Apache-2.0.txt` |
| Mirage, Whistle, Needle 3 model weights | pinned revisions in `prepare.sh` | Apache-2.0 | https://huggingface.co/Cactus-Compute/mirage · https://huggingface.co/Cactus-Compute/whistle · https://huggingface.co/Cactus-Compute/needle3 | `licenses/Apache-2.0.txt` |
| Unkernel (`unkernel`) | 0.3.0-261129-61519ce | `MIT AND GPL-2.0-only` (SDK and page MIT; unkernel's own code and guest GL renderer GPL-2.0-or-later) | https://github.com/pithings/unkernel/tree/v0.3.0-261129-61519ce | `licenses/Unkernel-MIT.txt`, `licenses/GPL-2.0.txt`, `licenses/unkernel-THIRD-PARTY.md` |

| SQLite WASM (`@sqlite.org/sqlite-wasm`) | 3.54.1-build1 | Apache-2.0 (SQLite itself is in the public domain) | https://github.com/sqlite/sqlite-wasm | `licenses/Apache-2.0.txt` |
| Agent skills (`.agents/skills/`) | copied from `mattpocock/skills` commit `fe3b143d813e0d9f0b22531e4e4c5f239745d643` | MIT | https://github.com/mattpocock/skills | `.agents/skills/LICENSE` |

### Notes on Unkernel

The npm package `unkernel@0.3.0-261129-61519ce` declares `MIT AND GPL-2.0-only`. Its
`THIRD-PARTY.md` states that unkernel's own code is GPL-2.0-or-later, its SDK and page are
MIT, and the guest GL renderer (`virgl.mjs`, `virgl.wasm`) is GPL-2.0-or-later. Unkernel is
installed from npm for local development and is not checked into this repository. Any build
that redistributes Unkernel files (for example the `public-demo` build) must include the GPL
license text (`licenses/GPL-2.0.txt`) and the upstream `THIRD-PARTY.md` alongside
`LICENSE-MIT`, and must make the corresponding source available from the upstream links above.

## Runtime downloads

`prepare.sh` downloads pinned runtime assets and verifies SHA-256 checksums before use. The
downloaded binaries, wheels, models, and guest images are not committed to this repository.
The Debian guest image is distributed under Debian's licenses; see
https://www.debian.org/legal/licenses/.

## Assets

All fixtures and sample documents in this repository are synthetic (generated test data).
