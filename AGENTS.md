# Flatfish

## Agent skills

- [GitHub issue tracker](docs/agents/issue-tracker.md)
- [Domain documentation](docs/agents/domain.md)

On `feature/offline-invoices-v1`, issues #2–#5 are the approved v1 specs. Work one issue at a time and review each diff against its acceptance criteria and repository standards with `code-review` before merge. Use `tdd` at the public behavior described in the issues. Reopen an approved decision only when a repository conflict or a blocking gap requires it. Validate the end-to-end save criterion from #2 with #3's persistence flow and validate #3's offline behavior after #4's initial setup is available.

Keep the packaged Unkernel worker and runtime unchanged for v1. Use Cactus WebAssembly for #4's offline OCR acceptance test. Issues #6 and #7 are post-v1 and each starts on its own branch from `main`. Start #7 after #6 merges.

Follow the setup and unit test commands in `README.md` and the device checks in `DEVICE_TEST.md`. The checked-in `tests/browser-smoke.mjs` also requires `playwright-core` and a Chrome or Chromium executable specified with `CHROMIUM_PATH`. Run it while `node serve.mjs` is serving the prepared workspace on port 8080.
