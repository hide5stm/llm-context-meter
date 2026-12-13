import type {
  ConversationMessage,
  HardLimitSource,
  LimitHint,
  ProviderId,
} from '../../shared/types';

export interface ImportedConversationSummary {
  provider: ProviderId;
  id: string;
  title: string;
  updatedAt: number | null;
  modelSlug: string;
  messageCount: number;
}

export interface ImportedConversation extends ImportedConversationSummary {
  messages: ConversationMessage[];
  modelHints: string;
  limitHints: LimitHint[];
  compactionDetected: boolean;
}

export interface ImportAnalysisInput {
  conversationId: string;
  provider: ProviderId;
  modelSlug?: string;
  modelWindow?: number;
}

export interface ImportAnalysisResult {
  provider: ProviderId;
  title: string;
  model: string;
  modelSlug: string;
  used: number;
  softLimit: number;
  softLabel: string;
  hardLimit: number | null;
  hardSource: HardLimitSource;
  hardLabel: string;
  percent: number;
  breakdown: Array<{ label: string; tokens: number }>;
  messageCount: number;
  warnings: string[];
  compactionDetected: boolean;
  warnThreshold: number;
  dangerThreshold: number;
}
