// Append compact snapshots to the existing handoff event. Replaying an event
// never reopens mutable result files or infers a past prediction from later data.
import fs from 'node:fs'
import path from 'node:path'
import { checkClosedComparison } from './decisions.mjs'

export const researchRoles = new Set(['idea_proposer','novelty_critic','experiment_coder',
  'experiment_critic','analysis_coder','analysis_critic'])

function requireValue(ok, message) {
  if (!ok) throw new Error(message)
}

function required(data, keys) {
  for (const key of keys) requireValue(typeof data?.[key] === 'string' && data[key].trim(),
    '请按 rules/claims.md 填写 ' + key)
}

function proposal(data, id, nodes) {
  const route = data.route
  required(route, ['problem','mechanism','change'])
  required(data, ['expected'])
  const problem = route.problem.trim(), mechanism = route.mechanism.trim()
  const {change, alternatives = [], retry} = route
  requireValue(Array.isArray(alternatives) && alternatives.every(x => typeof x === 'string' && x.trim()),
    'alternatives 只列尚未验证的机制名称，没有时用空数组')
  requireValue(Array.isArray(data.parents) && data.parents.every(x => typeof x === 'string' && x.trim()),
    '请列出 parents，起点用 ["baseline"]')
  const parents = [...new Set(data.parents.filter(x => x !== id && x !== 'baseline'))]
  const prior = nodes.findLast(n => n.problem === problem && n.mechanism === mechanism)
  if (prior) requireValue(typeof retry === 'string' && retry.trim(),
    '已尝试同一机制 ' + prior.id + '，请用 route.retry 说明新证据或关键条件发生了什么变化')
  const old = nodes.find(n => n.id === id)
  requireValue(!old?.mechanism || (old.problem === problem && old.mechanism === mechanism),
    '同一编号只能修订原机制，换问题或机制请用新 idea_id 并标明 parents')
  return {kind:'proposal', id, problem, mechanism, change, parents, alternatives,
    expected:data.expected, ...(prior && {previous:prior.id}), ...(retry && {retry})}
}

function assessment(task, data, next, change) {
  const a = data.assessment
  required(a, ['basis','action','reason','actual','match'])
  const {basis,action,reason,actual,match,revisit} = a
  const {outcome} = data
  const valid = basis === 'valid'
  requireValue(!task.testScope || task.testScope === data.scope, '实验范围 scope 必须与工程师交审时一致')
  const outcomes = {bug:['invalid'], mismatch:['invalid'], truncated:['inconclusive'],
    uncertain:['inconclusive'], valid:['negative','supported']}
  requireValue(outcomes[basis]?.includes(outcome), '请对齐 assessment.basis 和 outcome，区分实现错误、条件偏差、训练中断、证据不足和有效比较')
  requireValue(['aligned','opposite','mixed','unknown'].includes(match) && (valid || match === 'unknown'),
    'match 取 aligned、opposite、mixed、unknown，证据不足或无效时只能用 unknown')
  const reading = task.inquiry?.reading
  if (action === 'hold') required(a,['revisit'])
  if (action === 'close') requireValue(valid && outcome === 'negative' && match !== 'unknown' &&
    data.scope === 'fullset' && task.testScope === 'fullset' && !task.explore && !reading?.issues?.length,
    '关闭须有同条件正式负结果，短程、探索、条件偏差或证据不足只能补证或暂存')
  const advancing = next.some(t => t.role !== 'idea_proposer')
  const pivot = next.some(t => t.role === 'idea_proposer')
  requireValue(action === 'continue' ? advancing && !next.some(t => t.role === 'idea_proposer' && t.idea_id === task.idea_id) :
    action === 'redesign' ? valid && pivot && !advancing :
    ['hold','close'].includes(action) && !advancing &&
      (change.action === 'stop' || pivot && next.every(t => t.idea_id !== task.idea_id)),
    '方向决定与去向不一致。继续交实验或分析，重构交构思，暂存或关闭请换新编号或结束冗余分支')
  if (basis === 'truncated' && action === 'continue') {
    requireValue(next.every(t => t.role === 'experiment_coder'), '验证中断需先补足比较或暂存，不能直接交分析')
  }
  if (['bug','mismatch'].includes(basis) && action === 'continue') {
    const fix = basis === 'bug' ? 'implementation' : 'design'
    requireValue(next.every(t => t.fix?.kind === fix), '请按原因退回修复，fix.kind=' + fix)
  }
  return {kind:'assessment', id:task.idea_id, basis, action, reason, actual, match, outcome,
    ...(data.scope && {scope:data.scope}), ...(action === 'hold' && {revisit}),
    ...(reading && {comparison:reading.comparison, source:reading.evidence, locator:reading.locator})}
}

