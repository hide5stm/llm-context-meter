import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';

const html = await readFile(new URL('../dist/popup.html', import.meta.url), 'utf8');
const dom = new JSDOM(html, {
  url: 'https://localhost/popup.html',
  runScripts: 'outside-only',
  pretendToBeVisual: true,
});

const store = {
  hardLimitSamples: [
    {
      at: Date.now(),
      conversationId: 'conv-1',
      model: 'GPT-6.2 Thinking',
      modelSlug: 'gpt-6-2-thinking',
      used: 614749,
      softLimit: 256000,
      hardLimit: 1050000,
      messageCount: 120,
      breakdown: [],
    },
  ],
};
const listeners = [];

function setStore(value) {
  const changes = {};
  for (const [key, next] of Object.entries(value)) {
    changes[key] = { oldValue: store[key], newValue: next };
  }
  Object.assign(store, value);
  for (const listener of listeners) listener(changes, 'local');
}

const chromeMock = {
  storage: {
    local: {
      async get(key) {
        if (typeof key === 'string') return { [key]: store[key] };
        return { ...store };
      },
      async set(value) {
        setStore(value);
      },
    },
    onChanged: {
      addListener(listener) {
        listeners.push(listener);
      },
      removeListener(listener) {
        const index = listeners.indexOf(listener);
        if (index >= 0) listeners.splice(index, 1);
      },
    },
  },
  runtime: {
    getManifest: () => ({ version: '0.1.0' }),
  },
};

dom.window.chrome = chromeMock;

const script = await readFile(new URL('../dist/popup.js', import.meta.url), 'utf8');
dom.window.eval(script);

await new Promise((resolve) => setTimeout(resolve, 100));

const doc = dom.window.document;
const plan = doc.getElementById('plan');
const effective = doc.getElementById('effective');

assert.equal(plan.options.length, 6, 'all plans should be listed');
assert.match(
  effective.textContent,
  /Plus/,
  `effective limit should mention Plus, got "${effective.textContent}"`,
);
assert.equal(
  doc.getElementById('auto-plan').checked,
  true,
  'auto plan detection should default on',
);
assert.equal(doc.getElementById('override-value').disabled, true, 'override input starts disabled');

const hardMode = doc.getElementById('hard-limit-mode');
assert.equal(hardMode.value, 'auto', 'hard limit mode should default to auto');
assert.equal(
  doc.getElementById('hard-limit-value').disabled,
  true,
  'hard custom input starts disabled',
);

const sampleList = doc.getElementById('sample-list');
assert.equal(sampleList.children.length, 1, 'stored hard-limit sample should be listed');
const useSample = sampleList.querySelector('button');
useSample.dispatchEvent(new dom.window.Event('click'));
await new Promise((resolve) => setTimeout(resolve, 100));

assert.equal(store.settings.hardLimitMode, 'custom', 'sample usage should switch to custom');
assert.equal(store.settings.hardLimitOverride, 614749, 'sample usage should set the hard limit');
assert.equal(hardMode.value, 'custom', 'hard mode UI should reflect the sample');

plan.value = 'pro';
plan.dispatchEvent(new dom.window.Event('change'));
await new Promise((resolve) => setTimeout(resolve, 100));

assert.equal(store.settings.plan, 'pro', 'plan change should be persisted');
assert.match(doc.getElementById('effective').textContent, /Pro/, 'effective limit should update');

const reset = doc.getElementById('reset-position');
reset.dispatchEvent(new dom.window.Event('click'));
await new Promise((resolve) => setTimeout(resolve, 100));
assert.equal(store.settings.position, null, 'position reset should persist null');
assert.match(reset.textContent, /リセット/, 'reset button should acknowledge the click');

console.log('Popup smoke test passed.');
process.exit(0);
