# Context Meter for ChatGPT

[![CI](https://github.com/hide5stm/llm-context-meter/actions/workflows/ci.yml/badge.svg)](https://github.com/hide5stm/llm-context-meter/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

ChatGPT の会話がコンテキストウィンドウをどれだけ使っているかを、画面右下の2重リングで推定表示する Chrome 拡張です。[AI Toolbox](https://ai-toolbox.co/) の Context Meter に近い体験を、ChatGPT 専用・ローカル完結で実装しています。

- 会話のコンテキスト使用率を**2重リング**で表示
  - 外側: 圧縮開始（ソフト上限）
  - 内側: ハードリミット（強制終了の推定）
- クリックで使用トークン・残量・モデル・内訳・上限プローブ結果を表示
- 上限到達を自動検知・手動記録し、実測サンプルからハードリミットを設定可能
- ドラッグで位置を移動、設定はブラウザ内にのみ保存
- 外部サーバーへの送信なし・API キー不要

> 非公式の拡張です。OpenAI とは関係ありません。

## スクリーンショット

<p align="center">
  <img src="docs/preview-meter.png" alt="メーターと詳細パネル" width="720" />
</p>
<p align="center">
  <img src="docs/preview-popup.png" alt="設定画面" width="320" />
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
5. `https://chatgpt.com/` を開く（既に開いている場合は再読み込み）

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
- 「デバッグ / 上限情報」を開くと、モデルカタログの取得結果を確認・コピーできます。
- ツールバーの拡張アイコンから設定を開けます。

## 設定

| 項目                       | 説明                                                                                             |
| -------------------------- | ------------------------------------------------------------------------------------------------ |
| メーターを表示             | 拡張全体の ON / OFF                                                                              |
| 契約プラン                 | Free / Go / Plus / Business / Pro / Enterprise。実効上限の判定に使用（自動検出のフォールバック） |
| プランを自動検出           | ログイン中のプランを ChatGPT の API から取得して上限に反映（既定 ON）                            |
| 上限モード                 | 自動（モデル名から Instant / Reasoning を判定）、Instant、Reasoning                              |
| 圧縮開始を手動で指定       | プラン設定より優先されるソフト上限（圧縮開始の目安）                                             |
| ハードリミット取得方法     | 自動（カタログ検出 → モデル推定）、モデルネイティブ上限、カスタム                                |
| ハードリミット（カスタム） | 強制終了側の上限を手動指定                                                                       |
| 実測サンプル               | 上限到達時に記録した値。クリックでハードリミットに設定                                           |
| 警告 / 危険 (%)            | リングの色が変わるしきい値                                                                       |
| システム/ツール補正        | 会話本文に現れないシステムプロンプト・ツール定義分の加算トークン数                               |
| メーター位置をリセット     | 保存した位置を右下の初期位置に戻す                                                               |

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

## 精度と仕組み

1. 会話ページの内部 API `GET /backend-api/conversation/{id}` から、現在の分岐（`current_node` を親方向に辿ったチェーン）のメッセージを取得します。
   - システムメッセージ・ツール呼び出し・添付画像もここから拾えます。
   - 認証はページのログインセッション（`/api/auth/session` のアクセストークン）を利用します。
2. 同じレスポンスの `default_model_slug` / `resolved_model_slug` / メッセージ metadata からモデルを判定します。
3. ログイン中のプラン（Free / Plus / Pro など）を `GET /backend-api/accounts/check/v4-2023-04-27` から取得し、ソフト上限に反映します（失敗時は設定のプランを使用）。
4. 取得した本文を `gpt-tokenizer` の **o200k_base** でトークナイズします（日本語にも対応）。
5. 生成中など API が追いついていない間は、画面の DOM から本文を読んで差分を補います。
6. API が使えない場合は DOM のみで推定します（この場合、非表示のシステム/ツール分は「補正」設定で補います）。
7. モデルカタログ `GET /backend-api/models` などを試し、`max_context_window` / `context_window` / `auto_compact_token_limit` などのフィールドを探します。
   - 会話 API の metadata からも `context / token / limit / compact / truncate / window / max / length` 系のキーを走査します。
   - 結果は詳細パネルの「デバッグ / 上限情報」に表示され、コピーできます。
8. ソフト上限（プラン別）とハード上限（カタログ値 → モデル推定 → カスタム → 実測）を別々に計算し、2重リングと2本のバーで表示します。
9. `システム/ツール補正` を加算し、上記の上限と比較して割合を出します。

詳細パネルの「モデルID」には、API から取得したモデルスラッグ（例: `gpt-6-2-thinking`）が表示されます。モデル名やハードリミットが「不明」になる場合の調査に使えます。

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
   - `API` = 内部 API から取得できている
   - `DOM（推定）` = 画面から取得している（API 失敗時）
3. 「デバッグ / 上限情報」を開き、モデルカタログの取得結果を確認する
   - ハードが「不明」の場合は、カタログに `max_context_window` がないか、取得に失敗しています
   - 表示されたフィールドをコピーして共有してもらえれば、対応を追加できます
4. `認証エラー` が出る場合は ChatGPT にログインし直す
5. `API取得がタイムアウトしました` が出る場合は、一時的なネットワーク問題か、内部 API の変更が考えられます
6. それでも直らない場合は `chrome://extensions/` の拡張機能ページで「Service Worker」やページのコンソールにエラーが出ていないか確認する

## 開発

```bash
npm run typecheck   # TypeScript の型チェック
npm test            # パーサー・使用量計算・上限のユニットテスト
npm run build       # dist/ にビルド
npm run watch       # 開発用の watch ビルド

# ビルド後のスモークテスト（jsdom 上で起動して DOM / API 反映を確認）
npm run test:smoke  # コンテンツスクリプト
npm run test:popup  # 設定画面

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
    index.ts        # 起動、SPA 追従、更新スケジューラ
    chatgpt.ts      # 会話 API / DOM / モデル検出 / metadata 走査
    catalog.ts      # モデルカタログのプローブ
    limit-monitor.ts# 最大長通知の検知・実測記録
    counter.ts      # o200k トークナイズ + キャッシュ
    usage.ts        # API と DOM の突き合わせ・内訳
    meter.ts        # 2重リング UI（Shadow DOM）
  popup/            # 設定画面
  background/       # 初期設定の保存
  shared/           # 型・設定・上限テーブル・実測サンプル
tests/              # node で実行するユニットテスト
scripts/            # テスト実行・zip パッケージング
docs/               # README 用スクリーンショット
.github/workflows/  # CI / Release
```

### 仕組みの補足

- **SPA 追従**: `history.pushState` のフックは isolated world では効かないため、URL の定期チェックと `MutationObserver` で会話切り替えを検知しています。
- **キャッシュ**: API レスポンスは会話 ID ごとに約 2.5 秒、メッセージのトークン数は本文ハッシュごとにキャッシュします。生成中も毎回すべてを数え直しません。
- **プライバシー**: 取得した会話はページ内とブラウザのメモリ上だけで処理し、外部に送信しません。設定は `chrome.storage.local` に保存します。

## プライバシー

会話内容を外部サーバーへ送信しません。処理はブラウザ内で完結し、設定と実測サンプルは `chrome.storage.local` に保存されます。詳細は [PRIVACY.md](PRIVACY.md) を参照してください。

## コントリビュート

開発手順・テスト・プルリクエストのガイドは [CONTRIBUTING.md](CONTRIBUTING.md) にあります。変更履歴は [CHANGELOG.md](CHANGELOG.md) を参照してください。

## 既知の制約

- ChatGPT の内部 API・DOM 構造が変わると動作しなくなる可能性があります。
- **ハードリミットの正確な値は OpenAI が公開していません。** カタログ値・モデル推定・実測サンプルのいずれかになり、保証はできません。
- ハードリミットがトークン数ではなく、メッセージ数・保存ノード数・分岐構造・添付容量で決まっている可能性があります。
- 最大長通知の自動検知は画面の文言に依存します。検知できない場合は手動記録を使ってください。
- Claude / Gemini / Grok には未対応です（アダプタを追加すれば拡張できます）。
- Chrome ウェブストアでの配布は未対応です（必要なら審査・プライバシーポリシー対応が別途必要）。
- 画像・添付のトークン数は固定係数による近似です。

## ライセンス

MIT