export function explorationRecords(root, task, next, change, nodes, project, target) {
  const id = task.idea_id
  const tracked = nodes.some(n => n.id === id && n.mechanism)
  const stopped = change.action === 'stop'
  const records = []
  const read = file => {
    if (file !== 'artifacts/' + task.id + '/result.json') return {}
    const result = JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'))
    requireValue(result.task_id === task.id && result.role === task.role && result.idea_id === id,
      '探索记录与当前任务、角色或候选不一致')
    return result.data || {}
  }
  if (!stopped && ['idea_proposer','novelty_critic'].includes(task.role)) {
    for (const child of next) {
      const record = read(child.evidence)
      const data = record.candidates ? record.candidates[child.idea_id] : record
      if (task.role === 'idea_proposer' && child.role === 'novelty_critic') {
        requireValue(data && (data.candidate_id || id) === child.idea_id, '每个候选分别填写对应编号的构思，见 rules/claims.md')
        const row = proposal(data, child.idea_id, [...nodes, ...records])
        if (task.pivot?.idea_id && task.pivot.idea_id !== row.id) row.from = task.pivot.idea_id
        records.push(row)
      } else if (task.role === 'novelty_critic' && child.inquiry?.novelty) {
        const n = child.inquiry.novelty
        if (data.route && !nodes.some(row => row.id === child.idea_id && row.mechanism)) {
          records.push(proposal(data,child.idea_id,nodes))
        }
        records.push({kind:'review', id:child.idea_id, action:'continue', reason:n.difference,
          expected:n.distinguishing_test, source:n.closest_work, locator:n.locator})
      } else if (task.role === 'novelty_critic' && child.role === 'idea_proposer' && tracked) {
        records.push({kind:'review', id, action:'redesign',
          reason:record.rejection_criteria?.join('、') || record.overlap || change.message || '查新退回'})
      }
    }
  } else if (task.role === 'experiment_critic') {
    const data = read(change.evidence)
    if (tracked || data.assessment) {
      const step = assessment(task,data,next,change)
      if (step.action === 'close') checkClosedComparison(project,target,task,data,change.evidence)
      records.push(step)
    }
  } else if (task.role === 'experiment_coder' && !stopped) {
    const data = read(change.evidence)
    if (data.tuning) {
      required(data,['tuning'])
      records.push({kind:'tuning', id, change:data.tuning})
    }
  } else if (task.role === 'analysis_critic' && !stopped) {
    const value = read(change.evidence).value
    if (value && !next.some(t => t.fix)) {
      const findings = value.findings || []
      records.push({kind:'finding', id, reason:value.headline,
        action:value.decision === 'rethink' ? 'redesign' : 'continue',
        findings:findings.map(({id,status,observation,conclusion,evidence,locator}) =>
          ({id,status,observation,conclusion,evidence,locator}))})
    }
  }
  return records
}

