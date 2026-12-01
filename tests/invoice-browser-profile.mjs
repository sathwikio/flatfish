import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const url = 'http://127.0.0.1:8080/workspace/index.html';

export async function openInvoiceProfile(userDataDir, { offline = false, configure } = {}) {
  const context = await chromium.launchPersistentContext(userDataDir, {
    executablePath: process.env.CHROMIUM_PATH,
    ...(offline ? { proxy: { server: 'http://127.0.0.1:1', bypass: '127.0.0.1' } } : {}),
  });
  try {
    const page = context.pages()[0] ?? await context.newPage();
    if (offline) {
      const probe = await context.newPage();
      try {
        await assert.rejects(probe.goto('https://example.com'), /ERR_PROXY_CONNECTION_FAILED/);
      } finally {
        await probe.close();
      }
    }
    // A restored tab must not compete with the test tab for the workspace lock.
    for (const tab of context.pages()) if (tab !== page) await tab.close();
    await configure?.(context);
    assert.equal((await page.goto(url)).status(), 200);
    await page.getByRole('status').filter({ hasText: 'Workspace ready' }).waitFor({ timeout: 10000 });
    return { context, page };
  } catch (error) {
    await context.close();
    throw error;
  }
}

export async function quitInvoiceProfile(context, page) {
  await page.goto('about:blank');
  await context.close();
}
