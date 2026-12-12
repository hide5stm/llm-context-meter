export const CLAUDE_MAX_LENGTH_PATTERNS = [
  /this conversation is too long/i,
  /conversation is too long to continue/i,
  /claude hit the maximum length/i,
  /maximum length for this conversation/i,
  /この会話は長すぎます/,
  /会話が長すぎるため/,
  /最大長に達しました/,
] as const;
