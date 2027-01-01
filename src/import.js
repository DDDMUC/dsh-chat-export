// dsh-chat-export - turning a file back into a conversation.
//
// Two sources can become a session:
//
//   A. a `log` sidecar (this plugin's own export, or a raw session artifact):
//      the events are real DSH events, so they are replayed with only the
//      bookkeeping rewritten - identity, sequence numbers, and the payload
//      fields that name a machine or a parent session.
//   B. a Markdown transcript: only the conversation survives, so one
//      user/assistant pair becomes one minimal step. Tool calls, reasoning, and
//      images are gone; that is the cost of reading a rendered file.
//
// The planner is pure and the creator is the only part that touches services,
// so the hard rules (sequence contiguity, dropped types, remapped references)
// are unit-testable without a host.

import { randomUUID } from 'node:crypto'
import { statSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolutePath } from './options.js'
import { dialogueTurns, readChatbox } from './chatbox.js'
import { SESSION_FORMAT_VERSION } from './log.js'
import { idVariants, workspacePathOf } from './sources.js'

/**
 * Services newer hosts expose only to plugins that inject them.
 *
 * Import needs `sessionData` + `agents` on DSH 0.4+ (the old `sessions.create`
 * path is gone), while older hosts do not have those services. `apply()` calls
 * {@link captureOptionalServices} so the import path can reach them when
 * present without making the whole plugin require them at activation time.
 */
const optionalServices = new WeakMap()

/**
 * Capture optional host services when the profile provides them.
 *
 * @param ctx - the plugin's host context.
 */
export function captureOptionalServices(ctx) {
  const captured = {}
  optionalServices.set(ctx, captured)
  if (typeof ctx.inject !== 'function') return
  ctx.inject(['sessionData', 'agents'], (subCtx) => {
    captured.sessionData = subCtx.get('sessionData')
    captured.agents = subCtx.get('agents')
  })
}

/**
 * The parent relationship a source log records, normalised into the pieces the
 * host's session header understands. An empty object means the log was a root
 * session, or that the recorded fields were malformed. Keeping this here (and
 * not in the host call) leaves the planner pure and testable.
 */
function parentLinkOf(source) {
  const parent = source?.parentSession
  if (typeof parent !== 'string' || parent === '') return {}
  const link = { parentSession: parent }
  if (typeof source.origin === 'string' && source.origin !== '') link.origin = source.origin
  if (source.delegationDepth !== undefined) {
    const depth = Number(source.delegationDepth)
    if (Number.isInteger(depth) && depth > 0) link.delegationDepth = depth
  }
  return link
}

/**
 * Locate a parent that really exists in this profile, returning its canonical
 * id. A raw id copied from another machine would leave a dangling link, so the
 * caller drops the relationship when this returns undefined.
 */
function findLocalParent(sessions, parentId) {
  if (sessions === undefined || typeof sessions.get !== 'function') return undefined
  for (const variant of idVariants(parentId)) {
    try {
      const found = sessions.get(variant)
      if (found === undefined || found === null) continue
      const id = typeof found.header?.id === 'string' && found.header.id !== '' ? found.header.id : variant
      return id
    } catch {
      // Try the other spelling of the same id before giving up.
    }
  }
  return undefined
}

/**
 * Event types that name the machine, the parent, or a live process rather than
 * the conversation. Replaying them would either lie (a `cwd` from another
 * computer) or dangle (a seq reference into an event that was dropped).
 */
export const DROPPED_TYPES = new Set([
  'subagent/descriptor',
  'subagent/catalog',
  'agent/inbox/spliced',
  'command/run',
  'command/done',
  'request/header',
  'request/context',
  // Machine-local bindings introduced/used by 0.4.x: an environment id,
  // working directory, or workspace root from the source machine must not
  // steer the imported session on this one.
  'environment/change',
  'working-directory/change',
  'workspace-root/change',
  'workspace/changes',
  'tool/ptc-dispatch-start',
  'tool/ptc-dispatch',
  'assistant/attempt',
  'llm/retry',
  'llm/retry-started',
  'session/end-seed',
  'compaction/start',
  'compaction/summary',
  'compaction/end',
  'compaction/prune',
])

/** An import failure the route reports as a refusal rather than a crash. */
export class ImportError extends Error {
  constructor(code, message, status = 400) {
    super(message)
    this.name = 'ImportError'
    this.code = code
    this.status = status
  }
}

/** A fresh session identity in the spelling the store uses. */
export function newSessionId() {
  return `session-${randomUUID()}`
}

/** Rewrite one seq reference through the old-to-new map, dropping dead ones. */
function remapSeq(value, mapping) {
  if (typeof value !== 'number') return undefined
  return mapping.get(value)
}

