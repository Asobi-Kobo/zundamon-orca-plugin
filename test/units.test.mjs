import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cleanForSpeech, extractFromTerminal, splitForSynthesis, stripMarkdown } from '../worker/lib/text-clean.mjs'
import { createVoicevox, findStyleName, formatSpeakers } from '../worker/lib/voicevox.mjs'
import { buildPlayCommand, concatWavs, parseWav } from '../worker/lib/player.mjs'
import {
  createOrcaCli,
  lastAssistantFromClaudeJsonl,
  lastAssistantFromRead,
  orcaCliCandidates,
  replyFromOrcaCli
} from '../worker/lib/reply-source.mjs'
import { handleRpc, startMcpServer } from '../worker/lib/mcp-server.mjs'
import { createSpeechQueue } from '../worker/lib/speech-queue.mjs'
import { decide, parseAgentFilter } from '../worker/main.mjs'
import { fakePlayer, makeWav, startFakeVoicevox } from './helpers.mjs'

test('Markdownを読み上げ用に整える', () => {
  const md = [
    '## 修正しました',
    '',
    '- `src/app.ts` の **バグ** を直しました',
    '- 詳しくは [ドキュメント](https://example.com/doc) を見てください',
    '',
    '```ts',
    'const x = 1',
    '```',
    '| 項目 | 結果 |',
    '| --- | --- |',
    '| テスト | 成功 |'
  ].join('\n')
  const out = stripMarkdown(md)
  assert.ok(!out.includes('`') && !out.includes('**') && !out.includes('#') && !out.includes('http'))
  assert.match(out, /修正しました。/)
  assert.match(out, /src\/app\.ts の バグ を直しました/)
  assert.match(out, /ドキュメント を見てください/)
  assert.match(out, /コードは省略するのだ/)
  assert.match(out, /テスト、成功/)
  assert.ok(!out.includes('const x'))
})

test('長い文は文の切れ目で切って「以下省略」を付ける', () => {
  const text = 'あいうえお。'.repeat(50)
  const out = cleanForSpeech(text, 40)
  assert.ok(out.endsWith('以下省略なのだ。'))
  assert.ok(out.length <= 40 + '以下省略なのだ。'.length)
  assert.equal(cleanForSpeech('短い返事', 100), '短い返事。')
})

test('合成用に文を分ける', () => {
  const chunks = splitForSynthesis('一文目。二文目！' + 'あ'.repeat(200) + '。', 80)
  assert.equal(chunks[0], '一文目。二文目！')
  assert.ok(chunks.every((c) => c.length <= 80))
  assert.equal(chunks.join(''), '一文目。二文目！' + 'あ'.repeat(200) + '。')
})

test('ターミナル画面から最後の発言らしい部分を取る', () => {
  const lines = [
    '> テストを直して',
    '⏺ Bash(npm test)',
    '  ⎿  ok',
    '',
    '⏺ テストを直して、全部通るようになりました。',
    '  原因は日付の扱いでした。',
    '',
    '╭──────────────────────╮',
    '│ >                    │',
    '╰──────────────────────╯',
    '  ? for shortcuts'
  ]
  const out = extractFromTerminal(lines)
  assert.match(out, /全部通るようになりました/)
  assert.match(out, /原因は日付/)
  assert.ok(!out.includes('shortcuts'))
})

test('VOICEVOX: audio_query → synthesis の順で呼び、音量と速さを反映する', async () => {
  const vv = await startFakeVoicevox()
  try {
    const client = createVoicevox({ baseUrl: vv.url })
    assert.equal(await client.version(), '0.99.0-fake')
    const wav = await client.synthesize('こんにちはなのだ', { speaker: 3, volume: 0.5, speed: 1.2 })
    assert.equal(wav.toString('ascii', 0, 4), 'RIFF')
    const [q, s] = vv.calls.filter((c) => c.path !== '/version')
    assert.equal(q.path, '/audio_query')
    assert.deepEqual(q.query, { text: 'こんにちはなのだ', speaker: '3' })
    assert.equal(s.path, '/synthesis')
    assert.equal(s.query.speaker, '3')
    const body = JSON.parse(s.body)
    assert.equal(body.volumeScale, 0.5)
    assert.equal(body.speedScale, 1.2)
    const sp = await client.speakers()
    assert.equal(findStyleName(sp, 3), 'ずんだもん（ノーマル）')
    assert.match(formatSpeakers(sp), /ずんだもん（あまあま）: 1/)
  } finally {
    await vv.close()
  }
})

