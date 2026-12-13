// activate(orca) を偽のOrcaで動かす通しのテスト
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import activate from '../worker/main.mjs'
import { createVoicevox } from '../worker/lib/voicevox.mjs'
import { fakeOrca, fakePlayer, startFakeVoicevox } from './helpers.mjs'

async function setup({ settings = {}, cliAgents = [], hostAgents = [], terminalLines = [], home } = {}) {
  const vv = await startFakeVoicevox()
  const f = fakeOrca({ settings: { voicevoxUrl: vv.url, ...settings }, agents: hostAgents, terminalLines })
  const player = fakePlayer()
  const cli = {
    path: 'orca',
    reset() {},
    listAgents: async () => {
      if (cliAgents instanceof Error) throw cliAgents
      return cliAgents
    },
    readAgent: async () => null
  }
  const api = await activate(f.orca, { cli, player, startMcp: false, retryDelayMs: 1, home })
  const spokenTexts = () =>
    vv.calls.filter((c) => c.path === '/audio_query').map((c) => c.query.text).join('')
  return { ...f, vv, player, api, spokenTexts, async done() { api.dispose(); await vv.close() } }
}

const now = () => Date.now()

test('返答が終わったらOrcaの記録の本文を読み上げる', async () => {
  const t = await setup({
    cliAgents: [{ paneKey: 'pk1', agent: 'codex', title: 'codex', lastAssistantMessage: '## 完了\n- テストを**修正**しました', orcaSessionId: 'orca_session_id:1' }]
  })
  try {
    t.handlers['agent.status.changed']({ paneKey: 'pk1', terminalId: 't1', state: 'working', receivedAt: now(), workspaceId: 'w' })
    t.handlers['agent.status.changed']({ paneKey: 'pk1', terminalId: 't1', state: 'done', receivedAt: now(), workspaceId: 'w' })
    await new Promise((r) => setTimeout(r, 50))
    await t.api._queue.idle()
    assert.equal(t.player.played.length, 1)
    assert.equal(t.spokenTexts(), '完了。テストを修正しました。')
    // 同じ done がもう一度来ても二度読まない
    t.handlers['agent.status.changed']({ paneKey: 'pk1', terminalId: 't1', state: 'done', receivedAt: now() })
    await new Promise((r) => setTimeout(r, 30))
    await t.api._queue.idle()
    assert.equal(t.player.played.length, 1)
  } finally {
    await t.done()
  }
})

test('対象外のエージェントは読まない', async () => {
  const t = await setup({
    settings: { agentFilter: 'claude' },
    cliAgents: [{ paneKey: 'pk', agent: 'codex', lastAssistantMessage: 'やりました' }]
  })
  try {
    t.handlers['agent.status.changed']({ paneKey: 'pk', state: 'done', receivedAt: now() })
    await new Promise((r) => setTimeout(r, 50))
    await t.api._queue.idle()
    assert.equal(t.player.played.length, 0)
  } finally {
    await t.done()
  }
})

test('orcaコマンドが使えないときはClaude Codeの会話ログから読む', async () => {
  const home = await mkdtemp(join(tmpdir(), 'zd-home-'))
  const dir = join(home, '.claude', 'projects', 'C--work-app')
  await mkdir(dir, { recursive: true })
  const sid = '0f3c2a1b-1111-2222-3333-444455556666'
  await writeFile(
    join(dir, `${sid}.jsonl`),
    [
      JSON.stringify({ type: 'user', message: { content: '直して' } }),
      JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'ログから読めたのだ' }] } })
    ].join('\n') + '\n'
  )
  const t = await setup({
    home,
    cliAgents: Object.assign(new Error('orca コマンドが見つかりません'), { code: 'cli_not_found' }),
    hostAgents: [{ terminalId: 't9', agent: 'claude', state: 'done', title: 'claude' }]
  })
  try {
    t.handlers['agent.status.changed']({ paneKey: 'pk9', terminalId: 't9', sessionId: sid, state: 'done', receivedAt: now(), workspaceId: 'w' })
    await new Promise((r) => setTimeout(r, 80))
    await t.api._queue.idle()
    assert.equal(t.spokenTexts(), 'ログから読めたのだ。')
  } finally {
    await t.done()
  }
})

test('本文が取れないときは「終わったのだ」だけ言う／確認待ちを知らせる', async () => {
  const t = await setup({ settings: { textSource: 'notify-only' }, hostAgents: [{ terminalId: 't1', agent: 'claude' }] })
  try {
    t.handlers['agent.status.changed']({ paneKey: 'a', terminalId: 't1', state: 'blocked', receivedAt: now(), workspaceId: 'w' })
    await new Promise((r) => setTimeout(r, 30))
    await t.api._queue.idle()
    t.handlers['agent.status.changed']({ paneKey: 'a', terminalId: 't1', state: 'done', receivedAt: now(), workspaceId: 'w' })
    await new Promise((r) => setTimeout(r, 30))
    await t.api._queue.idle()
    const said = t.spokenTexts()
    assert.match(said, /確認を待ってるのだ/)
    assert.match(said, /クロードの作業が終わったのだ/)
    assert.ok(t.hostCalls.some((c) => c.name === 'agents.list' && c.params.workspaceId === 'w'))
  } finally {
    await t.done()
  }
})

test('OFFなら読まない。コマンドでON/OFFとテストができる', async () => {
  const t = await setup({ settings: { enabled: false }, cliAgents: [{ paneKey: 'p', agent: 'claude', lastAssistantMessage: 'x' }] })
  try {
    t.handlers['agent.status.changed']({ paneKey: 'p', state: 'done', receivedAt: now() })
    await new Promise((r) => setTimeout(r, 30))
    assert.equal(t.player.played.length, 0)
    assert.match(await t.commands['zundamon.test'](), /OFF/)
    assert.equal(await t.commands['zundamon.toggle'](), '読み上げをONにしました')
    assert.equal(t.store.enabled, true)
    assert.equal(await t.commands['zundamon.test'](), 'テスト読み上げを始めました')
    await t.api._queue.idle()
    assert.ok(t.player.played.length >= 1)
    assert.match(await t.commands['zundamon.speakers'](), /ずんだもん（ノーマル）: 3/)
    const diag = await t.commands['zundamon.diagnose']()
    assert.match(diag, /VOICEVOX: OK/)
    assert.match(diag, /話者ID 3: ずんだもん（ノーマル）/)
    assert.ok(t.hostCalls.some((c) => c.name === 'statusBar.update'))
  } finally {
    await t.done()
  }
})