/**
 * Whether a path names a directory that exists on this machine.
 *
 * Deliberately synchronous and import-free beyond `node:fs`: the planner stays
 * pure enough to run in a unit test, and a missing directory is the only
 * question being asked here.
 *
 * @param candidate - absolute path already validated by `isAbsolutePath`.
 * @returns true when the path resolves to a directory.
 */
function pathExists(candidate) {
  try {
    return statSync(candidate).isDirectory()
  } catch {
    return false
  }
}

/**
 * The directory a relocated session should record on this machine.
 *
 * `process.cwd()` is the app's launch directory, not the user's project, so a
 * session that lands there can look misplaced. The host's own workspace policy
 * is preferred when it exposes a root. Both are real directories by construction.
 *
 * @returns an absolute path that exists.
 */
function thisMachineCwd() {
  try {
    const here = process.cwd()
    if (typeof here === 'string' && here !== '') return here
  } catch {
    // A confined process may refuse to report its working directory.
  }
  return homedir()
}

/** Rewrite every seq reference a surviving event carries. */
function remapReferences(event, mapping) {
  const data = event.data
  if (data === null || typeof data !== 'object') return

  if (event.type === 'session/title' && Array.isArray(data.messageSeqs)) {
    data.messageSeqs = data.messageSeqs.map((seq) => remapSeq(seq, mapping)).filter((seq) => seq !== undefined)
  }

  if (event.type === 'image/offload' && Array.isArray(data.targets)) {
    for (const target of data.targets) {
      if (target === null || typeof target !== 'object') continue
      if (typeof target.seq === 'number') {
        const next = remapSeq(target.seq, mapping)
        if (next === undefined) continue
        target.seq = next
      }
    }
  }

  // The cited sources live on the EVENT (top level), not inside surfaceOp:
  // the host's isReplaceOp() accepts exactly {op, startSeq, endSeq}, so a
  // nested surfaceOp.sourceEventSeqs would itself be rejected.
  if (Array.isArray(event.sourceEventSeqs)) {
    event.sourceEventSeqs = event.sourceEventSeqs.map((seq) => remapSeq(seq, mapping)).filter((seq) => seq !== undefined)
  }

  // `developer/message` names the immutable request header its tool additions
  // came from; that reference has to survive the renumbering as well.
  if (event.type === 'developer/message' && typeof data.headerSeq === 'number') {
    const next = remapSeq(data.headerSeq, mapping)
    if (next === undefined) delete data.headerSeq
    else data.headerSeq = next
  }

  const surfaceOp = event.surfaceOp
  if (surfaceOp !== null && typeof surfaceOp === 'object') {
    for (const key of ['startSeq', 'endSeq', 'seq']) {
      if (typeof surfaceOp[key] === 'number') {
        const next = remapSeq(surfaceOp[key], mapping)
        if (next === undefined) delete surfaceOp[key]
        else surfaceOp[key] = next
      }
    }
  }

  // Source citations live on the event itself (`SessionEvent.sourceEventSeqs`),
  // not inside `surfaceOp`.
  if (Array.isArray(event.sourceEventSeqs)) {
    event.sourceEventSeqs = event.sourceEventSeqs
      .map((seq) => remapSeq(seq, mapping))
      .filter((seq) => seq !== undefined)
  }
}

/**
 * Plan the replay of a parsed sidecar as a new session.
 *
 * The host requires seed events to be contiguous from seq 0, so the surviving
 * events are renumbered by array position and every seq reference inside them
 * is rewritten to match. Events that name a machine or a live process are
 * dropped before that renumbering happens.
 *
 * @param parsed - the result of `parseLogArtifact`.
 * @param options - `{ id?, cwd?, title?, now? }`; `cwd` must be absolute.
 * @returns `{ header, events, warnings, dropped, title }`.
 */