test('VOICEVOXが動いていないと分かりやすいエラーになる', async () => {
  const client = createVoicevox({ baseUrl: 'http://127.0.0.1:1', timeoutMs: 2000 })
  await assert.rejects(client.version(), (err) => err.code === 'unreachable' && /VOICEVOXを起動/.test(err.message))
  assert.throws(() => createVoicevox({ baseUrl: 'file:///etc/passwd' }), /http か https/)
})

test('WAVをつなぐ', () => {
  const a = makeWav(10, 1)
  const b = makeWav(20, 2)
  const c = concatWavs([a, b])
  const { data } = parseWav(c)
  assert.equal(data.length, 60)
  assert.equal(c.readUInt32LE(4), c.length - 8)
})

test('Windowsの再生コマンド（PowerShell SoundPlayer、引用符の扱い）', () => {
  const file = "C:\\Users\\O'Neil\\AppData\\Local\\Temp\\orca-zundamon\\a.wav"
  const cmd = buildPlayCommand(file, { platform: 'win32', env: { SystemRoot: 'C:\\Windows' }, exists: () => true })
  assert.equal(cmd.command, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
  const script = cmd.args.at(-1)
  assert.ok(cmd.args.includes('-NoProfile'))
  assert.match(script, /System\.Media\.SoundPlayer/)
  assert.match(script, /'C:\\Users\\O''Neil\\AppData/)
  assert.match(script, /PlaySync\(\)/)
  assert.equal(buildPlayCommand('/tmp/a.wav', { platform: 'darwin' }).command, '/usr/bin/afplay')
})

test('orcaコマンドの候補: 設定 → Orca同梱 → PATH', () => {
  const list = orcaCliCandidates({
    settingPath: 'D:\\tools\\orca.exe',
    platform: 'win32',
    execPath: 'C:/Users/a/AppData/Local/Programs/Orca/Orca.exe',
    startCwd: 'C:/Users/a/AppData/Local/Programs/Orca',
    exists: (p) => p.includes('resources')
  })
  assert.equal(list[0], 'D:\\tools\\orca.exe')
  assert.ok(list[1].replaceAll('\\', '/').endsWith('Orca/resources/bin/orca.exe'))
  assert.equal(list.at(-1), 'orca.exe')
})

test('orcaコマンドが見つからない候補は飛ばし、見つかったものを使う', async () => {
  const tried = []
  const execFile = (cli, args, opts, cb) => {
    tried.push(cli)
    if (cli === 'missing') return cb(Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }), '', '')
    cb(
      null,
      JSON.stringify({
        id: '1',
        ok: true,
        result: {
          agents: [
            { paneKey: 'tab1:0', agent: 'codex', title: 'codex', lastAssistantMessage: '', orcaSessionId: 'orca_session_id:abc' },
            { paneKey: 'tab2:0', agent: 'claude', title: 'claude', lastAssistantMessage: '終わりました', orcaSessionId: null }
          ],
          truncated: false
        },
        _meta: { runtimeId: 'r' }
      }),
      ''
    )
  }
  const cli = createOrcaCli({ execFile, candidates: () => ['missing', 'found'] })
  const r = await replyFromOrcaCli(cli, { paneKey: 'tab2:0' })
  assert.deepEqual(r, { text: '終わりました', agent: 'claude', title: 'claude', workspace: null })
  assert.deepEqual(tried, ['missing', 'found'])
  assert.equal(cli.path, 'found')
})

test('lastAssistantMessage が空なら agent read の最後の assistant 発言を使う', async () => {
  const cli = {
    listAgents: async () => [{ paneKey: 'p', agent: 'codex', lastAssistantMessage: null, orcaSessionId: 'orca_session_id:x' }],
    readAgent: async () => ({
      entries: [
        { kind: 'message', role: 'user', text: '直して' },
        { kind: 'message', role: 'assistant', text: '直しました。' },
        { kind: 'tool', name: 'shell' }
      ]
    })
  }
  const r = await replyFromOrcaCli(cli, { paneKey: 'p' })
  assert.equal(r.text, '直しました。')
  assert.equal(lastAssistantFromRead({ entries: [] }), null)
})

