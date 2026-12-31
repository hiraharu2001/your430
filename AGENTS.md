# AGENTS.md

your430 で作業するエージェント向けの指示。製品の説明は `README.md`、見た目と操作は `DESIGN.md`、使われ方と受け入れ条件は `docs/user-stories.md` を正本とし、作業前に読む。

## 要点

- your430 は、好きな曲を9つ選び、ジャケット9枚と各曲の30秒試聴を「レコード箱」として共有する Web アプリ。Astro 7 + `@astrojs/cloudflare` で、Cloudflare Workers（無料プラン）の `https://your430.hiraharu.dev/` で動く。
- `main` に入った変更は、Cloudflare の Workers Builds が自動でデプロイする。手元からの `wrangler deploy` は、自動デプロイが壊れたときの緊急用に限る。
- 費用は $0 で運用する。Worker で重い処理（画像生成など）や外部 API の呼び出しを増やさない。
- サーバーに保存するのは、「みんなの箱」に載せた箱（曲 ID と名前）だけ。Cloudflare D1 の無料枠で動かす。

## 開発コマンド

ツールは Nix の devShell でそろえる（`direnv allow` または `nix develop`）。npm パッケージは pnpm 12（`package.json` の `packageManager` で固定）で入れる。

| 目的 | コマンド |
|---|---|
| 依存を入れる | `pnpm install --frozen-lockfile` |
| 開発サーバー | `pnpm dev`（バックグラウンドで起動する。停止は `pnpm exec astro dev stop`） |
| ビルド | `pnpm build`（`dist/server/wrangler.json` を出力する） |
| 手元の D1 に表を作る | `pnpm db:migrate`（ビルドのあと。初回と `migrations/` を変えたとき） |
| 本番と同じ実行環境で動かす | `pnpm preview`（`http://localhost:8787`） |
| テスト | `pnpm test`（ビルドのあと。テストごとに空の手元 D1 で `wrangler dev` を起動し、「みんなの箱」の API と一覧を HTTP で確かめる） |
| OGP 画像を作り直す | `nix develop -c node scripts/og-image.mjs`（`public/og.png` を上書きする） |
| ライセンス表記の検証 | `nix run nixpkgs#reuse -- lint` |

## 構成

| ファイル | 役割 |
|---|---|
| `src/pages/index.astro` | シェア画面と作成画面のページ。リクエストごとに描画し、共有 URL の選者名をタイトルと `og:title` に入れる |
| `src/pages/boxes.astro` | 「みんなの箱」の一覧。D1 から新着順に読み、`src/scripts/boxes.js` がジャケットの取得と通報を受け持つ |
| `src/pages/api/boxes/` | 箱を載せる・下ろす・通報する API |
| `src/lib/boxes.js` | D1 の読み書き、名前の NG ワード判定、IP ごとの投稿数の上限、通報での自動非表示 |
| `migrations/` | D1 の表の定義 |
| `test/boxes.test.js` | 「みんなの箱」の入れ替え・取り下げ・通報・投稿数の上限のテスト。Node の `node --test` で動く |
| `src/scripts/app.js` | 画面の動作すべて（棚の操作、再生、検索、作成、共有）。ブラウザで動く |
| `src/lib/crate.js` | iTunes API の呼び出し、共有 URL（`/?t=<曲 ID 9個>&n=<名前>`）の読み書き、見本の箱 |
| `src/styles/app.css` | 画面の CSS すべて |
| `public/og.png` | 全員共通の OGP 画像。`scripts/og-image.mjs` で SVG から作る |
| `wrangler.jsonc` | Worker 名、カスタムドメイン、D1 のバインディング。`workers_dev` とプレビュー URL は無効 |

## 守ること

### iTunes Search API と Apple の利用条件
- iTunes API はブラウザからだけ呼ぶ。Cloudflare のサーバーからの呼び出しは 403 で拒否される。
- 検索（`/search`）に `media=music` を付けない。付けると、iPhone と iPad のブラウザには Apple Music アプリを開く `musics://` への 301 が返り、fetch も `<script>` も通信エラーになる。曲だけを探すには `entity=song` だけを付ける。
- 呼び出しは約20回/分に制限されている。検索は入力が止まってから送る（いまは 700ms）。日本語の変換中は送らず、一度検索した語の結果は覚えておく。失敗したら自動で検索し直す。待ち時間は 15 秒から失敗のたびに倍にし（最大 2 分）、画面が裏に回っている間は送らない。fetch が通信エラーのときは `<script>`（callback 引数）で取り直すが、それも失敗したら次に成功するまで取り直さない。
- 試聴とジャケットを表示する場所には、Apple 公式の「Apple Music で聴く」バッジ（改変しない、高さ 30px 以上）と、「provided courtesy of iTunes」の表記を置く。
- 試聴の音源を保存・キャッシュしない。OGP 画像に本物のジャケットを使わない。
- バックグラウンド再生に対応しない。タブが隠れたら再生を止める。規約は試聴を宣伝目的に限り、宣伝と切り離した娯楽としての利用を禁じている。画面もバッジも見えないまま流し続けると、これに触れるおそれがある。

