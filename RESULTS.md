# Mirage milestone results

**GO for stock Unkernel compatibility on the tested development host. NO-GO for Vercel deployment.** The MacBook Air M5 and Pixel 10 Pro XL were unavailable. The following data comes from an x86-64 Linux development host.

## Runtime choice

Stock Unkernel `0.3.0-261129-61519ce` booted its official Debian ARM64 guest. The Cactus 4.0.0 CLI started but rejected the Mirage image invocation. Its help lists text and audio. The official C API from the 4.2.2 ARM64 engine successfully ran Mirage inside the same stock guest. The stock guest baseline did not use the WebAssembly fallback. Unkernel required no changes.

The pinned Mirage weights occupy 21,611,043 bytes. One development-host download took 7.641 seconds. The archive preserves the checksum, raw outputs, and command timing.

| Control | Input | Model initialization | Page inference | Command wall time |
|---|---|---:|---:|---:|
| Native Linux x86-64 | Five pages | 64 ms | 1.59, 1.51, 1.38, 1.47, 1.60 s | 7.70 s |
| Unkernel on Node | Five pages | 477 ms | 32.15, 30.49, 26.66, 31.42, 34.04 s | 155.63 s |
| Unkernel in Chromium | Five pages | 985 ms | 28.09, 24.31, 24.99, 30.77, 39.48 s | 149.26 s |
| Unkernel in Chromium | One smoke image | 534 ms | 20.07 s | 20.84 s |

The browser smoke test returned the exact text `Mirage test page 01`. The browser recorded no external requests in either localhost run. It did fetch local runtime and guest assets. The guest had no default network route, and the SDK configuration omitted guest networking.

## Five-page accuracy

All three five-page controls produced the following scores in model output order:

| Page | CER | WER |
|---|---:|---:|
| 1 | 37.23% | 40.00% |
| 2 | 1.01% | 6.67% |
| 3 | 0.98% | 5.56% |
| 4 | 0.00% | 0.00% |
| 5 | 0.00% | 0.00% |
| Document | 7.47% | 10.00% |

Mirage put the second line before the first on page 1. It omitted terminal punctuation on pages 2 and 3. Raw output preserves both effects.

## Limits

The native control peaked at 123,232 KiB RSS. Comparable guest and browser memory measurements remain open. These runs exclude PDF rasterization from command timing. The Pixel's warm 30-second target and the three target-device measurements remain open. Neither the smoke test nor the Node control qualifies as a target-device result.

An independent review confirmed that the first exact-text result establishes guest compatibility only. The review also identified gaps in controlled input validation, checksum portability, browser timeout, and HTTP range handling. The current probe bounds file reads and validates dimensions. Fixture checksums use Python, and the local runner validates ranges and uses an abort signal during fetch and guest execution.

## Official Cactus WebAssembly control

The follow-up used the same Cactus 4.2.2 engine release, exact 21,611,043-byte Mirage weights, verified text, and five RGB pages. Headless Chromium ran the official browser WebAssembly asset on the same Linux host. These were separate runs.

| Metric | Official Cactus WebAssembly |
|---|---:|
| Model initialization | 284 ms |
| Five-page warm time | 11.68 s |
| Per-page inference | 3.08, 2.87, 1.76, 1.90, 2.07 s |
| Document CER | 7.47% |
| Document WER | 10.00% |
| Highest observed linear memory capacity | 129,695,744 bytes |
| External browser requests observed | 0 |

The waveform and tool-call trials also ran against native Linux, stock Unkernel in Chromium, and official Cactus WebAssembly. Whistle returned the exact reference sentence in each run. Needle matched two of three expected calls in each run. It chose file metadata for the requested text read. The app requires per-call approval, and the benchmarks preserve that mismatch.

| Control | Whistle inference | Needle per prompt |
|---|---:|---:|
| Native Linux | 118 ms | 291, 125, 118 ms |
| Stock Unkernel in Chromium | 9.53 s | 28.73, 12.64, 12.03 s |
| Official Cactus WebAssembly | 772 ms | 2.29, 0.95, 0.95 s |

The WebAssembly Whistle row uses the updated 16-bit PCM decoder. Earlier browser records used Chrome's audio decoder on the same 16 kHz mono PCM fixture. All declared timings include the C API call only in the per-inference columns. The local browser tests and native preparation script are included. For device instructions and remaining release gaps, see DEVICE_TEST.md.
