import { countTokens } from 'gpt-tokenizer/encoding/o200k_base';
import type { ConversationMessage } from '../shared/types';

/** Approximate cost of one image / screenshot attached to a message. */
export const IMAGE_TOKENS = 850;

/** Role / formatting overhead per message. */
const MESSAGE_OVERHEAD = 4;

const MAX_CACHE_ENTRIES = 5000;
const cache = new Map<string, number>();

function cacheKey(text: string): string {
  // FNV-1a hash + length. Avoids keeping an extra copy of every message.
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${text.length}:${(hash >>> 0).toString(36)}`;
}

export function countText(text: string): number {
  if (!text) return 0;
  const key = cacheKey(text);
  const cached = cache.get(key);
  if (cached !== undefined) return cached;

  let tokens: number;
  try {
    tokens = countTokens(text);
  } catch {
    tokens = Math.ceil(text.length / 3);
  }

  if (cache.size >= MAX_CACHE_ENTRIES) cache.clear();
  cache.set(key, tokens);
  return tokens;
}

export function countMessage(message: ConversationMessage): number {
  if (!message.text && message.images === 0) return 0;
  return countText(message.text) + message.images * IMAGE_TOKENS + MESSAGE_OVERHEAD;
}

export function countMessages(messages: readonly ConversationMessage[]): number {
  let total = 0;
  for (const message of messages) total += countMessage(message);
  return total;
}
