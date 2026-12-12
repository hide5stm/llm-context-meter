import assert from 'node:assert/strict';
import { countMessage } from '../src/content/counter';
import {
  detectCompaction,
  extractApiContent,
  extractConversationModel,
  normalizePlanValue,
  parseAccountPlan,
  parseConversation,
  scanLimitHints,
} from '../src/content/providers/chatgpt/api';
import { computeUsage } from '../src/content/usage';
import {
  formatModelLabel,
  looksLikeReasoningModel,
  resolveLimit,
  resolveModelContext,
  resolveModelLimit,
  resolveNativeLimit,
} from '../src/shared/limits';
import type { ConversationMessage } from '../src/shared/types';

function sum(messages: ConversationMessage[]): number {
  return messages.reduce((total, message) => total + countMessage(message), 0);
}

function testParse(): void {
  const payload = {
    current_node: 'a2',
    default_model_slug: 'gpt-6-2-astra-high',
    mapping: {
      sys: {
        id: 'sys',
        parent: null,
        message: {
          author: { role: 'system' },
          content: { content_type: 'text', parts: ['You are helpful.'] },
        },
      },
      u1: {
        id: 'u1',
        parent: 'sys',
        message: {
          author: { role: 'user' },
          content: { content_type: 'text', parts: ['Hello **world**'] },
        },
      },
      a1: {
        id: 'a1',
        parent: 'u1',
        message: {
          author: { role: 'assistant' },
          content: { content_type: 'text', parts: ['Hi! How can I help?'] },
        },
      },
      t1: {
        id: 't1',
        parent: 'a1',
        message: {
          author: { role: 'tool' },
          content: { content_type: 'execution_output', text: 'search results...' },
        },
      },
      u2: {
        id: 'u2',
        parent: 't1',
        message: {
          author: { role: 'user' },
          content: {
            content_type: 'multimodal_text',
            parts: [
              { content_type: 'text', text: 'Describe this image' },
              { content_type: 'image_asset_pointer', asset_pointer: 'file-service://x' },
            ],
          },
        },
      },
      a2: {
        id: 'a2',
        parent: 'u2',
        message: {
          author: { role: 'assistant' },
          content: { content_type: 'text', parts: ['It is a cat.'] },
          metadata: { model_slug: 'gpt-6-2-astra-high' },
        },
      },
      a3: {
        id: 'a3',
        parent: 'u1',
        message: {
          author: { role: 'assistant' },
          content: { content_type: 'text', parts: ['Old branch'] },
        },
      },
    },
  };

  const messages = parseConversation(payload);
  assert.deepEqual(
    messages.map((message) => message.role),
    ['system', 'user', 'assistant', 'tool', 'user', 'assistant'],
  );
  assert.equal(messages[4]?.images, 1);
  assert.equal(messages[4]?.text, 'Describe this image');
  assert.ok(messages.every((message) => countMessage(message) > 0));
  // The inactive branch must not be counted.
  assert.ok(!messages.some((message) => message.text === 'Old branch'));

  assert.deepEqual(parseConversation(null), []);
  assert.deepEqual(parseConversation({ mapping: {} }), []);
}

