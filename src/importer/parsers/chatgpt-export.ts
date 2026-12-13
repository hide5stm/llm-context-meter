import {
  detectCompaction,
  extractConversationModel,
  parseConversation,
  scanLimitHints,
} from '../../content/providers/chatgpt/parse';
import type { ImportedConversation } from './types';

function conversationArray(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === 'object') {
    const record = payload as Record<string, unknown>;
    if (Array.isArray(record.conversations)) return record.conversations;
    if ('mapping' in record) return [payload];
  }
  return [];
}

export function looksLikeChatGptExport(payload: unknown): boolean {
  return conversationArray(payload).some(
    (item) => Boolean(item) && typeof item === 'object' && 'mapping' in (item as object),
  );
}

function timestamp(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value > 1_000_000_000_000 ? value : value * 1000;
  }
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function extractChatGptConversations(payload: unknown): ImportedConversation[] {
  const items = conversationArray(payload);
  const conversations: ImportedConversation[] = [];

  items.forEach((item, index) => {
    if (!item || typeof item !== 'object') return;
    const raw = item as Record<string, unknown>;
    const messages = parseConversation(raw);
    const model = extractConversationModel(raw);
    const limitHints = scanLimitHints(raw);
    const title = typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : '(無題)';
    const id =
      (typeof raw.conversation_id === 'string' && raw.conversation_id) ||
      (typeof raw.id === 'string' && raw.id) ||
      `chatgpt-${index}`;

    conversations.push({
      provider: 'chatgpt',
      id,
      title,
      updatedAt: timestamp(raw.update_time ?? raw.create_time),
      modelSlug: model.modelSlug,
      messageCount: messages.length,
      messages,
      modelHints: model.modelHints || model.modelSlug,
      limitHints,
      compactionDetected: detectCompaction(raw, limitHints),
    });
  });

  return conversations;
}
