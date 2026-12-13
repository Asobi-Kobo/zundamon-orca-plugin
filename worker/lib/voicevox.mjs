// VOICEVOXエンジン（既定 http://127.0.0.1:50021）のHTTP APIを呼ぶ。
// audio_query で読み方を作り、synthesis でWAVを作る。

const DEFAULT_TIMEOUT_MS = 30_000

export class VoicevoxError extends Error {
  constructor(message, { code = 'voicevox_error', cause } = {}) {
    super(message)
    this.name = 'VoicevoxError'
    this.code = code
    if (cause) this.cause = cause
  }
}

function normalizeBaseUrl(baseUrl) {
  const raw = (typeof baseUrl === 'string' && baseUrl.trim()) || 'http://127.0.0.1:50021'
  let url
  try {
    url = new URL(raw)
  } catch {
    throw new VoicevoxError(`VOICEVOXのアドレスが正しくありません: ${raw}`, { code: 'bad_url' })
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new VoicevoxError(`VOICEVOXのアドレスは http か https にしてください: ${raw}`, { code: 'bad_url' })
  }
  return url.origin + url.pathname.replace(/\/+$/, '')
}

export function createVoicevox({ baseUrl, fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const base = normalizeBaseUrl(baseUrl)

  async function request(path, init = {}, signal) {
    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(new Error('timeout')), timeoutMs)
    const onAbort = () => ctl.abort(signal.reason)
    signal?.addEventListener('abort', onAbort, { once: true })
    try {
      const res = await fetchImpl(base + path, { ...init, signal: ctl.signal })
      if (!res.ok) {
        const body = await res.text().catch(() => '')
        throw new VoicevoxError(`VOICEVOXがエラーを返しました（${res.status}）: ${body.slice(0, 200)}`, {
          code: res.status === 422 ? 'bad_request' : 'http_error'
        })
      }
      return res
    } catch (err) {
      if (err instanceof VoicevoxError) throw err
      if (signal?.aborted) throw new VoicevoxError('読み上げを止めました', { code: 'aborted', cause: err })
      throw new VoicevoxError(`VOICEVOXにつながりません（${base}）。VOICEVOXを起動してください。`, {
        code: 'unreachable',
        cause: err
      })
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
  }

  return {
    baseUrl: base,

    async version(signal) {
      const res = await request('/version', {}, signal)
      return String(await res.json())
    },

    /** [{ name, styles: [{ name, id }] }] */
    async speakers(signal) {
      const res = await request('/speakers', {}, signal)
      return res.json()
    },

    /** テキストをWAV（Buffer）にする。 */
    async synthesize(text, { speaker = 3, volume = 1, speed = 1 } = {}, signal) {
      const q = new URLSearchParams({ text, speaker: String(speaker) })
      const queryRes = await request(`/audio_query?${q}`, { method: 'POST' }, signal)
      const query = await queryRes.json()
      if (Number.isFinite(volume)) query.volumeScale = volume
      if (Number.isFinite(speed)) query.speedScale = speed
      const synthRes = await request(
        `/synthesis?speaker=${encodeURIComponent(String(speaker))}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'audio/wav' },
          body: JSON.stringify(query)
        },
        signal
      )
      const buf = Buffer.from(await synthRes.arrayBuffer())
      if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF') {
        throw new VoicevoxError('VOICEVOXから音声（WAV）が返ってきませんでした', { code: 'bad_audio' })
      }
      return buf
    }
  }
}

/** /speakers の結果を「名前（スタイル）: ID」の行にする。 */
export function formatSpeakers(speakers) {
  if (!Array.isArray(speakers)) return ''
  const lines = []
  for (const sp of speakers) {
    for (const st of sp?.styles ?? []) {
      lines.push(`${sp.name}（${st.name}）: ${st.id}`)
    }
  }
  return lines.join('\n')
}

/** スタイルIDから「名前（スタイル）」を引く。見つからなければ null。 */
export function findStyleName(speakers, id) {
  for (const sp of speakers ?? []) {
    for (const st of sp?.styles ?? []) {
      if (st.id === id) return `${sp.name}（${st.name}）`
    }
  }
  return null
}
