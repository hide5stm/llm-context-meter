import { chatGptAdapter } from './chatgpt/adapter';
import type { ProviderAdapter } from './types';

const ADAPTERS: ProviderAdapter[] = [chatGptAdapter];

export function getAdapter(hostname: string): ProviderAdapter | null {
  return (
    ADAPTERS.find((adapter) =>
      adapter.matches.some((host) => hostname === host || hostname.endsWith(`.${host}`)),
    ) ?? null
  );
}

export type { ProviderAdapter } from './types';
