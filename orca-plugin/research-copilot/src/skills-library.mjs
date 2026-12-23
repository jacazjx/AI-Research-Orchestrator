// Local, reversible skill-catalog overrides shared by the Dashboard and new studies.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const MAX_COUNT = 200
const MAX_SKILL_BYTES = 128 * 1024
const MAX_LIBRARY_BYTES = 2 * 1024 * 1024
const SKILL_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const FIELDS = ['id', 'title', 'description', 'version', 'source', 'license', 'body']

function defaultPool() {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'skills')
}

export function skillPoolDir() {
  return process.env.RESEARCH_COPILOT_SKILL_POOL || defaultPool()
}

export function skillLibraryPath() {
  return process.env.RESEARCH_COPILOT_SKILL_LIBRARY || path.join(os.homedir(), '.researchcopilot', 'skills-library.json')
}

function readJson(file, limit) {
  const raw = fs.readFileSync(file)
  if (raw.length > limit) throw new Error('技能库或表单内容过大')
  return JSON.parse(raw.toString('utf8'))
}

function cleanSkill(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('技能格式不正确')
  const out = {}
  for (const name of FIELDS) {
    const value = data[name]
    if (typeof value !== 'string' || !value.trim()) throw new Error('请填写 ' + name)
    if (Buffer.byteLength(value, 'utf8') > (name === 'body' ? MAX_SKILL_BYTES : 600)) {
      throw new Error(name + ' 太长')
    }
    out[name] = name === 'body' ? value : value.trim()
  }
  if (out.id.length > 70 || !SKILL_ID.test(out.id)) {
    throw new Error('技能 ID 只允许小写字母、数字与连字符')
  }
  return out
}

function loadPool(poolDir) {
  const index = path.join(poolDir, 'index.json')
  if (!fs.existsSync(index)) return new Map()
  const { skills = [] } = readJson(index, MAX_LIBRARY_BYTES)
  const map = new Map()
  for (const entry of skills) {
    const file = path.join(poolDir, entry.path || (entry.id + '/SKILL.md'))
    if (!fs.existsSync(file)) continue
    const body = fs.readFileSync(file, 'utf8')
    map.set(entry.id, { ...entry, body })
  }
  return map
}

function readOverrides(file) {
  if (!fs.existsSync(file)) return {}
  const data = readJson(file, MAX_LIBRARY_BYTES)
  const rows = data && typeof data === 'object' && data.schema_version === 1 ? data.overrides : null
  if (!rows || typeof rows !== 'object' || Array.isArray(rows) || Object.keys(rows).length > MAX_COUNT) {
    throw new Error('技能库格式不正确')
  }
  for (const [slug, row] of Object.entries(rows)) {
    if (slug.length > 70 || !SKILL_ID.test(slug) || !row || typeof row !== 'object' || Array.isArray(row)) {
      throw new Error('技能库包含无效 ID 或记录')
    }
    for (const key of ['enabled', 'deleted']) {
      if (key in row && typeof row[key] !== 'boolean') throw new Error('技能状态格式不正确')
    }
    if ('definition' in row) {
      if (cleanSkill(row.definition).id !== slug) throw new Error('技能定义与 ID 不匹配')
    }
  }
  return rows
}

function writeOverrides(file, rows) {
  const text = JSON.stringify({ schema_version: 1, overrides: rows }, null, 2) + '\n'
  if (Buffer.byteLength(text, 'utf8') > MAX_LIBRARY_BYTES) throw new Error('技能库已达到容量上限')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`
  try {
    fs.writeFileSync(temp, text, 'utf8')
    fs.renameSync(temp, file)
  } finally {
    if (fs.existsSync(temp)) fs.rmSync(temp, { force: true })
  }
}

function catalog(poolDir, overrides) {
  const base = loadPool(poolDir)
  const extra = Object.keys(overrides).filter(id => !base.has(id)).sort()
  const rows = []
  for (const slug of [...base.keys(), ...extra]) {
    const patch = overrides[slug] || {}
    const def = patch.definition || base.get(slug)
    if (!def) continue
    rows.push({
      ...cleanSkill(def),
      resources: base.get(slug)?.resources || [],
      builtin: base.has(slug),
      enabled: patch.enabled ?? true,
      deleted: patch.deleted ?? false
    })
  }
  if (rows.length > MAX_COUNT) throw new Error('技能库上限为 ' + MAX_COUNT + ' 项（含已移除技能）')
  return rows
}

export function manageSkillLibrary(action, request, poolDir = skillPoolDir(), file = skillLibraryPath()) {
  if (action === 'list') {
    return { ok: true, skills: catalog(poolDir, readOverrides(file)) }
  }
  const slug = request && typeof request === 'object' ? request.id : null
  if (typeof slug !== 'string' || !SKILL_ID.test(slug) || slug.length > 70) {
    throw new Error('技能 ID 无效')
  }
  const rows = readOverrides(file)
  const current = catalog(poolDir, rows).find(row => row.id === slug)
  const existing = rows[slug] || {}
  if (action === 'save') {
    if (current && current.deleted) throw new Error('请先恢复已移除的技能')
    const definition = cleanSkill(request)
    const editing = request.editing === true
    if (editing !== Boolean(current)) throw new Error('技能列表已变化或 ID 已存在，请刷新后重试')
    rows[slug] = { ...existing, definition }
  } else {
    if (!current || (current.deleted && action !== 'restore')) throw new Error('找不到可操作的技能，请刷新')
    if (action === 'set-enabled' && typeof request.enabled === 'boolean') {
      rows[slug] = { ...existing, enabled: request.enabled }
    } else if (action === 'remove' || action === 'restore') {
      rows[slug] = { ...existing, deleted: action === 'remove' }
    } else {
      throw new Error('技能操作或状态无效')
    }
  }
  const skills = catalog(poolDir, rows)
  writeOverrides(file, rows)
  return { ok: true, skills }
}
