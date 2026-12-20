import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { apply, contacts, current, readPlan, readLessons, initialize, routesFor, WORKFLOW_ROLES as roles } from './memory.mjs'

const workflow = fs.readFileSync(new URL('../WORKFLOW.md', import.meta.url), 'utf8')

const target = { venue: 'Venue A', edition: '2026 main', direction: 'few-shot classification' }
const comparison = () => ({
  manuscript_version: 'paper-v2', target,
  rubric: { mode: 'official', source_url: 'https://example.org/guide', locator: 'Section 3',
    criteria: 'Empirical and technical contribution', scale: { 2:'weak', 4:'fair', 7:'strong' } },
  papers: Array.from({ length: 10 }, (_, i) => ({
    title: 'Reference ' + i, url: 'https://example.org/paper/' + i, doi: '10.9999/' + i,
    venue: target.venue, direction: target.direction, year: 2023 + i % 3, published: true,
    match: 'Same task', locator: 'Table 3', comparison: 'Stronger baselines than the current draft'
  })),
  synthesis: 'Recent work includes more matched baselines.'
})
function writeReview(root, task, file, data) {
  fs.writeFileSync(path.join(root, 'artifacts', task.id, file), JSON.stringify(data))
}
function score(task) {
  const dimensions = Object.fromEntries(
    ['novelty','soundness','experiments','significance','readability','reproducibility']
      .map(id => [id, { score: 3, basis: 'Table 4 compared to Reference 2' }]))
  return { task_id: task.id, role: task.role, idea_id: task.idea_id, data: {
    manuscript_version: 'paper-v2', confidence: 'Partial coverage', blocking_ids: [],
    recommendation: task.role === 'peer_reviewer' ? 'revise' : 'supplement',
    scoring: { comparison: 'comparison.json', mode: 'official', overall: '4',
      rationale: 'Missing matched controls', dimensions, confidence_level: 'medium',
      response_assessment: 'The revision clarifies the scope but the control is missing.' }
  } }
}
function finishComparison(root, task, step, index = 0) {
  if (!['peer_reviewer', 'meta_reviewer'].includes(task.role)) return 'results.md'
  writeReview(root, task, 'comparison.json', comparison())
  step('compare', {}, index)
  writeReview(root, task, 'result.json', score(task))
  return 'artifacts/' + task.id + '/result.json'
}

function create(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-memory-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const routes = routesFor(workflow, roles)
  fs.writeFileSync(path.join(root, 'WORKFLOW.md'), workflow)
  initialize(root, routes)
  const step = (action, fields = {}, index = 0) => {
    const s = current(root), task = s.tasks[index]
    return apply(root, { action, rev: s.rev, task: task?.id, actor: task?.role || 'session',
      role: task?.role, message: 'reason', evidence: 'results.md', ...fields })
  }
  const pass = (...next) => step('handoff', { next: next.map((role, i) => ({
    role, request: 'evaluate', idea_id: 'candidate-' + i
  })) })
  return { root, step, pass, routes }
}

test('all 16 roles have a path from the user and a path to delivery', () => {
  assert.equal(Object.keys(roles).length, 16)
  const routes = routesFor(workflow, roles)
  assert.deepEqual(routes.human, ['limitation_extractor'])
  assert.throws(() => routesFor(workflow.replace(/^.*结论成立.*outputs.*$/m, ''), roles), /无法通向交付/)
  assert.throws(() => routesFor(workflow.replace(/^.*改造候选.*$/m, '').replace(/^.*成功与失败的经验.*$/m, ''), roles), /无法到达/)
})

test('direct neighbors can ask in either direction while a reverse handoff stays forbidden', t => {
  const { root, step, pass } = create(t)
  fs.writeFileSync(path.join(root, 'roles.json'), JSON.stringify({
    limitation_extractor: { contacts: [{ role: 'meta_reviewer' }] }
  }))
  assert.deepEqual(contacts(root, 'limitation_extractor').map(peer => peer.role), ['novelty_checker'])
  const graph = workflow.replace('human --> limitation_extractor',
    'human --> limitation_extractor\n  novelty_checker --> subset_critic\n  novelty_checker --> subset_critic')
  fs.writeFileSync(path.join(root, 'WORKFLOW.md'), graph)
  const peers = contacts(root, 'subset_critic')
  assert.equal(peers.filter(p => p.role === 'novelty_checker').length, 1)
  const upstream = peers.find(p => p.role === 'novelty_checker')
  assert.ok(upstream.upstream && !upstream.downstream)
  step('claim')
  step('brief', { title: 'Reverse question', research_goal: '验证初始问题' })
  pass('novelty_checker')
  step('claim')
  pass('subset_critic')
  step('claim')
  assert.throws(() => pass('novelty_checker'), /没有这条交接路径/)
  fs.writeFileSync(path.join(root, 'WORKFLOW.md'), workflow)
  assert.ok(!contacts(root, 'subset_critic').some(p => p.role === 'novelty_checker'))
})

