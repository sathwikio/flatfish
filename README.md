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

## Prepare invoice processing for offline use

With the internet available, run the setup commands above and open Flatfish in the Chrome profile you plan to use. In **Offline invoice setup**, select **Prepare offline invoice processing**. No invoice is needed for setup. Flatfish checks the locally served PDF and image readers, the browser SQLite database and Cactus WebAssembly. It verifies and caches the Mirage model in this Chrome profile.

Once Flatfish reports **Ready for offline invoice processing**, you can disconnect from the internet. Keep the Flatfish server running on localhost and reopen the same Chrome profile. Select **Official Cactus WebAssembly** to extract scanned invoices. Reviewed invoices and their raw text are saved to the profile’s SQLite database.

Run the tool-policy tests with `node --test tests/tools.test.mjs`. See [device test notes](DEVICE_TEST.md) and [development benchmark results](RESULTS.md) for the original test setup. The local captures and runtime downloads stay outside Git.

Production remains **NO-GO**. The D1 benchmark correction still needs verification. Invoice decision routing and fx orchestration remain open.

## Licenses and third-party notices

Flatfish's own source code is licensed under the MIT License (see [LICENSE](LICENSE)). Third-party components and their
license texts are listed in [THIRD-PARTY.md](THIRD-PARTY.md). In particular, the optional
Unkernel guest runtime is `MIT AND GPL-2.0-only`: its SDK is MIT-licensed, while its own code
and guest GL renderer are GPL-2.0-or-later. See `licenses/` for the full texts, and
`.agents/skills/LICENSE` for the MIT notice covering the agent skills copied from
`mattpocock/skills`.
