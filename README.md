# your430

好きな曲を9つ選び、ジャケット9枚と各曲の30秒試聴を並べてシェアする Web アプリ。9曲 × 30秒 = 4分30秒で「あなた」を表す。

## コンセプト

- ジャケット9枚のグリッドでシェアする。
- 各曲は iTunes の30秒試聴を再生できる。
- 載せたい人は、自分の箱を「みんなの箱」（`/boxes`）に並べられる。

## データソース

iTunes Search API（[ドキュメント](https://performance-partners.apple.com/search-api)）のみを使う。

- 曲検索・ジャケット・曲名／アーティスト・30秒試聴（`previewUrl`）を取得する。
- キー不要・無料。約20回/分の制限がある。
- ジャケットと試聴を表示する画面には、Apple 公式の「Apple Music で聴く」バッジを置き、その曲の Apple Music のページへリンクする。バッジ画像は Apple Music Marketing Tools の配布 URL を直接参照する。
- 試聴区間は Apple が切り出した30秒で固定され、曲中の再生位置は選べない。

## 技術構成

- フレームワークは Astro、ホスティングは Cloudflare を使う。ツールの土台は Nix（下記「開発環境」）。
- 箱の中身はシェア URL に入れる。9曲の track ID と選者名を入れ、`lookup?id=…` で9曲をまとめて取り直す。
  - シェア URL の形式は `/?t=<track ID を9個カンマ区切り>&n=<選者名>`。`t` がなければ見本の箱を表示する。
  - 検索も取得も日本のストア（`country=jp`）に固定する。track ID はストアごとに異なるため。
- 検索と試聴はブラウザから iTunes API を直接呼ぶ。API もジャケット画像（mzstatic）も `Access-Control-Allow-Origin: *` を返す。
- 曲の色（`--accent` / `--glow`）は、ブラウザの canvas でジャケット画像から抽出する。
- サーバーで処理するのは、シェアページのタイトルと OGP のメタタグ、「みんなの箱」の読み書きだけにする。ページ（`/`）はリクエストごとに描画し、選者名入りのタイトル（「<名前> の 430 — your430」）を差し込む。
- OGP 画像は全員共通の静的ファイル `public/og.png`（1200×630）にする。共有ごとに画像を生成しないため、Workers の無料プランの CPU 上限（1回 10ms）に収まり、iTunes のジャケットも SNS に載せない。
  - 画像は `scripts/og-image.mjs` が SVG から描く。作り直すときは `nix develop -c node scripts/og-image.mjs` を実行する。フォントは Google Fonts から取得し、`node_modules/.cache/og-fonts/` にキャッシュする。

## みんなの箱

おひろめのときに「みんなの箱に載せる」を選んだ箱だけを、Cloudflare D1（データベース `your430`、バインディング `DB`）に保存し、`/boxes` に新着順で最大60箱並べる。保存するのは曲 ID と名前だけで、ジャケットは一覧を開いたブラウザが iTunes から取る。

| API | 動き |
|---|---|
| `POST /api/boxes` | 箱を載せる。取り下げ用のトークンを返す。`replace` に載せている箱の番号とトークンを付けると、その箱の中身を入れ替える。番号と一覧での位置は変わらない |
| `DELETE /api/boxes/<番号>` | トークンが合えば箱を下ろす |
| `POST /api/boxes/<番号>/report` | 箱を通報する |

荒らしは、運営の手作業なしに次の仕組みで防ぐ。

- 名前は NG ワード（`src/lib/boxes.js` の `NG_WORDS`）と URL らしい文字列を弾く。全角・半角、大文字・小文字、カタカナ・ひらがなをそろえ、空白と記号を除いてから調べる。
- 同じ IP から新しく載せられるのは1日5箱まで。下ろしても数は減らず、入れ替えは数えない。IPv6 は /64 単位で同じ IP とみなす。IP は D1 に置いた乱数の鍵で HMAC にして保存し、投稿の記録は1日たったら消す。上限の確かめと書き込みは1つのトランザクションで行い、同時に送っても上限を超えない。
- 別々の IP から3件の通報が集まった箱は、自動で一覧から外す。外れた箱は入れ替えの対象にならず、編集して載せ直すと新しく載せる扱い（上限に数える）になる。
- 書き込みの API は `content-type: application/json` だけを受け付ける。ほかのサイトから、訪れた人のブラウザで投稿や通報をさせないため。

表の定義は `migrations/` にある。表を変えるときは新しいマイグレーションを足し、本番には `pnpm exec wrangler d1 migrations apply your430 --remote` で適用する。

## 開発環境

Node と pnpm は Nix の devShell（`flake.nix`）で固定する。Astro・wrangler などの npm パッケージは pnpm で入れ、版は `pnpm-lock.yaml` で固定する。

```sh
direnv allow    # ja: または nix develop
pnpm install
pnpm dev        # ja: 開発サーバーをバックグラウンドで起動する。停止は pnpm exec astro dev stop
pnpm build      # ja: Cloudflare Workers 向けに dist/ へビルドする
pnpm db:migrate # ja: 手元の D1 に表を作る（ビルドのあと、初回と表を変えたとき）
pnpm preview    # ja: ビルド結果を本番と同じ実行環境で動かす。手元の D1 は .wrangler/state に置く
```

## デプロイ

`main` ブランチが更新されると、Cloudflare の Workers Builds が自動でビルドし、Worker `your430` を `https://your430.hiraharu.dev/` にデプロイする。ビルドの結果は GitHub の commit に Check として付く。公開先のドメインは `wrangler.jsonc` で設定し、`workers.dev` の URL とプレビュー URL は無効にしている。

Workers Builds の設定（Cloudflare のダッシュボード → Workers & Pages → `your430` → Settings → Build）：

| 項目 | 値 |
|---|---|
| Git リポジトリ | `hiraharu2001/your430`（Production branch：`main`、Root directory：`/`） |
| Build command | `pnpm install --frozen-lockfile && pnpm build` |
| Deploy command | `pnpm exec wrangler deploy -c dist/server/wrangler.json` |
| Build variables | `NODE_VERSION=22.24.0`、`PNPM_VERSION=12.31.0`、`SKIP_DEPENDENCY_INSTALL=1` |

Node と pnpm の版は、開発環境（`flake.nix`）と `package.json` の `packageManager` に合わせる。手元から直接デプロイするときは、`pnpm build` のあとに `pnpm exec wrangler deploy -c dist/server/wrangler.json` を実行する。

fork して自分の環境で公開するときは、`wrangler.jsonc` の `routes`（ドメイン）と `database_id`（`pnpm exec wrangler d1 create your430` で作った D1 の ID）を自分のものに書き換え、「みんなの箱」の節のコマンドで表を作ってからデプロイする。

## ライセンス

自作のコードと文書は MIT License（[LICENSE](LICENSE)）で提供する。ファイルごとの著作権とライセンスは [REUSE Specification 3.3](https://reuse.software/spec-3.3/) に従って `REUSE.toml` で記録し、ライセンス全文は `LICENSES/` に置く。

| 対象 | 扱い |
|---|---|
| 自作のファイル | MIT |
| iTunes Search API から取得するジャケット・30秒試聴 | 各権利者に帰属し、このリポジトリのライセンスでは許諾しない。試聴には「provided courtesy of iTunes」と表示し、Apple Music のバッジを付ける |
| フォント（DM Sans、Space Grotesk、DM Serif Display、Noto Sans JP、Noto Serif JP） | Google Fonts から実行時に読み込む。同梱しない。いずれも SIL Open Font License 1.1 |
| npm の依存パッケージ | 各パッケージのライセンスに従う。OGP 画像を描くのに使う `@cf-wasm/resvg` は MPL-2.0 の開発用の依存で、手元で `public/og.png` を作るときだけ動き、Worker にもブラウザにも含めない |

準拠しているかは、次のコマンドで確かめる。

```sh
nix run nixpkgs#reuse -- lint
```
