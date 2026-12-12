export type Role = 'system' | 'user' | 'assistant' | 'tool' | 'unknown';
export type ProviderId = 'chatgpt' | 'claude';

export interface ConversationMessage {
  id: string;
  role: Role;
  text: string;
  images: number;
}

export type UsageSource = 'api' | 'dom' | 'none';

export type HardLimitSource = 'catalog' | 'model' | 'custom' | 'unknown';

export interface LimitHint {
  key: string;
  value: string;
}

export interface ProbeField {
  key: string;
  value: string;
}

export interface ProbeInfo {
  fetchedAt: number;
  modelCount: number;
  entrySlug: string;
  entry: Record<string, unknown> | null;
  fields: ProbeField[];
  hints: LimitHint[];
  error?: string;
}

export interface MeterState {
  provider: ProviderId;
  providerLabel: string;
  /** Primary percentage (hard limit when known, otherwise the soft limit). */
  percent: number;
  used: number;
  /** Soft / compaction-start limit. */
  limit: number;
  softPercent: number;
  hardLimit: number | null;
  hardPercent: number;
  hardLimitSource: HardLimitSource;
  hardLimitLabel: string;
  compactionActive: boolean;
  compactionDetected: boolean;
  hardLimitReached: boolean;
  probe: ProbeInfo | null;
  model: string;
  modelSlug: string;
  limitLabel: string;
  source: UsageSource;
  streaming: boolean;
  messageCount: number;
  breakdown: Array<{ label: string; tokens: number }>;
  error?: string;
  conversationId: string | null;
}
