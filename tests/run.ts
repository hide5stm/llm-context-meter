import assert from 'node:assert/strict';
import { strToU8, zipSync } from 'fflate';
import {
  API_MIN_INTERVAL_MS,
  addScrollDistance,
  canUseApi,
  isRateLimitMessage,
  RATE_LIMIT_COOLDOWN_MS,
  SCROLL_TRIGGER_PX,
} from '../src/content/api-budget';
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
import { parseClaudeConversation } from '../src/content/providers/claude/api';
import { computeUsage } from '../src/content/usage';
import { analyzeImportedConversation } from '../src/importer/parsers/analyze';
import {
  extractChatGptConversations,
  looksLikeChatGptExport,
} from '../src/importer/parsers/chatgpt-export';
import {
  extractClaudeConversations,
  looksLikeClaudeExport,
} from '../src/importer/parsers/claude-export';
import { readExportBuffer } from '../src/importer/parsers/zip';
import {
  addApiCall,
  classifyApiPath,
  emptyApiCallStats,
  normalizeApiCallStats,
  todayApiCalls,
} from '../src/shared/api-stats';
import {
  formatModelLabel,
  looksLikeReasoningModel,
  resolveLimit,
  resolveModelContext,
  resolveModelLimit,
  resolveNativeLimit,
} from '../src/shared/limits';
import { formatClaudeModelLabel, resolveClaudeWindow } from '../src/shared/providers/claude/limits';
import { normalizeSettings } from '../src/shared/settings';
import type { ConversationMessage } from '../src/shared/types';

function sum(messages: ConversationMessage[]): number {
  return messages.reduce((total, message) => total + countMessage(message), 0);
}

function testApiCallStats(): void {
  assert.equal(classifyApiPath('/api/auth/session'), 'session');
  assert.equal(classifyApiPath('/backend-api/conversation/abc'), 'conversation');
  assert.equal(classifyApiPath('/api/organizations/org-1/chat_conversations/abc'), 'conversation');
  assert.equal(classifyApiPath('/api/organizations'), 'organization');
  assert.equal(classifyApiPath('/backend-api/accounts/check/v4-2023-04-27'), 'plan');
  assert.equal(classifyApiPath('/backend-api/models'), 'catalog');
  assert.equal(classifyApiPath('/unknown'), 'other');

  const at = new Date(2026, 11, 14, 12, 0, 0).getTime();
  let stats = emptyApiCallStats();
  stats = addApiCall(stats, 'conversation', at);
  stats = addApiCall(stats, 'session', at);
  assert.equal(stats.total, 2);
  assert.equal(stats.byKind.conversation, 1);
  assert.equal(stats.byKind.session, 1);
  assert.equal(todayApiCalls(stats, at), 2);
  assert.equal(stats.firstAt, at);

  const normalized = normalizeApiCallStats({
    total: 3,
    byKind: { conversation: 2, session: -1 },
    days: { '2026-12-14': 3, invalid: 9 },
    firstAt: at,
    updatedAt: at,
  });
  assert.equal(normalized.total, 3);
  assert.equal(normalized.byKind.conversation, 2);
  assert.equal(normalized.byKind.session, 0);
  assert.equal(normalized.days['2026-12-14'], 3);
  assert.equal(normalized.days.invalid, undefined);
}

