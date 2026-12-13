import { parseClaudeConversation } from '../../content/providers/claude/parse';
import type { ImportedConversation } from './types';

function conversationArray(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === 'object') {
    const record = payload as Record<string, unknown>;
    if (Array.isArray(record.conversations)) return record.conversations;
    if (Array.isArray(record.chat_messages)) return [payload];
  }
  return [];
}

export function looksLikeClaudeExport(payload: unknown): boolean {
  return conversationArray(payload).some(
    (item) => Boolean(item) && typeof item === 'object' && 'chat_messages' in (item as object),
  );
}

function timestamp(value: unknown): number | null {
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value > 1_000_000_000_000 ? value : value * 1000;
  }
  return null;
}

export function extractClaudeConversations(payload: unknown): ImportedConversation[] {
  const items = conversationArray(payload);
  const conversations: ImportedConversation[] = [];

  items.forEach((item, index) => {
    if (!item || typeof item !== 'object') return;
    const raw = item as Record<string, unknown>;
    const parsed = parseClaudeConversation(raw);
    const title = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : '(無題)';
    const id =
      (typeof raw.uuid === 'string' && raw.uuid) ||
      (typeof raw.id === 'string' && raw.id) ||
      `claude-${index}`;

    conversations.push({
      provider: 'claude',
      id,
      title,
      updatedAt: timestamp(raw.updated_at ?? raw.created_at),
      modelSlug: parsed.modelSlug,
      messageCount: parsed.messages.length,
      messages: parsed.messages,
      modelHints: parsed.modelHints,
      limitHints: parsed.limitHints,
      compactionDetected: parsed.compactionDetected,
    });
  });

  return conversations;
}