test('Claude Codeの会話ログから最後の返答を取る', () => {
  const jsonl = [
    { type: 'user', message: { role: 'user', content: 'テストを直して' } },
    { type: 'assistant', message: { content: [{ type: 'text', text: '見てみます' }, { type: 'tool_use', name: 'Bash' }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', content: 'ok' }] } },
    { type: 'assistant', message: { content: [{ type: 'text', text: '全部通りました。' }] } },
    { type: 'system', subtype: 'stop_hook_summary' }
  ]
    .map((x) => JSON.stringify(x))
    .join('\n')
  assert.equal(lastAssistantFromClaudeJsonl(jsonl), '全部通りました。')
  const noText = [
    { type: 'user', message: { content: '続けて' } },
    { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash' }] } }
  ]
    .map((x) => JSON.stringify(x))
    .join('\n')
  assert.equal(lastAssistantFromClaudeJsonl(noText), null)
})

test('状態変化の判定', () => {
  const now = 1_000_000
  assert.equal(decide({ state: 'done', receivedAt: now }, 'working', now).action, 'reply')
  assert.equal(decide({ state: 'done', receivedAt: now }, 'done', now).action, 'none')
  assert.equal(decide({ state: 'done', receivedAt: now - 10 * 60_000 }, undefined, now).reason, 'stale')
  assert.equal(
    decide({ state: 'done', receivedAt: now, mainAgent: { state: 'done', outcome: 'interruption', stateStartedAt: now } }, 'working', now).action,
    'none'
  )
  assert.equal(
    decide({ state: 'working', receivedAt: now, mainAgent: { state: 'done', outcome: 'success', stateStartedAt: now } }, 'working', now).action,
    'reply'
  )
  assert.equal(decide({ state: 'blocked', receivedAt: now }, 'working', now).action, 'waiting')
  assert.equal(decide({ state: 'waiting', receivedAt: now }, 'blocked', now).action, 'none')
  assert.deepEqual(parseAgentFilter(' Claude, codex、gemini '), ['claude', 'codex', 'gemini'])
})

test('MCP: initialize / tools/list / tools/call speak', async () => {
  const spoken = []
  const ctx = { onSpeak: async (t, bot) => (spoken.push(bot ? `${bot}:${t}` : t), true) }
  const init = await handleRpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }, ctx)
  assert.equal(init.result.protocolVersion, '2025-03-26')
  assert.equal(await handleRpc({ jsonrpc: '2.0', method: 'notifications/initialized' }, ctx), null)
  const list = await handleRpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, ctx)
  assert.equal(list.result.tools[0].name, 'speak')
  const call = await handleRpc({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'speak', arguments: { text: 'できたのだ' } } }, ctx)
  assert.equal(call.result.isError, undefined)
  assert.deepEqual(spoken, ['できたのだ'])
  assert.ok(list.result.tools[0].inputSchema.properties.bot)
  await handleRpc({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'speak', arguments: { text: 'やあ', bot: ' bot2 ' } } }, ctx)
  assert.deepEqual(spoken, ['できたのだ', 'bot2:やあ'])
  assert.equal((await handleRpc({ jsonrpc: '2.0', id: 4, method: 'nope' }, ctx)).error.code, -32601)
})

test('MCP: HTTPで受け付け、よそのOriginは断る', async () => {
  const spoken = []
  const server = startMcpServer({ onSpeak: (t) => (spoken.push(t), true), port: 0 })
  await new Promise((r) => server.once('listening', r))
  const url = `http://127.0.0.1:${server.address().port}/mcp`
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'speak', arguments: { text: 'やあ' } } })
    })
    assert.equal(res.status, 200)
    assert.equal((await res.json()).result.content[0].text, '読み上げを予約しました')
    assert.deepEqual(spoken, ['やあ'])
    const note = await fetch(url, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) })
    assert.equal(note.status, 202)
    const bad = await fetch(url, { method: 'POST', headers: { Origin: 'https://evil.example' }, body: '{}' })
    assert.equal(bad.status, 403)
    assert.equal((await fetch(url)).status, 405)
  } finally {
    await new Promise((r) => server.close(r))
  }
})

test('読み上げキュー: interrupt で前を止め、最後に読んだ文を覚える', async () => {
  const vv = await startFakeVoicevox()
  try {
    const player = fakePlayer()
    const q = createSpeechQueue({
      player,
      getVoice: async () => ({ voicevox: createVoicevox({ baseUrl: vv.url }), speaker: 3, volume: 1, speed: 1 })
    })
    q.enqueue('ひとつめなのだ。')
    q.enqueue('ふたつめなのだ。', { interrupt: true })
    await q.idle()
    assert.ok(player.stopped >= 1)
    assert.equal(q.lastText, 'ふたつめなのだ。')
    assert.equal(player.played.length, 1)
  } finally {
    await vv.close()
  }
})
