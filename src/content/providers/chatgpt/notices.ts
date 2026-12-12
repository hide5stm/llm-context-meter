export const CHATGPT_MAX_LENGTH_PATTERNS = [
  /maximum length for this conversation/i,
  /reached the maximum length/i,
  /この会話は最大長に達しました/,
  /会話が長すぎます/,
  /最大長に達しました/,
  /コンテキストウィンドウがいっぱい/,
  /context window full/i,
] as const;