function testApiBudget(): void {
  const almost = addScrollDistance(0, SCROLL_TRIGGER_PX - 1);
  assert.equal(almost.trigger, false);
  assert.equal(almost.accumulatedPx, SCROLL_TRIGGER_PX - 1);

  const triggered = addScrollDistance(almost.accumulatedPx, 1);
  assert.equal(triggered.trigger, true);
  assert.equal(triggered.accumulatedPx, 0, 'threshold should reset after triggering');

  assert.equal(
    addScrollDistance(0, -SCROLL_TRIGGER_PX).trigger,
    true,
    'scroll direction is irrelevant',
  );
  assert.equal(addScrollDistance(100, 0).trigger, false);

  assert.equal(canUseApi(1_000, 0, 30_000), true);
  assert.equal(canUseApi(1_000, 1_000, 30_000), false);
  assert.equal(canUseApi(31_000, 1_000, 30_000), true);
  assert.equal(canUseApi(31_000, 1_000, 30_000, 32_000), false);
  assert.equal(API_MIN_INTERVAL_MS, 180_000);
  assert.equal(RATE_LIMIT_COOLDOWN_MS, 900_000);
  assert.equal(canUseApi(100_000, 10_000, API_MIN_INTERVAL_MS), false);
  assert.equal(canUseApi(190_000, 10_000, API_MIN_INTERVAL_MS), true);

  assert.equal(isRateLimitMessage('会話APIエラー (429)'), true);
  assert.equal(isRateLimitMessage('rate limit exceeded'), true);
  assert.equal(isRateLimitMessage('会話が見つかりません'), false);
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

function testClaudeWindows(): void {
  assert.equal(resolveClaudeWindow('claude-opus-5-5').window, 1_000_000);
  assert.equal(resolveClaudeWindow('claude-opus-5-5').known, true);
  assert.equal(resolveClaudeWindow('claude-sonnet-5').window, 1_000_000);
  assert.equal(resolveClaudeWindow('claude-haiku-5-5').window, 1_000_000);
  assert.equal(resolveClaudeWindow('claude-fable-5-2').window, 1_000_000);
  assert.equal(resolveClaudeWindow('claude-fable-5').window, 500_000);
  assert.equal(resolveClaudeWindow('claude-opus-4-6').window, 500_000);
  assert.equal(resolveClaudeWindow('claude-sonnet-4-6').window, 500_000);
  assert.equal(resolveClaudeWindow('claude-opus-4-5').window, 200_000);
  assert.equal(resolveClaudeWindow('claude-opus-4-5').known, true);
  assert.equal(resolveClaudeWindow('mystery-model').known, false);
  assert.equal(formatClaudeModelLabel('claude-sonnet-5-5'), 'Claude Sonnet 5.5');
}

function testClaudeParser(): void {
  const payload = {
    model: 'claude-sonnet-5-5',
    current_leaf_message_uuid: 'a2',
    chat_messages: [
      { uuid: 'u1', parent_message_uuid: null, sender: 'human', text: 'Hello' },
      {
        uuid: 'a1',
        parent_message_uuid: 'u1',
        sender: 'assistant',
        content: [
          { type: 'text', text: 'Hi' },
          { type: 'thinking', thinking: 'hidden reasoning' },
          { type: 'tool_use', input: { query: 'test' } },
          { type: 'tool_result', content: [{ type: 'text', text: 'tool result' }] },
        ],
      },
      {
        uuid: 'a2',
        parent_message_uuid: 'a1',
        sender: 'assistant',
        content: [{ type: 'text', text: 'Done' }],
      },
      { uuid: 'a3', parent_message_uuid: 'u1', sender: 'assistant', text: 'abandoned' },
    ],
  };

  const parsed = parseClaudeConversation(payload);
  assert.deepEqual(
    parsed.messages.map((message) => message.role),
    ['user', 'assistant', 'assistant'],
  );
  assert.ok(parsed.messages[1]?.text.includes('Hi'));
  assert.ok(parsed.messages[1]?.text.includes('tool result'));
  assert.ok(parsed.messages[1]?.text.includes('query'));
  assert.ok(!parsed.messages.some((message) => message.text.includes('hidden reasoning')));
  assert.ok(!parsed.messages.some((message) => message.text.includes('abandoned')));
  assert.equal(parsed.modelSlug, 'claude-sonnet-5-5');
  assert.equal(parsed.compactionDetected, false);

  const compacted = {
    model: 'claude-sonnet-5-5',
    chat_messages: [
      {
        uuid: 'a1',
        sender: 'assistant',
        content: [{ type: 'text', text: 'x' }],
        compaction_summary: { text: 'summary' },
      },
    ],
  };
  assert.equal(parseClaudeConversation(compacted).compactionDetected, true);
}

function testImportExports(): void {
  const chatgptExport = [
    {
      conversation_id: 'chatgpt-1',
      title: 'ChatGPT export test',
      create_time: 1700000000,
      update_time: 1700000100,
      current_node: 'a1',
      default_model_slug: 'gpt-6-2-thinking',
      mapping: {
        u1: {
          id: 'u1',
          parent: null,
          message: {
            author: { role: 'user' },
            content: { content_type: 'text', parts: ['Hello'] },
          },
        },
        a1: {
          id: 'a1',
          parent: 'u1',
          message: {
            author: { role: 'assistant' },
            content: { content_type: 'text', parts: ['Hi there'] },
          },
        },
      },
    },
  ];

  assert.equal(looksLikeChatGptExport(chatgptExport), true);
  const chatGptConversations = extractChatGptConversations(chatgptExport);
  assert.equal(chatGptConversations.length, 1);
  assert.equal(chatGptConversations[0]?.modelSlug, 'gpt-6-2-thinking');
  assert.equal(chatGptConversations[0]?.messages.length, 2);

  const claudeExport = [
    {
      uuid: 'claude-1',
      name: 'Claude export test',
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-01T00:01:00.000Z',
      chat_messages: [
        { uuid: 'h1', sender: 'human', text: 'Hello' },
        {
          uuid: 'a1',
          sender: 'assistant',
          content: [{ type: 'text', text: 'Hi there' }],
        },
      ],
    },
  ];

  assert.equal(looksLikeClaudeExport(claudeExport), true);
  const claudeConversations = extractClaudeConversations(claudeExport);
  assert.equal(claudeConversations.length, 1);
  assert.equal(claudeConversations[0]?.messages.length, 2);
  assert.equal(claudeConversations[0]?.modelSlug, '');

  const zipped = zipSync({
    'conversations.json': strToU8(JSON.stringify(chatgptExport)),
  });
  const zipBuffer = zipped.buffer.slice(
    zipped.byteOffset,
    zipped.byteOffset + zipped.byteLength,
  ) as ArrayBuffer;
  const loaded = readExportBuffer('export.zip', zipBuffer);
  assert.equal(looksLikeChatGptExport(loaded.payload), true);

  const settings = normalizeSettings({
    version: 2,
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
  });

  const chatAnalysis = analyzeImportedConversation(
    chatGptConversations[0]!,
    { conversationId: 'chatgpt-1', provider: 'chatgpt' },
    settings,
  );
  assert.equal(chatAnalysis.provider, 'chatgpt');
  assert.equal(chatAnalysis.softLimit, 256_000);
  assert.ok(chatAnalysis.used > 0);

  const claudeAnalysis = analyzeImportedConversation(
    claudeConversations[0]!,
    { conversationId: 'claude-1', provider: 'claude', modelSlug: 'claude-opus-5-5' },
    settings,
  );
  assert.equal(claudeAnalysis.hardLimit, 1_000_000);
  assert.equal(claudeAnalysis.softLimit, 950_000);
  assert.ok(claudeAnalysis.used > 0);
}

function testSettingsMigration(): void {
  const migrated = normalizeSettings({
    version: 1,
    plan: 'plus',
    autoPlan: true,
    limitMode: 'auto',
    limitOverride: null,
    hardLimitMode: 'auto',
    hardLimitOverride: null,
    warnThreshold: 70,
    dangerThreshold: 95,
    overheadTokens: 2500,
    position: null,
  });
  assert.equal(migrated.version, 2);
  assert.equal(migrated.providers.chatgpt.plan, 'plus');
  assert.equal(migrated.providers.claude.softReservePercent, 95);

  const custom = normalizeSettings({
    version: 2,
    providers: {
      chatgpt: { plan: 'pro' },
      claude: { softReservePercent: 90, hardLimitMode: 'custom', hardLimitOverride: 900000 },
    },
    warnThreshold: 70,
    dangerThreshold: 95,
    overheadTokens: 2500,
    position: null,
  });
  assert.equal(custom.providers.chatgpt.plan, 'pro');
  assert.equal(custom.providers.claude.softReservePercent, 90);
  assert.equal(custom.providers.claude.hardLimitMode, 'custom');
  assert.equal(custom.providers.claude.hardLimitOverride, 900000);
}

testApiCallStats();
testApiBudget();
testParse();
testExtractContent();
testModelDetection();
testLimitHints();
testUsage();
testPlanDetection();
testLimits();
testClaudeWindows();
testClaudeParser();
testImportExports();
testSettingsMigration();
console.log('All tests passed.');