for (const role of ['peer_reviewer', 'meta_reviewer']) {
  test(role + ' scores only after a venue-specific, multi-year comparison', t => {
    const { root, step, pass } = create(t)
    fs.writeFileSync(path.join(root, 'WORKFLOW.md'), workflow.replace('human --> limitation_extractor',
      'human --> limitation_extractor\n  limitation_extractor --> ' + role))
    step('claim')
    step('brief', { title: 'Paper', research_goal: 'Classify tables' })
    pass(role)
    const task = step('claim').tasks[0]
    const handoff = () => step('handoff', { evidence: 'artifacts/' + task.id + '/result.json',
      next: [{ role: role === 'peer_reviewer' ? 'rebuttal_planner' : 'meta_idea_refiner', idea_id:'A', request:'Check' }] })
    const compare = data => {
      writeReview(root, task, 'comparison.json', data)
      return step('compare')
    }
    assert.throws(handoff, /先用 compare/)
    assert.throws(() => compare(comparison()), /确认投稿目标/)
    step('wait', { message: 'Target?' })
    step('answer', { user_confirmed:true, review_target:target })
    for (const [change, reason] of [
      [c => c.papers.pop(), /10 篇/],
      [c => c.papers[0].title = 'Reference 1', /重复/],
      [c => c.papers[0].doi = 'https:\/\/doi.org\/10.9999\/1', /重复/],
      [c => c.papers[0].url = c.papers[1].url + '#intro', /重复/],
      [c => c.papers[0].direction = ' ', /实际研究方向/],
      [c => c.papers[0].match = '', /可比理由/],
      [c => { c.papers[0].direction = 'other'; c.papers.pop() }, /10 篇/],
      [c => c.papers[0].venue = 'Venue B', /目标场所/],
      [c => c.papers[0].published = false, /正式发表/],
      [c => c.papers.forEach(p => p.year = 2024), /两个发表年份/],
      [c => c.papers[0].comparison = '', /质量比较/],
      [c => c.rubric.mode = 'simulation', /模拟评分/],
    ]) {
      const data = comparison()
      change(data)
      assert.throws(() => compare(data), reason)
    }
    const data = comparison()
    // Sparse topics may have only a few, or even no, papers at this venue.
    const sameTopic = role === 'peer_reviewer' ? 6 : 0
    for (const paper of data.papers.slice(sameTopic)) {
      paper.direction = 'machine translation'
      paper.match = 'Both studies compare matched compute budgets'
      paper.comparison = 'The reference also reports uncertainty across seeds'
    }
    data.synthesis = sameTopic + ' in topic, ' + (10 - sameTopic) + ' other papers on evidence quality'
    if (role === 'meta_reviewer') Object.assign(data.rubric, {
      mode:'simulation', reason:'Qualitative only', scale:{1:'poor',2:'weak',3:'average',4:'strong',5:'excellent'}
    })
    const result = score(task)
    writeReview(root, task, 'result.json', result)
    assert.throws(() => compare(data), /写评分结果前/)
    fs.unlinkSync(path.join(root, 'artifacts', task.id, 'result.json'))
    compare(data)
    assert.deepEqual(readPlan(root).review_target, target)
    step('plan', { user_confirmed:true, review_target:{ ...target, edition:'2026 other track' }, request:'Compare again' })
    assert.throws(handoff, /先用 compare/)
    assert.throws(() => compare(data), /投稿目标不一致/)
    step('plan', { user_confirmed:true, review_target:target, request:'Compare original track' })
    compare(data)
    result.data.scoring.mode = data.rubric.mode
    const save = () => writeReview(root, task, 'result.json', result)
    result.data.scoring.overall = '6'
    save()
    assert.throws(handoff, /评分量表/)
    result.data.scoring.overall = '4'
    result.data.scoring.dimensions.readability.score = 0
    save()
    assert.throws(handoff, /readability/)
    result.data.scoring.dimensions.readability.score = 3
    result.data.manuscript_version = 'v1'
    save()
    assert.throws(handoff, /版本/)
    result.data.manuscript_version = data.manuscript_version
    if (role === 'meta_reviewer') {
      result.data.scoring.response_assessment = ''
      save()
      assert.throws(handoff, /回应/)
      result.data.scoring.response_assessment = 'The clarified method resolves R2.'
    } else {
      result.data.recommendation = 'accept'
      result.data.issues = [{ severity:'major', category:'readability' }]
      save()
      assert.throws(handoff, /可读性/)
      result.data.recommendation = 'revise'
    }
    save()
    assert.equal(handoff().next.length, 1)
  })
}

