import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';

const conversation = {
  current_node: 'a1',
  default_model_slug: 'gpt-6-2-astra-high',
  mapping: {
    sys: {
      id: 'sys',
      parent: null,
      message: {
        author: { role: 'system' },
        content: { content_type: 'text', parts: ['You are a helpful assistant.'] },
      },
    },
    u1: {
      id: 'u1',
      parent: 'sys',
      message: {
        author: { role: 'user' },
        content: { content_type: 'text', parts: ['Hello!'] },
      },
    },
    a1: {
      id: 'a1',
      parent: 'u1',
      message: {
        author: { role: 'assistant' },
        content: { content_type: 'text', parts: ['Hi there. How can I help?'] },
      },
    },
  },
};

const html = `<!doctype html>
<html><body>
  <main>
    <div data-message-author-role="user" data-message-id="u1">
      <div data-testid="user-message">Hello!</div>
    </div>
    <div data-message-author-role="assistant" data-message-id="a1" data-message-model-slug="gpt-6-2-astra-high">
      <div class="markdown">Hi there. How can I help?</div>
    </div>
  </main>
  <button data-testid="model-switcher-dropdown-button">Astra 6.2 High</button>
</body></html>`;

const dom = new JSDOM(html, {
  url: 'https://chatgpt.com/c/test-conversation-id',
  runScripts: 'outside-only',
  pretendToBeVisual: true,
});

const store = {};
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
    getManifest: () => ({ version: '0.1.0' }),
  },
};

let conversationFetches = 0;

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

async function fetchMock(url) {
  const target = String(url);
  if (target.includes('/api/auth/session')) {
    return jsonResponse({ accessToken: 'test-token' });
  }
  if (target.includes('/accounts/check/')) {
    return jsonResponse({
      accounts: { default: { account: { plan_type: 'plus' } } },
    });
  }
  if (target.includes('/backend-api/models')) {
    return jsonResponse({
      models: [
        {
          slug: 'gpt-6-2-astra-high',
          title: 'GPT-6.2 Astra High',
          context_window: 256000,
          max_context_window: 872000,
          auto_compact_token_limit: 230400,
        },
      ],
    });
  }
  if (target.includes('/backend-api/conversation/')) {
    conversationFetches += 1;
    return jsonResponse(conversation);
  }
  return jsonResponse({}, 404);
}

dom.window.chrome = chromeMock;
dom.window.fetch = fetchMock;
dom.window.AbortController = AbortController;

const code = await readFile(new URL('../dist/content.js', import.meta.url), 'utf8');
dom.window.eval(code);

await new Promise((resolve) => setTimeout(resolve, 200));

const host = dom.window.document.getElementById('lcm-context-meter');
assert.ok(host, 'meter host should be mounted');
const shadow = host.shadowRoot;
assert.ok(shadow, 'meter should use a shadow root');

const label = shadow.querySelector('.ring-label').textContent;
assert.match(label, /%/, `ring label should show a percentage, got "${label}"`);

const source = shadow.querySelector('.v-source').textContent;
assert.match(source, /API/, `source should be API, got "${source}"`);

const softTokens = shadow.querySelector('.v-soft-tokens').textContent;
assert.match(
  softTokens,
  /256,000/,
  `Plus reasoning soft limit should be applied, got "${softTokens}"`,
);

const hardTokens = shadow.querySelector('.v-hard-tokens').textContent;
assert.match(hardTokens, /872,000/, `catalog hard limit should be applied, got "${hardTokens}"`);
assert.equal(shadow.querySelector('.v-hard-source').textContent, 'カタログ');

const model = shadow.querySelector('.v-model').textContent;
assert.equal(model, 'GPT-6.2 Astra High');
assert.equal(shadow.querySelector('.v-model-id').textContent, 'gpt-6-2-astra-high');

// Clicking the ring must toggle the detail panel. Pointer capture retargets
// pointerup to the host, so this exercises the same path as a real browser.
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

pointer('pointerdown', ring);
pointer('pointerup', host);
assert.equal(panel.hidden, true, 'clicking the ring again closes the panel');

// A conversation larger than the limit should surface the overage state.
await dom.window.chrome.storage.local.set({
  settings: {
    version: 1,
    enabled: true,
    plan: 'plus',
    autoPlan: true,
    limitMode: 'auto',
    limitOverride: 10,
    hardLimitMode: 'auto',
    hardLimitOverride: null,
    warnThreshold: 70,
    dangerThreshold: 95,
    overheadTokens: 2500,
    position: null,
  },
});
await new Promise((resolve) => setTimeout(resolve, 400));

assert.equal(shadow.querySelector('.over-note').hidden, false, 'overage note should be shown');
assert.match(
  shadow.querySelector('.v-soft-remaining').textContent,
  /超過/,
  'soft remaining should show the overage',
);

assert.ok(conversationFetches >= 1, 'conversation API should be fetched');
assert.equal(store.detectedPlan, 'plus', 'detected plan should be persisted for the popup');

console.log('Smoke test passed.');
// The extension keeps a 1s interval + MutationObserver alive; nothing else is
// scheduled in jsdom, so exit explicitly instead of tearing the window down.
process.exit(0);