### Cloudflare の無料プラン
- Worker の CPU 時間は1回 10ms まで。トップページの描画は 2〜14ms で、上限に近い。サーバー側の処理を増やす変更は、`pnpm exec wrangler tail your430 --format json` で `cpuTime` を確かめる。
- 共有ごとの OGP 画像の生成は、費用と CPU 上限のためにやめた。復活させない。
- WAF のレート制限ルール（IP ごとに 60回／10秒、ゾーン `hiraharu.dev` 全体）がダッシュボードで設定されている。

### 共有と編集
- 共有 URL には曲 ID と名前しか入らず、作った人を示す情報はない。おひろめした箱は localStorage（`your430:own`）に覚え、同じブラウザでその箱のリンクを開いたときだけ「この箱を編集する」を表示する。編集すると新しいリンクができ、前のリンクの中身は変わらない。
- 名前や曲名を HTML に入れるときは、必ず `esc()` を通すか `textContent` を使う。
- 「みんなの箱」に載せるかは、おひろめのときに本人が選ぶ（既定はオフ）。載せた箱の番号と取り下げ用のトークンは localStorage（`your430:published`）に覚え、同じブラウザでだけ「みんなの箱から下ろす」を出す。
- 荒らし対策は仕組みで行い、運営の手作業を前提にしない。NG ワード、IP ごとの1日の上限、通報での自動非表示の詳細は README の「みんなの箱」にある。

### 公開リポジトリ
- このリポジトリは公開を前提にする。コード・コミット・PR・コメントに、秘密情報、個人情報、非公開の課題や会話の内容を書かない。
- `main` に入った変更はそのまま本番に出る。外部からの PR は、差分（特に依存、ビルド設定、`migrations/`）を読んでからマージする。
- Workers Builds のプレビュービルドは無効のままにする。`main` 以外のブランチのコードをビルド環境で動かさないため。

### デザイン
- 見た目の正本は `DESIGN.md`。見た目を変えるときは、あわせて書き換える。
- 実在のジャケットや、それを模した図案をリポジトリに入れない。スクリーンショットや動画にも写るため、デモ用のブランチや PR に載せない。

## 確認のしかた

- 変更後は `pnpm build` と `pnpm preview` で、`docs/user-stories.md` の US1〜US5 を操作手順どおりに確かめる。スマホ幅（390px）とデスクトップ幅（1280px）の両方で、横スクロールが出ないことも見る。
- ブラウザ操作は agent-browser を使う。音の再生には実際のクリック（`agent-browser click`）が要る。`eval` での `click()` は自動再生の制限で弾かれる。
- 動画として残すときは Playwright の `recordVideo` を使う。agent-browser の `record` はコマ落ちして時間が詰まる。

## 気をつけること

- `pnpm preview` をビルドし直したあとは、`wrangler` と子プロセスの `workerd` を両方止めてから起動し直す。`workerd` が残ると、古いビルドを配信し続ける。止めるときは `pkill -x workerd` のように名前の完全一致を使う。`pkill -f workerd` は、引数に「workerd」を含む別のプロセス（Codex など）まで止める。
- pnpm 12 は依存のビルドスクリプトを既定で止める。必要なもの（esbuild、workerd）は `pnpm-workspace.yaml` の `allowBuilds` で許可している。
- `pnpm-lock.yaml` の先頭にある2つ目の YAML 文書は、pnpm 12 が `packageManager` の版を記録する正規の書式。消さない。
- `reuse lint` は、文書中に SPDX のライセンス識別子タグ（`SPDX-` で始まり `Identifier:` で終わる語）がそのまま書かれていると、その文書自体のライセンス宣言として読む。説明文にはタグの形で書かない。
- Workers Builds の設定値は README の「デプロイ」節にある。Node と pnpm の版を変えるときは、`flake.nix`、`package.json`、Workers Builds の環境変数をそろえる。

## 書き方

- コードの説明コメントは日本語で、先頭に `ja:` を付ける。周りのコードに合わせ、自明なコメントは足さない。
- README・`docs/` の Markdown を変えたら `doclint --format text <file>` を通し、error を直す。
- コミットは Conventional Commits 形式で、本文は日本語で書く。`main` には直接 commit せず、ブランチを切って PR からマージする。
