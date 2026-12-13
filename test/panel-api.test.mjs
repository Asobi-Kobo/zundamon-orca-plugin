import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatVoiceSpec, parseBotVoices, removeBotLine, setBotLine, unwritableBotName } from '../worker/lib/bot-voices.mjs'
import { createPanelApi } from '../worker/lib/panel-api.mjs'
import { VOICEVOX_CHARACTERS } from '../worker/lib/voicevox-characters.mjs'
import { DEFAULT_SETTINGS } from '../worker/main.mjs'

test('setBotLine: 行の追加・書き換え・コメントと重複の扱い', () => {
  assert.equal(setBotLine('', 'bot1', { voice: 'ずんだもん', enabled: true }), 'bot1 = ずんだもん')
  assert.equal(setBotLine('bot1 = ずんだもん\n\n', 'bot2', { voice: null, enabled: false }), 'bot1 = ずんだもん\nbot2 = off')
  assert.equal(setBotLine('# メモ\nＢＯＴ１ = 3 # 古い\nbot2 = 2', 'bot1', { voice: '四国めたん（ツンツン）', enabled: false }), '# メモ\nbot1 = 四国めたん（ツンツン）, off # 古い\nbot2 = 2')
  assert.equal(setBotLine('bot1 = 3\nbot2 = 2\nbot1 = 4', 'bot1', { voice: null, enabled: true }), 'bot2 = 2\nbot1 = on')
  assert.throws(() => setBotLine('', 'a=b', { voice: null, enabled: true }))
  const parsed = parseBotVoices(setBotLine('', 'bot1', { voice: '四国めたん（ツンツン）', enabled: false })).rules[0]
  assert.equal(parsed.enabled, false)
  assert.equal(parsed.voice.style, 'ツンツン')
  assert.equal(parseBotVoices('bot1 = on').errors.length, 0)
})

test('removeBotLine / formatVoiceSpec / unwritableBotName', () => {
  assert.equal(removeBotLine('bot1 = 3\n# x\nbot2 = 2', 'BOT1'), '# x\nbot2 = 2')
  assert.equal(formatVoiceSpec('ずんだもん', 'あまあま'), 'ずんだもん（あまあま）')
  assert.equal(formatVoiceSpec('ずんだもん', ''), 'ずんだもん')
  assert.equal(formatVoiceSpec('', 'x'), null)
  assert.equal(unwritableBotName('bot1'), null)
  assert.ok(unwritableBotName('a#b'))
})

test('キャラクター一覧はウェブで調べた44人', () => {
  assert.equal(VOICEVOX_CHARACTERS.length, 44)
  assert.ok(VOICEVOX_CHARACTERS.includes('ずんだもん'))
  assert.ok(VOICEVOX_CHARACTERS.includes('四国めたん'))
  assert.equal(new Set(VOICEVOX_CHARACTERS).size, 44)
})

function api({ botVoices = '', bots = ['bot1'], speakers = null } = {}) {
  let settings = { ...DEFAULT_SETTINGS, botVoices }
  const writes = []
  const p = createPanelApi({
    getSettings: () => settings,
    setSetting: async (k, v) => {
      writes.push([k, v])
      settings = { ...settings, [k]: v }
    },
    botNames: async () => bots,
    speakerList: async () => speakers,
    voicevoxVersion: async () => {
      if (!speakers) throw new Error('VOICEVOXにつながりません')
      return '0.99'
    },
    testBot: async (name) => `${name}テスト`,
    resetCaches: () => {}
  })
  return { p, writes, get settings() { return settings } }
}

test('パネルの状態: VOICEVOXなしでも控えの一覧と推測を出す', async () => {
  const { p } = api({ botVoices: 'bot1 = 東北メタン（ツンツン）\nbot9 = 8, off' })
  const s = await p.state()
  assert.equal(s.live, false)
  assert.equal(s.characters.length, 44)
  assert.equal(s.bots[0].character, '四国めたん')
  assert.equal(s.bots[0].style, 'ツンツン')
  assert.match(s.bots[0].note, /四国めたん/)
  assert.equal(s.bots[1].name, 'bot9')
  assert.equal(s.bots[1].inOrca, false)
  assert.equal(s.bots[1].enabled, false)
})

test('パネルの操作: ON/OFFだけ変えると声はそのまま', async () => {
  const ctx = api({ botVoices: 'bot1 = 8' })
  await ctx.p.setBot({ name: 'bot1', enabled: false })
  assert.equal(ctx.settings.botVoices, 'bot1 = 8, off')
  await ctx.p.setBot({ name: 'bot1', character: 'ずんだもん', style: null })
  assert.equal(ctx.settings.botVoices, 'bot1 = ずんだもん, off')
  await ctx.p.setOption({ key: 'otherBots', value: 'off' })
  assert.equal(ctx.settings.otherBots, 'off')
  await assert.rejects(ctx.p.setOption({ key: 'voicevoxUrl', value: 'x' }))
  const r = await ctx.p.setBot({ name: 'a=b', enabled: true })
  assert.match(r.message, /設定に書けません/)
})
