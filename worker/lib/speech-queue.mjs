// 読み上げの順番待ち。1つずつ合成して再生する。

import { concatWavs } from './player.mjs'
import { splitForSynthesis } from './text-clean.mjs'

const MAX_QUEUE = 5

export function createSpeechQueue({ getVoice, player, log = () => {}, onError = () => {} }) {
  const queue = []
  let running = false
  let currentAbort = null
  let lastText = null
  let lastSpeaker
  // 止めるたびに増やす。古い世代の読み上げは途中でやめる
  let generation = 0

  async function speakNow(text, gen, speaker) {
    const ctl = new AbortController()
    currentAbort = ctl
    const cancelled = () => ctl.signal.aborted || gen !== generation
    try {
      const voice = await getVoice() // { voicevox, speaker, volume, speed }
      const wavs = []
      for (const chunk of splitForSynthesis(text)) {
        if (cancelled()) return
        wavs.push(
          await voice.voicevox.synthesize(
            chunk,
            { speaker: speaker ?? voice.speaker, volume: voice.volume, speed: voice.speed },
            ctl.signal
          )
        )
      }
      if (!wavs.length || cancelled()) return
      lastText = text
      lastSpeaker = speaker
      await player.play(concatWavs(wavs), ctl.signal)
    } finally {
      if (currentAbort === ctl) currentAbort = null
    }
  }

  async function drain() {
    if (running) return
    running = true
    try {
      while (queue.length) {
        const { text, gen, speaker } = queue.shift()
        if (gen !== generation) continue
        try {
          await speakNow(text, gen, speaker)
        } catch (err) {
          if (err?.code === 'aborted') continue
          log(`読み上げに失敗: ${err?.message ?? err}`)
          onError(err)
        }
      }
    } finally {
      running = false
    }
  }

  return {
    /** 読み上げを予約する。interrupt なら今の再生と順番待ちを捨てる。speaker で声を変えられる。 */
    enqueue(text, { interrupt = false, speaker } = {}) {
      const t = typeof text === 'string' ? text.trim() : ''
      if (!t) return false
      if (interrupt) {
        generation++
        queue.length = 0
        currentAbort?.abort()
        player.stop()
      }
      if (queue.length >= MAX_QUEUE) queue.shift()
      queue.push({ text: t, gen: generation, speaker: Number.isInteger(speaker) ? speaker : undefined })
      void drain()
      return true
    },
    stop() {
      generation++
      queue.length = 0
      currentAbort?.abort()
      player.stop()
    },
    get lastText() {
      return lastText
    },
    /** 最後に読んだ声（もう一度読むときに使う） */
    get lastSpeaker() {
      return lastSpeaker
    },
    get pending() {
      return queue.length + (running ? 1 : 0)
    },
    /** テスト用: 順番待ちが空になるまで待つ */
    async idle() {
      while (running || queue.length) await new Promise((r) => setTimeout(r, 5))
    }
  }
}
