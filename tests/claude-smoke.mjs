import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';

const conversation = {
  uuid: '12345678-1234-1234-1234-123456789abc',
  model: 'claude-sonnet-5-5',
  current_leaf_message_uuid: 'a1',
  chat_messages: [
    {
      uuid: 'u1',
      parent_message_uuid: null,
      sender: 'human',
      text: 'Hello!',
    },
    {
      uuid: 'a1',
      parent_message_uuid: 'u1',
      sender: 'assistant',
      content: [{ type: 'text', text: 'Hi there. How can I help?' }],
    },
  ],
};

const html = `<!doctype html>
<html><body>
  <main>
    <div data-testid="transcript-row">
      <div data-testid="user-message"><div>Hello!</div></div>
    </div>
    <div data-testid="transcript-row">
      <div data-testid="assistant-message">
        <div class="standard-markdown">Hi there. How can I help?</div>
      </div>
    </div>
    <button data-testid="model-selector-dropdown">Claude Sonnet 5.5</button>
  </main>
</body></html>`;

const dom = new JSDOM(html, {
  url: 'https://claude.ai/chat/12345678-1234-1234-1234-123456789abc',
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
};
const listeners = [];

const chromeMock = {
  storage: {
    local: {
      async get(key) {
        if (typeof key === 'string') return { [key]: store[key] };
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
    getManifest: () => ({ version: '0.3.0' }),
  },
};

function jsonResponse(data, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      return data;
    },
    async text() {
      return JSON.stringify(data);
    },
  };
}

let conversationFetches = 0;

async function fetchMock(url) {
  const target = String(url);
  if (target.includes('/chat_conversations/')) {
    conversationFetches += 1;
    return jsonResponse(conversation);
  }
  if (target.includes('/api/organizations')) {
    return jsonResponse([{ uuid: 'org-1', name: 'Test Org' }]);
  }
  return jsonResponse({}, 404);
}

dom.window.chrome = chromeMock;
dom.window.fetch = fetchMock;
dom.window.AbortController = AbortController;

const code = await readFile(new URL('../dist/content.js', import.meta.url), 'utf8');
dom.window.eval(code);

await new Promise((resolve) => setTimeout(resolve, 300));

const host = dom.window.document.getElementById('lcm-context-meter');
assert.ok(host, 'meter host should be mounted');
const shadow = host.shadowRoot;
assert.ok(shadow, 'meter should use a shadow root');

assert.equal(shadow.querySelector('.v-provider').textContent, 'Claude');
assert.equal(shadow.querySelector('.v-model').textContent, 'Claude Sonnet 5.5');
assert.equal(shadow.querySelector('.v-model-id').textContent, 'claude-sonnet-5-5');
assert.match(shadow.querySelector('.v-source').textContent, /API/);

const softTokens = shadow.querySelector('.v-soft-tokens').textContent;
assert.match(softTokens, /950,000/, `Sonnet 5 should use 1M × 95%, got "${softTokens}"`);

const hardTokens = shadow.querySelector('.v-hard-tokens').textContent;
assert.match(hardTokens, /1,000,000/, `Sonnet 5 hard limit should be 1M, got "${hardTokens}"`);
assert.equal(shadow.querySelector('.v-hard-source').textContent, 'モデル窓');

function pointer(type, target) {
  const event = new dom.window.MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    button: 0,
    clientX: 10,
    clientY: 10,
  });
  Object.defineProperty(event, 'pointerId', { value: 1 });
  target.dispatchEvent(event);
}

const ring = shadow.querySelector('.ring');
const panel = shadow.querySelector('.panel');
assert.equal(panel.hidden, true, 'panel starts closed');
pointer('pointerdown', ring);
pointer('pointerup', host);
assert.equal(panel.hidden, false, 'clicking the ring opens the panel');

assert.ok(conversationFetches >= 1, 'Claude conversation API should be fetched');
assert.equal(store.activeProvider, 'claude', 'active provider should be persisted');

console.log('Claude smoke test passed.');
process.exit(0);