test('each feedback loop rejoins the study and a parallel candidate cannot finish it early', t => {
  const { root, pass, step, routes } = create(t)
  step('claim')
  step('brief', { title: 'Feedback', review_target: target, research_goal: '验证初始问题' })
  const visited = new Set()
  const walk = sequence => {
    for (const to of sequence.split(' ')) {
      const task = current(root).tasks[0]
      visited.add(task.role + '>' + to)
      const evidence = finishComparison(root, task, step)
      step('handoff', { evidence, next: [{role: to, request: 'evaluate', idea_id: 'candidate-0'}] })
      step('claim')
    }
  }
  walk('novelty_checker limitation_extractor novelty_checker subset_coding subset_critic subset_coding subset_critic')
  walk('idea_evolver subset_coding subset_critic fullset_coding fullset_critic fullset_coding fullset_critic')
  walk('idea_evolver subset_coding subset_critic fullset_coding fullset_critic')
  walk('ablation_planner ablation_coding ablation_critic fullset_coding fullset_critic')
  walk('ablation_planner ablation_coding ablation_critic initial_drafter paper_enhancer peer_reviewer rebuttal_planner')
  walk('paper_enhancer peer_reviewer rebuttal_planner meta_reviewer meta_idea_refiner ablation_coding ablation_critic')
  walk('fullset_coding fullset_critic')
  const fork = pass('ablation_planner', 'idea_evolver')
  assert.equal(fork.tasks.length, 2)
  step('claim', {}, 1)
  step('wait', {}, 1)
  step('claim')
  step('handoff', { next: [{ role: 'ablation_coding', request: 'check', idea_id: 'A' }] })
  const main = 'ablation_coding ablation_critic initial_drafter paper_enhancer peer_reviewer rebuttal_planner meta_reviewer meta_idea_refiner'.split(' ')
  for (const [i, role] of main.entries()) {
    const s = step('claim', {}, 1)
    assert.equal(s.tasks[1].role, role)
    assert.equal(s.status, 'waiting_approval')
    if (i + 1 < main.length) step('handoff', { evidence: finishComparison(root, s.tasks[1], step, 1), next: [{ role: main[i + 1], request: 'check', idea_id: 'A' }] }, 1)
  }
  assert.equal(step('deliver', {}, 1).status, 'waiting_approval')
  assert.equal(step('answer').status, 'running')
  const end = step('stop')
  assert.equal(end.status, 'completed')
  assert.deepEqual(end.outputs, { A: 'results.md' })
  assert.deepEqual(readPlan(root).steps, {})
  assert.equal(readPlan(root).research_goal, '验证初始问题')
  assert.deepEqual(readLessons(root), [])
  assert.equal(end.tasks.length, 0)
  assert.throws(() => step('claim'), /已结束/)
  for (const role of Object.keys(roles)) for (const dest of routes[role]) {
    if (dest !== 'outputs') assert.ok(visited.has(role + '>' + dest), role + '>' + dest)
  }
})

