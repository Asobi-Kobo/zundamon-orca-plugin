// パネルとワーカーをいっしょに動かすテスト。Orca の `orca plugin test` で動く（Node 単体では動きません）。
import { assert, mockHost, mount, mountWorker, test } from 'orca/testing'
import * as panel from './panel'
import * as worker from '../worker/main.mjs'
import { fakePlayer, startFakeVoicevox } from '../test/helpers.mjs'
import manifest from '../orca-plugin.json' with { type: 'json' }

const caps = manifest.capabilities.map((c: { kind: string }) => c.kind)

function fakeCli(bots: string[] | null) {
  return {
    path: 'orca',
    reset() {},
    async listAgents() {
      return []
    },
    async listBots() {
      if (!bots) throw new Error('orca が見つかりません')
      return bots.map((name, i) => ({ id: `b${i}`, name, agent: 'claude', paused: false }))
    },
    async readAgent() {
      return null
    }
  }
}

async function start({ bots, settings, voicevox }: { bots: string[] | null; settings: Record<string, unknown>; voicevox: boolean }) {
  const vv = voicevox ? await startFakeVoicevox() : null
  const player = fakePlayer()
  const host = mockHost({
    capabilities: caps,
    settings: { voicevoxUrl: vv ? vv.url : 'http://127.0.0.1:9', ...settings }
  })
  const w = await mountWorker(
    { default: (orca: unknown) => worker.default(orca, { cli: fakeCli(bots), player, startMcp: false }) },
    { host }
  )
  const view = await mount(panel, { host })
  await view.settled()
  return { host, w, view, vv, player }
}

async function stop(ctx: Awaited<ReturnType<typeof start>>) {
  await ctx.view.unmount()
  await ctx.w.deactivate()
  await ctx.vv?.close()
}

test('登録されているbotを表で出し、声とOn/Offを選ぶと設定に書き込まれる', async () => {
  const ctx = await start({ bots: ['ねこbot', '受付bot'], settings: { botVoices: 'ねこbot = ずんだもん # メモ' }, voicevox: true })
  const { view, host } = ctx
  assert.deepEqual(view.errors, [])
  assert.ok(view.find({ type: 'Grid' }))
  assert.ok(view.find({ type: 'Text', text: 'bot名' }))
  assert.ok(view.find({ type: 'Text', text: 'ねこbot' }))
  assert.ok(view.find({ type: 'Text', text: '受付bot' }))

  const voice = view.find({ type: 'Select', label: '受付botの音声' })!
  await view.select(voice, '四国めたん::ノーマル')
  assert.equal(host.data().settings.botVoices, 'ねこbot = ずんだもん # メモ\n受付bot = 四国めたん')
  await view.select({ type: 'Select', label: '受付botの音声' }, '四国めたん::ツンツン')
  assert.equal(host.data().settings.botVoices, 'ねこbot = ずんだもん # メモ\n受付bot = 四国めたん（ツンツン）')

  const switches = view.findAll({ type: 'Switch', label: 'On' })
  assert.equal(switches.length, 2)
  await view.toggle(switches[1])
  assert.equal(host.data().settings.botVoices, 'ねこbot = ずんだもん # メモ\n受付bot = 四国めたん（ツンツン）, off')
  assert.ok(view.find({ type: 'Switch', label: 'Off' }))

  await view.press({ type: 'IconButton', label: 'ねこbotの声を試す' })
  assert.ok(view.find({ type: 'Text', text: /ねこbotの声（ずんだもん/ }))
  assert.ok(ctx.vv!.calls.some((c) => c.path === '/synthesis' && c.query.speaker === '3'))

  assert.deepEqual(view.refusals, [])
  assert.deepEqual(ctx.w.refusals, [])
  assert.deepEqual(view.warnings, [])
  await stop(ctx)
})

test('既定の声に戻す・ほかの設定を変える', async () => {
  const ctx = await start({ bots: ['bot1'], settings: { botVoices: 'bot1 = 四国めたん' }, voicevox: true })
  const { view, host } = ctx
  await view.select({ type: 'Select', label: 'bot1の音声' }, '__default__')
  assert.equal(host.data().settings.botVoices, 'bot1 = on')
  await view.select({ type: 'Select', label: 'bot以外のエージェント' }, 'off')
  assert.equal(host.data().settings.nonBotAgents, 'off')
  await view.select({ type: 'Select', label: '既定の声' }, '2')
  assert.equal(host.data().settings.speakerId, 2)
  await view.toggle({ type: 'Switch', label: '読み上げ全体' })
  assert.equal(host.data().settings.enabled, false)
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  await stop(ctx)
})

test('VOICEVOXが起動していないときはウェブで調べた一覧を出す', async () => {
  const ctx = await start({ bots: ['bot1'], settings: {}, voicevox: false })
  const { view, host } = ctx
  assert.ok(view.find({ type: 'Callout', label: 'VOICEVOXにつながりません' }) ?? view.find({ text: /VOICEVOX公式サイトに載っている/ }))
  await view.select({ type: 'Select', label: 'bot1の音声' }, '春日部つむぎ')
  assert.equal(host.data().settings.botVoices, 'bot1 = 春日部つむぎ')
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  await stop(ctx)
})

test('Orcaにないbotは表の外に出して消せる', async () => {
  const ctx = await start({ bots: ['bot1'], settings: { botVoices: 'bot1 = ずんだもん\n旧bot = 四国めたん' }, voicevox: true })
  const { view, host } = ctx
  assert.equal(view.find({ type: 'Select', label: '旧botの音声' }), null)
  await view.press({ type: 'Button', text: '設定から消す' })
  assert.equal(host.data().settings.botVoices, 'bot1 = ずんだもん')
  assert.equal(view.find({ type: 'Text', text: '旧bot' }), null)
  await stop(ctx)
})

test('bot一覧が取れないときは設定のbotだけ出す', async () => {
  const ctx = await start({ bots: null, settings: { botVoices: 'bot1 = ずんだもん' }, voicevox: true })
  const { view } = ctx
  assert.ok(view.find({ type: 'Select', label: 'bot1の音声' }))
  assert.equal(view.find({ type: 'Button', text: '設定から消す' }), null)
  assert.deepEqual(view.errors, [])
  await stop(ctx)
})
