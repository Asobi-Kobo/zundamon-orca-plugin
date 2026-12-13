// エージェント向けの小さなMCPサーバー（Streamable HTTP、JSONで応答）。
// ツール speak を1つだけ出す。127.0.0.1 だけで待ち受ける。

import { createServer } from 'node:http'

export const MCP_PORT = 50921
const SUPPORTED_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05']
const MAX_BODY = 64 * 1024

const SPEAK_TOOL = {
  name: 'speak',
  description:
    '作業の区切りや終わりに、ユーザーへ伝えたいことを短い日本語で声に出して伝えます（ずんだもんの声）。1〜2文、100文字以内が目安。コードやURLは入れないでください。',
  inputSchema: {
    type: 'object',
    properties: {
      text: { type: 'string', description: '読み上げる文。短く。', maxLength: 500 },
      bot: {
        type: 'string',
        description: 'あなたが Orca の bot なら、その bot の名前。bot ごとに決めた声で読みます。bot でなければ省略。',
        maxLength: 100
      }
    },
    required: ['text'],
    additionalProperties: false
  }
}

function isLocalOrigin(origin) {
  if (!origin) return true
  try {
    const { hostname } = new URL(origin)
    return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]'
  } catch {
    return false
  }
}

/** JSON-RPC 1件を処理する。通知なら null を返す。 */
export async function handleRpc(msg, { onSpeak }) {
  const reply = (result) => ({ jsonrpc: '2.0', id: msg.id, result })
  const fail = (code, message) => ({ jsonrpc: '2.0', id: msg?.id ?? null, error: { code, message } })
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return fail(-32600, 'Invalid Request')
  const isNotification = msg.id === undefined
  switch (msg.method) {
    case 'initialize': {
      const asked = msg.params?.protocolVersion
      return reply({
        protocolVersion: SUPPORTED_VERSIONS.includes(asked) ? asked : SUPPORTED_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'zundamon', version: '0.3.3' },
        instructions: 'speak ツールで、ユーザーに短く声で伝えられます。'
      })
    }
    case 'ping':
      return reply({})
    case 'tools/list':
      return reply({ tools: [SPEAK_TOOL] })
    case 'tools/call': {
      const name = msg.params?.name
      const text = msg.params?.arguments?.text
      if (name !== 'speak') return fail(-32602, `Unknown tool: ${name}`)
      if (typeof text !== 'string' || !text.trim()) {
        return reply({ content: [{ type: 'text', text: 'text が空です' }], isError: true })
      }
      const bot = msg.params?.arguments?.bot
      const accepted = await onSpeak(text.slice(0, 500), typeof bot === 'string' && bot.trim() ? bot.trim().slice(0, 100) : undefined)
      return reply({
        content: [{ type: 'text', text: accepted ? '読み上げを予約しました' : '読み上げはOFFになっています' }]
      })
    }
    default:
      if (isNotification || msg.method.startsWith('notifications/')) return null
      return fail(-32601, `Method not found: ${msg.method}`)
  }
}

export function startMcpServer({ onSpeak, log = () => {}, port = MCP_PORT, host = '127.0.0.1' }) {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (url.pathname !== '/mcp') {
      res.writeHead(404).end()
      return
    }
    if (!isLocalOrigin(req.headers.origin)) {
      res.writeHead(403).end()
      return
    }
    if (req.method === 'DELETE') {
      res.writeHead(200).end()
      return
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { Allow: 'POST' }).end()
      return
    }
    let size = 0
    const chunks = []
    req.on('data', (c) => {
      size += c.length
      if (size > MAX_BODY) {
        res.writeHead(413).end()
        req.destroy()
        return
      }
      chunks.push(c)
    })
    req.on('end', async () => {
      if (res.writableEnded) return
      let body
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }))
        return
      }
      const batch = Array.isArray(body) ? body : [body]
      let out
      try {
        out = (await Promise.all(batch.map((m) => handleRpc(m, { onSpeak })))).filter(Boolean)
      } catch (err) {
        log(`MCPサーバー: 処理エラー ${err?.message ?? err}`)
        res.writeHead(500, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32603, message: 'Internal error' } }))
        return
      }
      if (!out.length) {
        res.writeHead(202).end()
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(Array.isArray(body) ? out : out[0]))
    })
  })
  server.on('error', (err) => {
    log(
      err.code === 'EADDRINUSE'
        ? `MCPサーバー: ポート ${port} が使用中のため speak ツールは使えません`
        : `MCPサーバーのエラー: ${err.message}`
    )
  })
  server.listen(port, host, () => log(`MCPサーバー: http://${host}:${port}/mcp で待ち受け中`))
  return server
}
