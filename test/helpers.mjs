// テスト用の偽VOICEVOXエンジンと偽Orca。
import { createServer } from 'node:http'

export function makeWav(samples = 100, fill = 1) {
  const data = Buffer.alloc(samples * 2, fill)
  const h = Buffer.alloc(44)
  h.write('RIFF', 0, 'ascii')
  h.writeUInt32LE(36 + data.length, 4)
  h.write('WAVE', 8, 'ascii')
  h.write('fmt ', 12, 'ascii')
  h.writeUInt32LE(16, 16)
  h.writeUInt16LE(1, 20) // PCM
  h.writeUInt16LE(1, 22) // mono
  h.writeUInt32LE(24000, 24)
  h.writeUInt32LE(48000, 28)
  h.writeUInt16LE(2, 32)
  h.writeUInt16LE(16, 34)
  h.write('data', 36, 'ascii')
  h.writeUInt32LE(data.length, 40)
  return Buffer.concat([h, data])
}

/** VOICEVOX エンジンの API を真似るサーバー。受け取った要求を calls に残す。 */
export async function startFakeVoicevox() {
  const calls = []
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x')
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8')
      calls.push({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), body })
      if (url.pathname === '/version') return res.end(JSON.stringify('0.99.0-fake'))
      if (url.pathname === '/speakers')
        return res.end(
          JSON.stringify([
            { name: '四国めたん', styles: [{ name: 'ノーマル', id: 2 }, { name: 'ツンツン', id: 6 }] },
            { name: 'ずんだもん', styles: [{ name: 'ノーマル', id: 3 }, { name: 'あまあま', id: 1 }] }
          ])
        )
      if (url.pathname === '/audio_query' && req.method === 'POST') {
        res.setHeader('Content-Type', 'application/json')
        return res.end(JSON.stringify({ accent_phrases: [], speedScale: 1, volumeScale: 1, kana: url.searchParams.get('text') }))
      }
      if (url.pathname === '/synthesis' && req.method === 'POST') {
        res.setHeader('Content-Type', 'audio/wav')
        return res.end(makeWav(50))
      }
      res.statusCode = 404
      res.end()
    })
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const { port } = server.address()
  return { url: `http://127.0.0.1:${port}`, calls, close: () => new Promise((r) => server.close(r)) }
}

/** activate(orca) に渡す偽の orca オブジェクト */
export function fakeOrca({ settings = {}, agents = [], terminalLines = [] } = {}) {
  const handlers = {}
  const commands = {}
  const hostCalls = []
  const logs = []
  const store = { ...settings }
  const changeListeners = []
  const orca = {
    api: { major: 1, minor: 10 },
    grantedCapabilities: ['agent:read', 'terminal:read', 'settings:own', 'notifications:show'],
    log: (m) => logs.push(m),
    events: { on: (e, h) => ((handlers[e] = h), { dispose() {} }) },
    commands: { register: (id, h) => ((commands[id] = h), { dispose() {} }) },
    hooks: { on: () => ({ dispose() {} }) },
    panels: { handle: () => ({ dispose() {} }), post() {} },
    storage: {},
    secrets: {},
    settings: {
      async get(key) {
        return key === undefined ? { ...store } : store[key]
      },
      async set(key, value) {
        store[key] = value
        changeListeners.forEach((l) => l({ key }))
      },
      onDidChange: (l) => (changeListeners.push(l), { dispose() {} })
    },
    host: {
      has: () => true,
      async call(name, params) {
        hostCalls.push({ name, params })
        if (name === 'agents.list') return { agents }
        if (name === 'terminal.read') return { lines: terminalLines, truncated: false }
        return { ok: true }
      }
    }
  }
  return { orca, handlers, commands, hostCalls, logs, store }
}

export function fakePlayer() {
  const played = []
  return {
    played,
    stopped: 0,
    async play(wav) {
      played.push(wav)
    },
    stop() {
      this.stopped++
    }
  }
}