function testModelDetection(): void {
  const payload = {
    current_node: 'a1',
    mapping: {
      u1: {
        id: 'u1',
        parent: null,
        message: { author: { role: 'user' }, content: { content_type: 'text', parts: ['hi'] } },
      },
      a1: {
        id: 'a1',
        parent: 'u1',
        message: {
          author: { role: 'assistant' },
          content: { content_type: 'text', parts: ['hello'] },
          metadata: { model_slug: 'gpt-6-2-astra-high', resolved_model_slug: 'gpt-6-2-astra-high' },
        },
      },
    },
  };

  const model = extractConversationModel(payload);
  assert.equal(model.modelSlug, 'gpt-6-2-astra-high');
  assert.match(model.modelHints, /astra/);

  const fromRoot = extractConversationModel({ default_model_slug: 'gpt-6-2-astra-high' });
  assert.equal(fromRoot.modelSlug, 'gpt-6-2-astra-high');

  assert.equal(formatModelLabel('gpt-6-2-astra-high'), 'GPT-6.2 Astra High');
  assert.equal(formatModelLabel('gpt-5-6-thinking'), 'GPT-5.6 Thinking');
  assert.equal(formatModelLabel('Astra 6.2 High'), 'Astra 6.2 High');

  assert.deepEqual(resolveModelLimit('gpt-6-2-astra-high'), {
    limit: 1_050_000,
    label: 'Astra / GPT-6 Pro',
  });
  assert.deepEqual(resolveModelLimit('Astra 6.2 High'), {
    limit: 1_050_000,
    label: 'Astra / GPT-6 Pro',
  });
  assert.equal(resolveModelLimit('gpt-5-6-thinking'), null);
  assert.equal(looksLikeReasoningModel('Astra 6.2 High'), true);
  assert.equal(looksLikeReasoningModel('GPT-6.2 Instant'), false);

  const astra = resolveModelContext('gpt-6-2-astra-high', 'gpt-6-2-astra-high', '', '');
  assert.equal(astra.slug, 'gpt-6-2-astra-high');
  assert.equal(astra.label, 'GPT-6.2 Astra High');
  assert.equal(astra.limit?.limit, 1_050_000);
  assert.equal(astra.reasoning, true);

  // A specific API slug must win over a conflicting DOM label.
  const thinking = resolveModelContext(
    'gpt-6-2-thinking',
    'gpt-6-2-thinking',
    'gpt-6-2-astra-high',
    'Astra 6.2 High',
  );
  assert.equal(thinking.slug, 'gpt-6-2-thinking');
  assert.equal(thinking.label, 'GPT-6.2 Thinking');
  assert.equal(thinking.limit, null);
  assert.equal(thinking.reasoning, true);

  // DOM fallback when the API payload has no model information.
  const domOnly = resolveModelContext('', '', 'gpt-6-2-astra-high', 'Astra 6.2 High');
  assert.equal(domOnly.limit?.limit, 1_050_000);
  assert.equal(domOnly.slug, 'gpt-6-2-astra-high');

  // A generic API slug can be refined by the DOM label.
  const generic = resolveModelContext('gpt-6-2', 'gpt-6-2', 'gpt-6-2-astra-high', 'Astra 6.2 High');
  assert.equal(generic.limit?.limit, 1_050_000);
  assert.equal(generic.slug, 'gpt-6-2-astra-high');

  assert.deepEqual(resolveNativeLimit('gpt-6-2-thinking'), {
    limit: 1_050_000,
    label: 'モデルネイティブ上限（推定）',
  });
  assert.deepEqual(resolveNativeLimit('Astra 6.2 High'), {
    limit: 1_050_000,
    label: 'モデルネイティブ上限（推定）',
  });
  assert.equal(resolveNativeLimit('mystery-model'), null);
}

function testLimitHints(): void {
  const payload = {
    current_node: 'a1',
    metadata: { context_window: 256000, max_context_window: 872000 },
    mapping: {
      a1: {
        id: 'a1',
        parent: null,
        message: {
          author: { role: 'assistant' },
          content: { content_type: 'text', parts: ['hello'] },
          metadata: {
            auto_compact_token_limit: 230400,
            is_visually_hidden_from_conversation: true,
          },
        },
      },
    },
  };

  const hints = scanLimitHints(payload);
  assert.ok(
    hints.some((hint) => /(^|\.)context_window$/.test(hint.key) && hint.value === '256000'),
  );
  assert.ok(hints.some((hint) => /max_context_window/.test(hint.key) && hint.value === '872000'));
  assert.ok(
    hints.some((hint) => /auto_compact_token_limit/.test(hint.key) && hint.value === '230400'),
  );
  assert.equal(detectCompaction(payload, hints), false);

  const compacted = {
    current_node: 'c1',
    mapping: {
      c1: {
        id: 'c1',
        parent: null,
        message: {
          author: { role: 'assistant' },
          content: { content_type: 'compaction', parts: ['summary'] },
        },
      },
    },
  };
  assert.equal(detectCompaction(compacted, scanLimitHints(compacted)), true);
}

