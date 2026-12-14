# プライバシーポリシー / Privacy Policy

最終更新: 2026-12-13

## 日本語

LLM Context Meter（以下「本拡張」）は、ChatGPT と Claude の会話がコンテキストウィンドウをどれだけ使っているかを推定表示する Chrome 拡張です。

本拡張には次の2つの使い方があります。

1. **ライブメーター**: ChatGPT / Claude のページ上で、そのページの同一オリジン API と DOM を使って使用量を推定します。
2. **エクスポート解析**: ユーザーが公式にエクスポートした ZIP / JSON を選択し、ブラウザ内だけで解析します。**この機能は外部 API を使いません。**

### 収集・送信する情報

本拡張は、開発者や第三者のサーバーへ**いかなるデータも送信しません**。解析・集計はすべてブラウザ内で行われます。

#### ライブメーター（API 版）

- ChatGPT のページ上で、同一オリジンの内部 API にアクセスします。
  - `GET /api/auth/session`（ログインセッションの確認）
  - `GET /backend-api/conversation/{id}`（会話とモデル情報の取得）
  - `GET /backend-api/accounts/check/v4-2023-04-27`（プラン情報の取得）
  - `GET /backend-api/models`（モデル情報の取得）
- Claude のページ上で、同一オリジンの内部 API にアクセスします。
  - `GET /api/organizations`
  - `GET /api/organizations/{org}/chat_conversations/{id}`
- これらは `chatgpt.com` / `chat.openai.com` / `claude.ai` に対するリクエストであり、会話データを外部サーバーへ送信するものではありません。
- 会話 API は、ページを開いただけでは呼びません。**新しい応答の完了時・約100行スクロール時・手動の再計算時**だけ取得し、**全体で3分に1回まで**に制限します。生成中は呼びません。
- 取得結果は60秒キャッシュします。HTTP 429 を受けた場合は15分間すべての API 取得を停止し、その時刻を `chrome.storage.local` に保存して再読み込み後も維持します。
- プランの自動検出は行いません。保存済みの検出結果（`detectedPlan`）または設定のプランを使用します。
- ChatGPT のアクセストークンは**メモリ上に最大30分**保持します。`chrome.storage` には保存しません。
- ログイン中のプラン情報（例: Plus / Pro）を `chrome.storage.local` の `detectedPlan` に保存することがあります。

#### エクスポート解析（API なし）

- ユーザーが選択した ChatGPT / Claude のエクスポートファイル（ZIP / `conversations.json`）を、拡張機能のページ内と Web Worker 内で読み取ります。
- ファイルは**外部へ送信されず、サーバーにも保存されません**。
- 解析結果を「レポート」として保存した場合のみ、以下の項目を `chrome.storage.local` に保存します。
  - サービス（ChatGPT / Claude）
  - 会話タイトル（最大80文字）
  - モデル名 / モデルID
  - 使用トークン数、ソフト上限、ハード上限
  - role 別の内訳
  - メッセージ数、解析日時
- 会話本文、会話ID、インポートした生ファイルはレポートに保存しません。
- レポートは最大50件で、個別削除・全削除ができます。

### ローカル保存する情報

`chrome.storage.local` に保存するもの:

- 表示設定（位置、しきい値、上限、補正値など）
- サービス別の設定（ChatGPT / Claude）
- `detectedPlan`（ChatGPT のプラン情報）
- 実測サンプル（最大20件）
  - サービス、モデル、使用トークン数、上限、内訳、日時
  - 会話IDは**短い非可逆ハッシュのみ**を保存し、元のIDは保存しません
  - 会話本文は保存しません
- インポート解析のレポート（最大50件、上記の項目のみ）
- 最後に開いたサービスの種類（ポップアップのタブ表示用）
- API 呼び出し回数（合計・今日・直近14日・種類別）
  - 種類は「会話 / セッション / プラン / カタログ / 組織 / その他」のみ
  - URL、リクエスト本文、会話内容、レスポンスは保存しません
  - 詳細パネルの「デバッグ / 上限情報」に表示します
- API の最終呼び出し時刻と停止時刻（3分間隔の維持と、HTTP 429 後の15分停止を再読み込み後も適用するための時刻のみ）

### クリップボード

「コピー」ボタンを押したときだけ、クリップボードへ書き込みます。

- デバッグ情報のコピーは allowlist 方式で、モデル名・モデルID・コンテキスト窓・圧縮状態などに限定します。
- 会話本文、会話ID、生のモデルカタログ全体はコピーしません。

### 第三者サービス

本拡張は、解析・広告・トラッキングの第三者サービスを利用していません。外部の解析サーバーもありません。

### Chrome Web Store の Limited Use

本拡張は、Chrome Web Store のユーザーデータポリシーに基づき、取得したデータを次の目的にのみ利用します。

- コンテキスト使用量の推定表示
- ユーザーが選択したエクスポートのローカル解析
- ユーザーが保存を選んだレポートのローカル表示

データの販売、広告目的の利用、信用力評価、本拡張の機能と無関係な用途への利用は行いません。

### データの削除

- 実測サンプル: ポップアップの「実測サンプル」→「全削除」
- インポートレポート: エクスポート解析ページの「保存済みレポート」→「全削除」
- すべての設定・保存データ: 拡張機能を削除、または `chrome.storage.local` をクリア
- アクセストークン: メモリのみのため、ページを閉じる/再読み込みで消去

### 免責

本拡張は OpenAI / Anthropic とは関係のない非公式ツールです。ChatGPT / Claude によるデータの取り扱いは、各社の利用規約・プライバシーポリシーに従います。本拡張は、各サービスの非公開 API の利用や自動データ抽出を推奨するものではありません。エクスポート解析は、ユーザーが公式に取得したデータをローカルで処理する方式です。

### お問い合わせ

GitHub の Issues からお願いします: https://github.com/hide5stm/llm-context-meter/issues

---

## English summary

LLM Context Meter has two modes:

1. **Live meter** (API build): reads the current ChatGPT / Claude conversation through the site's own same-origin API using the existing login session (for example `/backend-api/conversation/{id}`, `/backend-api/models`, `/api/organizations`, and `/api/organizations/{org}/chat_conversations/{id}`). Conversation data is requested only when a new answer finishes, after about 100 lines of scrolling, or on a manual refresh, and live API operations are limited to once every 3 minutes; opening a page uses a DOM-only estimate. Responses are cached for 60 seconds. After HTTP 429, all API access pauses for 15 minutes, and the pause timestamp is stored locally so reloading the page does not bypass it. The ChatGPT access token is kept in memory for up to 30 minutes and is never persisted. Plan detection is no longer automatic; a cached plan or the configured plan is used.
2. **Export Analyzer** (no API): the user selects an official ChatGPT / Claude export (ZIP or `conversations.json`). The file is processed locally in the extension page and a Web Worker, and is never uploaded.

The extension does **not** collect or transmit data to the developer or any third party. Settings, a detected plan flag, up to 20 hard-limit samples (with a short non-reversible conversation hash, no raw ID or conversation text), up to 50 locally saved reports (provider, title up to 80 characters, model, token counts, limits, breakdown, message count, date; no conversation text or ID), local API call counts (total, today, recent 14 days, and endpoint kind only; no URLs, request bodies, conversation content, or responses), and API timing metadata (last-call and 429 cooldown timestamps) are stored in `chrome.storage.local`. Reports and samples can be deleted from the UI. No analytics, ads, or tracking services are used. Clipboard access happens only when the user clicks a copy button, and debug copies are allowlisted. This is an unofficial extension and is not affiliated with OpenAI or Anthropic. Use is subject to the respective service terms.
