import type { Settings } from '../shared/settings';
import { normalizeSettings } from '../shared/settings';
import type { ProviderId } from '../shared/types';
import { analyzeImportedConversation } from './parsers/analyze';
import { extractChatGptConversations, looksLikeChatGptExport } from './parsers/chatgpt-export';
import { extractClaudeConversations, looksLikeClaudeExport } from './parsers/claude-export';
import type { ImportedConversation, ImportedConversationSummary } from './parsers/types';
import { readExportBuffer } from './parsers/zip';

interface LoadRequest {
  type: 'load';
  fileName: string;
  buffer: ArrayBuffer;
}

interface AnalyzeRequest {
  type: 'analyze';
  conversationId: string;
  provider: ProviderId;
  modelSlug?: string;
  modelWindow?: number;
  settings: Settings;
}

type WorkerRequest = LoadRequest | AnalyzeRequest;

type WorkerResponse =
  | {
      type: 'loaded';
      provider: ProviderId;
      summaries: ImportedConversationSummary[];
      warnings: string[];
    }
  | { type: 'analyzed'; result: ReturnType<typeof analyzeImportedConversation> }
  | { type: 'error'; message: string };

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage: (message: WorkerResponse) => void;
};

const conversations = new Map<string, ImportedConversation>();

function toSummary(conversation: ImportedConversation): ImportedConversationSummary {
  return {
    provider: conversation.provider,
    id: conversation.id,
    title: conversation.title,
    updatedAt: conversation.updatedAt,
    modelSlug: conversation.modelSlug,
    messageCount: conversation.messageCount,
  };
}

async function handle(request: WorkerRequest): Promise<void> {
  try {
    if (request.type === 'load') {
      const { payload, warnings, sourceName } = readExportBuffer(request.fileName, request.buffer);
      const isChatGpt = looksLikeChatGptExport(payload);
      const isClaude = looksLikeClaudeExport(payload);

      if (isChatGpt && isClaude) {
        throw new Error('ChatGPT と Claude の両方の形式に見えます。ファイルを確認してください');
      }
      if (!isChatGpt && !isClaude) {
        throw new Error('ChatGPT / Claude のエクスポート形式を判定できませんでした');
      }

      const provider: ProviderId = isChatGpt ? 'chatgpt' : 'claude';
      const list = isChatGpt
        ? extractChatGptConversations(payload)
        : extractClaudeConversations(payload);
      if (list.length === 0) throw new Error('会話が見つかりませんでした');

      conversations.clear();
      for (const conversation of list) conversations.set(conversation.id, conversation);

      scope.postMessage({
        type: 'loaded',
        provider,
        summaries: list.map(toSummary),
        warnings: [...warnings, `読み込み: ${sourceName}`],
      });
      return;
    }

    const conversation = conversations.get(request.conversationId);
    if (!conversation) {
      throw new Error('会話が見つかりません。ファイルを読み込み直してください');
    }

    const settings = normalizeSettings(request.settings);
    const result = analyzeImportedConversation(
      conversation,
      {
        conversationId: request.conversationId,
        provider: request.provider,
        modelSlug: request.modelSlug,
        modelWindow: request.modelWindow,
      },
      settings,
    );

    scope.postMessage({ type: 'analyzed', result });
  } catch (cause) {
    scope.postMessage({
      type: 'error',
      message: cause instanceof Error ? cause.message : String(cause),
    });
  }
}

scope.onmessage = (event) => {
  void handle(event.data);
};