test('only one session can claim a task, and interruption preserves the original task', async t => {
  const { root, step, pass } = create(t)
  const cli = fileURLToPath(new URL('./state.mjs', import.meta.url))
  fs.copyFileSync(cli, path.join(root, 'state.mjs'))
  fs.copyFileSync(new URL('./review.mjs', import.meta.url), path.join(root, 'review.mjs'))
  fs.copyFileSync(new URL('./memory.mjs', import.meta.url), path.join(root, 'memory.mjs'))
  const claims = await Promise.allSettled(['one','two'].map(actor =>
    promisify(execFile)(process.execPath, ['state.mjs','claim','t0','limitation_extractor','0'],
      { cwd: root, env: { ...process.env, ORCA_AGENT_SESSION_ID: actor } })))
  assert.equal(claims.filter(c => c.status === 'fulfilled').length, 1)
  assert.equal(current(root).rev, 1)
  assert.throws(() => step('stop', { actor: 'another' }), /认领者/)
  assert.throws(() => step('recover', { evidence: '' }), /依据/)
  const original = current(root).tasks[0].owner
  step('wait', { actor: original, message: '范围？' })
  assert.equal(step('recover').tasks[0].state, 'ready')
  const transferred = step('claim')
  assert.equal(transferred.status, 'waiting_approval')
  assert.equal(transferred.tasks[0].question, '范围？')
  assert.throws(() => step('answer', { actor: original }), /认领者/)
  step('answer', { message: '只做文献分析' })
  assert.throws(() => pass('novelty_checker'), /目标/)
  step('brief', { title: 'T', research_goal: '验证初始问题' })
  assert.throws(() => pass('fullset_coding'), /路径/)
  assert.throws(() => step('deliver'), /出口/)
  step('pause')
  assert.throws(() => pass('novelty_checker'), /暂停/)
  step('resume')
  const s = pass('novelty_checker')
  assert.throws(() => step('claim', { actor: 'limitation_extractor' }), /不同会话/)
  assert.equal(current(root).tasks[0].id, s.tasks[0].id)
  step('claim')
  assert.equal(step('stop').status, 'stopped')
})

test('the shared research goal survives parallel task changes and only changes upon user confirmation', t => {
  const { root, step, pass } = create(t)
  step('claim')
  assert.throws(() => step('brief', { title: '标题' }), /research_goal/)
  step('brief', { title: '标题', research_goal: '同等准确率下降低推理时间' })
  assert.throws(() => step('brief', { title: '新标题', research_goal: '改题' }), /首次/)
  pass('novelty_checker')
  step('claim')
  pass('subset_coding', 'subset_coding')
  step('claim')
  step('plan', { request: '记录耗时' })
  assert.throws(() => step('plan', { request: '改方向', research_goal: '只看准确率' }), /用户确认/)
  assert.equal(readPlan(root).research_goal, '同等准确率下降低推理时间')
  step('wait', { message: '是否只比较 CPU？' })
  assert.throws(() => step('answer', { research_goal: '修改范围' }), /用户确认/)
  step('answer', { user_confirmed: true, research_goal: '同等准确率下降低 CPU 推理时间' })
  assert.equal(readPlan(root).research_goal, '同等准确率下降低 CPU 推理时间')
  assert.deepEqual(Object.values(readPlan(root).steps), ['记录耗时', 'evaluate'])
})

test('reading a 0.3.0 plan exposes its goal without rewriting the study', t => {
  const {root} = create(t)
  const file = path.join(root, 'memory', 'plan.json')
  const old = JSON.stringify({title: '标题', goal: '目标', steps: {t0:'确认'}})
  fs.writeFileSync(file, old)
  assert.equal(readPlan(root).research_goal, '目标')
  assert.equal(fs.readFileSync(file, 'utf8'), old)
})

