import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';

const html = await readFile(new URL('../dist/popup.html', import.meta.url), 'utf8');
const dom = new JSDOM(html, {
  url: 'https://localhost/popup.html',
  runScripts: 'outside-only',
  pretendToBeVisual: true,
});

let createdTabUrl = '';
const store = {
  hardLimitSamples: [
    {
      at: Date.now(),
      provider: 'chatgpt',
      conversationId: 'conv-1',
      model: 'GPT-6.2 Thinking',
      modelSlug: 'gpt-6-2-thinking',
      used: 614749,
      softLimit: 256000,
      hardLimit: 1050000,
      messageCount: 120,
      breakdown: [],
    },
    {
      at: Date.now() - 1000,
      provider: 'claude',
      conversationId: 'conv-2',
      model: 'Claude Sonnet 5.5',
      modelSlug: 'claude-sonnet-5-5',
      used: 500000,
      softLimit: 950000,
      hardLimit: 1000000,
      messageCount: 80,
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
      async remove(key) {
        const keys = Array.isArray(key) ? key : [key];
        const changes = {};
        for (const item of keys) {
          changes[item] = { oldValue: store[item], newValue: undefined };
          delete store[item];
        }
        for (const listener of listeners) listener(changes, 'local');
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
    getURL: (path) => `chrome-extension://test/${path}`,
  },
  tabs: {
    create: (options) => {
      createdTabUrl = options.url;
    },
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

assert.equal(
  store.settings.providers.chatgpt.hardLimitMode,
  'custom',
  'sample usage should switch ChatGPT to custom',
);
assert.equal(
  store.settings.providers.chatgpt.hardLimitOverride,
  614749,
  'sample usage should set the ChatGPT hard limit',
);
assert.equal(hardMode.value, 'custom', 'hard mode UI should reflect the sample');

plan.value = 'pro';
plan.dispatchEvent(new dom.window.Event('change'));
await new Promise((resolve) => setTimeout(resolve, 100));

assert.equal(store.settings.providers.chatgpt.plan, 'pro', 'plan change should be persisted');
assert.match(doc.getElementById('effective').textContent, /Pro/, 'effective limit should update');

// Claude tab: independent settings and sample filtering.
const claudeTab = doc.querySelector('.provider-tab[data-provider="claude"]');
claudeTab.dispatchEvent(new dom.window.Event('click'));
await new Promise((resolve) => setTimeout(resolve, 50));

assert.equal(doc.getElementById('panel-claude').hidden, false, 'Claude panel should open');
assert.equal(doc.getElementById('panel-chatgpt').hidden, true, 'ChatGPT panel should hide');
assert.match(doc.getElementById('samples-title').textContent, /Claude/);
assert.equal(
  doc.getElementById('sample-list').children.length,
  1,
  'only the Claude sample should remain',
);
assert.match(doc.getElementById('sample-list').textContent, /Claude Sonnet 5\.5/);
assert.equal(store.activeProvider, 'claude', 'active provider should be persisted');

const claudeSampleButton = doc.getElementById('sample-list').querySelector('button');
claudeSampleButton.dispatchEvent(new dom.window.Event('click'));
await new Promise((resolve) => setTimeout(resolve, 100));
assert.equal(
  store.settings.providers.claude.hardLimitMode,
  'custom',
  'Claude sample usage should switch to custom',
);
assert.equal(
  store.settings.providers.claude.hardLimitOverride,
  500000,
  'Claude sample usage should set the hard limit',
);

const claudeReserve = doc.getElementById('claude-soft-reserve');
claudeReserve.value = '90';
claudeReserve.dispatchEvent(new dom.window.Event('change'));
await new Promise((resolve) => setTimeout(resolve, 100));
assert.equal(
  store.settings.providers.claude.softReservePercent,
  90,
  'Claude soft reserve should be persisted',
);

const claudeHardMode = doc.getElementById('claude-hard-limit-mode');
claudeHardMode.value = 'custom';
claudeHardMode.dispatchEvent(new dom.window.Event('change'));
await new Promise((resolve) => setTimeout(resolve, 100));
const claudeHardValue = doc.getElementById('claude-hard-limit-value');
claudeHardValue.value = '900000';
claudeHardValue.dispatchEvent(new dom.window.Event('change'));
await new Promise((resolve) => setTimeout(resolve, 100));
assert.equal(
  store.settings.providers.claude.hardLimitMode,
  'custom',
  'Claude hard mode should be persisted',
);
assert.equal(
  store.settings.providers.claude.hardLimitOverride,
  900000,
  'Claude hard value should be persisted',
);

const reset = doc.getElementById('reset-position');
reset.dispatchEvent(new dom.window.Event('click'));
await new Promise((resolve) => setTimeout(resolve, 100));
assert.equal(store.settings.position, null, 'position reset should persist null');
assert.match(reset.textContent, /リセット/, 'reset button should acknowledge the click');

const importerButton = doc.getElementById('open-importer');
importerButton.dispatchEvent(new dom.window.Event('click'));
assert.equal(
  createdTabUrl,
  'chrome-extension://test/importer.html',
  'importer button should open importer.html',
);

dom.window.confirm = () => true;
const clearSamples = doc.getElementById('samples-clear');
clearSamples.dispatchEvent(new dom.window.Event('click'));
await new Promise((resolve) => setTimeout(resolve, 80));
assert.equal(store.hardLimitSamples, undefined, 'samples should be removed');
assert.equal(doc.getElementById('sample-list').children.length, 0, 'sample list should be empty');

console.log('Popup smoke test passed.');
process.exit(0);
