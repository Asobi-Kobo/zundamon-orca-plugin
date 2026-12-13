// パネル「botの声」: Orca に登録された bot を表（bot名・音声・On/Off）で並べ、声と読み上げの ON/OFF を選ぶ。
// ビルド不要（Orca が TSX をそのまま読み込む）。設定の読み書きはワーカーが行う。
import {
  atom,
  Button,
  Callout,
  EmptyState,
  Grid,
  Heading,
  IconButton,
  plugin,
  read,
  Row,
  Select,
  Separator,
  set,
  Spinner,
  Stack,
  Switch,
  Text,
  type PanelContext
} from 'orca'

type Style = { name: string; id: number }
type Character = { name: string; styles: Style[] }
type Bot = {
  name: string
  inOrca: boolean | null
  assigned: boolean
  enabled: boolean
  character: string | null
  style: string | null
  note: string | null
  writable: boolean
}
type PanelState = {
  enabled: boolean
  otherBots: 'speak' | 'off'
  nonBotAgents: 'speak' | 'off'
  speakerId: number
  defaultVoiceLabel: string
  voicevox: { ok: boolean; version: string | null; error: string | null }
  live: boolean
  characters: Character[]
  botsKnown: boolean
  bots: Bot[]
  errors: string[]
}
type Reply = { state: PanelState; message: string | null }

const state = atom<PanelState | null>(null)
const loadError = atom<string | null>(null)
const message = atom<string | null>(null)
const busy = atom(false)

async function ask(name: string, input: Record<string, unknown> = {}): Promise<void> {
  set(busy, true)
  try {
    const reply = (await plugin.request(name as never, input as never, { timeoutMs: 20_000 })) as Reply
    set(state, reply.state)
    set(message, reply.message ?? null)
    set(loadError, null)
  } catch (err) {
    const text = String((err as Error)?.message ?? err)
    if (read(state)) set(message, `うまくいきませんでした: ${text}`)
    else set(loadError, text)
  } finally {
    set(busy, false)
  }
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(plugin.on('zundamon.changed' as never, () => void ask('zundamon.state')))
  void ask('zundamon.state')
}

const NOT_SET = '__default__'
const SEP = '::'

/** 音声の選択肢。VOICEVOX が動いていればスタイルごと、動いていなければキャラクターごと。 */
function voiceOptions(s: PanelState): { value: string; label: string }[] {
  const options = [{ value: NOT_SET, label: `既定（${s.defaultVoiceLabel}）` }]
  for (const c of s.characters) {
    if (c.styles.length === 0) {
      options.push({ value: c.name, label: c.name })
      continue
    }
    c.styles.forEach((st, i) => {
      options.push({ value: `${c.name}${SEP}${st.name}`, label: i === 0 ? c.name : `${c.name}（${st.name}）` })
    })
  }
  return options
}

function voiceValue(bot: Bot, s: PanelState): string {
  if (!bot.character) return NOT_SET
  const c = s.characters.find((x) => x.name === bot.character)
  if (!c) return bot.character
  if (c.styles.length === 0) return c.name
  const st = c.styles.find((x) => x.name === bot.style) ?? c.styles[0]
  return `${c.name}${SEP}${st.name}`
}

function chooseVoice(bot: Bot, s: PanelState, value: string): void {
  if (value === NOT_SET) {
    void ask('zundamon.setBot', { name: bot.name, character: null, style: null })
    return
  }
  const [character, style] = value.split(SEP)
  const c = s.characters.find((x) => x.name === character)
  // 最初のスタイル（たいていノーマル）は名前だけで書く
  const first = c?.styles[0]?.name
  void ask('zundamon.setBot', { name: bot.name, character, style: style && style !== first ? style : null })
}

function BotTable({ bots, s, disabled }: { bots: Bot[]; s: PanelState; disabled: boolean }) {
  const base = voiceOptions(s)
  return (
    <Grid columns={3} gap="sm">
      <Text weight="semibold" size="sm">bot名</Text>
      <Text weight="semibold" size="sm">音声</Text>
      <Text weight="semibold" size="sm">On/Off</Text>
      {bots.flatMap((bot) => {
        const value = voiceValue(bot, s)
        const options = base.some((o) => o.value === value)
          ? base
          : [...base, { value, label: `${bot.character}（一覧にありません）` }]
        const lock = disabled || !bot.writable
        return [
          <Row key={`${bot.name}-name`} gap="xs" align="center">
            <Text>{bot.name}</Text>
            <IconButton
              icon="play"
              label={`${bot.name}の声を試す`}
              tooltip="試す"
              size="xs"
              variant="ghost"
              disabled={disabled || !s.voicevox.ok}
              onPress={() => void ask('zundamon.testBot', { name: bot.name })}
            />
          </Row>,
          <Select
            key={`${bot.name}-voice`}
            label={`${bot.name}の音声`}
            labelHidden
            value={value}
            options={options}
            disabled={lock}
            onChange={(v) => chooseVoice(bot, s, v)}
          />,
          <Switch
            key={`${bot.name}-on`}
            label={bot.enabled ? 'On' : 'Off'}
            checked={bot.enabled}
            disabled={lock}
            onChange={(on) => void ask('zundamon.setBot', { name: bot.name, enabled: on })}
          />
        ]
      })}
    </Grid>
  )
}

