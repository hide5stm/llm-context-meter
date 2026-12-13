import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';

const html = await readFile(new URL('../dist/importer.html', import.meta.url), 'utf8');
const dom = new JSDOM(html, {
  url: 'https://localhost/importer.html',
  runScripts: 'outside-only',
  pretendToBeVisual: true,
});

const store = {
  settings: {
    version: 2,
    enabled: true,
    providers: {
      chatgpt: {
        plan: 'plus',
        autoPlan: true,
        limitMode: 'auto',
        limitOverride: null,
        hardLimitMode: 'auto',
        hardLimitOverride: null,
      },
      claude: {
        softReservePercent: 95,
        hardLimitMode: 'model',
        hardLimitOverride: null,
        modelWindowOverride: null,
      },
    },
    warnThreshold: 70,
    dangerThreshold: 95,
    overheadTokens: 0,
    position: null,
  },
  importReports: [],
};

const listeners = [];
const chromeMock = {
  storage: {
    local: {
      async get(key) {
        if (typeof key === 'string') return { [key]: store[key] };
        if (Array.isArray(key)) {
          const out = {};
          for (const item of key) out[item] = store[item];
          return out;
        }
        return { ...store };
      },
      async set(value) {
        const changes = {};
        for (const [key, next] of Object.entries(value)) {
          changes[key] = { oldValue: store[key], newValue: next };
        }
        Object.assign(store, value);
        for (const listener of listeners) listener(changes, 'local');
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
    getURL: (path) => `chrome-extension://test/${path}`,
    getManifest: () => ({ version: '0.4.0' }),
  },
};

const analysisResult = {
  provider: 'chatgpt',
  title: 'Test chat',
  model: 'GPT-6.2 Thinking',
  modelSlug: 'gpt-6-2-thinking',
  used: 614749,
  softLimit: 256000,
  softLabel: 'Plus / Reasoning',
  hardLimit: 1050000,
  hardSource: 'model',
  hardLabel: 'モデルネイティブ上限（推定）',
  percent: 58.5,
  breakdown: [
    { label: 'ユーザー', tokens: 614700 },
    { label: 'アシスタント', tokens: 49 },
  ],
  messageCount: 2,
  warnings: ['テスト警告'],
  compactionDetected: false,
  warnThreshold: 70,
  dangerThreshold: 95,
};

class FakeWorker {
  constructor(url) {
    this.url = url;
    this.onmessage = null;
    this.onerror = null;
    this.posted = [];
  }

  postMessage(message) {
    this.posted.push(message);
    if (message.type === 'load') {
      setTimeout(() => {
        this.onmessage?.({
          data: {
            type: 'loaded',
            provider: 'chatgpt',
            summaries: [
              {
                provider: 'chatgpt',
                id: 'chatgpt-1',
                title: 'Test chat',
                updatedAt: Date.now(),
                modelSlug: 'gpt-6-2-thinking',
                messageCount: 2,
              },
            ],
            warnings: ['読み込み: conversations.json'],
          },
        });
      }, 0);
    } else if (message.type === 'analyze') {
      setTimeout(() => {
        this.onmessage?.({ data: { type: 'analyzed', result: analysisResult } });
      }, 0);
    }
  }
}

dom.window.chrome = chromeMock;
dom.window.Worker = FakeWorker;

const script = await readFile(new URL('../dist/importer.js', import.meta.url), 'utf8');
dom.window.eval(script);

await new Promise((resolve) => setTimeout(resolve, 80));

const doc = dom.window.document;
const input = doc.getElementById('file-input');
const file = new dom.window.File(['{}'], 'conversations.json', { type: 'application/json' });
file.arrayBuffer = async () => new ArrayBuffer(0);
Object.defineProperty(input, 'files', { value: [file], configurable: true });
input.dispatchEvent(new dom.window.Event('change'));

await new Promise((resolve) => setTimeout(resolve, 80));

const conversations = doc.querySelectorAll('.conversation');
assert.equal(conversations.length, 1, 'conversation list should render');
conversations[0].dispatchEvent(new dom.window.Event('click'));

const analyzeButton = doc.getElementById('analyze-button');
assert.equal(analyzeButton.disabled, false, 'analyze should be enabled for ChatGPT');
analyzeButton.dispatchEvent(new dom.window.Event('click'));

await new Promise((resolve) => setTimeout(resolve, 80));

assert.match(doc.getElementById('analysis-used').textContent, /614,749/);
assert.match(doc.getElementById('analysis-soft').textContent, /256,000/);
assert.match(doc.getElementById('analysis-hard').textContent, /1,050,000/);
assert.equal(doc.getElementById('analysis-percent').textContent, '59%');
assert.match(doc.getElementById('analysis-warnings').textContent, /テスト警告/);

const save = doc.getElementById('save-report');
save.dispatchEvent(new dom.window.Event('click'));
await new Promise((resolve) => setTimeout(resolve, 80));

assert.equal(store.importReports.length, 1, 'saved report should be stored');
assert.equal(store.importReports[0].title, 'Test chat');
assert.equal(store.importReports[0].used, 614749);
assert.ok(
  !JSON.stringify(store.importReports).includes('conversations.json'),
  'raw file names should not be stored',
);
assert.equal(doc.querySelectorAll('.report').length, 1, 'saved report should render');

console.log('Importer smoke test passed.');
process.exit(0);