export function planImport(parsed, options = {}) {
  const now = options.now ?? Date.now()
  const events = Array.isArray(parsed.events) ? parsed.events : []
  if (events.length === 0) throw new ImportError('no-events', '这份文件里没有会话事件')

  const dropped = new Map()
  const kept = []
  const mapping = new Map()

  // A surviving `developer/message` cites its tool definitions through
  // `data.headerSeq`, and the host resolves that citation against a real
  // earlier `request/header`. Dropping every header would leave that citation
  // dangling and the whole seed is refused, so the headers that a survivor
  // actually names are rescued back into the replay.
  const citedHeaders = new Set()
  for (const event of events) {
    const type = typeof event?.type === 'string' ? event.type : ''
    if (type === 'developer/message' && typeof event?.data?.headerSeq === 'number') {
      citedHeaders.add(event.data.headerSeq)
    }
  }

  for (const event of events) {
    const type = typeof event?.type === 'string' ? event.type : ''
    const rescued = type === 'request/header' && citedHeaders.has(event.seq)
    if (type === '' || (DROPPED_TYPES.has(type) && !rescued)) {
      const key = type === '' ? '(无 type)' : type
      dropped.set(key, (dropped.get(key) ?? 0) + 1)
      continue
    }
    const seq = typeof event.seq === 'number' ? event.seq : undefined
    mapping.set(seq ?? -1, kept.length)
    kept.push(event)
  }

  if (kept.length === 0) throw new ImportError('all-dropped', '所有事件都属于机器相关或临时记录，没有可回灌的对话内容')

  const replayed = kept.map((event, index) => {
    const next = {
      type: event.type,
      seq: index,
      time: typeof event.time === 'number' && Number.isFinite(event.time) ? event.time : now,
      data: event.data === undefined ? {} : structuredClone(event.data),
    }
    if (event.surfaceOp !== undefined) next.surfaceOp = structuredClone(event.surfaceOp)
    // Event-level source citations must survive the replay: a `replace` op
    // is refused unless it names every surface node it shadows.
    if (event.sourceEventSeqs !== undefined) next.sourceEventSeqs = structuredClone(event.sourceEventSeqs)
    // Preserve the envelope's compatibility marker: DSH 0.4.1 refuses an
    // unrecognized event type unless its ignorable flag survived the import.
    if (event.ignorable === true) next.ignorable = true
    remapReferences(next, mapping)
    return next
  })

  // A recorded cwd from another machine (a POSIX path on Windows, or a
  // \Users\... path on macOS) is absolute by syntax but has no directory behind
  // it here, and the host refuses to attach a session whose cwd it cannot
  // resolve. Such a path is therefore replaced by this machine's own working
  // directory, and the relocation is reported rather than hidden.
  let cwd = typeof options.cwd === 'string' && options.cwd !== '' ? options.cwd : undefined
  if (cwd !== undefined && !isAbsolutePath(cwd)) throw new ImportError('invalid-cwd', 'cwd 必须是绝对路径')
  let relocatedFrom
  // A same-machine import keeps the directory the session recorded, even when
  // that directory has been deleted since: the caller can still reopen it, and
  // silently relocating a session the user recognises would be worse than the
  // host's own refusal. Only a path this machine cannot own is replaced.
  const recordedCwd = typeof parsed.header?.cwd === 'string' && parsed.header.cwd !== '' ? parsed.header.cwd : undefined
  if (cwd === undefined && recordedCwd !== undefined && isAbsolutePath(recordedCwd) && !pathExists(recordedCwd)) {
    relocatedFrom = recordedCwd
    cwd = thisMachineCwd()
  }
  if (cwd === undefined && recordedCwd !== undefined && isAbsolutePath(recordedCwd)) {
    cwd = recordedCwd
  }

  const header = {
    version: SESSION_FORMAT_VERSION,
    id: typeof options.id === 'string' && options.id !== '' ? options.id : newSessionId(),
    createdAt: now,
    ...cwd === undefined ? {} : { cwd },
    // A subagent's link to its parent is kept as *intent* here. It is only
    // honoured in createImportedSession, after checking the parent exists in
    // this profile; a raw id from another machine must never dangle.
    ...parentLinkOf(parsed.header),
    // agentPreset is still dropped: this profile may not compose the preset a
    // foreign session named, and there is no safe way to verify it here.
    isSeeded: false,
  }

  const title = typeof options.title === 'string' && options.title !== '' ? options.title : parsed.title ?? ''
  const warnings = [...(parsed.warnings ?? [])]
  if (dropped.size > 0) {
    const summary = [...dropped].map(([type, count]) => `${type}×${count}`).join('、')
    warnings.push(`已跳过机器相关记录：${summary}`)
  }
  if (parsed.header?.id !== undefined) warnings.push(`原会话是 ${parsed.header.id}，导入后是 ${header.id}`)
  if (relocatedFrom !== undefined) {
    warnings.push(`原会话记录的工作目录 ${relocatedFrom} 在本机不存在（很可能来自另一台机器），已改用 ${cwd}；需要别的目录请用 --cwd= 指定`)
  }

  return { header, events: replayed, warnings, dropped: [...dropped.keys()], title }
}

