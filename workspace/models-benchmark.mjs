import { workerClient } from './rpc.mjs';
import { models, modelURL, verifyModel } from './models.mjs';
import { audioSamples, localDownload } from './files.mjs';
import { approvedCall, tools } from './tools.mjs';

const output = document.querySelector('#output');
const run = document.querySelector('#run');
const save = document.querySelector('#save');

async function fetchFixture(path, signal) {
  const response = await fetch('../fixture/' + path, { signal });
  if (!response.ok) throw new Error('Fixture unavailable: ' + path);
  return response;
}

run.onclick = async () => {
  run.disabled = true;
  save.disabled = true;
  const target = document.querySelector('#target').value;
  const results = [];
  const report = { target, userAgent: navigator.userAgent, results };
  const signal = AbortSignal.timeout(240000);
  let client;
  try {
    for (const name of ['Whistle', 'Needle']) {
      client = workerClient(target === 'guest'
        ? new Worker('./guest-worker.mjs', { type: 'module' })
        : new Worker('./cactus-worker.js'));
      const interrupt = () => client.close();
      signal.addEventListener('abort', interrupt, { once: true });
      try {
        if (target === 'guest') await client.call('boot', { benchmark: true });
        output.textContent = 'Loading ' + name;
        const started = performance.now();
        const weightResponse = await fetch(modelURL(name), { cache: 'no-store', signal });
        if (!weightResponse.ok) throw new Error('Model asset: HTTP ' + weightResponse.status);
        const weights = new Uint8Array(await weightResponse.arrayBuffer());
        await verifyModel(name, weights);
        const weightReadMs = performance.now() - started;
        const modelBytes = weights.byteLength;
        const loaded = await client.call('load', { weights, mask: models[name].mask }, [weights.buffer]);
        const record = { name, modelBytes, weightReadMs, ...loaded, trials: [] };
        results.push(record);
        if (name === 'Whistle') {
          const file = await (await fetchFixture('whistle.wav', signal)).blob();
          const inputStart = performance.now();
          const samples = await audioSamples(file, signal);
          const response = await client.call('transcribe', { samples }, [samples.buffer]);
          record.trials.push({ ...response, totalMs: performance.now() - inputStart });
        } else {
          const prompts = await (await fetchFixture('needle.json', signal)).json();
          for (const { prompt, expected } of prompts) {
            const inputStart = performance.now();
            const response = await client.call('propose', { prompt, tools });
            let actual;
            try {
              const validated = approvedCall(response.raw);
              actual = { name: validated.name, arguments: validated.args };
            } catch (error) { actual = { error: error.message }; }
            record.trials.push({ prompt, expected, actual,
              match: JSON.stringify(actual) === JSON.stringify(expected), ...response,
              totalMs: performance.now() - inputStart });
          }
        }
      } finally {
        signal.removeEventListener('abort', interrupt);
        client.close();
      }
    }
  } catch (error) {
    report.error = String(error);
  } finally {
    output.dataset.finished = 'true';
    output.textContent = JSON.stringify(report, null, 2);
    run.disabled = false;
    save.disabled = false;
  }
};
save.onclick = () => localDownload(new Blob([output.textContent], { type: 'application/json' }), 'cactus-model-benchmarks.json');
