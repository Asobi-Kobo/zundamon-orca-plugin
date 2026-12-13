// 返答テキスト（Markdown混じり）を、読み上げやすい日本語の文に整える。

const BOX_DRAWING = /[─-╿▀-▟]/g
const ANSI = /\u001B\[[0-?]*[ -/]*[@-~]|\u001B\][^\u0007]*\u0007/g

/** Markdown記号やコードを取り除き、読み上げ向けの1本の文章にする。 */
export function stripMarkdown(text, { zunda = true } = {}) {
  if (typeof text !== 'string') return ''
  const codeNote = zunda ? '\nコードは省略するのだ。\n' : '\nコードは省略します。\n'
  let s = text.replace(ANSI, '').replace(/\r\n?/g, '\n')
  // コードブロックは中身を読まない
  s = s.replace(/```[\s\S]*?(```|$)/g, codeNote)
  s = s.replace(/~~~[\s\S]*?(~~~|$)/g, codeNote)
  // 画像・リンク
  s = s.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
  s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
  s = s.replace(/<?https?:\/\/[^\s)>」』]+>?/g, 'URL')
  // HTMLタグ
  s = s.replace(/<\/?[a-zA-Z][^>]*>/g, '')
  // 表の区切り行を消し、セルの区切りは読点に
  s = s.replace(/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/gm, '')
  s = s.replace(/^\s*\|(.*)\|\s*$/gm, (_, row) => row.split('|').map((c) => c.trim()).filter(Boolean).join('、'))
  // 見出し・引用・箇条書き・番号
  s = s.replace(/^\s{0,3}#{1,6}\s*/gm, '')
  s = s.replace(/^\s*>\s?/gm, '')
  s = s.replace(/^\s*[-*+•・]\s+/gm, '')
  s = s.replace(/^\s*(\d+)[.)]\s+/gm, '$1、')
  // 水平線
  s = s.replace(/^\s*([-*_=])(\s*\1){2,}\s*$/gm, '')
  // 強調・取り消し・インラインコード
  s = s.replace(/(\*\*|__)(.+?)\1/g, '$2')
  s = s.replace(/(^|[^*\w])\*(?!\s)([^*\n]+?)\*(?!\w)/g, '$1$2')
  s = s.replace(/~~(.+?)~~/g, '$1')
  s = s.replace(/`([^`\n]+)`/g, '$1')
  s = s.replace(/`/g, '')
  // 罫線文字や絵文字の類
  s = s.replace(BOX_DRAWING, ' ')
  s = s.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}️]/gu, '')
  // 行をつなぐ。文末記号がない行には読点を補う
  const lines = s
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
  return lines
    .map((l) => (/[。．.！!？?、,：:）)」』]$/.test(l) ? l : l + '。'))
    .join('')
    .replace(/。{2,}/g, '。')
    .trim()
}

/** 最大文字数で切る。なるべく文の切れ目で切り、切ったら一言添える。 */
export function truncateForSpeech(text, maxChars, { zunda = true } = {}) {
  const limit = Math.max(1, Math.floor(maxChars || 150))
  if (text.length <= limit) return text
  const head = text.slice(0, limit)
  const lastStop = Math.max(head.lastIndexOf('。'), head.lastIndexOf('！'), head.lastIndexOf('？'))
  const cut = lastStop >= Math.floor(limit * 0.5) ? head.slice(0, lastStop + 1) : head + '。'
  return cut + (zunda ? '以下省略なのだ。' : '以下省略します。')
}

export function cleanForSpeech(text, maxChars, options = {}) {
  return truncateForSpeech(stripMarkdown(text, options), maxChars, options)
}

/** VOICEVOXに一度に渡す長さに分ける（長文の合成待ちを短くするため）。 */
export function splitForSynthesis(text, chunkSize = 80) {
  const sentences = text.match(/[^。！？!?]+[。！？!?]*/g) ?? []
  const chunks = []
  let cur = ''
  for (const raw of sentences) {
    const sentence = raw.trim()
    if (!sentence) continue
    if (sentence.length > chunkSize) {
      if (cur) chunks.push(cur), (cur = '')
      for (let i = 0; i < sentence.length; i += chunkSize) chunks.push(sentence.slice(i, i + chunkSize))
      continue
    }
    if ((cur + sentence).length > chunkSize && cur) {
      chunks.push(cur)
      cur = sentence
    } else {
      cur += sentence
    }
  }
  if (cur) chunks.push(cur)
  return chunks
}

/** ターミナル画面の末尾から、エージェントの最後の発言らしい部分を取り出す（荒い推定）。 */
export function extractFromTerminal(lines) {
  if (!Array.isArray(lines)) return ''
  const noise = [
    /esc to interrupt/i,
    /\? for shortcuts/i,
    /tokens?\b.*\b(used|left|remaining)/i,
    /^\s*[>❯$#%]\s/,
    /^\s*[>❯]\s*$/,
    /auto-accept|bypass permissions|plan mode/i,
    /^\s*[⏺●⎿✻✶✳✢·*]\s*(Bash|Read|Edit|Write|Update|Search|Grep|Glob|Task|Fetch)\b/,
    /^\s*⎿/,
    /context left|ctrl\+[a-z]/i
  ]
  const cleaned = lines
    .map((l) => String(l).replace(ANSI, '').replace(BOX_DRAWING, ' ').replace(/\s+$/, ''))
    .map((l) => l.replace(/^\s*[⏺●•]\s*/, ''))
  // 末尾の空行・ノイズ行を飛ばし、最後のまとまり（空行区切り）を最大3つ拾う
  const blocks = []
  let cur = []
  for (let i = cleaned.length - 1; i >= 0 && blocks.length < 3; i--) {
    const line = cleaned[i]
    if (noise.some((re) => re.test(line))) {
      if (cur.length) blocks.push(cur.reverse()), (cur = [])
      continue
    }
    if (!line.trim()) {
      if (cur.length) blocks.push(cur.reverse()), (cur = [])
      continue
    }
    cur.push(line.trim())
  }
  if (cur.length && blocks.length < 3) blocks.push(cur.reverse())
  return blocks
    .reverse()
    .map((b) => b.join('\n'))
    .join('\n')
}
