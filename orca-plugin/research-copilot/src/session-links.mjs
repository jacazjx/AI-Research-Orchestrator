// Orca 1.4 desktop exposes session.tabs and agentSession.options through
// its bundled CLI client. No transcript or provider credentials are needed.
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

let localClient
export function desktopClient(cli) {
  if (localClient) return localClient
  const resources = [process.resourcesPath, path.join(path.dirname(process.execPath), 'resources')]
  if (path.isAbsolute(cli) && /^orca(?:\.exe)?$/i.test(path.basename(cli))) {
    resources.push(path.resolve(path.dirname(cli), '..'))
  }
  const entry = resources.filter(Boolean)
    .map(dir => path.join(dir, 'app.asar.unpacked', 'out', 'cli', 'runtime', 'client.js'))
    .find(file => fs.existsSync(file))
  if (!entry) throw new Error('当前 Orca 版本未提供本机会话接口')
  const { RuntimeClient } = createRequire(import.meta.url)(entry)
  localClient = new RuntimeClient(undefined, 3500, null, null)
  return localClient
}

function cleanId(id) {
  return (id || '').replace(/^orca_session_id:/, '')
}

async function inventory(client, workspaceId, slots) {
  const { result: snapshot } = await client.call('session.tabs.list', { worktree: workspaceId })
  const chats = new Map(snapshot.tabs.filter(tab => tab.type === 'agent-session').map(tab => [cleanId(tab.sessionId), tab]))
  const terminals = new Map(), states = new Map()
  const needsTerminal = slots.some(slot => !chats.has(cleanId(slot.session_id)))
  const needsAgents = needsTerminal || slots.some(slot => slot.task_id && !chats.get(cleanId(slot.session_id))?.chatStatus?.state)
  const worktreeId = snapshot.worktree
  const [agents, terms] = await Promise.all([
    needsAgents && client.call('agent.list', { worktreeId }).catch(() => null),
    needsTerminal && client.call('terminal.list', { worktree: worktreeId, includeVisualLayouts: false }).catch(() => null)
  ])
  const rows = agents?.result?.agents || []
  for (const agent of rows) {
    if (agent.orcaSessionId) states.set(cleanId(agent.orcaSessionId), agent.state)
  }
  if (terms) {
    for (const term of terms?.result.terminals || []) {
      if (term.worktreeId !== worktreeId || !term.connected) continue
      const agent = rows.find(a => a.kind === 'terminal' &&
        a.paneKey === term.tabId + ':' + term.leafId)
      const target = { handle: term.handle, agent: agent?.agent || term.agentIdentity || null,
        model: agent?.model || term.model || null, sessionId: cleanId(agent?.orcaSessionId), state: agent?.state }
      terminals.set(term.handle, target)
      if (target.sessionId) terminals.set(target.sessionId, target)
    }
  }
  return { snapshot, chats, terminals, states, incomplete: needsTerminal && (!terms || !agents) }
}

function resolve(inv, slot) {
  const sid = cleanId(slot.session_id)
  const chat = sid && inv.chats.get(sid)
  if (chat) return { chat }
  const terminal = inv.terminals.get(sid || slot.terminal_handle)
  if (terminal && (!sid || sid === terminal.sessionId)) return { terminal }
  return {}
}

const models = new Map()
async function chatModel(client, chat) {
  const id = chat.sessionId
  const cached = models.get(id)
  if (cached && cached.expires > Date.now()) return cached.value
  try {
    const { result } = await client.call('agentSession.options', { sessionId: id })
    const model = result.current?.model || null
    const option = result.models?.find(row => row.id === model)
    const value = { agent: chat.agent || null, model, modelLabel: option?.label || model }
    models.set(id, { value, expires: Date.now() + 30000 })
    return value
  } catch {
    return cached?.value || { model: null, modelLabel: null }
  }
}

// Only enrich the panel response. Role assignments change independently of
// sessions, and must never be presented as the actual model for an older chat.
export async function describeSessions(client, workspaceId, directory) {
  const slots = Object.values(directory).flat()
  if (!slots.length) return
  const inv = await inventory(client, workspaceId, slots)
  await Promise.all(slots.map(async slot => {
    const { chat, terminal } = resolve(inv, slot)
    // Read turn state on every refresh. A cancelled turn can leave its tab open.
    const state = chat?.chatStatus?.state || terminal?.state || inv.states.get(cleanId(slot.session_id))
    // Orca rejects the entire panel response for an explicit undefined value.
    if (state == null) delete slot.agentState
    else slot.agentState = state
    if (chat) {
      Object.assign(slot, { agent: chat.agent || null, ...await chatModel(client, chat),
        available: true, selected: chat.id === inv.snapshot.activeTabId })
    } else if (terminal) {
      Object.assign(slot, { agent: terminal.agent, model: terminal.model, available: true })
    } else {
      Object.assign(slot, models.get(cleanId(slot.session_id))?.value)
      if (inv.incomplete) delete slot.available
      else slot.available = false
      slot.selected = false
    }
  }))
}

// Refresh the inventory at click time. Never create a session or send a prompt.
export async function openSession(client, workspaceId, slot) {
  const inv = await inventory(client, workspaceId, [slot])
  const { chat, terminal } = resolve(inv, slot)
  if (chat) {
    // The list can already highlight this session while the desktop shows another chat.
    await client.call('session.tabs.activate', {
      worktree: inv.snapshot.worktree, tabId: chat.id, navigation: 'host'
    })
    // Activation can return the previous tab before the desktop publishes the change.
    for (const delay of [100, 180, 300, 500, 800]) {
      await new Promise(resolve => setTimeout(resolve, delay))
      const { result: tabs } = await client.call('session.tabs.list', { worktree: workspaceId })
      if (tabs.worktree === inv.snapshot.worktree && tabs.activeTabId === chat.id) return { ok: true }
    }
  } else if (terminal) {
    const { result } = await client.call('terminal.focus', { terminal: terminal.handle, navigation: 'host' })
    if (result.focus?.navigated) return { ok: true }
  } else return { ok: false, message: '当前工作区找不到这个会话，可能已关闭。' }
  return { ok: false, message: 'Orca 未确认切换到目标会话，请刷新后重试。' }
}
