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

Run the invoice and tool-policy tests with `npm test`. With the loopback server and Chrome available, run `npm run test:browser` for the browser smoke test. It starts a separate Chrome profile for the persistence and erase checks. See [device test notes](DEVICE_TEST.md) and [development benchmark results](RESULTS.md) for the original test setup. The local captures and runtime downloads stay outside Git.

## Review a sample invoice

Extract the invoice, then select **Check invoice**. The checks cover the sample CAD layout, required fields, and arithmetic. The app routes missing or inconsistent values to **Needs manual review**. **Ready for review** still requires a person to review the original.

Select **Compare Needle suggestion** to compare the model with the checks. The suggestion has no effect on the review outcome or workspace files.

Production remains **NO-GO**. The fixed benchmark completed on both runtimes. In the file-tool test, Needle chose the expected tool for two of three prompts on each runtime. The fx launcher in Flatfish’s Unkernel guest needs network access to install the binary. The guest starts with networking disabled.

## Licenses and third-party notices

Flatfish's own source code is licensed under the MIT License (see [LICENSE](LICENSE)). Third-party components and their
license texts are listed in [THIRD-PARTY.md](THIRD-PARTY.md). In particular, the optional
Unkernel guest runtime is `MIT AND GPL-2.0-only`: its SDK is MIT-licensed, while its own code
and guest GL renderer are GPL-2.0-or-later. See `licenses/` for the full texts.