export function exploration(events) {
  const byId = new Map()
  for (const event of events) {
    for (const entry of event.exploration || []) {
      const node = byId.get(entry.id) || {id:entry.id, parents:[], steps:[]}
      if (entry.kind === 'proposal') {
        if (!node.mechanism) node.parents = entry.parents
        if (entry.from) node.from = entry.from
        Object.assign(node, {problem:entry.problem, mechanism:entry.mechanism, action:'pending',
          reason:entry.change, expected:entry.expected})
        delete node.revisit
      } else if (entry.action) {
        node.action = entry.action
        node.reason = entry.reason
        if (entry.revisit) node.revisit = entry.revisit
        else delete node.revisit
        if (!node.expected && entry.expected) node.expected = entry.expected
      }
      node.rev = event.rev
      node.steps.push({...entry, rev:event.rev, task:event.task, evidence:event.evidence})
      byId.set(node.id,node)
    }
  }
  const nodes = [...byId.values()]
  const problems = new Map()
  for (const n of nodes) {
    for (const s of n.steps.filter(s => s.kind === 'proposal')) {
      const choices = problems.get(s.problem) || new Map()
      for (const name of s.alternatives) if (!choices.has(name)) choices.set(name,[])
      if (!choices.has(s.mechanism)) choices.set(s.mechanism,[])
      const ids = choices.get(s.mechanism)
      if (!ids.includes(n.id)) ids.push(n.id)
      problems.set(s.problem,choices)
    }
  }
  return {nodes, problems:[...problems].map(([problem,choices]) => ({problem,
    choices:[...choices].map(([mechanism,ids]) => ({mechanism,ids}))}))}
}

// Exact lineage first. A related old observation should survive many unrelated
// recent handoffs. Chinese bigrams and whole words only break relevance ties.
function terms(s) {
  const words = new Set()
  for (const m of (s || '').toLowerCase().matchAll(/[a-z0-9_]+|(?=([\u3400-\u9fff]{2}))/g)) words.add(m[1] || m[0])
  return words
}

export function relevantHistory(task, request, {nodes,problems}, lessons) {
  const byId = new Map(nodes.map(n => [n.id,n]))
  const focus = byId.get(task.idea_id) || byId.get(task.pivot?.idea_id)
  const parents = new Set([...(focus?.parents || []),focus?.from,task.pivot?.idea_id].filter(Boolean))
  const query = terms([request,focus?.problem,focus?.mechanism,task.pivot?.objection].join(' '))
  function rank(id, description) {
    const n = byId.get(id)
    const family = id === task.idea_id ? 6 : parents.has(id) ? 5 :
      n && n.mechanism && n.mechanism === focus?.mechanism ? 4 :
      n && n.parents.some(p => parents.has(p)) ? 3 :
      n && n.problem && n.problem === focus?.problem ? 2 : 0
    const words = terms(description)
    let common = 0
    for (const word of words) if (query.has(word)) common++
    return family + common / Math.max(1,query.size + words.size - common)
  }
  const order = (a,b) => b.rank - a.rank || b.rev - a.rev
  const cards = nodes.map(n => ({n,rev:n.rev,rank:rank(n.id,[n.problem,n.mechanism,n.reason].join(' '))}))
    .filter(x => x.rank > 0 || !focus).sort(order).slice(0,4).map(({n}) => {
      const {id,problem,mechanism,action,reason,expected,revisit,steps} = n
      const latest = steps.findLast(s => s.kind === 'assessment' || s.kind === 'proposal')
      const result = latest?.kind === 'assessment' && latest
      return {id,problem,mechanism,action,reason,expected,revisit,
        ...(result && {basis:result.basis, actual:result.actual, match:result.match, scope:result.scope,
          result:result.evidence}), evidence:steps.at(-1).evidence}
    })
  const memories = lessons.map((lesson,rev) => ({lesson,rev,rank:rank(lesson.idea_id,lesson.observation+' '+lesson.takeaway)}))
    .filter(x => x.rank > 0).sort(order).slice(0,3).map(x => x.lesson)
  const open = problems.filter(p => cards.some(c => c.problem === p.problem))
    .flatMap(p => p.choices.filter(c => !c.ids.length).map(c => ({problem:p.problem,mechanism:c.mechanism}))).slice(0,4)
  return {cards,open,lessons:memories}
}
