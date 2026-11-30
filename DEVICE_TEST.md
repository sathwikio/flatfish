# Cactus Workspace device test

This is a local test build. The deployment decision remains NO-GO. The build uses stock Unkernel with the official Cactus ARM64 shared library as the default. Select the official Cactus WebAssembly runtime explicitly for a separate run. The app does not switch runtimes for you.

## Prepare on the Mac

Install Node.js 24, Python 3, Zig, and the Xcode Command Line Tools. Extract the archive and enter `mirage-feasibility`. Run:

```sh
./prepare.sh
node serve.mjs
```

The first command downloads and verifies pinned assets and builds the guest bridge. The second serves the test on loopback. Open **http://127.0.0.1:8080/workspace/index.html** in the Mac browser. Keep the server running.

Run `./bench-mac.sh` from a second terminal for the Apple Silicon native controls. It uses the matching Cactus shared library and the same fixtures. Results go into a new folder under `results`.

## Open the test on the Pixel

Use Android Platform Tools on the Mac and a USB connection authorized for debugging on the Pixel. Run `adb reverse tcp:8080 tcp:8080`. Open **http://127.0.0.1:8080/workspace/index.html** in Chrome on the Pixel. The app uses the phone's browser and CPU for inference. The Mac only serves assets. Android USB forwarding and the Pixel browser remain unverified in this development session.

Remove forwarding with `adb reverse --remove tcp:8080` after the test.

## Run the benchmarks

1. Open **Unkernel benchmark** and download its raw JSON after the run.
2. Open **WebAssembly benchmark** and run the same five RGB pages.
3. Open **Whistle and Needle benchmarks** and run both runtime options.
4. In the workspace, load Mirage and select `fixture/scan.pdf`.
5. Select **Run loaded model** immediately to measure the warm PDF workflow.
6. Export the raw JSON and record the browser version and device.
7. Repeat the PDF run with the other runtime and keep both results.

The fixed RGB tests exclude PDF rasterization. The workspace report records both run-to-result and file-selection-to-result time. The second value includes the wait before you press Run. Use the workspace figure to assess the Pixel's 30-second target.

The MIRAGE fixture reference is `fixture/reference.json`. To score a browser download, extract the stock guest command's final `stdout` as JSON lines, or write each WebAssembly `pages[].raw` string as one line. Run `python3 score.py fixture/reference.json raw.jsonl`. The scoring script folds whitespace and preserves line order and punctuation.

Use `fixture/whistle.wav` and `fixture/whistle-reference.txt` for Whistle. The clip contains synthetic speech at 16 kHz. Needle uses the fixed prompts and expected calls in `fixture/needle.json`. The benchmark displays proposals and leaves tools unexecuted.

## Check the workspace

- Load a model, unload it, and reload it with the model download blocked. Confirm the cached weights suffice.
- Save a file and a result to Unkernel. Reload the page and list saved files. Make sure the app does not reload a model.
- Load Mirage or Whistle and disconnect the browser from external networking. Use the image or WAV fixture.
- In the Needle panel, inspect the proposed tool and arguments before approval. Approve only the intended call.
- Use **Stop workspace** during a task. Cancel the erase, reload, and verify the saved file still exists. Repeat and approve erasure.
- Export a result before erasure and verify that the exported copy still exists outside the workspace.

## Known release gaps

- The original fx interface is absent. The distinct screen uses a stock guest command panel. It does not simulate fx.
- The integrated guest browser is absent. The regular GitHub tab is an explicit fallback. The app does not pass any file or credential to that tab.
- Git installation requires a compatible WSS relay and access to the guest's Debian repositories. This app's Git install control, relay, and private GitHub repository flow remain unverified. The supplied server has no relay. Git commands run only in the guest shell.
- Whistle file input supports 16-bit PCM WAV. Other audio containers are unverified. Files up to 64 MiB and PDFs up to 100 pages are allowed in the test workspace.
- Guest and browser memory measurements differ. WebAssembly results record linear memory capacity. Native RSS and device process memory are separate measures.
- The target-device results and a complete release acceptance matrix are still open. The archive contains no Vercel deployment.