/** Split Markdown into the header block and one entry per `## 回合` / `###` block. */
function readMarkdownBlocks(text) {
  const lines = String(text ?? '').split(/\r?\n/u)
  const turns = []
  let title = ''
  let current = null
  let block = null

  for (const line of lines) {
    const titleMatch = /^#\s+(.+)$/u.exec(line)
    if (titleMatch !== null && title === '' && turns.length === 0 && block === null) {
      title = titleMatch[1].trim()
      continue
    }
    const turnMatch = /^##\s+回合\s+(\d+)/u.exec(line)
    if (turnMatch !== null) {
      current = { index: Number(turnMatch[1]), blocks: [] }
      turns.push(current)
      block = null
      continue
    }
    const blockMatch = /^###\s+(.+)$/u.exec(line)
    if (blockMatch !== null) {
      if (current === null) {
        current = { index: turns.length + 1, blocks: [] }
        turns.push(current)
      }
      block = { label: blockMatch[1].trim(), lines: [] }
      current.blocks.push(block)
      continue
    }
    if (block !== null) block.lines.push(line)
  }

  for (const turn of turns) {
    for (const entry of turn.blocks) {
      entry.text = entry.lines.join('\n').replace(/^\n+/u, '').replace(/\s+$/u, '')
    }
  }
  return { title, turns }
}

/** Which speaker one `###` label belongs to. */
function speakerOf(label) {
  if (label.startsWith('用户')) return 'user'
  if (label.startsWith('注入内容')) return 'injected'
  if (label.startsWith('助手')) return 'assistant'
  return 'other'
}

/**
 * Speaker labels people write when they paste a transcript out of some other
 * chat tool. Both the full-width colon and `**bold**` wrappers show up in the
 * wild, so both are accepted.
 */
const LOOSE_USER = /^\s*(?:\*\*)?(?:user|human|用户|我)(?:\*\*)?\s*[:：]\s*(?:\*\*)?\s?(.*)$/iu
const LOOSE_MODEL = /^\s*(?:\*\*)?(?:model|assistant|ai|bot|助手|模型)(?:\*\*)?\s*[:：]\s*(?:\*\*)?\s?(.*)$/iu
/**
 * A reasoning block. It belongs to the next assistant message, which is how
 * people write it: the thought, then the answer it produced.
 */
const LOOSE_THINK = /^\s*(?:\*\*)?(?:思维|思考|thinking|reasoning)(?:\*\*)?\s*[:：]\s*(?:\*\*)?\s?(.*)$/iu

/** Whether a parsed turn list carries at least one real message. */
function hasMessage(turns) {
  return turns.some((turn) => turn.blocks.some((entry) => entry.text !== '' && speakerOf(entry.label) !== 'other'))
}

/**
 * Split a hand-written transcript into turns.
 *
 * Recognises the plain `user:` / `model:` shape - the label on its own line, or
 * `label: text` on one line. Labels inside a fenced code block are ignored,
 * because a transcript about code regularly contains lines like `user: root`.
 *
 * A `思维:` / `思考:` block is collected and attached to the next assistant
 * message as its reasoning, so a hand-written transcript can carry the chain of
 * thought instead of flattening it into the answer.
 *
 * Blocks are labelled 用户 / 助手 so the rest of the importer treats them
 * exactly like a transcript this plugin exported.
 *
 * @param text - the pasted transcript.
 * @returns `{ title, turns }`, the same shape `readMarkdownBlocks` returns.
 */
