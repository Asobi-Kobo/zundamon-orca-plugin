// WAVを再生する。WindowsはPowerShellの System.Media.SoundPlayer、Macは afplay、Linuxは paplay/aplay。

import { spawn as nodeSpawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

/** PowerShellの単一引用符文字列に入れる */
export function psQuote(s) {
  return "'" + String(s).replace(/'/g, "''") + "'"
}

/** OSごとの再生コマンド。テストしやすいよう純粋関数にしている。 */
export function buildPlayCommand(file, { platform = process.platform, env = process.env, exists = existsSync } = {}) {
  if (platform === 'win32') {
    const root = env.SystemRoot || env.SYSTEMROOT || env.windir || env.WINDIR || 'C:\\Windows'
    const full = `${root}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`
    const exe = exists(full) ? full : 'powershell.exe'
    const script = `$p = New-Object System.Media.SoundPlayer -ArgumentList ${psQuote(file)}; $p.PlaySync(); $p.Dispose()`
    return {
      command: exe,
      args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script]
    }
  }
  if (platform === 'darwin') {
    return { command: '/usr/bin/afplay', args: [file] }
  }
  // Linux など
  const paplay = ['/usr/bin/paplay', '/bin/paplay'].find((p) => exists(p))
  if (paplay) return { command: paplay, args: [file] }
  return { command: 'aplay', args: ['-q', file] }
}

/** VOICEVOXのWAV（同じ形式）をつないで1本にする。 */
export function concatWavs(buffers) {
  const parts = buffers.map(parseWav)
  if (parts.length === 1) return buffers[0]
  const fmt = parts[0].fmt
  for (const p of parts) {
    if (!p.fmt.equals(fmt)) throw new Error('WAVの形式がそろっていません')
  }
  const data = Buffer.concat(parts.map((p) => p.data))
  const header = Buffer.alloc(12)
  const fmtChunk = Buffer.alloc(8 + fmt.length)
  fmtChunk.write('fmt ', 0, 'ascii')
  fmtChunk.writeUInt32LE(fmt.length, 4)
  fmt.copy(fmtChunk, 8)
  const dataHeader = Buffer.alloc(8)
  dataHeader.write('data', 0, 'ascii')
  dataHeader.writeUInt32LE(data.length, 4)
  header.write('RIFF', 0, 'ascii')
  header.writeUInt32LE(4 + fmtChunk.length + dataHeader.length + data.length, 4)
  header.write('WAVE', 8, 'ascii')
  return Buffer.concat([header, fmtChunk, dataHeader, data])
}

export function parseWav(buf) {
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('WAVではありません')
  }
  let off = 12
  let fmt = null
  let data = null
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4)
    let size = buf.readUInt32LE(off + 4)
    const start = off + 8
    if (start + size > buf.length) size = buf.length - start
    if (id === 'fmt ') fmt = buf.subarray(start, start + size)
    if (id === 'data') data = buf.subarray(start, start + size)
    off = start + size + (size % 2)
  }
  if (!fmt || !data) throw new Error('WAVの fmt / data が見つかりません')
  return { fmt, data }
}

export function createPlayer({ spawn = nodeSpawn, log = () => {}, platform = process.platform } = {}) {
  const dir = join(tmpdir(), 'orca-zundamon')
  let current = null // { child, file }

  async function play(wav, signal) {
    if (signal?.aborted) return
    await mkdir(dir, { recursive: true })
    const file = join(dir, `${randomUUID()}.wav`)
    await writeFile(file, wav)
    try {
      const { command, args } = buildPlayCommand(file, { platform })
      await new Promise((resolve, reject) => {
        const child = spawn(command, args, { stdio: 'ignore', windowsHide: true })
        current = { child, file }
        const onAbort = () => child.kill()
        signal?.addEventListener('abort', onAbort, { once: true })
        child.on('error', (err) => {
          signal?.removeEventListener('abort', onAbort)
          reject(new Error(`再生コマンドを起動できません（${command}）: ${err.message}`))
        })
        child.on('exit', (code, sig) => {
          signal?.removeEventListener('abort', onAbort)
          if (code === 0 || sig || signal?.aborted) resolve()
          else reject(new Error(`再生コマンドが失敗しました（${command}、終了コード ${code}）`))
        })
      })
    } finally {
      current = null
      await unlink(file).catch((err) => log(`一時ファイルを消せませんでした: ${err.message}`))
    }
  }

  function stop() {
    current?.child.kill()
  }

  return { play, stop }
}
