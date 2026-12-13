// ずんだもん読み上げ: Orcaのエージェントが返答を終えたら、その返答をVOICEVOXで読み上げる。
// trusted-worker として Orca とは別の Node プロセスで動く。

import { cleanForSpeech } from './lib/text-clean.mjs'
import { createVoicevox, findStyleName, formatSpeakers } from './lib/voicevox.mjs'
import { createPlayer } from './lib/player.mjs'
import { createSpeechQueue } from './lib/speech-queue.mjs'
import {
  createOrcaCli,
  replyFromClaudeTranscript,
  replyFromOrcaCli,
  replyFromTerminal
} from './lib/reply-source.mjs'
import { MCP_PORT, startMcpServer } from './lib/mcp-server.mjs'
import { createPanelApi, PANEL_CHANGED_EVENT, PANEL_REQUESTS } from './lib/panel-api.mjs'
import {
  describeVoice,
  findBotRule,
  isZundamonVoice,
  normalizeName,
  parseBotVoices,
  resolveVoice
} from './lib/bot-voices.mjs'

export const DEFAULT_SETTINGS = {
  enabled: true,
  speakerId: 3,
  volume: 1,
  speed: 1.1,
  maxChars: 150,
  textSource: 'auto',
  agentFilter: '',
  announceWaiting: true,
  interrupt: true,
  voicevoxUrl: 'http://127.0.0.1:50021',
  orcaCliPath: '',
  botVoices: '',
  otherBots: 'speak',
  nonBotAgents: 'speak'
}

const AGENT_NAMES = {
  claude: 'クロード',
  codex: 'コーデックス',
  gemini: 'ジェミニ',
  copilot: 'コパイロット',
  cursor: 'カーソル',
  opencode: 'オープンコード',
  antigravity: 'アンチグラビティ',
  kiro: 'キロ'
}

/** 今より古い状態変化（Orca起動時の復元など）は読まない */
const STALE_MS = 90_000
const SKIP_OUTCOMES = new Set(['cancellation', 'interruption', 'superseded'])

export function normalizeSettings(raw = {}) {
  const s = { ...DEFAULT_SETTINGS }
  for (const key of Object.keys(DEFAULT_SETTINGS)) {
    const v = raw[key]
    if (v === undefined || v === null) continue
    if (typeof DEFAULT_SETTINGS[key] === typeof v) s[key] = v
  }
  return s
}

export function parseAgentFilter(text) {
  return String(text ?? '')
    .split(/[,、\s]+/)
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean)
}

/** 声によって言い回しを変える（ずんだもんは「〜のだ」、ほかは「〜ました」） */
export function phrase(kind, label, zunda = true) {
  switch (kind) {
    case 'done':
      return zunda ? `${label}の作業が終わったのだ。` : `${label}の作業が終わりました。`
    case 'waiting':
      return zunda ? `${label}が確認を待ってるのだ。` : `${label}が確認を待っています。`
    case 'failed':
      return zunda ? `${label}がエラーで止まったのだ。` : `${label}がエラーで止まりました。`
    case 'test':
      return zunda ? `${label}の声なのだ。よろしくなのだ。` : `${label}の声です。よろしくお願いします。`
    default:
      return ''
  }
}

export function agentLabel(agent, title) {
  if (agent && AGENT_NAMES[agent]) return AGENT_NAMES[agent]
  if (agent) return agent
  return 'エージェント'
}

