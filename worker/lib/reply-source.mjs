// エージェントの「最後の返答」を取り出す。
// 1. Orcaの記録: `orca agent list --json` の lastAssistantMessage（エージェントの種類を問わない）
//    空なら `orca agent read <orcaSessionId> --json` の最後の assistant 発言
// 2. Claude Codeの会話ログ（~/.claude/projects/*/<sessionId>.jsonl）
// 3. ターミナル画面（terminal.read、最大2000行）を整形した荒い推定

import { execFile as nodeExecFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { open, readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { extractFromTerminal } from './text-clean.mjs'

// ワーカーは Orca 本体のフォルダ（dirname(process.execPath)）を作業フォルダにして起動される。
const START_CWD = process.cwd()

/** orca コマンドの候補。設定 → Orca同梱 → PATH の順。 */
export function orcaCliCandidates({
  settingPath = '',
  platform = process.platform,
  execPath = process.execPath,
  startCwd = START_CWD,
  exists = existsSync
} = {}) {
  const out = []
  const add = (p) => {
    if (p && !out.includes(p)) out.push(p)
  }
  if (typeof settingPath === 'string' && settingPath.trim()) add(settingPath.trim())
  const exe = platform === 'win32' ? 'orca.exe' : 'orca'
  const roots = [dirname(execPath), startCwd]
  for (const root of roots) {
    if (!root) continue
    const bundled =
      platform === 'darwin'
        ? join(root, '..', 'Resources', 'bin', exe)
        : join(root, 'resources', 'bin', exe)
    if (exists(bundled)) add(bundled)
  }
  add(exe) // PATH から（Orcaの設定で orca コマンドを登録していれば見つかる）
  return out
}

function parseJsonOutput(stdout) {
  const s = String(stdout)
  const start = s.indexOf('{')
  if (start < 0) throw new Error('orca コマンドの出力にJSONがありません')
  return JSON.parse(s.slice(start))
}

export function createOrcaCli({
  getSettingPath = () => '',
  execFile = nodeExecFile,
  candidates = orcaCliCandidates,
  timeoutMs = 10_000,
  log = () => {}
} = {}) {
  let working = null

  function runOne(cli, args) {
    return new Promise((resolve, reject) => {
      execFile(
        cli,
        args,
        { timeout: timeoutMs, windowsHide: true, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8' },
        (err, stdout, stderr) => {
          if (err) {
            // `--json` の失敗も JSON で出ることがあるので、あれば中身を返す
            try {
              const parsed = parseJsonOutput(stdout)
              if (parsed && parsed.ok === false) return reject(Object.assign(new Error(parsed.error?.message ?? 'orca コマンドが失敗しました'), { cli, notFound: false }))
            } catch {}
            const notFound = err.code === 'ENOENT' || err.code === 'EACCES'
            return reject(Object.assign(new Error(`${cli}: ${String(stderr || err.message).trim().slice(0, 300)}`), { cli, notFound }))
          }
          try {
            resolve(parseJsonOutput(stdout))
          } catch (e) {
            reject(Object.assign(e, { cli, notFound: false }))
          }
        }
      )
    })
  }

  async function run(args) {
    const list = working ? [working] : candidates({ settingPath: await getSettingPath() })
    let lastErr = null
    for (const cli of list) {
      try {
        const out = await runOne(cli, args)
        working = cli
        return out
      } catch (err) {
        lastErr = err
        if (!err.notFound) {
          working = cli // 見つかったが失敗（Orcaに届かない等）
          throw err
        }
      }
    }
    working = null
    throw Object.assign(new Error(`orca コマンドが見つかりません（試した場所: ${list.join(' / ')}）`), {
      code: 'cli_not_found',
      cause: lastErr
    })
  }

  return {
    run,
    get path() {
      return working
    },
    reset() {
      working = null
    },
    async listAgents() {
      const out = await run(['agent', 'list', '--json'])
      return out?.result?.agents ?? []
    },
    /** orca bot list --json の bot 名一覧 */
    async listBots() {
      const out = await run(['bot', 'list', '--json'])
      const bots = out?.result?.bots ?? []
      return bots.filter((b) => b && typeof b.name === 'string').map((b) => ({ id: b.id ?? null, name: b.name, agent: b.agent ?? null, paused: !!b.paused }))
    },
    async readAgent(orcaSessionId, limit = 8) {
      const out = await run(['agent', 'read', orcaSessionId, '--limit', String(limit), '--json'])
      return out?.result ?? null
    }
  }
}

/** agent read の結果から最後の assistant 発言を取る */
export function lastAssistantFromRead(readResult) {
  const entries = readResult?.entries
  if (!Array.isArray(entries)) return null
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i]
    if (e?.kind === 'message' && e.role === 'assistant' && typeof e.text === 'string' && e.text.trim()) {
      return e.text
    }
  }
  return null
}

/** Orcaの記録から paneKey の返答を取る。{ text, agent, title, workspace } か null */
export async function replyFromOrcaCli(cli, { paneKey }, { agents: given } = {}) {
  const agents = given ?? (await cli.listAgents())
  const row = agents.find((a) => a?.paneKey === paneKey)
  if (!row) return null
  let text = typeof row.lastAssistantMessage === 'string' ? row.lastAssistantMessage : null
  if (!text?.trim() && row.orcaSessionId) {
    try {
      text = lastAssistantFromRead(await cli.readAgent(row.orcaSessionId))
    } catch {
      text = null
    }
  }
  return {
    text: text?.trim() ? text : null,
    agent: row.agent ?? null,
    title: row.title ?? null,
    workspace: typeof row.workspace === 'string' ? row.workspace : null
  }
}

// ---- Claude Code の会話ログ ----

async function findClaudeTranscript(sessionId, home) {
  if (!/^[0-9a-zA-Z_-]{8,128}$/.test(sessionId)) return null
  const root = join(home, '.claude', 'projects')
  let dirs
  try {
    dirs = await readdir(root, { withFileTypes: true })
  } catch {
    return null
  }
  let best = null
  for (const d of dirs) {
    if (!d.isDirectory()) continue
    const file = join(root, d.name, `${sessionId}.jsonl`)
    try {
      const st = await stat(file)
      if (!best || st.mtimeMs > best.mtimeMs) best = { file, mtimeMs: st.mtimeMs }
    } catch {}
  }
  return best?.file ?? null
}

async function readTail(file, bytes = 512 * 1024) {
  const fh = await open(file, 'r')
  try {
    const { size } = await fh.stat()
    const start = Math.max(0, size - bytes)
    const buf = Buffer.alloc(size - start)
    await fh.read(buf, 0, buf.length, start)
    const text = buf.toString('utf8')
    return start > 0 ? text.slice(text.indexOf('\n') + 1) : text
  } finally {
    await fh.close()
  }
}

/** JSONL の行から、最後の「人の発言」より後にある最後の assistant テキストを取る */
export function lastAssistantFromClaudeJsonl(jsonlText) {
  const lines = String(jsonlText).split('\n').filter(Boolean)
  for (let i = lines.length - 1; i >= 0; i--) {
    let rec
    try {
      rec = JSON.parse(lines[i])
    } catch {
      continue
    }
    if (rec?.isSidechain) continue
    const content = rec?.message?.content
    if (rec?.type === 'user') {
      const isToolResult = Array.isArray(content) && content.every((c) => c?.type === 'tool_result')
      if (!isToolResult) return null // 人の発言まで戻った = このターンに文章の返答なし
      continue
    }
    if (rec?.type !== 'assistant') continue
    if (typeof content === 'string' && content.trim()) return content
    if (Array.isArray(content)) {
      const texts = content.filter((c) => c?.type === 'text' && typeof c.text === 'string').map((c) => c.text)
      if (texts.join('').trim()) return texts.join('\n')
    }
  }
  return null
}

export async function replyFromClaudeTranscript(sessionId, { home = homedir() } = {}) {
  if (!sessionId) return null
  const file = await findClaudeTranscript(sessionId, home)
  if (!file) return null
  return lastAssistantFromClaudeJsonl(await readTail(file))
}

// ---- ターミナル画面 ----

export async function replyFromTerminal(host, terminalId) {
  if (!terminalId) return null
  const res = await host.call('terminal.read', { terminalId, maxLines: 150 })
  const text = extractFromTerminal(res?.lines ?? [])
  return text.trim() ? text : null
}
