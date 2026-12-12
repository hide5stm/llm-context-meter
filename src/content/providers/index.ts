import { chatGptAdapter } from './chatgpt/adapter';
import { claudeAdapter } from './claude/adapter';
import type { ProviderAdapter } from './types';

const ADAPTERS: ProviderAdapter[] = [chatGptAdapter, claudeAdapter];

export function getAdapter(hostname: string): ProviderAdapter | null {
  return (
    ADAPTERS.find((adapter) =>
      adapter.matches.some((host) => hostname === host || hostname.endsWith(`.${host}`)),
    ) ?? null
  );
}

export type { ProviderAdapter } from './types';
