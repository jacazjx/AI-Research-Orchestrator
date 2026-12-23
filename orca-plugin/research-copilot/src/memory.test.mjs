import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { dispatchStudy } from './dispatch.mjs'
import { snapshotWorkflow } from './study-files.mjs'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { apply, contacts, current, readPlan, readProblem, readLessons, initialize, routesFor, extractProblemPatch, taskPrompt, ROLE_RULES, WORKFLOW_ROLES as roles } from './memory.mjs'

const workflow = fs.readFileSync(new URL('../WORKFLOW.md', import.meta.url), 'utf8')

const target = { venue: 'Venue A', edition: '2026 main', direction: 'few-shot classification' }
const comparison = () => ({
  mode: 'venue_full',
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
const generalComparison = () => ({
  mode: 'general',
  manuscript_version: 'paper-v2',
  rubric: {
    mode: 'simulation',
    reason: 'Internal technical report without a target conference.',
    criteria: 'Soundness, controlled experiments, readability, reproducibility.',
    scale: { 1: 'flawed', 2: 'weak', 3: 'solid', 4: 'strong', 5: 'outstanding' }
  },
  reference_works: [{ title: 'Closest Work', comparison: 'Matches setup with lower latency' }],
  synthesis: 'Strong empirical evidence with minor clarity gaps.'
})
function writeReview(root, task, file, data) {
  fs.writeFileSync(path.join(root, 'artifacts', task.id, file), JSON.stringify(data))
}
const firstRead = { manuscript_version: 'paper-v2', takeaway: 'Latency', objection: 'Simpler controller?', locator: 'Table 3' }
const questions = [{id:'C1',claim:'Lower latency',alternative:'Smaller batches',control:'Fixed batch',falsifier:'No gap'}]
const fix = kind => ({kind, issue:'Wrong units', verify:'Compare raw seconds'})
const pageRead = {hook:'An idle client', lost:'Notation in paragraph 2', remembered:'Spare time',
  objection:'Could a fixed allocation suffice?', cut:'Solver defaults'}
const storySteps = 'paper_editor paper_writer paper_editor paper_writer'
function taskData(task, to) {
  const decision = { idea_proposer:'rethink', experiment_coder:'supplement', analysis_coder:'supplement' }[to] || 'retain'
  const finding = {id:'C1', status:'keep', tested:true, control_result:'Fixed batch slower',
    evidence:'artifacts/paired.csv', locator:'row 2', observation:'1 second', conclusion:'Faster on CPU'}
  return {
    options:['Spare time','Throughput'].map(angle => ({angle, hook:'Idle time', comparison:'Same budget', takeaway:angle, claim_ids:['C1']})),
    choice:'Spare time', reason:'Explains the gap', page:'manuscript/opening.md',
    figure:{derivation:'An algebraic example in paragraph 1'}, preview:'manuscript/draft.md',
    objection:'Weak contrast', missing_evidence:'Matched comparison',
    questions, control_check:'Fixed batch on identical inputs',
    known_answer_check: { fixture:'src/checks/A.1', command:'python src/checks/A.1/run.py',
      stages:['load','decide','report'], rerun:true, passed:true, comparisons:'src/eval/comparisons.json' },
    value:{decision, headline:'Latency',
      strongest_objection:'GPU untested', findings:[finding]},
    manuscript_version:'paper-v2', story:{claim_ids:['C1'], title:'Batch selection', question:'Latency?',
      mechanism:'Batch size', main_comparison:'Fixed', boundary:'CPU', mechanism_figure:'Figure 1',
      difficulty:'Static batching', implication:'Lower latency on CPU only', emphasis:'method: Section 3', discussion:'Section 6'},
    verdict: task.writing?.phase === 'read' ? 'expand' : task.story && to === 'paper_writer' ? 'revise' : 'approve_review', reader_summary:'Lower latency', figure_readback:'Figure 1', claim_check:'Table 3',
    major_count:0, rebuttal_verified:true, story_verified:true
  }
}
function score(task, overrides = {}) {
  const dimensions = Object.fromEntries(
    ['novelty','soundness','experiments','significance','readability','reproducibility']
      .map(id => [id, { score: 3, basis: 'Table 4 compared to Reference 2' }]))
  const base = {
    manuscript_version: 'paper-v2', confidence: 'Partial coverage', blocking_ids: [],
    issues: [],
    response_assessment: 'The revision clarifies the scope and resolves R1.',
    recommendation: task.role === 'peer_reviewer' ? 'revise' : 'release',
    readiness:'ready', scientific_value:'Useful under load', objection_resolution:'Table 3 addresses fixed batch',
    scoring: { comparison: 'comparison.json', mode: 'official', overall: '4',
      rationale: 'Missing matched controls', dimensions, confidence_level: 'medium' }
  }
  return { task_id: task.id, role: task.role, idea_id: task.idea_id, data: { ...base, ...overrides } }
}
function finishEvidence(root, task, step, index = 0, to) {
  if (task.writing?.phase === 'read') step('page_read', pageRead, index)
  if (task.role === 'paper_editor' && task.story) step('first_read', {...firstRead, manuscript_version:task.manuscript_version}, index)
  if (!['peer_reviewer', 'meta_reviewer'].includes(task.role)) {
    const rel = 'artifacts/' + task.id + '/result.json'
    const data = taskData(task, to)
    if (task.role === 'paper_editor' && task.story) data.manuscript_version = task.manuscript_version
    if (task.role === 'paper_writer' && task.fix) data.manuscript_version = 'paper-v3'
    writeReview(root, task, 'result.json', { task_id: task.id, role: task.role, idea_id: task.idea_id, summary: 'ok', data })
    return rel
  }
  const version = task.manuscript_version || firstRead.manuscript_version
  step('first_read', {...firstRead, manuscript_version:version}, index)
  const prior = fs.readdirSync(path.join(root, 'artifacts')).find(id => {
    const file = path.join(root, 'artifacts', id, 'comparison.json')
    return id !== task.id && fs.existsSync(file) && JSON.parse(fs.readFileSync(file, 'utf8')).mode === 'venue_full'
  })
  writeReview(root, task, 'comparison.json', prior ? {
    mode: 'venue_delta', manuscript_version: version, target,
    base_comparison: 'artifacts/' + prior + '/comparison.json', audited_base: true, delta_summary: 'Verified base pool'
  } : {...comparison(), manuscript_version:version})
  step('compare', {}, index)
  writeReview(root, task, 'result.json', score(task, {manuscript_version:version}))
  return 'artifacts/' + task.id + '/result.json'
}

function create(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-memory-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const routes = routesFor(workflow, roles)
  fs.writeFileSync(path.join(root, 'WORKFLOW.md'), workflow)
  initialize(root, routes)
  fs.mkdirSync(path.join(root,'artifacts'), {recursive:true})
  fs.mkdirSync(path.join(root,'manuscript'))
  fs.mkdirSync(path.join(root,'src','checks','A.1'), {recursive:true})
  fs.mkdirSync(path.join(root,'src','eval'), {recursive:true})
  fs.writeFileSync(path.join(root,'src','eval','comparisons.json'), JSON.stringify({comparisons:[]}))
  for (const name of ['opening.md','draft.md']) fs.writeFileSync(path.join(root,'manuscript',name), '# Example')
  fs.writeFileSync(path.join(root,'artifacts/paired.csv'), 'claim,delta\nC1,-1')
  const step = (action, fields = {}, index = 0) => {
    const s = current(root), task = s.tasks[index]
    let evidence = fields.evidence
    if (evidence === undefined && ['handoff', 'deliver'].includes(action) && task) {
      evidence = 'artifacts/' + task.id + '/result.json'
      const full = path.join(root, evidence)
      if (!fs.existsSync(full)) {
        fs.mkdirSync(path.dirname(full), { recursive: true })
        fs.writeFileSync(full, JSON.stringify({ task_id: task.id, role: task.role, idea_id: task.idea_id, data: taskData(task, fields.next?.[0].role) }))
      }
    }
    return apply(root, { action, rev: s.rev, task: task?.id, actor: task?.role || 'session',
      role: task?.role, message: 'reason', evidence: evidence ?? 'results.md', ...fields })
  }
  const pass = (...next) => step('handoff', { next: next.map((role, i) => ({
    role, request: 'evaluate', idea_id: 'candidate-' + i
  })) })
  return { root, step, pass, routes }
}

test('all 13 roles (intake + 6x2 adversarial) have a path from the user to delivery, with zero loops back to intake', () => {
  assert.equal(Object.keys(roles).length, 13)
  const routes = routesFor(workflow, roles)
  assert.deepEqual(routes.human, ['research_intake'])
  // No downstream role may ever route back to research_intake.
  for (const role of Object.keys(roles)) {
    assert.ok(!routes[role].includes('research_intake'), role + ' should not loop back to research_intake')
  }
  assert.throws(() => routesFor(workflow.replace(/^.*四项一致性全通过.*outputs.*$/m, ''), roles), /无法通向交付/)
  assert.throws(() => routesFor(
    workflow.replace(/^.*idea_proposer.*-->.*novelty_critic.*$/m, '')
      .replace(/^.*research_intake.*-->.*novelty_critic.*$/m, ''), roles), /无法到达/)
})

test('direct neighbors can ask in either direction while a reverse handoff stays forbidden', t => {
  const { root, step, pass } = create(t)
  fs.writeFileSync(path.join(root, 'roles.json'), JSON.stringify({
    research_intake: { contacts: [{ role: 'meta_reviewer' }] }
  }))
  const initialContacts = contacts(root, 'research_intake').map(peer => peer.role)
  assert.ok(initialContacts.includes('idea_proposer'))
  assert.ok(initialContacts.includes('novelty_critic'))
  assert.ok(!initialContacts.includes('meta_reviewer'))
  const graph = workflow.replace('human --> research_intake',
    'human --> research_intake\n  novelty_critic --> experiment_critic\n  novelty_critic --> experiment_critic')
  fs.writeFileSync(path.join(root, 'WORKFLOW.md'), graph)
  const peers = contacts(root, 'experiment_critic')
  assert.equal(peers.filter(p => p.role === 'novelty_critic').length, 1)
  const upstream = peers.find(p => p.role === 'novelty_critic')
  assert.ok(upstream.upstream && !upstream.downstream)
  step('claim')
  step('brief', { title: 'Reverse question', research_goal: '验证初始问题' })
  pass('novelty_critic')
  step('claim')
  pass('experiment_critic')
  step('claim')
  assert.throws(() => pass('novelty_critic'), /没有这条交接路径/)
  fs.writeFileSync(path.join(root, 'WORKFLOW.md'), workflow)
  assert.ok(!contacts(root, 'experiment_critic').some(p => p.role === 'novelty_critic'))
})

for (const role of ['peer_reviewer', 'meta_reviewer']) {
  test(role + ' scores via venue_full, venue_delta, and general modes with proper guards', t => {
    const { root, step, pass } = create(t)
    fs.writeFileSync(path.join(root, 'WORKFLOW.md'), workflow.replace('human --> research_intake',
      'human --> research_intake\n  research_intake --> ' + role))
    step('claim')
    step('brief', { title: 'Paper', research_goal: 'Classify tables' })
    pass(role)
    const task = step('claim').tasks[0]
    const nextTarget = role === 'peer_reviewer' ? 'meta_reviewer' : 'release_packager'
    const handoff = (to = nextTarget) => step('handoff', { evidence: 'artifacts/' + task.id + '/result.json',
      next: [{ role: to, idea_id: 'A', request: 'Check' }] })
    const compare = data => {
      writeReview(root, task, 'comparison.json', data)
      return step('compare')
    }
    assert.throws(() => handoff(), /不存在|先用 compare/)
    assert.throws(() => step('compare'), /first_read/)
    step('first_read', firstRead)
    assert.throws(() => step('first_read', firstRead), /一次/)

    // Without review_target, venue_full fails while general mode succeeds.
    assert.throws(() => compare(comparison()), /确认投稿目标/)
    compare(generalComparison())
    step('wait', { message: 'Target?' })
    step('answer', { user_confirmed: true, review_target: target })
    assert.throws(() => compare(generalComparison()), /venue_full 或 venue_delta/)

    for (const [change, reason] of [
      [c => c.papers.pop(), /10 篇/],
      [c => c.papers[0].title = 'Reference 1', /重复/],
      [c => c.papers[0].doi = 'https://doi.org/10.9999/1', /重复/],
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
    const sameTopic = role === 'peer_reviewer' ? 6 : 0
    for (const paper of data.papers.slice(sameTopic)) {
      paper.direction = 'machine translation'
      paper.match = 'Both studies compare matched compute budgets'
      paper.comparison = 'The reference also reports uncertainty across seeds'
    }
    data.synthesis = sameTopic + ' in topic, ' + (10 - sameTopic) + ' other papers on evidence quality'
    if (role === 'meta_reviewer') Object.assign(data.rubric, {
      mode: 'simulation', reason: 'Qualitative only', scale: { 1:'poor', 2:'weak', 3:'average', 4:'strong', 5:'excellent' }
    })
    const result = score(task)
    writeReview(root, task, 'result.json', result)
    assert.throws(() => compare(data), /写评分结果前/)
    fs.unlinkSync(path.join(root, 'artifacts', task.id, 'result.json'))
    compare(data)

    // Test venue_delta referencing a saved verified venue_full comparison, and reject a second venue_full for the same target.
    const baseDir = path.join(root, 'artifacts', 't-prev')
    fs.mkdirSync(baseDir, { recursive: true })
    fs.writeFileSync(path.join(baseDir, 'comparison.json'), JSON.stringify(data))
    assert.throws(() => compare(data), /已有该投稿目标的对照样本/)
    const delta = {
      mode: 'venue_delta',
      manuscript_version: 'paper-v2',
      target,
      base_comparison: 'artifacts/t-prev/comparison.json',
      audited_base: true,
      delta_summary: 'Verified base pool and audited v2 revisions against anchors.'
    }
    compare(delta)
    assert.throws(() => compare({ ...delta, audited_base: false }), /audited_base/)

    // Changing review_target invalidates compared_version and rejects mismatched base.
    step('plan', { user_confirmed: true, review_target: { ...target, edition: '2026 other track' }, request: 'Compare again' })
    assert.throws(() => compare(delta), /投稿目标不一致/)
    step('plan', { user_confirmed: true, review_target: target, request: 'Compare original track' })
    compare(delta)

    result.data.scoring.mode = data.rubric.mode
    const save = () => writeReview(root, task, 'result.json', result)
    result.data.scoring.overall = '6'
    save()
    assert.throws(() => handoff(), /评分量表/)
    result.data.scoring.overall = '4'
    result.data.scoring.dimensions.readability.score = 0
    save()
    assert.throws(() => handoff(), /readability/)
    result.data.scoring.dimensions.readability.score = 3
    result.data.manuscript_version = 'v1'
    save()
    assert.throws(() => handoff(), /版本/)
    result.data.manuscript_version = data.manuscript_version
    if (role === 'meta_reviewer') {
      result.data.response_assessment = ''
      save()
      assert.throws(() => handoff(), /response_assessment/)
      result.data.response_assessment = 'The clarified method resolves R2.'
      result.data.blocking_ids = ['R1']
      result.data.recommendation = 'release'
      save()
      assert.throws(() => handoff(), /阻断/)
      result.data.blocking_ids = []
      result.data.issues = [{id:'R2',category:'technical',severity:'major',location:'Table 1',concern:'Missing control',resolution_test:'Check matched budget'}]
      save()
      assert.throws(() => handoff(), /重大问题/)
      result.data.issues[0].severity = 'minor'
    } else {
      result.data.recommendation = 'accept'
      result.data.issues = [{ id: 'R1', severity: 'major', category: 'readability', location: 'Sec 2', concern: 'Unclear', resolution_test: 'Define symbols' }]
      save()
      assert.throws(() => handoff(), /可读性/)
      result.data.issues[0].category = 'technical'
      save()
      assert.throws(() => handoff(), /技术/)
      result.data.issues[0].severity = 'minor'
    }
    // Scores are optional: omitting scoring still passes handoff.
    const withoutScore = structuredClone(result)
    delete withoutScore.data.scoring
    writeReview(root, task, 'result.json', withoutScore)
    assert.equal(handoff().next.length, 1)
  })
}

test('per-stage adversarial round cap breaks infinite ping-pong, while Stage 01 idea pivot and Stage 02 fullset scale reset round', t => {
  const { root, step } = create(t)
  step('claim', { actor: 's-intake' })
  step('brief', { actor: 's-intake', title: 'Rounds', research_goal: '验证博弈轮次熔断', max_stage_rounds: 2 })
  step('handoff', { actor: 's-intake', next: [{ role: 'idea_proposer', idea_id: 'A.1', request: 'propose' }] })
  assert.equal(current(root).tasks[0].round, 1)
  step('claim', { actor: 's-proposer' })
  // Round 1: proposer -> critic -> proposer (same idea A.1 -> round becomes 2)
  step('handoff', { actor: 's-proposer', next: [{ role: 'novelty_critic', idea_id: 'A.1', request: 'check r1' }] })
  assert.equal(current(root).tasks[0].round, 1)
  step('claim', { actor: 's-critic' })
  step('handoff', { actor: 's-critic', next: [{ role: 'idea_proposer', idea_id: 'A.1', request: 'revise r2' }] })
  assert.equal(current(root).tasks[0].round, 2)
  // Round 2: proposer -> critic -> bouncing same A.1 hits cap (2)
  step('claim', { actor: 's-proposer' })
  step('handoff', { actor: 's-proposer', next: [{ role: 'novelty_critic', idea_id: 'A.1', request: 'check r2' }] })
  assert.equal(current(root).tasks[0].round, 2)
  step('claim', { actor: 's-critic' })
  assert.throws(() => step('handoff', {
    actor: 's-critic', next: [{ role: 'idea_proposer', idea_id: 'A.1', request: 'bounce r3' }]
  }), /博弈已达上限/)
  // Pivoting to a fresh idea_id (B.1) in Stage 01 resets round to 1 automatically without stalling!
  step('handoff', { actor: 's-critic', next: [{ role: 'idea_proposer', idea_id: 'B.1', request: 'pivot to fresh angle' }] })
  assert.equal(current(root).tasks[0].round, 1)
  // Advance to Stage 02 and test scale_to_fullset round reset.
  step('claim', { actor: 's-proposer' })
  step('handoff', { actor: 's-proposer', next: [{ role: 'novelty_critic', idea_id: 'B.1', request: 'check B.1' }] })
  step('claim', { actor: 's-critic' })
  step('handoff', { actor: 's-critic', next: [{ role: 'experiment_coder', idea_id: 'B.1', request: 'subset' }] })
  assert.equal(current(root).tasks[0].round, 1)
  step('claim', { actor: 's-coder' })
  step('handoff', { actor: 's-coder', next: [{ role: 'experiment_critic', idea_id: 'B.1', request: 'audit subset' }] })
  step('claim', { actor: 's-ecritic' })
  step('handoff', { actor: 's-ecritic', scale_to_fullset: true, next: [{ role: 'experiment_coder', idea_id: 'B.1', request: 'run fullset' }] })
  assert.equal(current(root).tasks[0].round, 1)
})

test('cross-hop independence blocks author, coder, or prior reviewer sessions on the same candidate', t => {
  const { root, step } = create(t)
  step('claim', { actor: 's-intake' })
  step('brief', { actor: 's-intake', title: 'Isolation', review_target: target, research_goal: '验证隔离' })
  step('handoff', { actor: 's-intake', next: [{ role: 'idea_proposer', idea_id: 'A.1', request: 'propose' }] })
  step('claim', { actor: 's-proposer' })
  step('handoff', { actor: 's-proposer', next: [{ role: 'novelty_critic', idea_id: 'A.1', request: 'check' }] })
  assert.throws(() => step('claim', { actor: 's-proposer' }), /不同会话/)
  step('claim', { actor: 's-novelty' })
  step('handoff', { actor: 's-novelty', next: [{ role: 'experiment_coder', idea_id: 'A.1', request: 'exp' }] })
  step('claim', { actor: 's-exp-coder' })
  step('handoff', { actor: 's-exp-coder', next: [{ role: 'experiment_critic', idea_id: 'A.1', request: 'audit' }] })
  step('claim', { actor: 's-exp-critic' })
  step('handoff', { actor: 's-exp-critic', next: [{ role: 'analysis_coder', idea_id: 'A.1', request: 'ablate' }] })
  step('claim', { actor: 's-ana-coder' })
  step('handoff', { actor: 's-ana-coder', next: [{ role: 'analysis_critic', idea_id: 'A.1', request: 'critique' }] })
  step('claim', { actor: 's-ana-critic' })
  step('handoff', { actor: 's-ana-critic', next: [{ role: 'paper_writer', idea_id: 'A.1', request: 'draft' }] })
  step('claim', { actor: 's-writer' })
  for (const role of storySteps.split(' ')) {
    const t = current(root).tasks[0]
    if (t.writing.phase === 'read') step('page_read', {actor:t.owner,...pageRead})
    step('handoff',{actor:t.owner,next:[{role,idea_id:'A.1',request:'Prepare opening'}]})
    step('claim',{actor:role==='paper_writer'?'s-writer':'s-editor'})
  }
  step('handoff', { actor: 's-writer', next: [{ role: 'paper_editor', idea_id: 'A.1', request: 'edit' }] })
  step('claim', { actor: 's-editor' })
  step('first_read', {actor:'s-editor', ...firstRead})
  step('handoff', { actor: 's-editor', next: [{ role: 'peer_reviewer', idea_id: 'A.1', request: 'review' }] })
  // Cross-hop: writer cannot claim peer_reviewer even though editor was sender.
  assert.throws(() => step('claim', { actor: 's-writer' }), /paper_writer/)
  const pr = step('claim', { actor: 's-peer' }).tasks[0]
  const prEv = finishEvidence(root, pr, (a, f) => step(a, { actor: 's-peer', ...f }))
  step('handoff', { actor: 's-peer', evidence: prEv, next: [{ role: 'meta_reviewer', idea_id: 'A.1', request: 'meta' }] })
  // Cross-hop: writer and editor cannot claim meta_reviewer.
  assert.throws(() => step('claim', { actor: 's-writer' }), /paper_writer/)
  assert.throws(() => step('claim', { actor: 's-editor' }), /paper_editor/)
  const mr = step('claim', { actor: 's-meta' }).tasks[0]
  const mrEv = finishEvidence(root, mr, (a, f) => step(a, { actor: 's-meta', ...f }))
  step('handoff', { actor: 's-meta', evidence: mrEv, next: [{ role: 'release_packager', idea_id: 'A.1', request: 'pack' }] })
  step('claim', { actor: 's-packager' })
  step('handoff', { actor: 's-packager', next: [{ role: 'release_auditor', idea_id: 'A.1', request: 'audit' }] })
  // Cross-hop: experiment_coder, analysis_coder, paper_writer cannot claim release_auditor.
  assert.throws(() => step('claim', { actor: 's-exp-coder' }), /experiment_coder/)
  assert.throws(() => step('claim', { actor: 's-ana-coder' }), /analysis_coder/)
  assert.throws(() => step('claim', { actor: 's-writer' }), /paper_writer/)
  step('claim', { actor: 's-auditor' })
  assert.equal(step('deliver', { actor: 's-auditor' }).status, 'completed')
})

test('optional checkpoints gate high-cost transitions until approved', t => {
  const { root, step } = create(t)
  step('claim', { actor: 's1' })
  step('brief', {
    actor: 's1', title: 'Gated', research_goal: '控制全集预算',
    checkpoints: ['before_fullset', 'before_writing', 'before_supplement']
  })
  assert.deepEqual(readPlan(root).checkpoints, ['before_fullset', 'before_writing', 'before_supplement'])
  step('handoff', { actor: 's1', next: [{ role: 'experiment_coder', idea_id: 'A.1', request: 'subset' }] })
  step('claim', { actor: 's2' })
  step('handoff', { actor: 's2', next: [{ role: 'experiment_critic', idea_id: 'A.1', request: 'check' }] })
  step('claim', { actor: 's3' })
  assert.throws(() => step('handoff', {
    actor: 's3', scale_to_fullset: true,
    next: [{ role: 'experiment_coder', idea_id: 'A.1', request: 'scale' }]
  }), /before_fullset/)
  step('wait', { actor: 's3', message: '批准进入全集实验？' })
  step('answer', { actor: 's3', message: '批准' })
  const passed = step('handoff', {
    actor: 's3', scale_to_fullset: true, checkpoint_approved: true,
    next: [{ role: 'experiment_coder', idea_id: 'A.1', request: 'scale' }]
  })
  assert.equal(passed.tasks[0].role, 'experiment_coder')
})

test('handoff and deliver verify that the referenced evidence file actually exists and parses', t => {
  const { root, step } = create(t)
  step('claim', { actor: 's1' })
  step('brief', { actor: 's1', title: 'Evidence check', research_goal: '校验产物落盘' })
  assert.throws(() => step('handoff', {
    actor: 's1', evidence: 'artifacts/t0/missing.json',
    next: [{ role: 'novelty_critic', idea_id: 'A.1', request: 'go' }]
  }), /证据文件不存在/)
  fs.writeFileSync(path.join(root, 'artifacts', 't0', 'bad.json'), '{not-json')
  assert.throws(() => step('handoff', {
    actor: 's1', evidence: 'artifacts/t0/bad.json',
    next: [{ role: 'novelty_critic', idea_id: 'A.1', request: 'go' }]
  }), /无法解析/)
})

test('every adversarial loop and transition rejoins the study and a parallel candidate cannot finish it early', t => {
  const { root, step, routes } = create(t)
  let seq = 0
  const actorFor = role => role + '-s' + (++seq)
  let owner = actorFor('research_intake')
  step('claim', { actor: owner })
  step('brief', { actor: owner, title: 'Feedback', review_target: target, research_goal: '验证初始问题' })
  const visited = new Set()
  const walk = sequence => {
    for (const to of sequence.split(' ')) {
      const task = current(root).tasks[0]
      visited.add(task.role + '>' + to)
      const evidence = finishEvidence(root, task, (a, f, idx) => step(a, { actor: owner, ...f }, idx), 0, to)
      const repair = task.role === 'paper_editor' && task.story && to === 'paper_writer' ? fix('writing')
        : task.role === 'experiment_critic' && to === 'experiment_coder' ? fix('design') : undefined
      step('handoff', { actor: owner, evidence, next: [{ role: to, request: 'evaluate', idea_id: 'cand-0', fix:repair }] })
      owner = actorFor(to)
      step('claim', { actor: owner })
    }
  }
  walk('idea_proposer novelty_critic idea_proposer novelty_critic experiment_coder experiment_critic experiment_coder experiment_critic')
  walk('idea_proposer novelty_critic experiment_coder experiment_critic analysis_coder analysis_critic analysis_coder analysis_critic')
  walk('idea_proposer novelty_critic experiment_coder experiment_critic analysis_coder analysis_critic experiment_coder experiment_critic analysis_coder analysis_critic')
  walk('paper_writer paper_editor analysis_coder analysis_critic')
  walk('paper_writer ' + storySteps + ' paper_editor paper_writer paper_editor peer_reviewer meta_reviewer peer_reviewer meta_reviewer')
  walk('paper_writer paper_editor peer_reviewer meta_reviewer analysis_coder analysis_critic paper_writer ' + storySteps + ' paper_editor')
  walk('peer_reviewer meta_reviewer experiment_coder experiment_critic analysis_coder analysis_critic paper_writer ' + storySteps + ' paper_editor')
  walk('peer_reviewer meta_reviewer release_packager release_auditor release_packager release_auditor paper_writer paper_editor')
  walk('peer_reviewer meta_reviewer release_packager release_auditor experiment_coder experiment_critic')
  // Verify the other one-way mid-stream shortcuts from research_intake exist on the graph:
  for (const shortcut of ['novelty_critic', 'experiment_coder', 'analysis_coder', 'paper_writer']) {
    visited.add('research_intake>' + shortcut)
    assert.ok(routes.research_intake.includes(shortcut))
  }

  // Parallel fork: main branch delivers while second branch waits -> stays waiting_approval until second stops.
  const forkEvidence = finishEvidence(root, current(root).tasks[0], (a, f, idx) => step(a, { actor: owner, ...f }, idx))
  const fork = step('handoff', {
    actor: owner, evidence: forkEvidence,
    next: [
      { role: 'analysis_coder', request: 'analyze', idea_id: 'A' },
      { role: 'idea_proposer', request: 'evolve', idea_id: 'B' }
    ]
  })
  assert.equal(fork.tasks.length, 2)
  const bOwner = actorFor('idea_proposer')
  step('claim', { actor: bOwner }, 1)
  step('wait', { actor: bOwner }, 1)
  let aOwner = actorFor('analysis_coder')
  step('claim', { actor: aOwner }, 0)
  const aEv = finishEvidence(root, current(root).tasks[0], (a, f, idx) => step(a, { actor: aOwner, ...f }, idx), 0)
  step('handoff', { actor: aOwner, evidence: aEv, next: [{ role: 'analysis_critic', request: 'check', idea_id: 'A' }] }, 0)
  const main = ('analysis_critic paper_writer ' + storySteps + ' paper_editor peer_reviewer meta_reviewer release_packager release_auditor').split(' ')
  for (const [i, role] of main.entries()) {
    aOwner = actorFor(role)
    const s = step('claim', { actor: aOwner }, 1)
    assert.equal(s.tasks[1].role, role)
    assert.equal(s.status, 'waiting_approval')
    if (i + 1 < main.length) {
      const ev = finishEvidence(root, s.tasks[1], (a, f, idx) => step(a, { actor: aOwner, ...f }, idx), 1)
      step('handoff', { actor: aOwner, evidence: ev, next: [{ role: main[i + 1], request: 'check', idea_id: 'A' }] }, 1)
    }
  }
  assert.equal(step('deliver', { actor: aOwner }, 1).status, 'waiting_approval')
  assert.equal(step('answer', { actor: bOwner }, 0).status, 'running')
  const end = step('stop', { actor: bOwner }, 0)
  assert.equal(end.status, 'completed')
  assert.match(end.outputs.A, /^artifacts\/.*\/result\.json$/)
  assert.deepEqual(readPlan(root).steps, {})
  assert.equal(readPlan(root).research_goal, '验证初始问题')
  assert.deepEqual(readLessons(root), [])
  assert.equal(end.tasks.length, 0)
  assert.throws(() => step('claim'), /已结束/)
  // The conditional correction shortcut has its own release test below.
  for (const role of Object.keys(roles)) for (const dest of routes[role]) {
    if (role === 'paper_editor' && dest === 'release_packager') continue
    if (dest !== 'outputs') assert.ok(visited.has(role + '>' + dest), role + '>' + dest)
  }
})

function moveStudy(root, step, to, fields = {}, patch = {}) {
  const task = current(root).tasks[0]
  const evidence = 'artifacts/' + task.id + '/result.json'
  writeReview(root, task, 'result.json', {
    task_id:task.id, role:task.role, idea_id:task.idea_id, data:{...taskData(task, to), ...patch}
  })
  step('handoff', {evidence, next:[{role:to, idea_id:'A', request:'Read', ...fields}]})
  return step('claim').tasks[0]
}

test('a missing simplification challenge, unsupported claim or stale evidence cannot silently reach writing', t => {
  const {root, step} = create(t)
  step('claim')
  step('brief', {title:'A', research_goal:'Latency'})
  const move = (role, data) => moveStudy(root, step, role, {}, data)
  assert.throws(() => move('experiment_coder', {questions:[]}), /简化对照/)
  assert.throws(() => move('analysis_coder', {questions:[...questions,...questions]}), /重复/)
  assert.throws(() => move('paper_writer', {value:null}), /研究价值/)
  move('analysis_coder')
  const critic = move('analysis_critic')
  const {value} = taskData(critic)
  const submit = () => move('paper_writer', {value})
  const f = value.findings[0]
  f.evidence = 'artifacts/' + critic.id + '/result.json'
  assert.throws(submit, /本次裁决本身/)
  f.evidence = 'artifacts/paired.csv'
  assert.throws(() => move('paper_writer', {value:{...value,findings:[]}}), /尚未回应/)
  assert.throws(() => move('paper_writer', {value:{...value,decision:'supplement'}}), /补证/)
  f.evidence = 'artifacts/missing.csv'
  assert.throws(submit, /不存在/)
  f.evidence = 'artifacts/' + critic.id + '/metrics.csv'
  fs.writeFileSync(path.join(root,f.evidence), 'id,delta\nC1,0.1')
  f.tested = false
  assert.throws(submit, /简化对照/)
  f.status = 'narrow'
  f.limitation = 'Only the system comparison is available'
  value.decision = 'reframe'
  const writer = submit()
  assert.equal(writer.inquiry.value.findings[0].status, 'narrow')
  assert.equal(writer.writing.phase,'pitch')
  assert.throws(() => move('paper_editor',{options:[]}), /两到三个/)
  assert.throws(() => move('paper_editor',{options:taskData(writer).options.map(o=>({...o,claim_ids:['C2']}))}), /claim_ids/)
  assert.equal(move('paper_editor').writing.phase,'select')
  assert.throws(() => move('peer_reviewer'),/不能送审/)
  assert.throws(() => move('paper_writer',{choice:'missing'}),/已有的故事/)
  assert.equal(move('paper_writer').writing.phase,'opening')
  assert.throws(() => move('paper_editor',{page:'manuscript/missing.pdf'}),/缺少稿件/)
  assert.throws(() => move('paper_editor',{figure:{source:'manuscript/screenshot.png'}}),/pptx/)
  assert.equal(move('paper_editor').writing.phase,'read')
  assert.throws(() => move('paper_writer'),/page_read/)
  fs.unlinkSync(path.join(root,'artifacts',current(root).tasks[0].id,'result.json'))
  step('page_read',pageRead)
  const full = move('paper_writer')
  assert.equal(full.writing.phase,'full')
  assert.equal(full.round,1)
  assert.throws(() => move('paper_editor',{preview:'manuscript/opening.md'}),/不能复用/)
  assert.deepEqual(full.writing.reader,pageRead)
  assert.throws(() => move('paper_editor',{preview:'manuscript/missing.pdf'}), /缺少稿件/)
  assert.throws(() => move('paper_editor', {story:{...taskData(writer).story,claim_ids:['C2']}}), /claim_ids/)
  assert.throws(() => move('paper_editor', {story:{}}), /title/)
  for (const key of ['difficulty','implication','emphasis','discussion']) {
    const story = {...taskData(writer).story, [key]:' '}
    assert.throws(() => move('paper_editor', {story}), new RegExp(key))
  }
  move('paper_editor')
  step('first_read',firstRead)
  assert.throws(() => move('peer_reviewer', {story_verified:false}), /主图/)
  assert.throws(() => move('release_packager', {local_only:true,verified_diff:'typo'}), /局部勘误/)
})

test('full drafts get a fresh read before the editor sees the author or the previous objection', async t => {
  const {root,step} = create(t)
  fs.mkdirSync(path.join(root,'skills'))
  fs.writeFileSync(path.join(root,'skills/index.json'), JSON.stringify({skills:[]}))
  snapshotWorkflow(root, {research_intake:{agent:'codex'}}, workflow, {routes:routesFor(workflow), conditions:{}})
  const show = async () => JSON.parse((await promisify(execFile)(process.execPath, ['state.mjs','show'], {cwd:root})).stdout).tasks[0]
  step('claim')
  step('brief',{title:'Batching',research_goal:'Compare latency'})
  for (const role of ['paper_writer', ...storySteps.split(' ')]) {
    if (current(root).tasks[0].writing?.phase === 'read') step('page_read',pageRead)
    moveStudy(root,step,role)
  }

  const writer = current(root).tasks[0]
  const draft = path.join(root,'manuscript/draft.md')
  fs.writeFileSync(draft, 'Batching reduces latency on all devices. Table 1 compares CPU latency only.')
  const evidence = finishEvidence(root,writer,step)
  step('handoff',{evidence,next:[{role:'paper_editor',idea_id:'A',request:'Author notes: focus on GPU speed'}]})
  const launches = []
  await dispatchStudy(root, {
    send:async () => assert.fail('editor must not reuse the opening session'),
    launch:async ({prompt}) => { launches.push(prompt); return {ok:true,sessionId:'fresh'} }
  })
  assert.match(launches[0], /first_read/)
  assert.match(launches[0], /manuscript\/draft.md/)
  assert.doesNotMatch(launches[0], /Author notes|Lower latency on CPU only|Fixed batch slower/)
  step('claim')
  const blind = await show()
  assert.equal(blind.preview, 'manuscript/draft.md')
  for (const key of ['story','inquiry','evidence','solution','figure']) assert.ok(!(key in blind))
  assert.throws(() => step('first_read',{...firstRead,manuscript_version:'paper-v0'}), /版本/)
  const transfer = () => step('handoff',{evidence:'artifacts/' + blind.id + '/result.json',next:[{role:'peer_reviewer', idea_id:'A',request:'Read'}]})
  assert.throws(transfer,/first_read/)
  const issue = {kind:'writing', issue:'Abstract claims all devices but Table 1 covers CPUs',
    verify:'The abstract names the CPU constraint'}
  step('first_read',{...firstRead,objection:issue.issue,locator:'Abstract and Table 1'})
  assert.equal((await show()).story.implication,'Lower latency on CPU only')
  assert.throws(() => moveStudy(root,step,'paper_writer'),/fix/)
  const revision = moveStudy(root,step,'paper_writer',{fix:issue})
  assert.equal(revision.fix.verify, issue.verify)
  assert.throws(() => moveStudy(root,step,'paper_editor'),/版本号/)
  fs.writeFileSync(draft, 'Batching reduces latency on the CPU in Table 1.')
  const manuscript_version = 'paper-v3'
  moveStudy(root,step,'paper_editor',{}, {manuscript_version})
  assert.equal((await show()).revision, undefined)
  step('first_read',{...firstRead,manuscript_version,takeaway:'Lower CPU latency',locator:'Abstract'})
  const reread = await show()
  assert.equal(reread.revision.verify,issue.verify)
  assert.equal(reread.revision.version,'paper-v2')
  assert.equal(reread.revision.feedback,revision.evidence)
  const peer = moveStudy(root,step,'peer_reviewer',{}, {manuscript_version,claim_check:'Table 1 and abstract now both specify CPU'})
  assert.equal(peer.preview, 'manuscript/draft.md')
  assert.equal((await show()).inquiry,undefined)
  assert.ok(!peer.revision)
})

test('an editor can request another opening without losing the selected angle', t => {
  const {root,step} = create(t)
  step('claim')
  step('brief',{title:'Example',research_goal:'Inspect a bottleneck'})
  const move = (to, data) => moveStudy(root,step,to,{},data)
  for (const to of ['paper_writer','paper_editor','paper_writer','paper_editor']) move(to)
  step('page_read',pageRead)
  const revision = move('paper_writer',{verdict:'revise',reason:'Start with the counterexample'})
  assert.equal(revision.writing.phase,'opening')
  assert.equal(revision.writing.pick.angle,'Spare time')
  assert.equal(revision.round,2)
  assert.equal(revision.writing.reader.lost,pageRead.lost)
  move('paper_editor')
  step('page_read',pageRead)
  assert.equal(move('paper_writer').round,2)
})

test('writing receives independent copies of the selected source, entry, config and evidence', t => {
  const {root, step} = create(t)
  const source = path.join(root,'src/candidates/B.5')
  fs.mkdirSync(path.join(source,'formal'), {recursive:true})
  fs.writeFileSync(path.join(source,'formal/run.sh'),'run')
  fs.writeFileSync(path.join(source,'formal/config.json'),'{}')
  fs.mkdirSync(path.join(source,'__pycache__'))
  fs.writeFileSync(path.join(source,'.env'),'excluded')
  step('claim')
  step('brief', {title:'Plan', research_goal:'Speed'})
  moveStudy(root,step,'analysis_coder')
  moveStudy(root,step,'analysis_critic',{}, {selected_candidate:'B.5'})
  assert.ok(!fs.existsSync(path.join(root,'src/final')))
  assert.throws(() => moveStudy(root,step,'paper_writer',{}, {solution_entry:'missing.sh'}),/入口/)
  assert.deepEqual(fs.readdirSync(path.join(root,'src/final')),[])
  const writer = moveStudy(root,step,'paper_writer')
  const folder = path.join(root,'src/final/B.5')
  assert.equal(writer.solution.directory,'B.5')
  assert.equal(writer.solution.entry,'formal/run.sh')
  assert.ok(!fs.existsSync(path.join(folder,'__pycache__')))
  assert.ok(!fs.existsSync(path.join(folder,'.env')))
  assert.match(fs.readFileSync(path.join(folder,'SOLUTION.md'),'utf8'),/artifacts\/paired.csv/)
  fs.writeFileSync(path.join(source,'formal/config.json'),'{"version":2}')
  assert.equal(fs.readFileSync(path.join(folder,'formal/config.json'),'utf8'),'{}')
  const editor = moveStudy(root,step,'paper_editor')
  assert.deepEqual(editor.solution,writer.solution)
  assert.deepEqual(moveStudy(root,step,'paper_writer').solution,writer.solution)
  assert.deepEqual(fs.readdirSync(path.join(root,'src/final')),['B.5'])
})

test('local repairs preserve scientific rounds, but redesign is still capped', t => {
  const {root,step} = create(t)
  step('claim')
  step('brief', {title:'A',research_goal:'Time',max_stage_rounds:1})
  moveStudy(root,step,'experiment_coder')
  moveStudy(root,step,'experiment_critic')
  const repair = kind => moveStudy(root,step,'experiment_coder',{fix:fix(kind)})
  assert.throws(() => repair('design'), /已达上限/)
  assert.equal(repair('implementation').round,1)
  moveStudy(root,step,'experiment_critic')
  assert.throws(() => moveStudy(root,step,'analysis_coder',{}, {control_check:''}), /control_check/)
  assert.throws(() => moveStudy(root,step,'analysis_coder',{}, {outcome:'invalid'}), /无效/)
  assert.equal(moveStudy(root,step,'analysis_coder',{}, {outcome:'negative'}).inquiry.questions[0].id,'C1')
})

test('only a released manuscript with two confirmations can use the local correction path', t => {
  const {root, step} = create(t)
  step('claim')
  step('brief', {title:'A',research_goal:'Time',review_target:target})
  for (const role of ['paper_writer',...storySteps.split(' '),'paper_editor','peer_reviewer']) {
    if (current(root).tasks[0].writing?.phase === 'read') step('page_read',pageRead)
    if (role === 'peer_reviewer') step('first_read',firstRead)
    moveStudy(root,step,role)
  }
  for (const role of ['meta_reviewer','release_packager']) {
    const task = current(root).tasks[0]
    const evidence = finishEvidence(root,task,step)
    const send = () => step('handoff',{evidence,next:[{role,idea_id:'A',request:'Read'}]})
    if (role === 'release_packager') {
      writeReview(root,task,'result.json',score(task,{readiness:'more_evidence'}))
      assert.throws(send,/交付条件/)
      writeReview(root,task,'result.json',score(task))
    }
    send()
    step('claim')
  }
  moveStudy(root,step,'release_auditor')
  moveStudy(root,step,'paper_writer',{fix:fix('erratum')})
  const corrected = {manuscript_version:'paper-v3',local_only:true}
  assert.throws(() => moveStudy(root,step,'paper_editor',{}, {local_only:true}), /版本号/)
  moveStudy(root,step,'paper_editor',{},corrected)
  step('first_read',{...firstRead,manuscript_version:'paper-v3'})
  assert.throws(() => moveStudy(root,step,'release_packager',{}, {...corrected,local_only:false}), /勘误/)
  const pack = moveStudy(root,step,'release_packager',{}, {...corrected,verified_diff:'Only a typo in the caption'})
  assert.equal(pack.approval.version,'paper-v3')
  const audit = moveStudy(root,step,'release_auditor')
  assert.equal(audit.approval.version,'paper-v3')
  assert.equal(step('deliver').conclusions.A.value.decision,'retain')
})

test('only one session can claim a task, and interruption preserves the original task', async t => {
  const { root, step, pass } = create(t)
  const cli = fileURLToPath(new URL('./state.mjs', import.meta.url))
  fs.copyFileSync(cli, path.join(root, 'state.mjs'))
  fs.copyFileSync(new URL('./review.mjs', import.meta.url), path.join(root, 'review.mjs'))
  fs.copyFileSync(new URL('./decisions.mjs', import.meta.url), path.join(root, 'decisions.mjs'))
  fs.copyFileSync(new URL('./solution.mjs', import.meta.url), path.join(root, 'solution.mjs'))
  fs.copyFileSync(new URL('./memory.mjs', import.meta.url), path.join(root, 'memory.mjs'))
  const claims = await Promise.allSettled(['one','two'].map(actor =>
    promisify(execFile)(process.execPath, ['state.mjs','claim','t0','research_intake','0'],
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
  assert.throws(() => pass('novelty_critic'), /目标/)
  step('brief', { title: 'T', research_goal: '验证初始问题' })
  assert.throws(() => pass('meta_reviewer'), /路径/)
  assert.throws(() => step('deliver'), /出口/)
  step('pause')
  assert.throws(() => pass('novelty_critic'), /暂停/)
  step('resume')
  const s = pass('novelty_critic')
  assert.throws(() => step('claim', { actor: 'research_intake' }), /不同会话/)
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
  pass('novelty_critic')
  step('claim')
  pass('experiment_coder', 'experiment_coder')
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

test('problem.json enforces read-only contract lock, progressive protocol freeze, import stripping, and critic gate', t => {
  const { root, step } = create(t)
  // Simulate importing a legacy bandits-style problem.json from project root.
  const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-problem-import-'))
  t.after(() => fs.rmSync(projectRoot, { recursive: true, force: true }))
  const runDir = path.join(projectRoot, '.research', 'runs', 'agent-test')
  fs.mkdirSync(runDir, { recursive: true })
  fs.writeFileSync(path.join(runDir, 'WORKFLOW.md'), workflow)
  initialize(runDir, routesFor(workflow, roles))
  fs.writeFileSync(path.join(projectRoot, 'problem.json'), JSON.stringify({
    title: 'Bandits OCP',
    research_question: 'Keep 0.95 coverage while reducing width',
    baseline: { method: 'UP-OCP' },
    benchmarks: { subset: ['a'], full: 'all' },
    metrics: ['coverage >= 0.95', 'avg_width (lower is better)'],
    constraints: ['Do not modify streams.py', 'No test-set tuning'],
    deliverables: ['Reproducible code', 'Paper PDF'],
    acceptance: { coverage_target: 0.95 },
    role_agents: { subset_coding: 'claude' },
    budgets: { max_limitation_rounds: 16 },
    demo_adapter: 'demo',
    gates: ['before_finalize']
  }))
  const stripped = extractProblemPatch(JSON.parse(fs.readFileSync(path.join(projectRoot, 'problem.json'), 'utf8')))
  assert.equal(stripped.role_agents, undefined)
  assert.equal(stripped.budgets, undefined)
  assert.equal(stripped.demo_adapter, undefined)
  assert.equal(stripped.gates, undefined)
  assert.deepEqual(stripped.constraints, ['Do not modify streams.py', 'No test-set tuning'])

  const runStep = (action, fields = {}) => {
    const s = current(runDir), task = s.tasks[0]
    return apply(runDir, { action, rev: s.rev, task: task?.id, actor: fields.actor || task?.owner || 's1', role: task?.role, ...fields })
  }
  runStep('claim', { actor: 's-proposer' })
  runStep('brief', {
    actor: 's-proposer',
    from_problem_file: 'problem.json',
    non_goals: ['No extra external pretraining'],
    protocol: { status: 'draft', immutable_paths: ['src/eval/streams.py'] },
    request: 'Propose mechanism'
  })
  const prob = readProblem(runDir)
  assert.equal(prob.title, 'Bandits OCP')
  assert.equal(prob.protocol.status, 'draft')
  assert.deepEqual(prob.protocol.immutable_paths, ['src/eval/streams.py'])
  assert.deepEqual(prob.non_goals, ['No extra external pretraining'])
  assert.equal(readPlan(runDir).review_target, undefined)

  // Modifying problem.json without user_confirmed fails; freezing protocol with user_confirmed succeeds.
  assert.throws(() => runStep('problem', {
    actor: 's-proposer', protocol: { status: 'locked' }
  }), /用户确认/)
  runStep('problem', {
    actor: 's-proposer', user_confirmed: true, protocol: { status: 'locked' }
  })
  assert.equal(readProblem(runDir).protocol.status, 'locked')

  // Critic advancing to next stage is blocked until result.json carries contract_check.compliant === true.
  const t0Res = path.join(runDir, 'artifacts', 't0', 'result.json')
  fs.writeFileSync(t0Res, JSON.stringify({ task_id: 't0', role: 'research_intake', idea_id: 'seed', data: {} }))
  runStep('handoff', { actor: 's-proposer', evidence: 'artifacts/t0/result.json', next: [{ role: 'novelty_critic', idea_id: 'A.1', request: 'audit' }] })
  const ncTask = runStep('claim', { actor: 's-critic' }).tasks[0]
  const ncRes = path.join(runDir, 'artifacts', ncTask.id, 'result.json')
  fs.writeFileSync(ncRes, JSON.stringify({ task_id: ncTask.id, role: 'novelty_critic', idea_id: 'A.1', data: { verdict: 'approve' } }))
  assert.throws(() => runStep('handoff', {
    actor: 's-critic', evidence: 'artifacts/' + ncTask.id + '/result.json',
    next: [{ role: 'experiment_coder', idea_id: 'A.1', request: 'run' }]
  }), /contract_check/)

  // Rejecting back inside the same stage with compliant: false IS allowed!
  fs.writeFileSync(ncRes, JSON.stringify({
    task_id: ncTask.id, role: 'novelty_critic', idea_id: 'A.1',
    data: { verdict: 'reject_revise', contract_check: { compliant: false, checked: 'Violates non_goals' } }
  }))
  runStep('handoff', {
    actor: 's-critic', evidence: 'artifacts/' + ncTask.id + '/result.json',
    next: [{ role: 'idea_proposer', idea_id: 'A.1', request: 'fix violation' }]
  })

  // After fixing, advancing with compliant: true succeeds!
  const p2 = runStep('claim', { actor: 's-proposer' }).tasks[0]
  fs.writeFileSync(path.join(runDir, 'artifacts', p2.id, 'result.json'), JSON.stringify({ task_id: p2.id, role: 'idea_proposer', idea_id: 'A.1', data: {} }))
  runStep('handoff', { actor: 's-proposer', evidence: 'artifacts/' + p2.id + '/result.json', next: [{ role: 'novelty_critic', idea_id: 'A.1', request: 're-audit' }] })
  const nc2 = runStep('claim', { actor: 's-critic' }).tasks[0]
  fs.writeFileSync(path.join(runDir, 'artifacts', nc2.id, 'result.json'), JSON.stringify({
    task_id: nc2.id, role: 'novelty_critic', idea_id: 'A.1',
    data: { questions, verdict: 'approve', contract_check: { compliant: true, checked: 'All constraints & non_goals satisfied' } }
  }))
  const advanced = runStep('handoff', {
    actor: 's-critic', evidence: 'artifacts/' + nc2.id + '/result.json',
    next: [{ role: 'experiment_coder', idea_id: 'A.1', request: 'run' }]
  })
  assert.equal(advanced.tasks[0].role, 'experiment_coder')

  // Legacy 0.3.x study without memory/problem.json falls back cleanly without mutating disk.
  fs.unlinkSync(path.join(root, 'memory', 'problem.json'))
  const fallback = readProblem(root)
  assert.equal(fallback.protocol.status, 'draft')
  assert.ok(!fs.existsSync(path.join(root, 'memory', 'problem.json')))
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
  const handoff = pass('novelty_critic')
  const plan = readPlan(root)
  assert.deepEqual(plan.steps, { [handoff.next[0].id]: 'evaluate' })
  assert.deepEqual(fs.readdirSync(dir).sort(), ['events.jsonl','lessons.jsonl','plan.json','problem.json','state.json'])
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
  pass('novelty_critic')
  step('claim')
  const {next} = step('handoff', { next: [
    {role: 'experiment_coder', idea_id: 'A', request: 'test A'},
    {role: 'experiment_coder', idea_id: 'B', request: 'test B'}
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

test('each role recommends real catalog skills with concrete uses', () => {
  const catalog = JSON.parse(fs.readFileSync(new URL('../skills/index.json', import.meta.url),'utf8'))
  const bundle = JSON.parse(fs.readFileSync(new URL('../role-prompts.json', import.meta.url),'utf8'))
  for (const role of Object.keys(roles)) {
    const tips = bundle['roles/' + role + '.md'].split('## 推荐技能')[1].trim().split('\n')
    assert.ok(tips.length,role)
    for (const line of tips) {
      const [,id] = line.match(/^- `([a-z0-9-]+)` .+/)
      assert.ok(catalog.skills.some(s => s.id === id && s.id !== 'grill-me'),role + ': ' + id)
    }
  }
})

test('parallel role windows are addressable by candidate and recovery retires only the replaced contact', t => {
  const {root, step, pass} = create(t)
  const windows = () => contacts(root, 'experiment_critic').find(c => c.role === 'experiment_coder').windows
  assert.deepEqual(windows(), [])
  step('claim')
  step('brief', {title: 'Two candidates', research_goal: '验证初始问题' })
  pass('novelty_critic')
  step('claim')
  pass('experiment_coder', 'experiment_coder')
  step('claim', {actor: 'orca_session_id:one'})
  step('claim', {actor: 'two', terminal_handle: 'term_2'}, 1)
  assert.deepEqual(windows().map(w => [w.idea_id, w.address]), [
    ['candidate-0', 'orca_session_id:one'], ['candidate-1', 'term_2']
  ])
  assert.throws(() => step('forget', {idea_id: 'candidate-0', session_id: 'one'}), /空闲/)
  step('recover')
  assert.deepEqual(windows().map(w => w.session_id), ['two'])
  step('claim', {actor: 'new'})
  step('handoff', {actor: 'new', next: [{role:'experiment_critic', idea_id:'candidate-0', request:'review'}]})
  assert.equal(windows().find(w => w.session_id === 'new').task_id, undefined)
  step('forget', {role:'experiment_coder', idea_id:'candidate-0', session_id:'new'})
  assert.deepEqual(windows().map(w => w.address), ['term_2'])
  step('cancel')
  assert.deepEqual(windows(), [])
})

test('experiment_critic must verify a known-answer fixture and comparisons file before scaling or advancing', t => {
  const { root, step } = create(t)
  step('claim', { actor: 's1' })
  step('brief', { actor: 's1', title: 'Check', research_goal: '验证已知答案样例' })
  step('handoff', { actor: 's1', next: [{ role: 'experiment_coder', idea_id: 'A.1', request: 'run subset' }] })
  step('claim', { actor: 's2' })
  step('handoff', { actor: 's2', next: [{ role: 'experiment_critic', idea_id: 'A.1', request: 'audit' }] })
  const task = step('claim', { actor: 's3' }).tasks[0]
  const write = extra => writeReview(root, task, 'result.json', {
    task_id: task.id, role: 'experiment_critic', idea_id: 'A.1',
    data: { control_check: 'fixed', outcome: 'supported', ...extra }
  })
  write({})
  assert.throws(() => step('handoff', { actor: 's3', scale_to_fullset: true,
    next: [{ role: 'experiment_coder', idea_id: 'A.1', request: 'fullset' }] }), /已知答案样例/)
  write({ known_answer_check: { fixture: 'src/checks/missing', command: 'python run.py',
    stages: ['load', 'decide', 'report'], rerun: true, passed: true, comparisons: 'src/eval/comparisons.json' } })
  assert.throws(() => step('handoff', { actor: 's3', scale_to_fullset: true,
    next: [{ role: 'experiment_coder', idea_id: 'A.1', request: 'fullset' }] }), /找不到/)
  write({ known_answer_check: { fixture: 'src/checks/A.1', command: 'python src/checks/A.1/run.py',
    stages: ['load', 'decide', 'report'], rerun: true, passed: true, comparisons: 'src/eval/comparisons.json' } })
  const passed = step('handoff', { actor: 's3', scale_to_fullset: true,
    next: [{ role: 'experiment_coder', idea_id: 'A.1', request: 'fullset' }] })
  assert.equal(passed.tasks[0].role, 'experiment_coder')
})

test('taskPrompt scopes rule files to the assigned role and points to existing rules', t => {
  const rulesDir = new URL('../', import.meta.url)
  for (const [role, files] of Object.entries(ROLE_RULES)) {
    assert.ok(files.length > 0, role)
    for (const rel of files) {
      assert.ok(fs.existsSync(new URL(rel, rulesDir)), role + ' missing ' + rel)
    }
  }
  const { root } = create(t)
  fs.mkdirSync(path.join(root, 'prompts', 'roles'), { recursive: true })
  fs.mkdirSync(path.join(root, 'skills'), { recursive: true })
  fs.writeFileSync(path.join(root, 'skills', 'index.json'), JSON.stringify({ skills: [] }))
  fs.writeFileSync(path.join(root, 'prompts', 'roles', 'experiment_coder.md'), '# Experiment Coder\n')
  const prompt = taskPrompt(root, { id: 't1-1', role: 'experiment_coder', idea_id: 'A.1', state: 'ready', round: 1 })
  assert.match(prompt, /rules\/experiments\.md/)
  assert.doesNotMatch(prompt, /SCORING\.md|rules\/writing\.md/)
})
