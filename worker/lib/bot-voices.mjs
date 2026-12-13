// bot ごとの声の割り当てと ON/OFF。
// 設定「botごとの声」に 1 行 1 bot で書く:
//   bot1 = ずんだもん
//   bot2 = 四国めたん（ツンツン）
//   レビュー係 = 8
//   テスト係 = ずんだもん, off      ← 声は残したまま読み上げだけ止める
//   夜間係 = off
// 「#」から後ろはコメント。区切りは = か : （全角も可）。

const OFF_WORDS = new Set(['off', 'オフ', 'おふ', 'なし', '無し', '読まない', 'よまない', 'ミュート', 'mute', 'false'])
const ON_WORDS = new Set(['on', 'オン', 'おん', 'true'])

/** 名前を比べやすい形にする（全角半角・大文字小文字・空白・カタカナ/ひらがなの違いをなくす） */
export function normalizeName(text) {
  return String(text ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s　・･]+/g, '')
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
}

function isOff(word) {
  return OFF_WORDS.has(normalizeName(word)) || OFF_WORDS.has(String(word).trim().toLowerCase())
}
function isOn(word) {
  return ON_WORDS.has(normalizeName(word)) || ON_WORDS.has(String(word).trim().toLowerCase())
}

/** 「ずんだもん（あまあま）」「ずんだもん/あまあま」「ずんだもん あまあま」「3」を声の指定にする */
export function parseVoiceSpec(text) {
  // raw は書いてあったとおり（全角のまま）残す。ON/OFFだけ切り替えるときに書き戻すため。
  const raw = String(text ?? '').trim()
  const t = raw.normalize('NFKC')
  if (!t) return null
  if (/^\d{1,4}$/.test(t)) return { kind: 'id', id: Number(t), raw }
  let m = t.match(/^(.+?)\s*[（(]\s*(.+?)\s*[)）]$/)
  if (!m) m = t.match(/^(.+?)\s*[\/／]\s*(.+)$/)
  if (!m) m = t.match(/^(\S+)\s+(\S+)$/)
  if (m) return { kind: 'name', name: m[1].trim(), style: m[2].trim(), raw }
  return { kind: 'name', name: t, style: null, raw }
}

/**
 * 設定の文章を読み取る。
 * @returns {{ rules: {name:string, key:string, voice:object|null, enabled:boolean, line:number}[], errors: string[] }}
 */
