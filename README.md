# LLM Context Meter

[![CI](https://github.com/hide5stm/llm-context-meter/actions/workflows/ci.yml/badge.svg)](https://github.com/hide5stm/llm-context-meter/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

ChatGPT と Claude の会話がコンテキストウィンドウをどれだけ使っているかを、画面右下の2重リングで推定表示する Chrome 拡張です。同種の課題を解決する独自実装で、特定製品のコード・画像・説明文は使用していません。

- **ChatGPT / Claude** の2サービスに対応
- 会話のコンテキスト使用率を**2重リング**で表示
  - 外側: 圧縮開始（ソフト上限）
  - 内側: ハードリミット（強制終了の推定）
- クリックで使用トークン・残量・モデル・内訳・上限プローブ結果を表示
- 上限到達を自動検知・手動記録し、実測サンプルからハードリミットを設定可能
- **エクスポート解析（APIなし）**: 公式エクスポートの ZIP / JSON をローカルで解析
- サービスごとに設定を分離（ChatGPT / Claude タブ）
- ドラッグで位置を移動、設定はブラウザ内にのみ保存
- 外部サーバーへの送信なし・API キー不要

> 非公式の拡張です。OpenAI / Anthropic とは関係ありません。

## スクリーンショット

<p align="center">
  <img src="docs/preview-meter.png" alt="ChatGPT のメーターと詳細パネル" width="720" />
</p>
<p align="center">
  <img src="docs/preview-claude.png" alt="Claude のメーターと詳細パネル" width="720" />
</p>
<p align="center">
  <img src="docs/preview-popup.png" alt="ChatGPT の設定画面" width="320" />
  <img src="docs/preview-popup-claude.png" alt="Claude の設定画面" width="320" />
</p>
<p align="center">
  <img src="docs/preview-importer.png" alt="エクスポート解析ページ" width="900" />
</p>

> モックデータによるプレビューです。実際の会話内容は含まれていません。

## インストール

```bash
git clone https://github.com/hide5stm/llm-context-meter.git
cd llm-context-meter
npm install
npm run build
```

1. Chrome で `chrome://extensions/` を開く
2. 右上の「デベロッパーモード」を有効にする
3. 「パッケージ化されていない拡張機能を読み込む」をクリック
4. このリポジトリの `dist/` ディレクトリを選択する
5. `https://chatgpt.com/` または `https://claude.ai/` を開く（既に開いている場合は再読み込み）

開発中は `npm run watch` で `dist/` を自動更新できます（`popup.html` / `popup.css` を変更した場合は再ビルドしてください）。

ビルド済みの zip は [GitHub Releases](https://github.com/hide5stm/llm-context-meter/releases) にあります。手元で作る場合は `npm run package` を実行すると `artifacts/llm-context-meter-v<version>.zip` が生成されます。

## 使い方

- 右下の2重リングが現在の使用状況（推定）です。
  - **外側リング** = 圧縮開始（ソフト上限）。70%で黄、100%超で赤（圧縮中）。
  - **内側リング** = ハードリミット。中央の % はハード上限に対する使用率。
  - 緑: しきい値未満 / 黄: 警告以上 / 赤: 危険以上
- リングをクリックすると詳細パネルが開きます。圧縮開始とハードリミットを別々のバーで表示します。
- ソフト上限を超えると「圧縮中」、ハード上限が近いと警告、超過すると「強制終了の可能性」を表示します。
- リングをドラッグすると位置を移動できます。位置は保存されます。
- 詳細パネルの `↻` で再計算、`×` または `Esc` で閉じます。
- 「デバッグ / 上限情報」を開くと、モデルカタログや Claude の上限情報を確認・コピーできます。
- ツールバーの拡張アイコンから設定を開き、ChatGPT / Claude タブを切り替えられます。

### エクスポート解析（APIなし）

非公開APIを使わず、公式のデータエクスポートをローカルで解析できます。

1. **ChatGPT**: Settings → Data controls → Export data からZIPを取得
2. **Claude**: Settings → Privacy → Export data からZIPを取得
3. ツールバーの拡張アイコン → **「エクスポートを解析」**
4. ZIP または `conversations.json` を選択
5. 会話を選択して解析
   - ChatGPT: エクスポート内のモデルIDを使用
   - Claude: エクスポートにモデル情報がないため、モデルを手動選択
6. 結果はスナップショットです。必要ならレポートとしてローカル保存

- 解析はブラウザ内だけで完結し、ファイルは外部送信されません。
- レポートは最大50件、タイトルは80文字まで。会話本文・会話ID・生ファイルは保存しません。
- レポートは個別削除・全削除できます。

## 設定

| 項目                       | 説明                                                                                  |
| -------------------------- | ------------------------------------------------------------------------------------- |
| メーターを表示             | 拡張全体の ON / OFF                                                                   |
| エクスポート解析           | 公式ZIP / JSONをローカル解析。レポートは最大50件                                      |
| ChatGPT / Claude タブ      | サービスごとの設定を切り替え                                                          |
| 契約プラン                 | ChatGPT の Free / Go / Plus / Business / Pro / Enterprise（自動検出のフォールバック） |
| プランを自動検出           | 保存済みの検出結果を優先利用。OFF→ON に切り替えたときだけ API で再検出                |
| 上限モード                 | ChatGPT の自動（Instant / Reasoning 判定）、Instant、Reasoning                        |
| 圧縮開始を手動で指定       | ChatGPT のソフト上限を手動指定                                                        |
| ハードリミット取得方法     | ChatGPT: 自動（カタログ検出 → モデル推定）/ モデルネイティブ / カスタム               |
| ハードリミット（カスタム） | ChatGPT の強制終了側の上限を手動指定                                                  |
| Claude: 圧縮開始（%）      | Claude のモデル窓に対するソフト上限（既定 95%）                                       |
| Claude: ハードリミット     | モデル窓（1M / 500K / 200K）またはカスタム                                            |
| Claude: モデル窓の上書き   | モデル表が実際と合わない場合の手動指定                                                |
| 実測サンプル               | 上限到達時に記録した値。サービス別に表示され、クリックでハードリミットに設定          |
| 警告 / 危険 (%)            | リングの色が変わるしきい値                                                            |
| システム/ツール補正        | 会話本文に現れないシステムプロンプト・ツール定義分の加算トークン数                    |
| メーター位置をリセット     | 保存した位置を右下の初期位置に戻す                                                    |

### ソフト上限（圧縮開始）

ChatGPT の Web 画面で使われるリクエスト側のコンテキスト上限は、モデル本来の上限とは別にプランごとに制限されています。既定値は `src/shared/limits.ts` の `PLANS` にまとめてあります（2026 年時点の公開情報をベースにした値）。

- Free: Instant 27K / Reasoning 27K
- Go / Plus / Business: Instant 54K / Reasoning 256K
- Pro: Instant 128K / Reasoning 400K
- Enterprise: Instant 128K / Reasoning 256K

この値を超えると ChatGPT 側で古いメッセージの圧縮（compaction）が始まり、会話は継続できます。外側リングと「圧縮開始（ソフト）」バーがこれに相当します。

### ハードリミット（強制終了）

ハードリミットは「圧縮しても収まらず、会話が read-only になる上限」です。**OpenAI は保存スレッドの正確な上限や残量を公開していません**。そのため本拡張では次の優先順位で推定します。

1. `GET /backend-api/models` などのモデルカタログに `max_context_window` があればその値
2. なければモデルのネイティブ上限（GPT-6.2 / Astra などは **1,050,000**）を推定値として使用
3. ポップアップでカスタム値を指定
4. 上限到達時に記録した実測サンプルを適用

内側リングと「ハードリミット」バーがこれに相当します。表示には「推定」「カタログ」「カスタム」の区別が付きます。

> ハードリミットはトークン数ではなく、メッセージ数・保存ノード数・分岐構造・添付容量で決まっている可能性があります。その場合、トークン表示はあくまで目安です。

### Claude の上限

Claude のコンテキスト窓は **プランではなくモデル** で決まります（Anthropic Help Center, 2026-12 時点）。

| モデル                                                   | claude.ai チャット |
| -------------------------------------------------------- | ------------------ |
| Fable 5.2 / 5.1、Opus 5.5 / 5、Sonnet 5.5 / 5、Haiku 5.5 | 1M                 |
| Fable 5、Opus 4.8 / 4.7 / 4.6、Sonnet 4.6                | 500K               |
| それ以外（Opus 4.5、Sonnet 4.5、Haiku 4.5 など）         | 200K               |

- **ソフト** = モデル窓 × 95%（設定で変更可能）。圧縮開始の推定値です。
- **ハード** = モデル窓（公開値）。カスタム上書きもできます。
- 自動コンテキスト管理（compaction）は、有効なプランで code execution が有効な場合に、窓へ近づくと要約して会話を継続します。
- code execution が無効な場合や、巨大な最初のメッセージなどでは、コンテキスト窓で停止します。
- Claude のトークナイザは非公開のため、トークン数は o200k による近似です（±10〜20% 程度の誤差）。

## 精度と仕組み

まず画面の DOM から推定表示し、**必要なときだけ**内部 API で正確な値を補います。

1. 会話ページの内部 API `GET /backend-api/conversation/{id}` から、現在の分岐（`current_node` を親方向に辿ったチェーン）のメッセージを取得します。
   - システムメッセージ・ツール呼び出し・添付画像もここから拾えます。
   - 認証はページのログインセッション（`/api/auth/session` のアクセストークン）を利用します。
2. 同じレスポンスの `default_model_slug` / `resolved_model_slug` / メッセージ metadata からモデルを判定します。
3. ログイン中のプラン（Free / Plus / Pro など）を `GET /backend-api/accounts/check/v4-2023-04-27` から取得し、ソフト上限に反映します（失敗時は設定のプランを使用）。検出結果は保存し、次回以降は再取得しません。
4. 取得した本文を `gpt-tokenizer` の **o200k_base** でトークナイズします（日本語にも対応）。
5. API を取得していない間・生成中は、画面の DOM から本文を読んで推定します。
6. API が使えない場合も DOM のみで推定します（この場合、非表示のシステム/ツール分は「補正」設定で補います）。
7. モデルカタログ `GET /backend-api/models` は、詳細パネルの「再取得」を押したときだけ問い合わせます。`max_context_window` / `context_window` / `auto_compact_token_limit` などのフィールドを探し、結果を「デバッグ / 上限情報」に表示します。
   - 会話 API の metadata からも `context / token / limit / compact / truncate / window / max / length` 系のキーを走査します。
8. ソフト上限（プラン別）とハード上限（カタログ値 → モデル推定 → カスタム → 実測）を別々に計算し、2重リングと2本のバーで表示します。
9. `システム/ツール補正` を加算し、上記の上限と比較して割合を出します。

### API アクセスの節約

HTTP 429（レート制限）を避けるため、**ライブ API の操作は全体で3分に1回まで**に制限しています。

取得のきっかけ:

- **新しい応答が完了したとき**（生成中は呼びません）
- **約100行（約2,400px）スクロールしたとき**
- **詳細パネルの「再計算」を押したとき**

いずれも、前回の API 操作から3分経過するまでは実行しません。ページを開いただけでは呼ばず、初期表示は DOM 推定です。

その他の工夫:

- DOM の変更では再描画だけを行い、API は呼びません。
- API レスポンスは会話 ID ごとに60秒キャッシュします。
- 新しい応答の検知後は1.5秒待ってから1回だけ取得します。
- **プランの自動検出は行いません。** 保存済みの検出結果（`detectedPlan`）または設定のプランを使います。
- モデルカタログ取得は手動の「再取得」のみで、同じ3分予算を消費します。
- ChatGPT のアクセストークンはメモリ上に最大30分キャッシュし、セッション確認の回数を減らします。
- HTTP 429 を受けたら**15分間はすべての API 取得を停止**し、DOM 推定を継続します。停止時刻はローカルに保存するため、ページを再読み込みしても解除されません。
- 最初の取得だけは「セッション確認 + 会話取得」の2リクエストになることがあります。以降はトークンキャッシュにより会話取得1回です。
- 最終呼び出し時刻をローカルに保存するため、3分の間隔は**タブを切り替えたりページを再読み込みしても維持**されます。
- 詳細パネルの「デバッグ / 上限情報」に、**このページ / 今日 / 合計**の API 呼び出し回数と内訳（会話・セッション・プラン・カタログ・組織）を表示します。回数のみを `chrome.storage.local` に保存し、URL・会話内容・リクエスト本文は保存しません。

### Claude の場合

1. `GET /api/organizations` から組織IDを取得します。
2. `GET /api/organizations/{org}/chat_conversations/{id}?tree=True&rendering_mode=messages&render_all_tools=true` から会話を取得します（Cookie 認証、同一オリジン）。
3. `current_leaf_message_uuid` から `parent_message_uuid` を辿り、現在表示中の分岐だけを集計します。
4. `model` からモデル窓（1M / 500K / 200K）を決定します。
5. `text` / `tool_use` / `tool_result` ブロックを集計します。`thinking` は通常、後のターンに再利用されないため除外します。
6. Claude のトークナイザは非公開のため、o200k による近似値を使います。
7. Claude も ChatGPT と同じ API 節約ルール（新応答完了・約100行スクロール・手動更新のみ）で取得します。組織IDは10分キャッシュします。

ChatGPT / Claude の違いは `src/content/providers/` の Provider Adapter で分離しています。

### エクスポート解析

- ChatGPT は `mapping` / `current_node` から表示中の分岐を復元し、`default_model_slug` からモデルを判定します。tool / system メッセージも含みます。
- Claude は `chat_messages` を時系列で集計し、`text` / `tool_use` / `tool_result` / 添付の `extracted_content` を対象にします。`thinking` は除外します。
- Claude のエクスポートにはモデル情報がないため、解析時にモデルを手動選択します。
- 解析は `Web Worker` 内で行い、ZIP展開・JSON解析・トークナイズをローカル処理します。ネットワークアクセスはありません。
- 結果は取得時点のスナップショットです。レポートには会話本文・会話ID・生ファイルを保存しません。

詳細パネルの「モデルID」には、API から取得したモデルスラッグ（例: `gpt-6-2-thinking`、`claude-sonnet-5-5`）が表示されます。モデル名やハードリミットが「不明」になる場合の調査に使えます。

そのため表示は **推定値** です。サーバー側の正確なトークン数や保存スレッドの上限は公開されていないため、実際の使用量とは数 %〜10 % 程度ずれることがあります。特に以下は誤差要因になります。

- システムプロンプト・ツール定義・メモリ・自動検索結果など、画面に出ないコンテキスト
- 画像・添付ファイルのトークン換算（固定係数で近似）
- モデルや UI の変更による DOM / API の差分
- ハードリミットがトークン数以外（メッセージ数・保存ノード数など）で決まっている場合

### 上限到達の記録

- 会話がソフト上限を超えると、詳細パネルに「上限到達を記録」ボタンが表示されます。
- 「maximum length for this conversation」などの通知を検知した場合は自動でも記録します。
- 記録したサンプルはポップアップの「実測サンプル」に表示され、「この値を使う」でハードリミットに設定できます。
- 自動検知は DOM の文言に依存するため、検知できない場合は手動で記録してください。

## うまく動かないとき

1. ChatGPT を再読み込みする（拡張の再読み込み後は必須）
2. リングをクリックし、詳細パネルの「取得元」とエラー表示を確認する
   - `DOM（推定）` = 画面から取得している（初期表示・新しい応答の完了前は通常これ）
   - `API` = 内部 API から取得できている
3. 「デバッグ / 上限情報」を開き、取得結果を確認する
   - ChatGPT のハードが「不明」の場合は、カタログに `max_context_window` がないか、取得に失敗しています
   - Claude のモデル窓が「不明」の場合は、モデル名を判定できていません。モデル窓の上書きを使ってください
   - 表示されたフィールドをコピーして共有してもらえれば、対応を追加できます
4. `認証エラー` が出る場合は ChatGPT / Claude にログインし直す
5. Claude で `/api/organizations` のエラーが出る場合は、`claude.ai` を再読み込みし、組織に所属した状態で開いているか確認する
6. `API取得がタイムアウトしました` が出る場合は、一時的なネットワーク問題か、内部 API の変更が考えられます
7. `429` / レート制限の表示が出た場合は、しばらく待ってください。15分間は API 取得を停止し、DOM 推定で動作します。再読み込みしても停止は維持されます
8. それでも直らない場合は `chrome://extensions/` の拡張機能ページで「Service Worker」やページのコンソールにエラーが出ていないか確認する

## 開発

```bash
npm run typecheck   # TypeScript の型チェック
npm test            # パーサー・使用量計算・上限のユニットテスト
npm run build       # dist/ にビルド
npm run watch       # 開発用の watch ビルド

# ビルド後のスモークテスト（jsdom 上で起動して DOM / API 反映を確認）
npm run test:smoke    # ChatGPT コンテンツスクリプト
npm run test:claude   # Claude コンテンツスクリプト
npm run test:popup    # 設定画面
npm run test:importer # エクスポート解析ページ
npm run test:licenses # dist/ のライセンス同梱チェック

# 上記をまとめて実行
npm run verify

# Chrome ウェブストア / GitHub Release 用 zip
npm run package
```

GitHub Actions では `main` への push / Pull Request で `npm run verify` が実行されます。`v*` タグを push すると、`dist/` を zip 化して GitHub Release に添付します。

### 構成

```
src/
  content/
    index.ts          # provider 選択、起動、SPA 追従、更新スケジューラ
    providers/
      types.ts        # ProviderAdapter インターフェース
      index.ts        # hostname → adapter
      chatgpt/
        api.ts        # 会話 API / metadata / モデル検出
        parse.ts      # 純粋パーサー（APIを使わない）
        catalog.ts    # モデルカタログのプローブ
        dom.ts        # DOM フォールバック
        notices.ts    # 最大長通知
        adapter.ts    # ChatGPT の上限解決
      claude/
        api.ts        # 組織 / 会話 API
        parse.ts      # 純粋パーサー（APIを使わない）
        dom.ts        # DOM フォールバック / モデル検出
        notices.ts    # 最大長通知
        adapter.ts    # モデル窓の上限解決
    limit-monitor.ts  # 最大長通知の検知・実測記録
    counter.ts        # o200k トークナイズ + キャッシュ
    usage.ts          # API と DOM の突き合わせ・内訳
    meter.ts          # 2重リング UI（Shadow DOM）
  importer/           # エクスポート解析（APIなし）
    importer.html/css
    importer.ts       # UI
    worker.ts         # ZIP/JSON解析・トークナイズ
    parsers/          # ChatGPT / Claude / ZIP / 上限計算
  popup/              # 設定画面（ChatGPT / Claude タブ）
  background/         # 初期設定の保存
  shared/             # 型・設定・上限・実測サンプル・レポート
    providers/        # ChatGPT プラン / Claude モデル窓
tests/                # node で実行するユニットテスト
scripts/              # テスト実行・ライセンス検査・zip パッケージング
docs/                 # README 用スクリーンショット
.github/workflows/    # CI / Release
PROVENANCE.md         # 実装由来・第三者コードの記録
THIRD_PARTY_LICENSES.txt
```

### 仕組みの補足

- **SPA 追従**: `history.pushState` のフックは isolated world では効かないため、URL の定期チェックと `MutationObserver` で会話切り替えを検知しています。DOM 変更では再描画だけを行い、API は呼びません。
- **API 節約**: ライブ API は「新しい応答の完了」「約100行スクロール」「手動の再計算」だけに限定し、全体で3分に1回までに制限しています。60秒キャッシュ、30分のトークンキャッシュ、429 時の15分停止（再読み込み後も維持）を組み合わせています。
- **キャッシュ**: メッセージのトークン数は本文ハッシュごとにキャッシュします。生成中も毎回すべてを数え直しません。
- **プライバシー**: 取得した会話はページ内とブラウザのメモリ上だけで処理し、外部に送信しません。設定は `chrome.storage.local` に保存します。

## プライバシー

会話内容を外部サーバーへ送信しません。ChatGPT は `chatgpt.com`、Claude は `claude.ai` の同一オリジン API を、そのページのログインセッションで読むだけです。処理はブラウザ内で完結し、設定と実測サンプルは `chrome.storage.local` に保存されます。詳細は [PRIVACY.md](PRIVACY.md) を参照してください。

## コントリビュート

開発手順・テスト・プルリクエストのガイドは [CONTRIBUTING.md](CONTRIBUTING.md) にあります。変更履歴は [CHANGELOG.md](CHANGELOG.md) を参照してください。

## 既知の制約

- ChatGPT / Claude の内部 API・DOM 構造が変わると動作しなくなる可能性があります。
- **ChatGPT のハードリミットの正確な値は OpenAI が公開していません。** カタログ値・モデル推定・実測サンプルのいずれかになり、保証はできません。
- ChatGPT のハードリミットがトークン数ではなく、メッセージ数・保存ノード数・分岐構造・添付容量で決まっている可能性があります。
- Claude のコンテキスト窓は公開情報（モデル別 1M / 500K / 200K）をベースにしていますが、モデル追加・変更でずれる可能性があります。モデル窓の上書きで調整できます。
- Claude のトークン数は o200k による近似で、公式トークナイザではありません。
- 最大長通知の自動検知は画面の文言に依存します。検知できない場合は手動記録を使ってください。
- Gemini / Grok には未対応です（Provider Adapter を追加すれば拡張できます）。
- エクスポート解析は取得時点のスナップショットです。現在の会話のライブ値ではありません。
- エクスポート解析のレポートは最大50件・タイトル80文字までで、会話本文・会話ID・生ファイルは保存しません。
- Chrome Web Store での公開は**保留中**です。ライブメーターの内部API依存を外した配布版を用意するまで公開しません（現状は GitHub の Release / 手動読み込みで利用）。
- 画像・添付のトークン数は固定係数による近似です。

## ライセンス

MIT。全文は [LICENSE](LICENSE) を参照してください。

同梱する第三者コードと全文は [THIRD_PARTY_LICENSES.txt](THIRD_PARTY_LICENSES.txt)、実装の由来は [PROVENANCE.md](PROVENANCE.md) に記録しています。
