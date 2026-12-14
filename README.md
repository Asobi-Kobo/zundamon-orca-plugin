# ずんだもん読み上げ（Orca プラグイン・非公式） / Zundamon Voice (unofficial Orca plugin)

日本語 / [English](#english)

[Orca](https://github.com/stablyai/orca) で動いているエージェント（Claude Code、Codex、Gemini など）や bot が返事を終えたとき、
その返事を手元の VOICEVOX（ずんだもんなど）で読み上げる Orca プラグインです。

- bot ごとに声（キャラクターとスタイル）と読み上げの On/Off を、右サイドバーの表で選べます。
- エージェントが確認待ちになったときや、エラーで止まったときも声で知らせます。
- エージェントが自分で「ずんだもんにしゃべらせる」ための MCP ツールも付いています。

> **非公式です。** VOICEVOX、東北ずん子・ずんだもんプロジェクト、Orca（Stably）とは関係のない個人の作品です。
> 声は利用者の PC で動く VOICEVOX が作ります。このプラグインは音声データを含みません。

音声合成：[VOICEVOX](https://voicevox.hiroshiba.jp/)。既定の声は VOICEVOX:ずんだもん。
VOICEVOX 本体は同梱していません。公式サイトから入れてください。

Windows で動作を確認しています。Mac・Linux 用の再生処理も入っていますが、まだ試していません。

---

## 1. 必要なもの

- Orca 1.4.276 以降（`orca-plugin.json` の `engines.orca` で指定）
- VOICEVOX（エディター版でもエンジン単体でも可）。**読み上げ中はずっと起動しておく**必要があります。
  - 既定では `http://127.0.0.1:50021` につなぎます（VOICEVOX の初期設定のポート）。
- 音の再生に使うコマンド: Windows は標準の PowerShell（追加のインストールは不要）。Mac は `afplay`、Linux は `paplay` か `aplay`（未確認）

## 2. 入れ方

1. Orca を開き、**Settings → Plugins** で **Turn on plugins** を押します（まだなら）。
2. 次のどれかで入れます。
   - ターミナルで `orca plugin install Asobi-Kobo/zundamon-orca-plugin` を実行する
   - このフォルダを PC に置き、**Development folders…** から追加する（自分で手を入れたいとき）
3. 内容を確認して有効にします。
   - 求める権限: エージェント一覧を読む（agent:read）、ターミナル出力を読む（terminal:read）、
     自分の設定、通知の表示。実行方式は trusted-worker（PC 上で Node プロセスとして動きます）。
   - 音の再生に PowerShell（Windows）などのコマンドを、返事の取得に Orca の `orca` コマンドを使うため、
     Orca から「コマンドがあなたやエージェントの代わりに動作できます」と表示されます。
4. VOICEVOX を起動します。
5. コマンドパレットで **「ずんだもん: 動作チェック」** を実行します。
   VOICEVOX・orca コマンド・MCP の状態が一覧で返ってきます。
6. **「ずんだもん: テスト読み上げ」** でずんだもんの声が出れば準備完了です。

## 2.5 読み上げる文章の送り先（プライバシー）

このプラグインは、次の文章を読み取って VOICEVOX に渡し、音声にします。

- エージェントや bot の返事の本文
- 返事が取れないときは、SSH 接続中の画面も含むターミナル画面の最後の数行
- エージェントが MCP の `speak` ツールに渡した文章

送信先は設定「VOICEVOXのアドレス」だけです（実装を確認しました。ほかへの通信はありません）。
**既定は手元の VOICEVOX（`http://127.0.0.1:50021`）で、文章はあなたの PC の外へ出ません。**
このアドレスを他の PC やサーバーに変えると、返事の文章がそこへ送られます。
信頼できる自分の VOICEVOX 以外には変えないでください。

## 3. 何をしゃべるか

エージェントの状態が「作業中 → 完了」になったとき、そのエージェントの最後の返事を読み上げます。
返事の本文は次の順で探します（設定「読み上げる内容」が「自動」のとき）。

1. **orca コマンド**（`orca agent list --json` の `lastAssistantMessage`）
   どの種類のエージェントでも同じ方法で取れるので、これが本命です。
   Orca に同梱の `resources\bin\orca.exe` を自動で探します。見つからなければ設定で場所を指定できます。
2. **Claude Code の会話ログ**（`%USERPROFILE%\.claude\projects\…\<セッションID>.jsonl`）
3. **ターミナル画面の最後の数行**（Orca の `terminal.read`）
4. どれも取れなければ「○○の作業が終わったのだ。」とだけ言います。

ほかに次の動きをします。

- エージェントが確認待ちになったら「○○が確認を待ってるのだ。」（設定でオフにできます）
- エラーで止まったら頭に「○○がエラーで止まったのだ。」
- 中断・取り消しは読み上げません
- コードブロックは「コードは省略するのだ。」、URL・表・記号は読み飛ばし、長い返事は途中で「以下省略なのだ。」

### エージェントから直接しゃべらせる（MCP）

プラグインは `http://127.0.0.1:50921/mcp` で `speak` ツールを出します。
**Settings → MCP servers → From plugins** に「zundamon」が出るので、使うエージェントで有効にすると、
エージェントが自分で「ずんだもんに要約をしゃべらせる」ことができます。
返事の本文が取れない種類のエージェントの代わりの手段にもなります。

## 4. bot ごとの声と ON/OFF

Orca の bot（サイドバーの Bots）ごとに、声と読み上げの ON/OFF を決められます。

### パネルで選ぶ

右のサイドバーに **「ずんだもん: botの声」** パネル（ロボットのアイコン）が増えます。
開くと、Orca に登録されている bot が 1 行ずつ、表の形で並びます。

| bot名 | 音声 | On/Off |
|---|---|---|
| bot の名前と ▶（試す） | VOICEVOX のキャラクター（スタイル） | 読み上げのスイッチ |

- **音声**: 「既定」を選ぶと、下の「既定の声」で読みます。VOICEVOX が起動していれば、
  「ずんだもん（あまあま）」のようにスタイルごとに選べます（名前だけのものはノーマル）。
- **On/Off**: その bot の読み上げだけを止めます。声の割り当ては残ります。
- **▶**: その bot の声で「○○の声なのだ（です）」と読みます（Off の bot でも鳴ります）。
- **そのほか**: 声を決めていない bot と bot 以外のエージェントを読むかどうか、既定の声、読み上げ全体の ON/OFF。
- Orca に見当たらない bot（名前を変えた・消した bot）は表の下に出て、「設定から消す」で消せます。

Orca の設定画面（プラグインの設定）は、文字・数値・スイッチ・選択肢しか置けない作りなので、
bot の一覧を読み込んだ表は出せません。表はこのパネルで使ってください。

VOICEVOX が起動していないときは、VOICEVOX 公式サイト（https://voicevox.hiroshiba.jp/ ）に載っている
44 キャラクター（2026 年 12 月 13 日に確認）の名前だけを出します。
VOICEVOX を起動して「最新にする」を押すと、手元の VOICEVOX の本当の一覧（スタイル付き）に切り替わります。
VOICEVOX のバージョンが古いと、一覧にないキャラクターもあります。

パネルで選んだ内容は、下の設定「botごとの声とON/OFF」の文章にそのまま書き込まれます
（ほかの行や `#` のメモはそのまま残ります）。設定画面で直接書き直すこともでき、パネルにもすぐ反映されます。

### 設定に書く

設定 **「botごとの声とON/OFF」** に、1 行に 1 つ「bot名 = 声」と書きます。

```
bot1 = ずんだもん
bot2 = 四国めたん
bot3 = 四国めたん（ツンツン）
bot4 = 8
bot5 = ずんだもん, off
bot6 = off
```

- **声**: VOICEVOX のキャラクター名か、話者ID（数字）。スタイルは（）か「/」で付けます。
  スタイルを書かなければ「ノーマル」を使います。
- **OFF**: 行の終わりに `, off` を付けると、その bot は読み上げません（声の指定は残るので、`, off` を消せば元に戻ります）。
  `= off` だけでも OFF です。
- `#` から後ろはメモとして読み飛ばします。bot 名の全角・半角、大文字・小文字は区別しません。
- 名前が VOICEVOX に完全には見つからないときは、近い名前を探します。
  例: 「東北メタン」→ VOICEVOX にはいないので、名前の終わりが合う「四国めたん」として扱います。
  見つからなければ既定の声で読みます。
- 書いていない bot は、設定 **「上に書いていないbot」**（既定の声で読む / 読まない）に従います。
- bot ではないエージェント（ワークスペースのターミナルで動かしているものなど）は、
  設定 **「bot以外のエージェント」**（既定の声で読む / 読まない）に従います。
- 既定の声は設定 **「既定の話者ID（スタイルID）」**（初期値 3 = ずんだもん）です。
- ずんだもん以外の声では、「〜のだ」ではなく「作業が終わりました」「確認を待っています」のように話します。

確かめ方:

- **「ずんだもん: botの声の割り当てを見る」**: Orca にある bot の一覧と、それぞれの ON/OFF・声
  （推測した名前はそう書きます）、設定の書き間違いを表示します。まだ書いていない bot は、
  設定に貼り付けられる行の例も出します。
- **「ずんだもん: botの声を順番に試す」**: 各 bot の声で「○○の声なのだ（です）」と読みます（最初の 5 つまで）。

bot の見分け方: Orca では bot の会話はその bot と同じ名前のフォルダー（ワークスペース）で動きます。
プラグインは `orca agent list` のワークスペース名を `orca bot list` の bot 名と照らし合わせて見分けます。
そのため **orca コマンドが使えることが前提**です（「動作チェック」で確認できます）。
bot 一覧が取れない古い Orca では、設定に書いた名前と同じワークスペースを bot とみなします。

MCP の `speak` ツールには任意の `bot` 引数を足しました。bot が自分の名前を渡すと、その bot の声で読みます。

## 5. 設定

| 設定 | 既定値 | 説明 |
| --- | --- | --- |
| 読み上げる | ON | ステータスバーのずんだもん表示を押しても切り替わります（全体のON/OFF） |
| 既定の話者ID（スタイルID） | 3 | 割り当てのない bot と bot 以外に使う声。「ずんだもん: 話者IDの一覧を見る」で確認できます |
| botごとの声とON/OFF | （空） | 上の 4 章を参照 |
| 上に書いていないbot | 既定の声で読む | 既定の声で読む / 読まない |
| bot以外のエージェント | 既定の声で読む | 既定の声で読む / 読まない |
| 音量 | 1.0 | 0〜2 |
| 話す速さ | 1.1 | 0.5〜2 |
| 読み上げる最大文字数 | 150 | これより長い返事は途中で切ります |
| 読み上げる内容 | 自動 | 自動 / orcaコマンド / 会話ログ / 画面 / 完了の通知だけ / MCPだけ |
| 読み上げるエージェント | （空＝すべて） | 例: `claude, codex` |
| 確認待ちを知らせる | ON | |
| 新しい読み上げで前の再生を止める | ON | |
| VOICEVOXのアドレス | http://127.0.0.1:50021 | |
| orcaコマンドの場所（任意） | （空＝自動） | 例: `C:\Users\<あなた>\AppData\Local\Programs\Orca\resources\bin\orca.exe` |

## 6. コマンド（コマンドパレット）

- ずんだもん: 読み上げのON/OFF
- ずんだもん: テスト読み上げ
- ずんだもん: 最後の読み上げをもう一度
- ずんだもん: 読み上げを止める
- ずんだもん: 話者IDの一覧を見る
- ずんだもん: botの声の割り当てを見る
- ずんだもん: botの声を順番に試す
- ずんだもん: 動作チェック（bot ごとの声も表示）

パネル: 右サイドバーの「ずんだもん: botの声」（4 章）

## 7. うまくいかないとき

- **声が出ない**: 「動作チェック」で VOICEVOX が NG なら、VOICEVOX を起動してください。
  ステータスバーが「ずんだもん: VOICEVOX未起動」になっているときも同じです。
- **「作業が終わったのだ」しか言わない**: 「動作チェック」の orca コマンドが NG なら、
  設定「orcaコマンドの場所（任意）」に `orca.exe` のパスを入れてください。
- **違う声になる**: 「話者IDの一覧を見る」で表示された ID を設定「話者ID（スタイルID）」に入れてください。
- **bot の声にならない（既定の声になる）**: 「botの声の割り当てを見る」で、bot 名が Orca の表示と同じか、
  「Orcaにこの名前のbotがありません」と出ていないかを見てください。
  bot の名前を変えたときは、設定の名前も変えてください。
- **MCP が NG**: ポート 50921 を別のアプリが使っている可能性があります。
- ログは Orca のプラグイン一覧の Logs、またはターミナルで `orca plugin logs <プラグインID>`（一覧に出る `○○.zundamon-voice`）。

## 8. クレジット表記と利用規約

- VOICEVOX で作った声を動画や配信などで人に聞かせるときは、「VOICEVOX:ずんだもん」のようなクレジット表記が必要です
  （四国めたんなど、ほかの声を使うときはそのキャラクターの名前）。
- 条件はキャラクターごとに違います。**使う前に VOICEVOX 公式サイト（https://voicevox.hiroshiba.jp/ ）と
  各キャラクターの利用規約を確認してください。**
- ずんだもんのキャラクターの扱いは、東北ずん子・ずんだもんプロジェクトのガイドライン（https://zunko.jp/guideline.html ）に従ってください。

## 9. 動作確認の状況

Windows の実機で、読み上げ、bot ごとの声と On/Off、右サイドバーの表を使えることを確認しています。

次はまだ確かめていません。

- Mac・Linux での再生と `orca` コマンドの検出
- bot が作業を任せた worker（別ワークスペースで動く Claude Code / Codex）は bot と見分けられず、
  「bot以外のエージェント」として扱われます
- bot のグループ（複数 bot の部屋）での動き
- 右サイドバーをかなり狭くしたときの表の見た目（音声の欄が詰まることがあります）

不具合や要望は、[Issues](https://github.com/Asobi-Kobo/zundamon-orca-plugin/issues) に書いてください。

## 10. 開発用

```sh
npm test                 # ワーカーのテスト（Node だけで動く）
orca plugin test .       # パネルも含めた全テスト（Orca の CLI が必要）
orca plugin validate .   # 公開前の検査
orca plugin check .      # パネルの描画チェック
```

ファイル構成:

- `orca-plugin.json` … マニフェスト
- `worker/main.mjs` … 本体（イベント受信、コマンド、設定）
- `worker/lib/voicevox.mjs` … VOICEVOX との通信
- `worker/lib/player.mjs` … 再生（Windows は PowerShell）
- `worker/lib/speech-queue.mjs` … 読み上げの順番待ち
- `worker/lib/reply-source.mjs` … 返事の本文の取り出し
- `worker/lib/text-clean.mjs` … 読み上げ用の文章整形
- `worker/lib/bot-voices.mjs` … bot ごとの声の設定の読み取りと、声の名前の照合
- `worker/lib/mcp-server.mjs` … `speak` ツールの MCP サーバー
- `worker/lib/panel-api.mjs` … パネルからの問い合わせへの返事と、設定の書き換え
- `worker/lib/voicevox-characters.mjs` … VOICEVOX が起動していないときに出すキャラクター名の控え
- `panel/panel.tsx` … パネル「ずんだもん: botの声」（ビルド不要の TSX）
- `panel/panel.test.tsx` … パネルとワーカーをつないだテスト
- `test/` … テスト

変更履歴は `CHANGELOG.md` にあります。

ライセンス: MIT（このプラグインのコードのみ。VOICEVOX と音声ライブラリにはそれぞれの規約があります）

---

<a id="english"></a>

# Zundamon Voice (unofficial Orca plugin)

[日本語](#top) / English

An Orca plugin that reads aloud the replies of agents (Claude Code, Codex, Gemini, etc.) and bots running in [Orca](https://github.com/stablyai/orca)
with your local VOICEVOX (Zundamon and other voices) when they finish a turn.

- Choose a voice (character and style) and On/Off per bot in a table in the right sidebar.
- It also speaks when an agent is waiting for your confirmation or stopped with an error.
- It includes an MCP tool so an agent can make Zundamon speak on its own.

> **Unofficial.** This is an independent personal project, not affiliated with VOICEVOX, the Tohoku Zunko / Zundamon Project, or Orca (Stably).
> The voice is generated by VOICEVOX running on your own PC. This plugin contains no audio data.

Speech synthesis: [VOICEVOX](https://voicevox.hiroshiba.jp/). The default voice is VOICEVOX:Zundamon (VOICEVOX:ずんだもん).
VOICEVOX itself is not bundled. Install it from the official site.

Tested on Windows. Playback code for Mac and Linux is included but untested.

The plugin UI (settings, commands, panel) is currently in Japanese only.

## 1. Requirements

- Orca 1.4.276 or later (`engines.orca` in `orca-plugin.json`)
- VOICEVOX (the editor or the standalone engine). **It must stay running while you want speech.**
  - By default the plugin connects to `http://127.0.0.1:50021` (VOICEVOX's default port).
- A command to play audio: the built-in PowerShell on Windows (nothing to install), `afplay` on Mac, `paplay` or `aplay` on Linux (untested)

## 2. Installation

1. Open Orca, go to **Settings → Plugins** and press **Turn on plugins** (if not done yet).
2. Install with one of:
   - Run `orca plugin install Asobi-Kobo/zundamon-orca-plugin` in a terminal (add `@v0.3.6` to pin a version)
   - Put this folder on your PC and add it via **Development folders…** (if you want to modify it)
3. Review and enable it.
   - Permissions requested: read the agent list (agent:read), read terminal output (terminal:read),
     its own settings, and show notifications. Execution mode is trusted-worker (it runs as a Node process on your PC).
   - Because it uses commands such as PowerShell (Windows) to play audio and Orca's `orca` command to fetch replies,
     Orca shows a notice that commands can act on behalf of you or your agents.
4. Start VOICEVOX.
5. In the command palette run **「ずんだもん: 動作チェック」** (Zundamon: health check).
   It lists the status of VOICEVOX, the `orca` command and MCP.
6. Run **「ずんだもん: テスト読み上げ」** (Zundamon: test speech). If you hear Zundamon, you are ready.

## 2.5 Where the spoken text is sent (privacy)

The plugin reads the following text and passes it to VOICEVOX to turn it into audio.

- The body of an agent's or bot's reply
- If the reply cannot be obtained, the last few lines of the terminal screen (including SSH sessions)
- Text an agent passes to the MCP `speak` tool

The only destination is the setting "VOICEVOXのアドレス" (VOICEVOX address); the implementation was checked and there is no other network traffic.
**By default this is your local VOICEVOX (`http://127.0.0.1:50021`), and the text never leaves your PC.**
If you change the address to another PC or server, reply text is sent there.
Do not change it to anything other than your own trusted VOICEVOX.

## 3. What it speaks

When an agent's status goes from "working" to "done", it reads the agent's last reply.
The reply text is looked up in this order (when the setting "読み上げる内容" / what to read is "自動" / auto):

1. **The `orca` command** (`lastAssistantMessage` from `orca agent list --json`).
   This works the same way for every kind of agent, so it is the main method.
   It automatically looks for `resources\bin\orca.exe` bundled with Orca; if not found, you can set the location in settings.
2. **Claude Code's conversation log** (`%USERPROFILE%\.claude\projects\…\<session id>.jsonl`)
3. **The last few lines of the terminal screen** (Orca's `terminal.read`)
4. If none works, it only says "○○ finished its work" (in Japanese).

It also does the following.

- When an agent waits for confirmation: "○○ is waiting for confirmation" (can be turned off in settings)
- When it stopped with an error: it prefixes "○○ stopped with an error"
- Interruptions and cancellations are not spoken
- Code blocks become "code omitted", URLs, tables and symbols are skipped, and long replies are cut with "the rest is omitted"

The spoken phrases are in Japanese.

### Letting an agent speak directly (MCP)

The plugin exposes a `speak` tool at `http://127.0.0.1:50921/mcp`.
"zundamon" appears under **Settings → MCP servers → From plugins**; enable it in the agent you use,
and the agent can make Zundamon speak a summary by itself.
It is also an alternative for agents whose reply text cannot be obtained.

## 4. Voice and ON/OFF per bot

You can set a voice and speech ON/OFF for each Orca bot (Bots in the sidebar).

### Choose in the panel

A **「ずんだもん: botの声」** (Zundamon: bot voices) panel (robot icon) is added to the right sidebar.
It lists the bots registered in Orca, one per row, as a table.

| Bot name | Voice | On/Off |
|---|---|---|
| Bot name and ▶ (try) | VOICEVOX character (style) | Speech switch |

- **Voice**: "既定" (default) uses the default voice below. While VOICEVOX is running you can pick per style,
  such as "ずんだもん（あまあま）" (names without a style mean Normal).
- **On/Off**: stops speech for that bot only. Its voice assignment is kept.
- **▶**: speaks "this is ○○'s voice" in that bot's voice (works even when the bot is Off).
- **そのほか (Other)**: whether to read bots without an assigned voice and non-bot agents, the default voice, and the global speech ON/OFF.
- Bots Orca no longer lists (renamed or deleted) appear below the table and can be removed with "設定から消す" (remove from settings).

Orca's plugin settings screen can only hold text, numbers, switches and choices,
so it cannot show a table loaded from the bot list. Use this panel for the table.

While VOICEVOX is not running, only the names of the 44 characters listed on the official VOICEVOX site
(https://voicevox.hiroshiba.jp/, checked on 2026-12-13) are shown.
Start VOICEVOX and press "最新にする" (refresh) to switch to the real list (with styles) from your VOICEVOX.
With an older VOICEVOX, some characters in the list may not exist.

What you pick in the panel is written straight into the text of the setting "botごとの声とON/OFF" below
(other lines and `#` notes are kept). You can also edit it directly in the settings, and the panel updates immediately.

### Write it in settings

In the setting **"botごとの声とON/OFF"** (voice and ON/OFF per bot), write one "bot name = voice" per line.

```
bot1 = ずんだもん
bot2 = 四国めたん
bot3 = 四国めたん（ツンツン）
bot4 = 8
bot5 = ずんだもん, off
bot6 = off
```

- **Voice**: a VOICEVOX character name or a speaker ID (number). Add a style with （） or "/".
  Without a style, "ノーマル" (Normal) is used.
- **OFF**: append `, off` to a line and that bot is not spoken (the voice stays, so removing `, off` restores it).
  `= off` alone also means OFF.
- Everything after `#` is a note and ignored. Bot names are case-insensitive and full-width/half-width insensitive.
- If a name is not found exactly in VOICEVOX, a close name is searched.
  Example: "東北メタン" does not exist in VOICEVOX, so it is treated as "四国めたん" whose name ending matches.
  If nothing is found, the default voice is used.
- Bots not listed follow the setting **"上に書いていないbot"** (bots not listed above: read with default voice / do not read).
- Agents that are not bots (for example ones running in a workspace terminal) follow the setting
  **"bot以外のエージェント"** (non-bot agents: read with default voice / do not read).
- The default voice is the setting **"既定の話者ID（スタイルID）"** (default speaker ID; initial value 3 = Zundamon).
- With voices other than Zundamon, it speaks politely in Japanese ("作業が終わりました", "確認を待っています") instead of using the "〜のだ" style.

How to check:

- **「ずんだもん: botの声の割り当てを見る」** (show bot voice assignments): shows the bots in Orca with their ON/OFF and voice
  (guessed names are marked as such) and any mistakes in the settings. For bots not yet written, it also shows example lines you can paste into the settings.
- **「ずんだもん: botの声を順番に試す」** (try bot voices in order): speaks "this is ○○'s voice" in each bot's voice (first 5 only).

How bots are recognized: in Orca a bot's conversation runs in a folder (workspace) with the same name as the bot.
The plugin matches the workspace names from `orca agent list` against the bot names from `orca bot list`.
Therefore **the `orca` command must be usable** (check with the health check).
With an older Orca that cannot list bots, workspaces with the same name as one written in settings are treated as bots.

The MCP `speak` tool has an optional `bot` argument. If a bot passes its own name, it is read in that bot's voice.

## 5. Settings

The setting labels are shown in Japanese in Orca; the English meaning is given here.

| Setting (as shown) | Default | Description |
| --- | --- | --- |
| 読み上げる (Speak) | ON | Also toggled by clicking the Zundamon item in the status bar (global ON/OFF) |
| 既定の話者ID（スタイルID） (Default speaker ID) | 3 | Voice for unassigned bots and non-bots. See the "話者IDの一覧を見る" command (list speaker IDs) |
| botごとの声とON/OFF (Voice and ON/OFF per bot) | (empty) | See chapter 4 |
| 上に書いていないbot (Bots not listed) | Read with default voice | Read with default voice / do not read |
| bot以外のエージェント (Non-bot agents) | Read with default voice | Read with default voice / do not read |
| 音量 (Volume) | 1.0 | 0–2 |
| 話す速さ (Speed) | 1.1 | 0.5–2 |
| 読み上げる最大文字数 (Max characters) | 150 | Longer replies are cut |
| 読み上げる内容 (What to read) | Auto | Auto / `orca` command / conversation log / screen / completion notice only / MCP only |
| 読み上げるエージェント (Agents to read) | (empty = all) | e.g. `claude, codex` |
| 確認待ちを知らせる (Announce waiting) | ON | |
| 新しい読み上げで前の再生を止める (Interrupt) | ON | A new speech stops the previous one |
| VOICEVOXのアドレス (VOICEVOX address) | http://127.0.0.1:50021 | |
| orcaコマンドの場所（任意） (`orca` command path, optional) | (empty = auto) | e.g. `C:\Users\<you>\AppData\Local\Programs\Orca\resources\bin\orca.exe` |

## 6. Commands (command palette)

- ずんだもん: 読み上げのON/OFF (toggle speech)
- ずんだもん: テスト読み上げ (test speech)
- ずんだもん: 最後の読み上げをもう一度 (repeat the last speech)
- ずんだもん: 読み上げを止める (stop speech)
- ずんだもん: 話者IDの一覧を見る (list speaker IDs)
- ずんだもん: botの声の割り当てを見る (show bot voice assignments)
- ずんだもん: botの声を順番に試す (try bot voices in order)
- ずんだもん: 動作チェック (health check, also shows per-bot voices)

Panel: 「ずんだもん: botの声」 in the right sidebar (chapter 4)

## 7. Troubleshooting

- **No sound**: if the health check shows VOICEVOX as NG, start VOICEVOX.
  The same applies when the status bar shows "ずんだもん: VOICEVOX未起動" (VOICEVOX not running).
- **It only says "work finished"**: if the `orca` command is NG in the health check,
  put the path to `orca.exe` in the setting "orcaコマンドの場所（任意）".
- **Wrong voice**: run "話者IDの一覧を見る" and put the shown ID into the default speaker ID setting.
- **A bot uses the default voice**: run "botの声の割り当てを見る" and check that the bot name matches what Orca shows,
  and that it does not say "Orcaにこの名前のbotがありません" (no bot with this name in Orca).
  If you renamed a bot, rename it in the settings too.
- **MCP is NG**: another app may be using port 50921.
- Logs: the Logs view in Orca's plugin list, or `orca plugin logs <plugin id>` in a terminal (shown in the list as `○○.zundamon-voice`).

## 8. Credits and terms of use

- When you let others hear voices made with VOICEVOX (in videos, streams, etc.), a credit such as "VOICEVOX:ずんだもん" (VOICEVOX:Zundamon) is required
  (use that character's name when you use other voices, such as Shikoku Metan).
- Terms differ per character. **Before use, check the official VOICEVOX site (https://voicevox.hiroshiba.jp/) and
  each character's terms of use.**
- Handle the Zundamon character according to the guidelines of the Tohoku Zunko / Zundamon Project (https://zunko.jp/guideline.html).

## 9. Verification status

On a real Windows machine, speech, per-bot voices with On/Off, and the right-sidebar table have been confirmed to work.

Not yet verified:

- Playback and `orca` command detection on Mac and Linux
- Workers that a bot hands work to (Claude Code / Codex in another workspace) cannot be told apart from bots
  and are treated as "non-bot agents"
- Behavior in bot groups (rooms with several bots)
- How the table looks when the right sidebar is made very narrow (the voice column may get cramped)

Report bugs and requests in [Issues](https://github.com/Asobi-Kobo/zundamon-orca-plugin/issues).

## 10. Development

```sh
npm test                 # worker tests (Node only)
orca plugin test .       # all tests including the panel (needs the Orca CLI)
orca plugin validate .   # pre-release check
orca plugin check .      # panel rendering check
```

Files:

- `orca-plugin.json` … manifest
- `worker/main.mjs` … main (event handling, commands, settings)
- `worker/lib/voicevox.mjs` … communication with VOICEVOX
- `worker/lib/player.mjs` … playback (PowerShell on Windows)
- `worker/lib/speech-queue.mjs` … speech queue
- `worker/lib/reply-source.mjs` … extracting the reply text
- `worker/lib/text-clean.mjs` … cleaning text for speech
- `worker/lib/bot-voices.mjs` … parsing per-bot voice settings and matching voice names
- `worker/lib/mcp-server.mjs` … MCP server for the `speak` tool
- `worker/lib/panel-api.mjs` … answering panel requests and rewriting settings
- `worker/lib/voicevox-characters.mjs` … stored character names shown when VOICEVOX is not running
- `panel/panel.tsx` … the "ずんだもん: botの声" panel (TSX, no build step)
- `panel/panel.test.tsx` … tests connecting the panel and the worker
- `test/` … tests

See `CHANGELOG.md` for the change history.

License: MIT (covers only this plugin's code; VOICEVOX and each voice library have their own terms)
