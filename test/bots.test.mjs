// bot ごとの声と ON/OFF のテスト
import { test } from 'node:test'
import assert from 'node:assert/strict'
import activate, { phrase } from '../worker/main.mjs'
import {
  findBotRule,
  normalizeName,
  parseBotVoices,
  parseVoiceSpec,
  resolveVoice
} from '../worker/lib/bot-voices.mjs'
import { fakeOrca, fakePlayer, startFakeVoicevox } from './helpers.mjs'

const SPEAKERS = [
  { name: '四国めたん', styles: [{ name: 'ノーマル', id: 2 }, { name: 'ツンツン', id: 6 }] },
  { name: 'ずんだもん', styles: [{ name: 'ノーマル', id: 3 }, { name: 'あまあま', id: 1 }] },
  { name: '東北ずん子', styles: [{ name: 'ノーマル', id: 107 }] },
  { name: '東北きりたん', styles: [{ name: 'ノーマル', id: 108 }] }
]

test('設定の文章を読む: 声・スタイル・ID・OFF・コメント・間違い', () => {
  const { rules, errors } = parseBotVoices(
    [
      '# メモ',
      'bot1 = ずんだもん',
      'ｂｏｔ２ ： 四国めたん（ツンツン）  # 全角でもよい',
      'レビュー係=8',
      'テスト係 = ずんだもん/あまあま, off',
      '夜間係 = OFF',
      'これは間違い',
      'bot1 = 3'
    ].join('\n')
  )
  assert.equal(errors.length, 2) // 「これは間違い」と bot1 の重複
  const byName = Object.fromEntries(rules.map((r) => [r.name, r]))
  assert.deepEqual(byName.bot1.voice, { kind: 'id', id: 3, raw: '3' }) // 後の行が勝つ
  assert.equal(byName['ｂｏｔ２'].voice.name, '四国めたん')
  assert.equal(byName['ｂｏｔ２'].voice.style, 'ツンツン')
  assert.equal(byName['レビュー係'].voice.id, 8)
  assert.equal(byName['テスト係'].enabled, false)
  assert.equal(byName['テスト係'].voice.style, 'あまあま')
  assert.equal(byName['夜間係'].enabled, false)
  assert.equal(byName['夜間係'].voice, null)
  // 名前は全角半角・大文字小文字・カタカナひらがなを区別しない
  assert.equal(findBotRule(rules, 'BOT2')?.name, 'ｂｏｔ２')
  assert.equal(normalizeName('ズンダモン'), normalizeName('ずんだもん'))
})

test('声の名前を VOICEVOX の話者に合わせる', () => {
  const ok = (text) => resolveVoice(parseVoiceSpec(text), SPEAKERS)
  assert.equal(ok('ずんだもん').id, 3)
  assert.equal(ok('ずんだもん（あまあま）').id, 1)
  assert.equal(ok('四国めたん ツンツン').id, 6)
  assert.equal(ok('2').character, '四国めたん')
  // 「東北メタン」は実在しないので、語尾が一番合う「四国めたん」と推測する
  const guess = ok('東北メタン')
  assert.equal(guess.character, '四国めたん')
  assert.equal(guess.guessed, true)
  assert.equal(ok('きりたん').character, '東北きりたん')
  assert.equal(ok('存在しないキャラ').ok, false)
  assert.equal(ok('ずんだもん（ささやき）').ok, false)
  assert.equal(ok('999').ok, false)
  // VOICEVOX につながらないときも ID 指定はそのまま使う
  assert.equal(resolveVoice(parseVoiceSpec('5'), null).id, 5)
  assert.match(resolveVoice(parseVoiceSpec('ずんだもん'), null).reason, /VOICEVOXにつながらない/)
})

test('ずんだもん以外の声では「のだ」を使わない', () => {
  assert.equal(phrase('done', 'bot2', false), 'bot2の作業が終わりました。')
  assert.equal(phrase('done', 'bot1', true), 'bot1の作業が終わったのだ。')
})

async function setup({ settings = {}, cliAgents = [], bots = ['bot1', 'bot2', 'bot3'] } = {}) {
  const vv = await startFakeVoicevox()
  const f = fakeOrca({ settings: { voicevoxUrl: vv.url, ...settings } })
  const player = fakePlayer()
  const cli = {
    path: 'orca',
    reset() {},
    listAgents: async () => cliAgents,
    listBots: async () => {
      if (bots instanceof Error) throw bots
      return bots.map((name) => ({ name }))
    },
    readAgent: async () => null
  }
  const api = await activate(f.orca, { cli, player, startMcp: false, retryDelayMs: 1 })
  const synth = () => vv.calls.filter((c) => c.path === '/synthesis').map((c) => Number(c.query.speaker))
  const texts = () => vv.calls.filter((c) => c.path === '/audio_query').map((c) => c.query.text)
  const fire = async (paneKey, state = 'done') => {
    f.handlers['agent.status.changed']({ paneKey, state, receivedAt: Date.now(), workspaceId: 'w' })
    await new Promise((r) => setTimeout(r, 60))
    await api._queue.idle()
  }
  return { ...f, vv, player, api, synth, texts, fire, async done() { api.dispose(); await vv.close() } }
}

