// パネル「botの声」とワーカーのやりとり。
// 設定「botごとの声」（botVoices）の文章が正本で、パネルの操作はその行を書き換える。

import {
  describeVoice,
  findBotRule,
  findCharacter,
  formatVoiceSpec,
  normalizeName,
  parseBotVoices,
  removeBotLine,
  resolveVoice,
  setBotLine,
  unwritableBotName
} from './bot-voices.mjs'
import { VOICEVOX_CHARACTERS } from './voicevox-characters.mjs'

const SETTINGS_MAX = 4000

/**
 * @param {object} ctx
 * @param {() => object} ctx.getSettings
 * @param {(key: string, value: unknown) => Promise<void>} ctx.setSetting
 * @param {() => Promise<string[]|null>} ctx.botNames
 * @param {(fresh?: boolean) => Promise<object[]|null>} ctx.speakerList
 * @param {() => Promise<string>} ctx.voicevoxVersion
 * @param {(name: string) => Promise<string>} ctx.testBot
 * @param {() => void} ctx.resetCaches
 */
export function createPanelApi(ctx) {
  /** パネルに見せる状態 */
  async function state() {
    const settings = ctx.getSettings()
    let version = null
    let voicevoxError = null
    try {
      version = await ctx.voicevoxVersion()
    } catch (err) {
      voicevoxError = String(err?.message ?? err)
    }
    const speakers = version ? await ctx.speakerList() : null
    const live = Array.isArray(speakers) && speakers.length > 0
    const characters = live
      ? speakers
          .filter((s) => s && Array.isArray(s.styles) && s.styles.length)
          .map((s) => ({ name: s.name, styles: s.styles.map((st) => ({ name: st.name, id: st.id })) }))
      : VOICEVOX_CHARACTERS.map((name) => ({ name, styles: [] }))

    const { rules, errors } = parseBotVoices(settings.botVoices)
    const names = await ctx.botNames()
    const all = [...(names ?? [])]
    for (const r of rules) if (!all.some((n) => normalizeName(n) === r.key)) all.push(r.name)

    const defaultVoice = resolveVoice({ kind: 'id', id: settings.speakerId }, live ? speakers : null)
    const bots = all.map((name) => {
      const rule = findBotRule(rules, name)
      const inOrca = names ? names.some((n) => normalizeName(n) === normalizeName(name)) : null
      let character = null
      let style = null
      let note = null
      if (rule?.voice) {
        if (live) {
          const r = resolveVoice(rule.voice, speakers)
          if (r.ok) {
            character = r.character
            style = r.style
            if (r.guessed) note = `設定の「${rule.voice.raw}」を${r.character}として読んでいます`
            if (!r.character) note = `ID ${r.id}`
          } else {
            note = `${r.reason}。既定の声で読みます`
          }
        } else if (rule.voice.kind === 'name') {
          // VOICEVOX が起動していないときは、控えの一覧から名前だけ探す
          const found = findCharacter(
            characters.map((c) => ({ name: c.name, styles: [{ name: '', id: 0 }] })),
            rule.voice.name
          )
          character = found ? found.speaker.name : rule.voice.name
          style = rule.voice.style
          if (found?.guessed) note = `設定の「${rule.voice.raw}」を${found.speaker.name}として読みます`
          if (!found) note = `「${rule.voice.name}」は一覧にない名前です`
        } else {
          note = `ID ${rule.voice.id}（VOICEVOXを起動すると名前で出ます）`
        }
      }
      const enabled = rule ? rule.enabled : settings.otherBots !== 'off'
      return {
        name,
        inOrca,
        assigned: Boolean(rule),
        enabled,
        character,
        style,
        note,
        writable: !unwritableBotName(name)
      }
    })

    return {
      enabled: settings.enabled,
      otherBots: settings.otherBots,
      nonBotAgents: settings.nonBotAgents,
      speakerId: settings.speakerId,
      defaultVoiceLabel: defaultVoice.ok ? describeVoice(defaultVoice) : `ID ${settings.speakerId}`,
      voicevox: { ok: Boolean(version), version, error: voicevoxError },
      live,
      characters,
      botsKnown: Boolean(names),
      bots,
      errors
    }
  }

  async function reply(message = null) {
    return { state: await state(), message }
  }

  async function writeBotVoices(text) {
    if (text.length > SETTINGS_MAX) throw Object.assign(new Error('設定が長すぎて保存できません'), { code: 'invalid_params' })
    await ctx.setSetting('botVoices', text)
  }

  /** bot の声・ON/OFF を変える。character が null なら既定の声 */
  async function setBot(input = {}) {
    const name = String(input.name ?? '').trim()
    const bad = unwritableBotName(name)
    if (bad) return reply(bad)
    const settings = ctx.getSettings()
    const { rules } = parseBotVoices(settings.botVoices)
    const rule = findBotRule(rules, name)
    let voice = rule?.voice?.raw ?? null
    if ('character' in input) voice = formatVoiceSpec(input.character, input.style)
    const enabled = typeof input.enabled === 'boolean' ? input.enabled : rule ? rule.enabled : settings.otherBots !== 'off'
    await writeBotVoices(setBotLine(settings.botVoices, name, { voice, enabled }))
    return reply()
  }

  async function removeBot(input = {}) {
    const name = String(input.name ?? '').trim()
    const settings = ctx.getSettings()
    await writeBotVoices(removeBotLine(settings.botVoices, name))
    return reply(`${name}の行を設定から消しました`)
  }

  async function setOption(input = {}) {
    const { key, value } = input
    if (key === 'enabled' && typeof value === 'boolean') await ctx.setSetting('enabled', value)
    else if ((key === 'otherBots' || key === 'nonBotAgents') && (value === 'speak' || value === 'off')) await ctx.setSetting(key, value)
    else if (key === 'speakerId' && Number.isInteger(Number(value)) && Number(value) >= 0) await ctx.setSetting('speakerId', Number(value))
    else throw Object.assign(new Error(`変えられない設定です: ${key}`), { code: 'invalid_params' })
    return reply()
  }

  async function testBot(input = {}) {
    const name = String(input.name ?? '').trim()
    return reply(await ctx.testBot(name))
  }

  async function refresh() {
    ctx.resetCaches()
    return reply()
  }

  return { state, reply, setBot, removeBot, setOption, testBot, refresh }
}

/** ワーカーに登録するリクエスト名 */
export const PANEL_REQUESTS = Object.freeze({
  state: 'zundamon.state',
  setBot: 'zundamon.setBot',
  removeBot: 'zundamon.removeBot',
  setOption: 'zundamon.setOption',
  testBot: 'zundamon.testBot',
  refresh: 'zundamon.refresh'
})
export const PANEL_CHANGED_EVENT = 'zundamon.changed'