function testExtractContent(): void {
  const result = extractApiContent({
    content_type: 'multimodal_text',
    parts: [
      'Look',
      { content_type: 'image_asset_pointer' },
      { content_type: 'text', text: ' at this' },
    ],
  });
  assert.equal(result.text, 'Look at this');
  assert.equal(result.images, 1);
}

function testUsage(): void {
  const apiMessages: ConversationMessage[] = [
    {
      id: 's',
      role: 'system',
      text: 'You are a helpful assistant with many tools. '.repeat(10),
      images: 0,
    },
    { id: 'u', role: 'user', text: 'Hello there', images: 0 },
    { id: 'a', role: 'assistant', text: 'Hi! How can I help you today?', images: 0 },
  ];
  const domMessages: ConversationMessage[] = [
    { id: 'u', role: 'user', text: 'Hello there', images: 0 },
    { id: 'a', role: 'assistant', text: 'Hi! How can I help you today?', images: 0 },
  ];

  const apiTotal = sum(apiMessages);
  const domTotal = sum(domMessages);
  const hidden = apiTotal - sum(apiMessages.filter((message) => message.role !== 'system'));

  const complete = computeUsage({
    apiMessages,
    domMessages,
    overheadTokens: 1000,
    streaming: false,
  });
  assert.equal(complete.source, 'api');
  assert.equal(complete.used, apiTotal + 1000);

  const streaming = computeUsage({
    apiMessages,
    domMessages,
    overheadTokens: 1000,
    streaming: true,
  });
  assert.equal(streaming.source, 'dom');
  assert.equal(streaming.used, domTotal + hidden + 1000);

  const domOnly = computeUsage({
    apiMessages: null,
    domMessages,
    overheadTokens: 500,
    streaming: false,
  });
  assert.equal(domOnly.source, 'dom');
  assert.equal(domOnly.used, domTotal + 500);

  const empty = computeUsage({
    apiMessages: null,
    domMessages: [],
    overheadTokens: 500,
    streaming: false,
  });
  assert.equal(empty.used, 0);
  assert.deepEqual(empty.breakdown, []);
}

function testPlanDetection(): void {
  assert.equal(
    parseAccountPlan({
      accounts: {
        default: {
          account: { plan_type: 'plus' },
          entitlement: { subscription_plan: 'chatgptplusplan' },
        },
      },
    }),
    'plus',
  );
  assert.equal(
    parseAccountPlan({ accounts: { default: { account: { plan_type: 'team' } } } }),
    'business',
  );
  assert.equal(
    parseAccountPlan({ accounts: { default: { account: { plan_type: 'enterprise' } } } }),
    'enterprise',
  );
  assert.equal(
    parseAccountPlan({ accounts: { default: { account: { plan_type: 'free' } } } }),
    'free',
  );
  assert.equal(parseAccountPlan({ accounts: {} }), null);
  assert.equal(parseAccountPlan(null), null);

  assert.equal(normalizePlanValue('chatgptplusplan'), 'plus');
  assert.equal(normalizePlanValue('go'), 'go');
  assert.equal(normalizePlanValue('free_workspace'), 'free');
  assert.equal(normalizePlanValue('unknown-plan'), null);
}

function testLimits(): void {
  assert.equal(resolveLimit('plus', 'instant'), 54_000);
  assert.equal(resolveLimit('plus', 'reasoning'), 256_000);
  assert.equal(resolveLimit('pro', 'reasoning'), 400_000);
  assert.equal(resolveLimit('free', 'reasoning'), 27_000);
}

testParse();
testExtractContent();
testModelDetection();
testLimitHints();
testUsage();
testPlanDetection();
testLimits();
console.log('All tests passed.');