const row = (paneKey, workspace, text) => ({ paneKey, workspace, agent: 'claude', lastAssistantMessage: text })

test('bot ごとに決めた声で読む。割り当てのない bot と bot 以外は既定の声', async () => {
  const t = await setup({
    settings: { botVoices: 'bot1 = ずんだもん\nbot2 = 東北メタン' },
    cliAgents: [
      row('p1', 'bot1', 'いちです'),
      row('p2', 'bot2', 'にです'),
      row('p3', 'bot3', 'さんです'),
      row('p4', 'my-repo', 'ふつうです')
    ]
  })
  try {
    await t.fire('p1')
    await t.fire('p2')
    await t.fire('p3')
    await t.fire('p4')
    assert.deepEqual(t.synth(), [3, 2, 3, 3])
    assert.deepEqual(t.texts(), ['いちです。', 'にです。', 'さんです。', 'ふつうです。'])
    // もう一度読むときも同じ声
    await t.commands['zundamon.repeat']()
    await t.api._queue.idle()
    assert.equal(t.synth().at(-1), 3)
  } finally {
    await t.done()
  }
})

test('bot ごとの OFF、書いていない bot・bot 以外を読まない設定', async () => {
  const t = await setup({
    settings: { botVoices: 'bot1 = ずんだもん, off\nbot2 = 四国めたん', otherBots: 'off', nonBotAgents: 'off' },
    cliAgents: [row('p1', 'bot1', 'いち'), row('p2', 'bot2', 'に'), row('p3', 'bot3', 'さん'), row('p4', 'repo', 'よん')]
  })
  try {
    for (const p of ['p1', 'p2', 'p3', 'p4']) await t.fire(p)
    assert.deepEqual(t.texts(), ['に。'])
    assert.deepEqual(t.synth(), [2])
  } finally {
    await t.done()
  }
})

test('本文がないとき、めたんの声なら「終わりました」と言う。確認待ちも bot の声', async () => {
  const t = await setup({
    settings: { botVoices: 'bot2 = 四国めたん' },
    cliAgents: [row('p2', 'bot2', null)]
  })
  try {
    await t.fire('p2', 'waiting')
    await t.fire('p2', 'done')
    assert.deepEqual(t.texts(), ['bot2が確認を待っています。', 'bot2の作業が終わりました。'])
    assert.deepEqual(t.synth(), [2, 2])
  } finally {
    await t.done()
  }
})

test('bot 一覧が取れないときは、設定に書いた名前のワークスペースを bot とみなす', async () => {
  const t = await setup({
    settings: { botVoices: 'bot2 = 四国めたん' },
    bots: new Error('old orca'),
    cliAgents: [row('p2', 'bot2', 'に'), row('p9', 'other', 'ほか')]
  })
  try {
    await t.fire('p2')
    await t.fire('p9')
    assert.deepEqual(t.synth(), [2, 3])
  } finally {
    await t.done()
  }
})

test('割り当て一覧のコマンドと、声の試し読み', async () => {
  const t = await setup({ settings: { botVoices: 'bot1 = ずんだもん\nbot2 = 東北メタン\nbotX = ずんだもん\nbot3 = ないキャラ' } })
  try {
    const out = await t.commands['zundamon.bots']()
    assert.match(out, /bot1: ON \/ ずんだもん（ノーマル）ID 3/)
    assert.match(out, /bot2: ON \/ 四国めたん（ノーマル）ID 2（「東北メタン」から推測）/)
    assert.match(out, /bot3: ON \/ 「ないキャラ」という声が VOICEVOX に見つかりません → 既定の声/)
    assert.match(out, /botX: .*（Orcaにこの名前のbotがありません）/)
    const r = await t.commands['zundamon.botTest']()
    assert.match(r, /bot1、bot2、bot3/)
    await t.api._queue.idle()
    assert.deepEqual(t.synth(), [3, 2, 3])
    assert.equal(t.texts()[1], 'bot2の声です。よろしくお願いします。')
  } finally {
    await t.done()
  }
})