export function parseBotVoices(text) {
  const rules = []
  const errors = []
  const lines = String(text ?? '').split(/\r?\n/)
  lines.forEach((rawLine, i) => {
    const line = rawLine.replace(/[#＃].*$/, '').trim()
    if (!line) return
    const m = line.match(/^(.+?)\s*[=＝:：]\s*(.*)$/)
    if (!m) {
      errors.push(`${i + 1}行目「${rawLine.trim()}」: 「bot名 = 声」の形で書いてください`)
      return
    }
    const name = m[1].trim()
    const parts = m[2]
      .split(/[,，、]/)
      .map((x) => x.trim())
      .filter(Boolean)
    let enabled = true
    let voice = null
    for (const part of parts) {
      if (isOff(part)) enabled = false
      else if (isOn(part)) enabled = true
      else if (!voice) voice = parseVoiceSpec(part)
      else errors.push(`${i + 1}行目: 声が2つ書かれています（「${part}」は使いません）`)
    }
    if (!voice && enabled && parts.length === 0) {
      errors.push(`${i + 1}行目「${name}」: 声が書かれていないので既定の声にします`)
    }
    const key = normalizeName(name)
    const dup = rules.findIndex((r) => r.key === key)
    if (dup >= 0) {
      errors.push(`${i + 1}行目: 「${name}」は${rules[dup].line}行目にもあるので、後の行を使います`)
      rules.splice(dup, 1)
    }
    rules.push({ name, key, voice, enabled, line: i + 1 })
  })
  return { rules, errors }
}

/** bot 名に合う行を探す */
export function findBotRule(rules, botName) {
  const key = normalizeName(botName)
  if (!key) return null
  return rules.find((r) => r.key === key) ?? null
}

function commonSuffixLength(a, b) {
  let n = 0
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++
  return n
}

/** キャラクター名を VOICEVOX の話者一覧から探す。完全一致 → 部分一致 → 語尾が一番長く一致するもの。 */
export function findCharacter(speakers, name) {
  const want = normalizeName(name)
  if (!want || !Array.isArray(speakers)) return null
  const list = speakers.filter((s) => s && Array.isArray(s.styles) && s.styles.length)
  const exact = list.find((s) => normalizeName(s.name) === want)
  if (exact) return { speaker: exact, guessed: false }
  const partial = list.filter((s) => {
    const n = normalizeName(s.name)
    return n.includes(want) || want.includes(n)
  })
  if (partial.length === 1) return { speaker: partial[0], guessed: true }
  // 例: 「東北めたん」→ 語尾「めたん」が一致する「四国めたん」
  let best = null
  let bestLen = 0
  let tie = false
  for (const s of list) {
    const len = commonSuffixLength(normalizeName(s.name), want)
    if (len > bestLen) {
      best = s
      bestLen = len
      tie = false
    } else if (len === bestLen && len > 0) {
      tie = true
    }
  }
  if (best && bestLen >= 2 && !tie) return { speaker: best, guessed: true }
  return null
}

/**
 * 声の指定を VOICEVOX のスタイルIDにする。
 * @returns {{ ok: true, id: number, character: string, style: string, guessed: boolean } | { ok: false, reason: string }}
 */
export function resolveVoice(spec, speakers) {
  if (!spec) return { ok: false, reason: '声の指定がありません' }
  if (spec.kind === 'id') {
    for (const sp of speakers ?? []) {
      for (const st of sp?.styles ?? []) {
        if (st.id === spec.id) return { ok: true, id: st.id, character: sp.name, style: st.name, guessed: false }
      }
    }
    if (!Array.isArray(speakers)) return { ok: true, id: spec.id, character: null, style: null, guessed: false }
    return { ok: false, reason: `ID ${spec.id} の声が VOICEVOX にありません` }
  }
  if (!Array.isArray(speakers)) return { ok: false, reason: 'VOICEVOXにつながらないため、声の名前を確かめられません' }
  const found = findCharacter(speakers, spec.name)
  if (!found) return { ok: false, reason: `「${spec.name}」という声が VOICEVOX に見つかりません` }
  const sp = found.speaker
  let style = null
  if (spec.style) {
    const want = normalizeName(spec.style)
    style = sp.styles.find((st) => normalizeName(st.name) === want) ?? sp.styles.find((st) => normalizeName(st.name).includes(want))
    if (!style) return { ok: false, reason: `${sp.name}に「${spec.style}」というスタイルがありません` }
  } else {
    style = sp.styles.find((st) => normalizeName(st.name) === normalizeName('ノーマル')) ?? sp.styles[0]
  }
  return { ok: true, id: style.id, character: sp.name, style: style.name, guessed: found.guessed }
}

/** 声の説明（動作チェックや一覧で使う） */
export function describeVoice(resolved) {
  if (!resolved?.ok) return `NG（${resolved?.reason ?? '不明'}）`
  if (!resolved.character) return `ID ${resolved.id}`
  return `${resolved.character}（${resolved.style}）ID ${resolved.id}`
}

/** その声がずんだもんか（語尾「のだ」を使うかどうか） */
export function isZundamonVoice(resolved) {
  if (!resolved?.ok) return true
  if (!resolved.character) return resolved.id === 3
  return normalizeName(resolved.character).includes(normalizeName('ずんだもん'))
}

// ---- パネルから設定を書き換えるための道具 ----

/** 設定に書けない bot 名（区切り記号やコメント記号を含む） */
export function unwritableBotName(name) {
  const t = String(name ?? '').trim()
  if (!t) return '名前が空です'
  if (/[=＝:：#＃,，、\r\n]/.test(t)) return `「${t}」は記号（= : # , など）を含むので、設定に書けません`
  return null
}

/** キャラクターとスタイルを設定の書き方にする（「四国めたん（ツンツン）」） */
export function formatVoiceSpec(character, style) {
  const c = String(character ?? '').trim()
  if (!c) return null
  const s = String(style ?? '').trim()
  return s ? `${c}（${s}）` : c
}

function lineKey(rawLine) {
  const line = rawLine.replace(/[#＃].*$/, '').trim()
  const m = line.match(/^(.+?)\s*[=＝:：]\s*(.*)$/)
  return m ? normalizeName(m[1].trim()) : null
}

/**
 * bot の行を書き換える（なければ足す）。ほかの行とコメントはそのまま残す。
 * @param {string} text 今の設定
 * @param {string} name bot 名
 * @param {{ voice: string|null, enabled: boolean }} entry voice は「四国めたん（ツンツン）」や「8」。null なら既定の声
 */
export function setBotLine(text, name, { voice, enabled }) {
  const bad = unwritableBotName(name)
  if (bad) throw new Error(bad)
  const key = normalizeName(name)
  const parts = []
  if (voice) parts.push(voice)
  if (!enabled) parts.push('off')
  if (!parts.length) parts.push('on')
  const newLine = `${String(name).trim()} = ${parts.join(', ')}`
  const lines = String(text ?? '').split(/\r?\n/)
  const hits = lines.map((l, i) => (lineKey(l) === key ? i : -1)).filter((i) => i >= 0)
  if (!hits.length) {
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
    lines.push(newLine)
    return lines.join('\n')
  }
  const last = hits[hits.length - 1]
  const comment = lines[last].match(/\s*[#＃].*$/)?.[0] ?? ''
  lines[last] = newLine + comment
  return lines.filter((_, i) => !hits.includes(i) || i === last).join('\n')
}

/** bot の行を消す */
export function removeBotLine(text, name) {
  const key = normalizeName(name)
  return String(text ?? '')
    .split(/\r?\n/)
    .filter((l) => lineKey(l) !== key)
    .join('\n')
}