function MissingBots({ bots, disabled }: { bots: Bot[]; disabled: boolean }) {
  if (bots.length === 0) return null
  return (
    <Callout tone="warning" title="Orcaに見当たらないbot">
      <Stack gap="xs">
        {bots.map((bot) => (
          <Row key={bot.name} justify="between" align="center">
            <Text size="sm">{bot.name}</Text>
            <Button
              size="xs"
              variant="ghost"
              icon="delete"
              disabled={disabled}
              onPress={() => void ask('zundamon.removeBot', { name: bot.name })}
            >
              設定から消す
            </Button>
          </Row>
        ))}
      </Stack>
    </Callout>
  )
}

export default function Panel() {
  const s = read(state)
  const failed = read(loadError)
  if (!s) {
    if (failed) {
      return (
        <Stack gap="sm">
          <Callout tone="danger" title="読み込めませんでした">
            <Text>{failed}</Text>
          </Callout>
          <Button icon="refresh" onPress={() => void ask('zundamon.refresh')}>
            もう一度
          </Button>
        </Stack>
      )
    }
    return <Spinner label="読み込み中" />
  }
  const disabled = read(busy)
  const note = read(message)
  const speakOptions = [
    { value: 'speak', label: '読む（既定の声）' },
    { value: 'off', label: '読まない' }
  ]
  const defaultVoiceOptions = s.live
    ? s.characters.flatMap((c) =>
        c.styles.map((st) => ({ value: String(st.id), label: `${c.name}（${st.name}）` }))
      )
    : []
  return (
    <Stack gap="md">
      <Row justify="between" align="center">
        <Heading>botの声</Heading>
        <Button
          size="sm"
          variant="ghost"
          icon="refresh"
          disabled={disabled}
          onPress={() => void ask('zundamon.refresh')}
        >
          最新にする
        </Button>
      </Row>
      <Switch
        label="読み上げ全体"
        checked={s.enabled}
        disabled={disabled}
        onChange={(on) => void ask('zundamon.setOption', { key: 'enabled', value: on })}
      />
      {note ? <Text tone="accent">{note}</Text> : null}
      {!s.voicevox.ok ? (
        <Callout tone="warning" title="VOICEVOXにつながりません">
          <Text>
            VOICEVOXを起動して「最新にする」を押すと、スタイルまで選べて、bot名の横の▶で声を聞けます。いまはVOICEVOX公式サイトに載っているキャラクター（2026年12月時点、{s.characters.length}人）を出しています。
          </Text>
        </Callout>
      ) : null}
      {!s.botsKnown ? (
        <Callout tone="neutral" title="Orcaのbot一覧を取れませんでした">
          <Text>設定に書いてあるbotだけを出しています。</Text>
        </Callout>
      ) : null}
      {s.bots.length === 0 ? (
        <EmptyState icon="bot" title="botがまだありません" description="Orcaでbotを作ると、ここに出ます。" />
      ) : (
        <BotTable bots={s.bots.filter((b) => b.inOrca !== false)} s={s} disabled={disabled} />
      )}
      {s.bots.some((b) => !b.writable) ? (
        <Text tone="warning" size="sm">
          名前に記号（= : # , など）を含むbotは、ここでは設定できません。
        </Text>
      ) : null}
      <MissingBots bots={s.bots.filter((b) => b.inOrca === false)} disabled={disabled} />
      {s.errors.length ? (
        <Callout tone="warning" title="設定の文章に気になるところがあります">
          <Stack gap="xs">
            {s.errors.map((e, i) => (
              <Text key={String(i)} size="sm">
                {e}
              </Text>
            ))}
          </Stack>
        </Callout>
      ) : null}
      <Separator />
      <Heading level={3}>そのほか</Heading>
      <Select
        label="ここで声を決めていないbot"
        value={s.otherBots}
        options={speakOptions}
        disabled={disabled}
        onChange={(value) => void ask('zundamon.setOption', { key: 'otherBots', value })}
      />
      <Select
        label="bot以外のエージェント"
        value={s.nonBotAgents}
        options={speakOptions}
        disabled={disabled}
        onChange={(value) => void ask('zundamon.setOption', { key: 'nonBotAgents', value })}
      />
      {defaultVoiceOptions.length ? (
        <Select
          label="既定の声"
          value={String(s.speakerId)}
          options={
            defaultVoiceOptions.some((o) => o.value === String(s.speakerId))
              ? defaultVoiceOptions
              : [{ value: String(s.speakerId), label: `ID ${s.speakerId}` }, ...defaultVoiceOptions]
          }
          disabled={disabled}
          onChange={(value) => void ask('zundamon.setOption', { key: 'speakerId', value: Number(value) })}
        />
      ) : (
        <Text muted size="sm">
          既定の声: {s.defaultVoiceLabel}
        </Text>
      )}
      <Text muted size="xs">
        ここでの変更は、設定「botごとの声とON/OFF」の文章にそのまま書き込まれます。声を使うときは各キャラクターの利用規約に従ってください。
      </Text>
    </Stack>
  )
}
