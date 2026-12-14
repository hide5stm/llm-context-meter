import type { Plan } from '../../shared/limits';
import type { Settings } from '../../shared/settings';
import type {
  ConversationMessage,
  HardLimitSource,
  LimitHint,
  ProbeInfo,
  ProviderId,
} from '../../shared/types';

export interface ProviderModelInfo {
  slug: string;
  label: string;
  hints: string;
  reasoning: boolean;
}

export interface ProviderConversationData {
  messages: ConversationMessage[];
  /** Best single slug for display. */
  modelSlug: string;
  /** All model slugs/family hints for limit detection. */
  modelHints: string;
  /** Context/limit/compaction fields found in the provider payload. */
  limitHints: LimitHint[];
  compactionDetected: boolean;
}

export interface ProviderLimitResult {
  soft: number;
  softLabel: string;
  hard: number | null;
  hardSource: HardLimitSource;
  hardLabel: string;
}

export interface ResolveLimitsArgs {
  model: ProviderModelInfo;
  settings: Settings;
  probe: ProbeInfo | null;
  detectedPlan: Plan | null;
}

export interface ProviderAdapter {
  id: ProviderId;
  displayName: string;
  /** Hostnames this adapter handles (without a leading dot). */
  matches: readonly string[];

  isChatSurface(): boolean;
  getConversationId(): string | null;
  getDomMessages(): ConversationMessage[];
  countDomMessages(): number;
  /** Cheap assistant-message count used for new-response detection. */
  countDomAssistantMessages(): number;
  getModelInfo(): ProviderModelInfo;
  resolveModel(data: ProviderConversationData | null, dom: ProviderModelInfo): ProviderModelInfo;
  isStreaming(): boolean;

  fetchConversation(conversationId: string): Promise<ProviderConversationData>;
  fetchProbe(
    model: ProviderModelInfo,
    data: ProviderConversationData | null,
    force: boolean,
  ): Promise<ProbeInfo | null>;
  detectPlan?(): Promise<Plan | null>;

  resolveLimits(args: ResolveLimitsArgs): ProviderLimitResult;
  maxLengthPatterns: readonly RegExp[];
}
