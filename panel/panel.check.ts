// `orca plugin check` / `orca plugin shot --scenario` 用の架空データ（実際の bot や設定は使いません）。
import { defineCheck } from 'orca/testing'

const characters = [
  { name: 'ずんだもん', styles: [{ name: 'ノーマル', id: 3 }, { name: 'あまあま', id: 1 }] },
  { name: '四国めたん', styles: [{ name: 'ノーマル', id: 2 }, { name: 'ツンツン', id: 6 }] },
  { name: '春日部つむぎ', styles: [{ name: 'ノーマル', id: 8 }] }
]

const bot = (name: string, character: string | null, style: string | null, enabled = true) => ({
  name,
  inOrca: true,
  assigned: character !== null,
  enabled,
  character,
  style,
  note: null,
  writable: true
})

const reply = {
  state: {
    enabled: true,
    otherBots: 'speak',
    nonBotAgents: 'speak',
    speakerId: 3,
    defaultVoiceLabel: 'ずんだもん（ノーマル）',
    voicevox: { ok: true, version: null, error: null },
    live: true,
    characters,
    botsKnown: true,
    bots: [
      bot('ねこbot', 'ずんだもん', null),
      bot('受付bot', '四国めたん', 'ツンツン'),
      bot('しらべbot', '春日部つむぎ', null),
      bot('おしらせbot', 'ずんだもん', 'あまあま'),
      bot('まとめbot', null, null, false),
      bot('メモbot', null, null, false)
    ],
    errors: []
  },
  message: null
}

export default defineCheck({
  bots: { theme: 'dark', requests: { 'zundamon.state': () => reply } },
  botsLight: { theme: 'light', requests: { 'zundamon.state': () => reply } }
})