function readLooseTurns(text) {
  const lines = String(text ?? '').split(/\r?\n/u)
  const turns = []
  let block = null
  // Where plain continuation lines go: the current message, or the reasoning
  // block being collected for the next assistant message.
  let sink = null
  let reasoning = null
  let fence = ''
  for (const line of lines) {
    const fenceMatch = /^\s*(`{3,}|~{3,})/u.exec(line)
    if (fenceMatch !== null) {
      if (fence === '') fence = fenceMatch[1][0].repeat(3)
      else if (line.trimStart().startsWith(fence)) fence = ''
    }
    if (fence === '') {
      const think = LOOSE_THINK.exec(line)
      if (think !== null) {
        // Several 思维 blocks in a row describe one thought; they join rather
        // than replace each other.
        if (reasoning === null) reasoning = { lines: [] }
        if (think[1] !== '') reasoning.lines.push(think[1])
        sink = reasoning
        continue
      }
      const user = LOOSE_USER.exec(line)
      const model = user === null ? LOOSE_MODEL.exec(line) : null
      const match = user ?? model
      if (match !== null) {
        const isUser = user !== null
        block = { label: isUser ? '用户' : '助手', lines: [], reasoning: '' }
        if (!isUser && reasoning !== null) {
          block.reasoning = reasoning.lines.join('\n')
          reasoning = null
        }
        if (match[1] !== '') block.lines.push(match[1])
        // A new user turn starts a new round; consecutive assistant blocks
        // stay in the one the user opened.
        if (turns.length === 0 || isUser) turns.push({ index: turns.length + 1, blocks: [] })
        turns[turns.length - 1].blocks.push(block)
        sink = block
        continue
      }
    }
    if (sink !== null) sink.lines.push(line)
  }
  for (const turn of turns) {
    for (const entry of turn.blocks) {
      entry.text = entry.lines.join('\n').replace(/^\n+/u, '').replace(/\s+$/u, '')
    }
  }
  return { title: '', turns }
}

/**
 * Synthesize a minimal event stream from a Markdown transcript.
 *
 * One user/assistant pair becomes one step; an assistant block with no user
 * before it still opens its own step, because the transcript genuinely has one.
 *
 * @param text - the Markdown document.
 * @param options - `{ now? }`.
 * @returns `{ events, title, warnings, turns, messages }`.
 */
export function eventsFromMarkdown(text, options = {}) {
  // A Chatbox export is neither this plugin's Markdown nor a hand-written one,
  // so it is recognised first and its own structure decides the roles.
  const chatbox = readChatbox(text)
  let parsed = chatbox
  if (parsed === null) {
    // The strict reader knows this plugin's own export. A transcript pasted
    // from another chat tool is plain `user:` / `model:` and falls through to
    // the loose reader, which is only tried when the strict one found nothing.
    const strict = readMarkdownBlocks(text)
    parsed = hasMessage(strict.turns) ? strict : readLooseTurns(text)
  }
  return emitFromTurns(parsed.turns, { now: options.now, title: parsed.title })
}

/**
 * Turn messages the user authored in the composer into a session event stream.
 *
 * This is the same pipeline an import takes, minus the parsing: the composer
 * already knows who said what, so it hands over `[{ role, text, reasoning }]`
 * and gets back the events a session is seeded with.
 *
 * @param messages - `[{ role: 'user'|'assistant', text, reasoning? }]`.
 * @param options - `{ now?, title? }`.
 * @returns `{ events, title, warnings, turns, messages }`.
 */
export function eventsFromDialogue(messages, options = {}) {
  const kept = (Array.isArray(messages) ? messages : []).filter(
    (message) =>
      message !== null &&
      typeof message === 'object' &&
      (typeof message.text === 'string' ? message.text.trim() : '') !== '',
  )
  if (kept.length === 0) throw new ImportError('no-messages', '还没有写任何内容，先填一条用户或模型消息')
  return emitFromTurns(dialogueTurns(kept), {
    now: options.now,
    title: options.title,
    fallbackTitle: '新建的会话',
  })
}

/**
 * Emit one session's worth of events from parsed turns.
 *
 * @param turns - `[{ index, blocks: [{ label, text, reasoning }] }]`.
 * @param options - `{ now?, title? }`.
 */
function emitFromTurns(turns, options = {}) {
  const now = options.now ?? Date.now()
  const title = options.title ?? ''
  // What to call a session the source never named. An import keeps the old
  // wording; a composed dialogue is not "imported" from anywhere.
  const fallbackTitle = options.fallbackTitle ?? '导入的会话'
  const events = []
  const warnings = []
  let messages = 0
  let turnNumber = 0

  const push = (type, data, surfaceOp) => {
    const event = { type, seq: events.length, time: now, data }
    // Message-producing types are "surface-eligible" and the store refuses a
    // seed event without a marker: `Session.create` validates every one of
    // them. A synthesized turn is always an append at its own log position.
    if (surfaceOp !== undefined) event.surfaceOp = surfaceOp
    events.push(event)
  }
  const userEvent = (body) => {
    push('user/message', {
      content: [{ type: 'text', text: body }],
      source: { kind: 'user' },
      role: 'user',
      id: randomUUID(),
    }, 'append')
    messages += 1
  }
  const assistantEvent = (turn, step, body, reasoning = '') => {
    const content = []
    // Reasoning first: that is the order the model produced it in, and the
    // transcript renderer folds it above the answer.
    if (reasoning !== '') content.push({ type: 'reasoning', text: reasoning })
    content.push({ type: 'text', text: body })
    push('assistant/message', {
      turn,
      step,
      message: {
        role: 'assistant',
        content,
        source: { kind: 'model', provider: 'dsh-chat-export', model: 'imported' },
        id: randomUUID(),
      },
      stream: [],
    }, 'append')
    messages += 1
  }

  for (const turn of turns) {
    const steps = []
    let pending = []
    for (const entry of turn.blocks) {
      const speaker = speakerOf(entry.label)
      if (entry.text === '') continue
      if (speaker === 'injected') continue
      if (speaker === 'other') {
        warnings.push(`跳过无法归类的小节：「${entry.label}」`)
        continue
      }
      if (speaker === 'user') {
        pending.push(entry.text)
        continue
      }
      steps.push({ users: pending, assistant: entry.text, reasoning: entry.reasoning ?? '' })
      pending = []
    }
    if (pending.length > 0) steps.push({ users: pending, assistant: null })
    if (steps.length === 0) continue

    turnNumber += 1
    push('turn/start', { turn: turnNumber })
    steps.forEach((step, index) => {
      const stepNumber = index + 1
      push('step/start', { turn: turnNumber, step: stepNumber })
      // The first surface node must be a protected system head. Without one the
      // store refuses to load the log ("system/message requires a protected
      // first surface head"), so the import would only look fine until it was
      // reopened. An empty head is deliberate: a resumed Agent replaces it with
      // the real prompt instead of appending one after the imported history.
      if (turnNumber === 1 && index === 0) {
        push('system/message', {
          turn: turnNumber,
          step: stepNumber,
          message: { role: 'system', content: [], source: { kind: 'system-prompt' }, id: randomUUID() },
        }, 'append')
      }
      for (const body of step.users) userEvent(body)
      if (step.assistant !== null) assistantEvent(turnNumber, stepNumber, step.assistant, step.reasoning)
      push('step/end', { turn: turnNumber, step: stepNumber })
    })
    push('turn/end', { turn: turnNumber, reason: { kind: 'completed' } })
  }

  if (messages === 0) throw new ImportError('no-messages', '没有识别出任何用户或助手消息')

  const firstUser = events.find((event) => event.type === 'user/message')
  const resolved = title === '' ? fallbackTitle : title
  push('session/title', {
    title: resolved,
    messageSeqs: firstUser === undefined ? [] : [firstUser.seq],
    source: { kind: 'fallback' },
  })

  return { events, title: resolved, warnings, turns: turnNumber, messages }
}

/**
 * Put a created session into a workspace so the sidebar can see it.
 *
 * `attachSession` lives on a workspace ENTITY, not on the registry: the host's
 * own session-creation path resolves an entity first and then calls it. The
 * entity for the target directory is created-or-reused through the registry, so
 * importing into a directory that is already a workspace lands in that one
 * rather than making a second registration for the same path.
 *
 * @param ctx - host context.
 * @param header - the new session header.
 * @returns `{ attached, workspace?, reason? }`.
 */
/**
 * Candidate landing directories for a session whose recorded cwd is foreign.
 *
 * A workspace entity validates the session's stored header cwd against its own
 * path, so an import from another machine cannot join the workspace it names:
 * a POSIX path on Windows (or a \Users\... path on macOS) does not resolve, and
 * a directory that does not exist cannot own a workspace either.
 *
 * The caller passes the directory it rewrote into the header first, so a
 * successful attach lands exactly where the import intended. The remaining
 * candidates are only a last resort when even that directory is unusable.
 *
 * @param ctx - host context.
 * @param cwd - the directory already written into the header.
 * @returns ordered, de-duplicated candidate paths.
 */
function attachCandidates(ctx, cwd) {
  const candidates = []
  const push = (value) => {
    if (typeof value === 'string' && value !== '' && !candidates.includes(value)) candidates.push(value)
  }
  push(cwd)
  try {
    push(process.cwd())
  } catch {
    // A sandboxed process may refuse to report its own directory.
  }
  try {
    const fsService = ctx.get('fs')
    const policy = typeof fsService?.policy === 'function' ? fsService.policy() : fsService?.policy
    push(policy?.workspaceRoot)
  } catch {
    // A missing fs service simply contributes no candidate.
  }
  return candidates
}

/**
 * Put a created session into a workspace so the sidebar can see it.
 *
 * `attachSession` lives on a workspace ENTITY, not on the registry: the host's
 * own session-creation path resolves an entity first and then calls it. The
 * entity for the target directory is created-or-reused through the registry, so
 * importing into a directory that is already a workspace lands in that one
 * rather than making a second registration for the same path.
 *
 * @param ctx - host context.
 * @param header - the new session header, already relocated to `cwd`.
 * @returns `{ attached, workspace?, reason? }`.
 */
async function attachToWorkspace(ctx, header) {
  const registry = ctx.get('workspaceRegistry')
  if (registry === undefined || typeof registry.list !== 'function') {
    return { attached: false, reason: '宿主没有挂载 workspaceRegistry，新会话不会出现在侧边栏' }
  }

  for (const candidate of attachCandidates(ctx, header.cwd)) {
    let workspace
    if (typeof registry.create === 'function') {
      try {
        workspace = await registry.create(candidate)
      } catch {
        // A directory that does not exist cannot own a workspace.
        workspace = undefined
      }
    }
    if (workspace === undefined || typeof workspace.attachSession !== 'function') continue
    try {
      await workspace.attachSession(header.id)
      return { attached: true, workspace: workspacePathOf(registry, workspace) || String(workspace.id ?? ''), cwd: candidate }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      // This candidate cannot host the session either (its own path and the
      // header's path disagree); try the next one. Anything else is a real
      // failure and must not be swallowed.
      if (!/does not resolve|is not a directory|cwd resolves to|carries no cwd/.test(message)) throw error
    }
  }

  const all = registry.list()
  const first = Array.isArray(all) ? all[0] : undefined
  if (first !== undefined && typeof first.attachSession === 'function') {
    try {
      await first.attachSession(header.id)
      return { attached: true, workspace: workspacePathOf(registry, first) || String(first.id ?? '') }
    } catch {
      // Fall through to the unattached report below.
    }
  }
  return { attached: false, reason: '宿主里没有任何可用工作区，新会话不会出现在侧边栏' }
}

/**
 * Create a real session from a plan.
 *
 * The three calls mirror the agent factory's own creation path: seed the
 * session through the store (which validates every event), take the durable
 * write handle, and append the seed. Without the handle the session would exist
 * only in memory and vanish with the process.
 *
 * @param ctx - host context.
 * @param plan - the result of `planImport` or `eventsFromMarkdown`.
 * @param options - `{ signal?, attach? }`; `attach` defaults to true.
 * @returns `{ sessionId, eventCount, attached, workspace?, warnings }`.
 */
export async function createImportedSession(ctx, plan, options = {}) {
  const sessions = ctx.get('sessions')
  const persistence = ctx.get('sessionPersistence')
  const captured = optionalServices.get(ctx) ?? {}
  const sessionData = captured.sessionData ?? ctx.get('sessionData')
  const agents = captured.agents ?? ctx.get('agents')
  // DSH 0.4+ creates a Session from SessionData: `sessionData.create` validates
  // the header and seed, then `agents.createFromData` takes ownership of the
  // data, persists it and publishes the agent; disposing the handle keeps the
  // stored session. Older hosts still expose `sessions.create`.
  const legacy =
    sessions !== undefined &&
    typeof sessions.create === 'function' &&
    persistence !== undefined &&
    typeof persistence.create === 'function'
  const modern =
    sessionData !== undefined &&
    typeof sessionData.create === 'function' &&
    agents !== undefined &&
    typeof agents.createFromData === 'function'
  if (!legacy && !modern) {
    throw new ImportError(
      'no-sessions',
      '宿主没有可用的会话创建服务（需要 sessionData + agents，或旧版的 sessions + sessionPersistence）',
      503,
    )
  }

  const { header, events } = plan
  const warnings = [...(plan.warnings ?? [])]

  const baseHeader = {
    version: header.version ?? SESSION_FORMAT_VERSION,
    id: header.id,
    createdAt: header.createdAt,
    ...header.cwd === undefined ? {} : { cwd: header.cwd },
    isSeeded: false,
  }

  // Honour a recorded parent only when it resolves to a live session here.
  // Otherwise strip the link so the new session opens as an ordinary root
  // rather than referencing a parent that does not exist in this profile.
  let parentFields = {}
  if (typeof header.parentSession === 'string' && header.parentSession !== '') {
    const parentId = findLocalParent(sessions, header.parentSession)
    if (parentId === undefined) {
      warnings.push(`原会话是子会话，但父会话 ${header.parentSession} 不在本机，已作为独立会话导入`)
    } else {
      parentFields = { parentSession: parentId }
      if (typeof header.origin === 'string' && header.origin !== '') parentFields.origin = header.origin
      if (Number.isInteger(header.delegationDepth) && header.delegationDepth > 0) {
        parentFields.delegationDepth = header.delegationDepth
      }
    }
  }
  const linked = Object.keys(parentFields).length > 0
  const rejection = (error) =>
    new ImportError('rejected', `宿主拒绝了这份事件流：${error instanceof Error ? error.message : String(error)}`, 422)
  const createOptions = (seed) => ({
    seed,
    ...options.signal === undefined ? {} : { signal: options.signal },
  })

  if (legacy) {
    const plainMeta = {
      createdAt: baseHeader.createdAt,
      ...baseHeader.cwd === undefined ? {} : { cwd: baseHeader.cwd },
    }
    const meta = { ...plainMeta, ...parentFields }
    let session
    try {
      session = sessions.create(header.id, { seed: events, meta })
    } catch (error) {
      // A host may refuse a parented header even when the parent is present.
      // Fall back to a root session rather than losing the import.
      if (linked) {
        warnings.push(`宿主不接受子会话头（${error instanceof Error ? error.message : String(error)}），已作为独立会话导入`)
        try {
          session = sessions.create(header.id, { seed: events, meta: plainMeta })
        } catch (second) {
          throw rejection(second)
        }
      } else {
        throw rejection(error)
      }
    }

    const handle = await persistence.create(session.header, { inheritedEventCount: 0 })
    try {
      await handle.append(session.snapshotEvents())
    } finally {
      await handle.close()
    }
  } else {
    const headerForCreate = linked ? { ...baseHeader, ...parentFields } : baseHeader
    let data
    try {
      data = await sessionData.create(headerForCreate, createOptions(events))
    } catch (error) {
      if (linked) {
        warnings.push(`宿主不接受子会话头（${error instanceof Error ? error.message : String(error)}），已作为独立会话导入`)
        try {
          data = await sessionData.create(baseHeader, createOptions(events))
        } catch (second) {
          throw rejection(second)
        }
      } else {
        throw rejection(error)
      }
    }
    try {
      const handle = await agents.createFromData(data, options.signal === undefined ? {} : { signal: options.signal })
      await handle.dispose()
    } catch (error) {
      throw rejection(error)
    }
  }

  let attach = { attached: false }
  if (options.attach !== false) {
    attach = await attachToWorkspace(ctx, header)
    if (attach.attached === false && attach.reason !== undefined) warnings.push(attach.reason)
  }

  return { sessionId: header.id, eventCount: events.length, attached: attach.attached, workspace: attach.workspace, warnings }
}

/**
 * Rewrite every attachment reference in `events` through `idMap`.
 *
 * Import writes the bytes back through the attachment store, which may hand out
 * a fresh `attachmentId` (content-addressed in practice, but not by contract).
 * Any event citing the old id is updated in place so the replayed session points
 * at bytes that exist on this machine.
 *
 * @param events - parsed event objects (mutated in place).
 * @param idMap - `Map<oldAttachmentId, newAttachmentId>`.
 * @returns the same `events` array.
 */
export function rewriteAttachmentRefs(events, idMap) {
  if (idMap.size === 0) return events
  const seen = new WeakSet()
  const walk = (value) => {
    if (value === null || typeof value !== 'object') return
    if (seen.has(value)) return
    seen.add(value)
    if (Array.isArray(value)) {
      for (const item of value) walk(item)
      return
    }
    if (typeof value.attachmentId === 'string' && idMap.has(value.attachmentId)) {
      value.attachmentId = idMap.get(value.attachmentId)
    }
    for (const key of Object.keys(value)) walk(value[key])
  }
  for (const event of events) walk(event)
  return events
}

/**
 * Write the assets of an exported ZIP back into the host attachment store.
 *
 * @param ctx - host context.
 * @param entries - `Map<path, Buffer>` from `readZip`.
 * @param manifest - the parsed `assets.json` array.
 * @returns `{ idMap, imported, skipped }`.
 */
export async function importZipAssets(ctx, entries, manifest) {
  const store = ctx.get('attachments')
  const idMap = new Map()
  let imported = 0
  let skipped = 0
  for (const item of Array.isArray(manifest) ? manifest : []) {
    if (item === null || typeof item !== 'object') continue
    const bytes = entries.get(String(item.path ?? ''))
    if (bytes === undefined) { skipped += 1; continue }
    const mediaType = typeof item.mediaType === 'string' ? item.mediaType : ''
    const name = typeof item.name === 'string' && item.name !== '' ? item.name : undefined
    // Mirror the store's own image/file decision: its advertised media types win,
    // otherwise the declared type family is the only signal.
    const imageTypes = store && store.imageLimits && Array.isArray(store.imageLimits.mediaTypes) ? store.imageLimits.mediaTypes : null
    const asImage = mediaType !== '' && typeof store?.saveImage === 'function' &&
      (imageTypes === null ? mediaType.startsWith('image/') : imageTypes.includes(mediaType))
    try {
      let ref
      if (asImage) {
        ref = await store.saveImage(name === undefined ? { data: bytes, mediaType } : { data: bytes, mediaType, name })
      } else if (typeof store?.saveFile === 'function') {
        ref = await store.saveFile(name === undefined ? { data: bytes } : { data: bytes, name })
      }
      if (ref !== undefined && ref !== null && typeof ref.attachmentId === 'string' && typeof item.attachmentId === 'string' && item.attachmentId !== '') {
        idMap.set(item.attachmentId, ref.attachmentId)
        imported += 1
      } else {
        skipped += 1
      }
    } catch {
      // A refused upload (size, media type, unwritable root) leaves the image
      // unresolved rather than aborting the whole import.
      skipped += 1
    }
  }
  return { idMap, imported, skipped }
}