test('a plan replaces obsolete instructions, status forgets resolved questions, only lessons accumulate', t => {
  const { root, step, pass } = create(t)
  const dir = path.join(root, 'memory')
  step('claim')
  step('brief', { title: '旧标题', research_goal: '旧目标', request: '作废方案' })
  step('plan', { user_confirmed: true, title: '新标题', research_goal: '限定数据范围', request: '先检查数据' })
  step('wait', { message: '原始数据是否可用？' })
  step('answer', { message: '过期回答', request: '比较公开数据' })
  step('recover', { message: '原会话不再运行' })
  step('claim')
  assert.deepEqual(readPlan(root), { title: '新标题', research_goal: '限定数据范围', steps: { t0: '比较公开数据' } })
  assert.deepEqual(readLessons(root), [])
  const first = { kind: 'lesson', observation: '未划分来源', takeaway: '按来源隔离样本' }
  step('learn', first)
  const earlier = fs.readFileSync(path.join(dir, 'lessons.jsonl'), 'utf8')
  const second = { kind: 'experience', observation: '分层采样有效', takeaway: '保留分层' }
  step('learn', second)
  step('pause', { message: '暂停理由' })
  step('resume')
  assert.throws(() => step('learn', { kind: 'lesson' }), /observation/)
  const handoff = pass('novelty_checker')
  const plan = readPlan(root)
  assert.deepEqual(plan.steps, { [handoff.next[0].id]: 'evaluate' })
  assert.deepEqual(fs.readdirSync(dir).sort(), ['lessons.jsonl','plan.json','state.json'])
  assert.ok(fs.readFileSync(path.join(dir, 'lessons.jsonl'), 'utf8').startsWith(earlier))
  assert.deepEqual(readLessons(root).map(({kind, observation, takeaway}) => ({kind, observation, takeaway})), [first, second])
  const state = current(root)
  assert.doesNotMatch(JSON.stringify([plan, state]), /旧标题|旧目标|作废方案|先检查数据|原始数据|过期回答|比较公开数据|原会话|暂停理由|按来源|保留分层|reason/)
  assert.doesNotMatch(JSON.stringify(state), /steps|request|context|parent|recent|routes|history|deliveries|goal|title/)
  assert.doesNotMatch(JSON.stringify(plan), /owner|rev|updated_at|status/)
})

test('retiring one branch removes only its plan, cancellation leaves no active instructions', t => {
  const { root, step, pass } = create(t)
  step('claim')
  step('brief', { title: 'Scope', research_goal: '验证初始问题' })
  pass('novelty_checker')
  step('claim')
  const {next} = step('handoff', { next: [
    {role: 'subset_coding', idea_id: 'A', request: 'test A'},
    {role: 'subset_coding', idea_id: 'B', request: 'test B'}
  ] })
  step('claim')
  step('plan', {request: 'test A2'})
  assert.deepEqual(Object.values(readPlan(root).steps), ['test A2', 'test B'])
  step('stop')
  assert.deepEqual(readPlan(root).steps, { [next[1].id]: 'test B' })
  assert.equal(step('cancel').status, 'cancelled')
  assert.deepEqual(readPlan(root).steps, {})
  assert.equal(readPlan(root).research_goal, '')
  assert.throws(() => step('claim'), /已结束/)
})

test('standalone role prompts match the editable Markdown and the workflow roster', () => {
  const bundle = JSON.parse(fs.readFileSync(new URL('../role-prompts.json', import.meta.url), 'utf8'))
  const files = ['common.md', ...Object.keys(roles).map(id => 'roles/' + id + '.md')]
  assert.deepEqual(Object.keys(bundle).sort(), files.sort())
  for (const name of files) {
    const source = fs.readFileSync(new URL('../../../prompts/' + name, import.meta.url), 'utf8')
    assert.equal(bundle[name], source.replace(/\r\n/g, '\n'), name)
  }
})

test('parallel role windows are addressable by candidate and recovery retires only the replaced contact', t => {
  const {root, step, pass} = create(t)
  const windows = () => contacts(root, 'subset_critic').find(c => c.role === 'subset_coding').windows
  assert.deepEqual(windows(), [])
  step('claim')
  step('brief', {title: 'Two candidates', research_goal: '验证初始问题' })
  pass('novelty_checker')
  step('claim')
  pass('subset_coding', 'subset_coding')
  step('claim', {actor: 'orca_session_id:one'})
  step('claim', {actor: 'two', terminal_handle: 'term_2'}, 1)
  assert.deepEqual(windows().map(w => [w.idea_id, w.address]), [
    ['candidate-0', 'orca_session_id:one'], ['candidate-1', 'term_2']
  ])
  assert.throws(() => step('forget', {idea_id: 'candidate-0', session_id: 'one'}), /空闲/)
  step('recover')
  assert.deepEqual(windows().map(w => w.session_id), ['two'])
  step('claim', {actor: 'new'})
  step('handoff', {actor: 'new', next: [{role:'subset_critic', idea_id:'candidate-0', request:'review'}]})
  assert.equal(windows().find(w => w.session_id === 'new').task_id, undefined)
  step('forget', {role:'subset_coding', idea_id:'candidate-0', session_id:'new'})
  assert.deepEqual(windows().map(w => w.address), ['term_2'])
  step('cancel')
  assert.deepEqual(windows(), [])
})