/** 状態変化のイベントから、読み上げるべきかを決める（副作用なし）。 */
export function decide(payload, prevState, now = Date.now()) {
  const state = payload?.mainAgent?.state ?? payload?.state
  if (!state) return { action: 'none', state }
  if (state === prevState) return { action: 'none', state }
  const startedAt = payload?.mainAgent?.stateStartedAt ?? payload?.receivedAt ?? now
  if (now - startedAt > STALE_MS) return { action: 'none', state, reason: 'stale' }
  if (state === 'done') {
    const outcome = payload?.mainAgent?.outcome
    if (outcome && SKIP_OUTCOMES.has(outcome)) return { action: 'none', state, reason: outcome }
    return { action: 'reply', state, failed: outcome === 'failure' }
  }
  if (state === 'blocked' || state === 'waiting') {
    if (prevState === 'blocked' || prevState === 'waiting') return { action: 'none', state }
    return { action: 'waiting', state }
  }
  return { action: 'none', state }
}

/** @param {import('orca/worker').OrcaWorkerApi} orca */
let current = null

/** Orca が worker を止める前に呼ぶ。タイマー・MCPサーバー・再生を止める。 */
export async function deactivate() {
  const instance = current
  current = null
  instance?.dispose()
}

export default async function activate(orca, deps = {}) {
  current?.dispose()
  current = null
  const log = (m) => orca.log(`[zundamon] ${m}`)

  let settings = normalizeSettings(await orca.settings.get().catch(() => ({})))
  orca.settings.onDidChange?.(async () => {
    settings = normalizeSettings(await orca.settings.get().catch(() => ({})))
    cli.reset()
    void refreshStatusBar()
    try {
      orca.panels?.post?.(PANEL_CHANGED_EVENT, {})
    } catch {}
  })

  const cli = deps.cli ?? createOrcaCli({ getSettingPath: () => settings.orcaCliPath, log })
  const player = deps.player ?? createPlayer({ log })
  const voicevoxFor = () => (deps.createVoicevox ?? createVoicevox)({ baseUrl: settings.voicevoxUrl })

  let lastErrorNoticeAt = 0
  const queue = createSpeechQueue({
    log,
    player,
    getVoice: async () => ({
      voicevox: voicevoxFor(),
      speaker: settings.speakerId,
      volume: settings.volume,
      speed: settings.speed
    }),
    onError: async (err) => {
      void refreshStatusBar()
      if (Date.now() - lastErrorNoticeAt < 10 * 60_000) return
      lastErrorNoticeAt = Date.now()
      try {
        await orca.host.call('notifications.show', { title: 'ずんだもん読み上げ', body: String(err?.message ?? err) })
      } catch {}
    }
  })

  const say = (text, { interrupt = settings.interrupt, speaker } = {}) => {
    if (!settings.enabled) return false
    return queue.enqueue(text, { interrupt, speaker })
  }

  const now = () => deps.now?.() ?? Date.now()

  // ---- bot の見分けと声 ----

  // bot の会話は、その bot と同じ名前のフォルダーワークスペースで動く（Orca の仕様）。
  // orca agent list の workspace 名を、orca bot list の bot 名と照らし合わせる。
  let botCache = { at: -Infinity, names: null }
  async function botNames() {
    if (now() - botCache.at < 60_000) return botCache.names
    let names = null
    try {
      names = (await cli.listBots()).map((b) => b.name)
    } catch (err) {
      log(`bot一覧を取れません: ${err?.message ?? err}`)
    }
    botCache = { at: now(), names }
    return names
  }

  async function identifyBot(workspaceName) {
    if (!workspaceName) return null
    const key = normalizeName(workspaceName)
    const names = await botNames()
    if (names) return names.find((n) => normalizeName(n) === key) ?? null
    // bot一覧が取れないときは、設定に書いた名前と同じワークスペースを bot とみなす
    return findBotRule(parseBotVoices(settings.botVoices).rules, workspaceName)?.name ?? null
  }

  let speakersCache = { url: null, at: -Infinity, list: null }
  async function speakerList() {
    const url = settings.voicevoxUrl
    if (speakersCache.url === url && speakersCache.list && now() - speakersCache.at < 5 * 60_000) return speakersCache.list
    try {
      const list = await voicevoxFor().speakers()
      speakersCache = { url, at: now(), list }
      return list
    } catch {
      return null
    }
  }

  /** bot（または bot 以外のエージェント）を読むか、どの声で読むか */
  async function voicePlan(bot, { ignoreOff = false } = {}) {
    const { rules } = parseBotVoices(settings.botVoices)
    const rule = bot ? findBotRule(rules, bot) : null
    if (ignoreOff) {
      // 声だけ決める（パネルの「試す」用）
    } else if (bot && rule && !rule.enabled) return { off: true, why: `${bot}はOFF` }
    else if (bot && !rule && settings.otherBots === 'off') return { off: true, why: `${bot}は割り当てなし（読まない設定）` }
    else if (!bot && settings.nonBotAgents === 'off') return { off: true, why: 'bot以外は読まない設定' }
    const speakers = await speakerList()
    let resolved = null
    if (rule?.voice) {
      resolved = resolveVoice(rule.voice, speakers)
      if (!resolved.ok) {
        log(`${bot}の声「${rule.voice.raw}」: ${resolved.reason}。既定の声で読みます`)
        resolved = null
      }
    }
    resolved ??= resolveVoice({ kind: 'id', id: settings.speakerId }, speakers)
    return { off: false, speaker: resolved.ok ? resolved.id : settings.speakerId, zunda: isZundamonVoice(resolved), resolved }
  }

  // ---- 返答本文の取得 ----

  async function agentKindFromHost(payload) {
    try {
      const params = payload.workspaceId && (orca.api?.minor ?? 0) >= 10 ? { workspaceId: payload.workspaceId } : {}
      const { agents } = await orca.host.call('agents.list', params)
      const hit = agents.find((a) => payload.terminalId && a.terminalId === payload.terminalId)
      return hit?.agent ?? null
    } catch {
      return null
    }
  }

  async function fetchReply(payload, ctx = {}) {
    const src = settings.textSource
    const result = { text: null, agent: ctx.row?.agent ?? null, via: null }
    const tryCli = async () => {
      // 状態が done になってから記録されるまで少し遅れることがあるので一度だけ待って再試行
      for (let i = 0; i < 2 && !result.text; i++) {
        if (i) await new Promise((r) => setTimeout(r, deps.retryDelayMs ?? 1500))
        const r = await replyFromOrcaCli(cli, payload, i === 0 && ctx.agents ? { agents: ctx.agents } : {})
        if (r) {
          result.agent ??= r.agent
          if (r.text) Object.assign(result, { text: r.text, via: 'orca-cli' })
        }
      }
    }
    const tryTranscript = async () => {
      const t = await replyFromClaudeTranscript(payload.sessionId, deps.home ? { home: deps.home } : undefined)
      if (t) Object.assign(result, { text: t, via: 'transcript' })
    }
    const tryTerminal = async () => {
      const t = await replyFromTerminal(orca.host, payload.terminalId)
      if (t) Object.assign(result, { text: t, via: 'terminal' })
    }
    const steps =
      src === 'orca-cli' ? [tryCli]
      : src === 'transcript' ? [tryTranscript]
      : src === 'terminal' ? [tryTerminal]
      : src === 'auto' ? [tryCli, tryTranscript, tryTerminal]
      : []
    for (const step of steps) {
      if (result.text) break
      try {
        await step()
      } catch (err) {
        log(`返答の取得に失敗（${step.name}）: ${err?.message ?? err}`)
      }
    }
    result.agent ??= await agentKindFromHost(payload)
    return result
  }

  // ---- 状態変化 ----

  const lastState = new Map()
  const lastSpoken = new Map()

  /** イベントのペインが Orca の記録でどの行か（bot の見分けと本文取りに使う） */
  async function lookupRow(payload) {
    try {
      const agents = await cli.listAgents()
      return { agents, row: agents.find((a) => a?.paneKey === payload.paneKey) ?? null }
    } catch {
      return { agents: null, row: null }
    }
  }

  async function onStatus(payload) {
    const key = payload?.paneKey ?? payload?.terminalId
    if (!key) return
    const d = decide(payload, lastState.get(key), now())
    lastState.set(key, d.state)
    if (d.action === 'none' || !settings.enabled) return
    if (settings.textSource === 'mcp-only' && d.action === 'reply') return

    const filter = parseAgentFilter(settings.agentFilter)
    const ctx = await lookupRow(payload)
    const bot = await identifyBot(ctx.row?.workspace)
    const plan = await voicePlan(bot)
    if (plan.off) {
      log(`読み上げない: ${plan.why}`)
      return
    }

    if (d.action === 'waiting') {
      if (!settings.announceWaiting) return
      const agent = filter.length ? ctx.row?.agent ?? (await agentKindFromHost(payload)) : null
      if (filter.length && agent && !filter.includes(String(agent).toLowerCase())) return
      say(phrase('waiting', bot ?? agentLabel(agent, payload.title), plan.zunda), { speaker: plan.speaker })
      return
    }

    const reply = await fetchReply(payload, ctx)
    if (filter.length && reply.agent && !filter.includes(String(reply.agent).toLowerCase())) return
    const label = bot ?? agentLabel(reply.agent, payload.title)
    let text = reply.text ? cleanForSpeech(reply.text, settings.maxChars, { zunda: plan.zunda }) : ''
    if (!text) text = phrase('done', label, plan.zunda)
    if (d.failed) text = phrase('failed', label, plan.zunda) + (reply.text ? text : '')
    const prev = lastSpoken.get(key)
    if (prev && prev.text === text && now() - prev.at < 5 * 60_000) return
    lastSpoken.set(key, { text, at: now() })
    log(`読み上げ（${reply.via ?? '本文なし'}、${bot ? `bot ${bot}` : reply.agent ?? '種類不明'}、声 ${plan.speaker}）: ${text.slice(0, 40)}…`)
    say(text, { speaker: plan.speaker })
  }

  orca.events.on('agent.status.changed', (payload) => {
    // イベントの処理を待たせないよう、読み上げは裏で進める
    void onStatus(payload).catch((err) => log(`処理エラー: ${err?.message ?? err}`))
  })

  // ---- ステータスバー ----

  async function refreshStatusBar() {
    if (!orca.host.has?.('statusBar.update')) return
    let update
    if (!settings.enabled) {
      update = { text: 'ずんだもん OFF', tone: 'neutral', tooltip: '読み上げはOFF（押すとON）' }
    } else {
      try {
        await voicevoxFor().version()
        update = { text: 'ずんだもん ON', tone: 'success', tooltip: '読み上げ中（押すとOFF）' }
      } catch {
        update = { text: 'ずんだもん: VOICEVOX未起動', tone: 'warning', tooltip: 'VOICEVOXを起動してください（押すとOFF）' }
      }
    }
    try {
      await orca.host.call('statusBar.update', { id: 'zundamon', ...update })
    } catch {}
  }
  void refreshStatusBar()
  const statusTimer = setInterval(() => void refreshStatusBar(), 60_000)
  statusTimer.unref?.()

  // ---- コマンド ----

  orca.commands.register('zundamon.toggle', async () => {
    const next = !settings.enabled
    await orca.settings.set('enabled', next)
    settings = { ...settings, enabled: next }
    if (!next) queue.stop()
    void refreshStatusBar()
    if (next) say('読み上げをオンにしたのだ。')
    return next ? '読み上げをONにしました' : '読み上げをOFFにしました'
  })

  orca.commands.register('zundamon.test', async () => {
    if (!settings.enabled) return '読み上げがOFFです。「ずんだもん: 読み上げのON/OFF」でONにしてください。'
    try {
      await voicevoxFor().version()
    } catch (err) {
      return String(err.message)
    }
    say('ずんだもんなのだ。読み上げのテストなのだ。', { interrupt: true })
    return 'テスト読み上げを始めました'
  })

  orca.commands.register('zundamon.repeat', async () => {
    if (!queue.lastText) return 'まだ何も読み上げていません'
    say(queue.lastText, { interrupt: true, speaker: queue.lastSpeaker })
    return 'もう一度読み上げます'
  })

  orca.commands.register('zundamon.stop', async () => {
    queue.stop()
    return '読み上げを止めました'
  })

  orca.commands.register('zundamon.speakers', async () => {
    try {
      return formatSpeakers(await voicevoxFor().speakers()) || '話者が見つかりませんでした'
    } catch (err) {
      return String(err.message)
    }
  })

  /** bot ごとの割り当ての一覧（コマンドと動作チェックで使う） */
  async function botVoiceReport() {
    const { rules, errors } = parseBotVoices(settings.botVoices)
    const names = await botNames()
    const speakers = await speakerList()
    const lines = []
    if (!names) lines.push('Orcaのbot一覧: 取れません（orcaコマンドが使えないか、Orcaが古い可能性があります）')
    const all = [...(names ?? [])]
    for (const r of rules) if (!all.some((n) => normalizeName(n) === r.key)) all.push(r.name)
    if (!all.length) lines.push('botがまだありません。')
    for (const name of all) {
      const rule = findBotRule(rules, name)
      const exists = names ? names.some((n) => normalizeName(n) === normalizeName(name)) : null
      const mark = exists === false ? '（Orcaにこの名前のbotがありません）' : ''
      let voice
      if (rule?.voice) {
        const r = resolveVoice(rule.voice, speakers)
        voice = r.ok ? describeVoice(r) + (r.guessed ? `（「${rule.voice.raw}」から推測）` : '') : `${r.reason} → 既定の声`
      } else {
        voice = `既定の声（ID ${settings.speakerId}）`
      }
      const on = rule ? rule.enabled : settings.otherBots !== 'off'
      lines.push(`- ${name}: ${on ? 'ON' : 'OFF'} / ${voice}${rule ? '' : '（割り当てなし）'}${mark}`)
    }
    lines.push(`bot以外のエージェント: ${settings.nonBotAgents === 'off' ? '読まない' : `読む（ID ${settings.speakerId}）`}`)
    for (const e of errors) lines.push(`設定の注意: ${e}`)
    const missing = (names ?? []).filter((n) => !findBotRule(rules, n))
    if (missing.length) {
      lines.push('', '設定「botごとの声」に貼り付ける例:', ...missing.map((n) => `${n} = ずんだもん`))
    }
    return { lines, rules, names }
  }

  orca.commands.register('zundamon.bots', async () => (await botVoiceReport()).lines.join('\n'))

  orca.commands.register('zundamon.botTest', async () => {
    if (!settings.enabled) return '読み上げがOFFです。「ずんだもん: 読み上げのON/OFF」でONにしてください。'
    try {
      await voicevoxFor().version()
    } catch (err) {
      return String(err.message)
    }
    const { rules, names } = await botVoiceReport()
    const targets = names ?? rules.map((r) => r.name)
    queue.stop()
    const said = []
    for (const name of targets.slice(0, 5)) {
      const plan = await voicePlan(name)
      if (plan.off) continue
      queue.enqueue(phrase('test', name, plan.zunda), { speaker: plan.speaker })
      said.push(name)
    }
    if (!said.length) return '読み上げるbotがありません（すべてOFFか、botがありません）'
    return `${said.join('、')}の声を順番に読みます${targets.length > 5 ? '（最初の5つだけ）' : ''}`
  })

  orca.commands.register('zundamon.diagnose', async () => {
    const lines = [`OS: ${process.platform} / Node ${process.version} / ホストAPI 1.${orca.api?.minor ?? '?'}`]
    try {
      const vv = voicevoxFor()
      lines.push(`VOICEVOX: OK（${vv.baseUrl}、バージョン ${await vv.version()}）`)
      const name = findStyleName(await vv.speakers(), settings.speakerId)
      lines.push(`話者ID ${settings.speakerId}: ${name ?? '見つかりません（話者IDの一覧で確認してください）'}`)
    } catch (err) {
      lines.push(`VOICEVOX: NG（${err.message}）`)
    }
    try {
      const agents = await cli.listAgents()
      lines.push(`orcaコマンド: OK（${cli.path}、エージェント ${agents.length} 件）`)
    } catch (err) {
      lines.push(`orcaコマンド: NG（${err.message}）→ 本文は会話ログか画面から取ります`)
    }
    lines.push(`MCPサーバー(speak): ${mcpServer?.listening ? `OK（http://127.0.0.1:${MCP_PORT}/mcp）` : 'NG（ポート使用中など）'}`)
    lines.push(
      `設定: ${settings.enabled ? 'ON' : 'OFF'} / 内容 ${settings.textSource} / 最大 ${settings.maxChars} 文字 / 対象 ${settings.agentFilter || 'すべて'}`
    )
    lines.push('botごとの声:', ...(await botVoiceReport()).lines.filter((l) => l && !l.startsWith('設定「') && !/ = ずんだもん$/.test(l)))
    return lines.join('\n')
  })

  // ---- MCPサーバー（エージェントが speak ツールで話しかけられるように） ----

  const mcpServer =
    deps.startMcp === false
      ? null
      : startMcpServer({
          log,
          onSpeak: async (text, bot) => {
            const name = bot ? (await identifyBot(bot)) ?? bot : null
            const plan = await voicePlan(name)
            if (plan.off) return false
            return say(cleanForSpeech(text, settings.maxChars, { zunda: plan.zunda }), { interrupt: false, speaker: plan.speaker })
          }
        })

  // ---- パネル「botの声」 ----

  const panelApi = createPanelApi({
    getSettings: () => settings,
    setSetting: async (key, value) => {
      await orca.settings.set(key, value)
      settings = normalizeSettings({ ...settings, [key]: value })
      if (key === 'enabled') void refreshStatusBar()
    },
    botNames,
    speakerList,
    voicevoxVersion: () => voicevoxFor().version(),
    resetCaches: () => {
      botCache = { at: -Infinity, names: null }
      speakersCache = { url: null, at: -Infinity, list: null }
    },
    testBot: async (name) => {
      try {
        await voicevoxFor().version()
      } catch (err) {
        return String(err.message)
      }
      const plan = await voicePlan(name || null, { ignoreOff: true })
      queue.stop()
      queue.enqueue(phrase('test', name || 'テスト', plan.zunda), { speaker: plan.speaker, interrupt: true })
      const voice = plan.resolved?.ok ? describeVoice(plan.resolved) : `ID ${plan.speaker}`
      return `${name}の声（${voice}）で読みます${settings.enabled ? '' : '。いまは読み上げ全体がOFFなので、返答は読みません'}`
    }
  })
  if (orca.panels?.handle) {
    orca.panels.handle(PANEL_REQUESTS.state, () => panelApi.reply())
    orca.panels.handle(PANEL_REQUESTS.setBot, (input) => panelApi.setBot(input))
    orca.panels.handle(PANEL_REQUESTS.removeBot, (input) => panelApi.removeBot(input))
    orca.panels.handle(PANEL_REQUESTS.setOption, (input) => panelApi.setOption(input))
    orca.panels.handle(PANEL_REQUESTS.testBot, (input) => panelApi.testBot(input))
    orca.panels.handle(PANEL_REQUESTS.refresh, () => panelApi.refresh())
  }

  current = {
    // テスト用
    _panel: panelApi,
    _queue: queue,
    _onStatus: onStatus,
    _settings: () => settings,
    dispose() {
      clearInterval(statusTimer)
      mcpServer?.close()
      queue.stop()
    }
  }
  return current
}
