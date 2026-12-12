# プライバシーポリシー / Privacy Policy

最終更新: 2026-12-12

## 日本語

LLM Context Meter（以下「本拡張」）は、ChatGPT と Claude の会話がコンテキストウィンドウをどれだけ使っているかを推定表示する Chrome 拡張です。

### 収集する情報

本拡張は、開発者や第三者のサーバーへ**いかなるデータも送信しません**。以下はすべてブラウザ内で処理されます。

- ChatGPT の会話内容・トークン数（表示のための推定に使用）
- モデル名・モデルID・プラン情報
- 上限プローブの結果（モデルカタログや会話 metadata の一部）
- 設定値（表示位置、上限、しきい値など）
- 上限到達時に記録した実測サンプル

### ネットワークアクセス

本拡張は、ChatGPT のページ上で同一オリジンの内部 API にアクセスします。

ChatGPT:

- `GET /api/auth/session`（ログインセッションの確認）
- `GET /backend-api/conversation/{id}`（会話とモデル情報の取得）
- `GET /backend-api/accounts/check/v4-2023-04-27`（プラン情報の取得）
- `GET /backend-api/models` など（モデルカタログのプローブ）

Claude:

- `GET /api/organizations`（組織IDの取得）
- `GET /api/organizations/{org}/chat_conversations/{id}`（会話の取得）

これらは `chatgpt.com` / `chat.openai.com` / `claude.ai` に対する同一オリジンのリクエストであり、会話データを外部サーバーへ送信するものではありません。認証には、そのページの既存のログインセッション（Cookie / アクセストークン）を利用します。

### 保存場所

設定と実測サンプルは `chrome.storage.local` に保存されます。ブラウザの拡張機能を削除すると消去されます。クリップボードへのコピーは、ユーザーが「コピー」を押したときだけ実行されます。

### 第三者サービス

本拡張は、解析・広告・トラッキングの第三者サービスを利用していません。

### 免責

本拡張は OpenAI とは関係のない非公式ツールです。ChatGPT / OpenAI によるデータの取り扱いは、OpenAI のプライバシーポリシーに従います。

### お問い合わせ

GitHub の Issues からお願いします: https://github.com/hide5stm/llm-context-meter/issues

---

## English summary

LLM Context Meter does **not** collect or transmit data to the developer or any third party. All processing happens locally in the browser. The extension reads ChatGPT and Claude conversation data through each site's own same-origin API using the existing login session (for example `/backend-api/conversation/{id}`, `/backend-api/models`, `/api/organizations`, and `/chat_conversations/{id}`), and stores settings and local samples in `chrome.storage.local`. No analytics, ads, or tracking services are used. Clipboard access happens only when the user clicks the copy button. This is an unofficial extension and is not affiliated with OpenAI or Anthropic.
