import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { relevantHistory } from './exploration.mjs'
import { execFile, execFileSync } from 'node:child_process'
import { finalizeBlindRanking, checkComparison } from './review.mjs'
import { dispatchStudy } from './dispatch.mjs'
import { snapshotWorkflow } from './study-files.mjs'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { apply, contacts, current, readPlan, readProblem, readLessons, readExploration, initialize, routesFor, extractProblemPatch, taskPrompt, ROLE_RULES, WORKFLOW_ROLES as roles } from './memory.mjs'

const workflow = fs.readFileSync(new URL('../WORKFLOW.md', import.meta.url), 'utf8')

const makeDossier = tag => ({
  problem: 'Handles ' + tag + ' under constrained latency and memory budgets across heterogeneous workloads.',
  contribution: 'Introduces a lightweight scheduling policy for ' + tag + ' without retraining the backbone model.',
  method: 'Tracks queue depth and estimates per-request cost to adjust batch formation dynamically for ' + tag + '.',
  experiments: 'Evaluated on three public benchmarks with matched compute budgets and three random seeds for ' + tag + '.',
  limitations: 'Performance degrades when request arrival variance is negligible or device overhead dominates ' + tag + '.'
})
const target = { venue: 'Venue A', edition: '2026 main', direction: 'few-shot classification' }
const comparison = () => ({
  mode: 'venue_full',
  manuscript_version: 'paper-v2', target,
  rubric: { mode: 'official', source_url: 'https://example.org/guide', locator: 'Section 3',
    criteria: 'Empirical and technical contribution', scale: { 2:'weak', 4:'fair', 7:'strong' } },
  candidate_dossier: makeDossier('dynamic batching'),
  papers: Array.from({ length: 10 }, (_, i) => ({
    title: 'Reference ' + i, url: 'https://example.org/paper/' + i, doi: '10.9999/' + i,
    venue: target.venue, direction: target.direction, year: 2023 + i % 3, published: true,
    tier: i < 2 ? 'oral' : i < 4 ? 'spotlight' : 'regular',
    dossier: makeDossier('baseline-' + i),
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
const firstRead = {
  reverse_outline:'A tie limits one-client speedups. The deadline rule covers all late replies. Table 3 tests ties.',
  comparison:{contrast:'One reply versus all late replies',conditions:'Two simultaneous final replies',endpoint:'Round duration',
    observation:'One edit saves no time',inference:'Both bottlenecks need attention'},
  manuscript_version: 'paper-v2', figure_skim: 'Fig. 1 shows bottleneck and contrast clearly', argument_gap:'none',
  takeaway:'Tied arrivals limit the saving from speeding up one client. The rule targets all clients above the deadline.', objection: 'Simpler controller?', locator: 'Table 3' }
const questions = [{id:'C1',claim:'Lower latency',alternative:'Smaller batches',control:'Fixed batch',falsifier:'No gap'}]
const fix = kind => ({kind, issue:'Wrong units', verify:'Compare raw seconds'})
const pageRead = {hook:'An idle client', lost:'Notation in paragraph 2', argument_gap:'none', remembered:'Several clients can bind the deadline, so the rule covers every late reply.',
  objection:'Could a fixed allocation suffice?', cut:'Solver defaults'}
const blueprintFixture = {
  file: 'manuscript/blueprint.md',
  conflict: 'Static batching stalls tail latency even at minimum model width',
  insight: 'A second slow client bounds the saving from accelerating the slowest one alone.',
  design_rationale: 'Each reply above the deadline keeps the round open. The rule shortens all such replies and leaves the rest intact.',
  evidence_plan:[{section:'Evaluation',claim_id:'C1',purpose:'main'}],
  sections: [
    { title: 'Introduction', question: 'Why does latency stay high?', answer: 'A second reply still holds the round open.' },
    { title: 'Method', question: 'Which replies need to change?', answer: 'A deadline applies to every reply.' },
    { title: 'Evaluation', question: 'Where does this matter?', answer: 'Ties rule out gains from changing only one reply.' }
  ],
  appendix_cuts: ['Per-seed engineering diagnostics moved to Appendix B'],
  lexicon: [{ term: 'adaptive batch split', symbol: 'b_i', meaning: 'Per-round dynamic batch size' }],
  figures: [{ id: 'Fig. 1', role: 'opening', kind: 'derivation', question: 'Why does fixed batching stall?' }],
  claim_ids: ['C1']
}
// Visual-first 3-author + editor writing cycle (after entering story_architect):
// pitch -> select -> blueprint -> opening_figure -> opening -> read -> figures -> draft -> integrate
const storySteps = 'paper_editor story_architect figure_designer paper_writer paper_editor figure_designer paper_writer story_architect'
function packageFixture(root, task) {
  const folder = path.join(root,'deliverables',path.basename(root),task.id)
  const files = {pdf:'paper.pdf',latex:'paper.tex',bibliography:'refs.bib',figure:'plot.pdf',
    figureSource:'plot.py',code:'main.py',config:'config.json',results:'results.csv',guide:'README.md',manifest:'manifest.csv'}
  fs.mkdirSync(folder,{recursive:true})
  for (const file of Object.values(files)) fs.writeFileSync(path.join(folder,file),file)
  fs.writeFileSync(path.join(folder,'delivery.json'),JSON.stringify({
    idea_id:task.idea_id, manuscript_version:task.approval.version, files
  }))
  return folder
}

const novelty = {
  closest_work:'Adaptive batching (2024)', locator:'Section 3, eq. 2', overlap:'Choose batches by size',
  difference:'Account for queue length', significance:'Decide when monitoring pays off',
  distinguishing_test:'For equal sizes, only queue-aware scheduling changes batches under load'
}

const proposalFixture = {parents:['baseline'],expected:'Reduce waiting at high load',
  route:{problem:'Waiting',mechanism:'Batch scheduler',change:'Use queue length',retry:'Fix the queue estimate',alternatives:['Priority queue']}}
function taskData(task, to) {
  if (task.role === 'idea_proposer') return {...proposalFixture}
  if (task.role === 'novelty_critic') return {questions, ...novelty, verdict:to === 'idea_proposer' ? 'reject_revise' : 'approve'}
  if (task.role === 'release_packager') return {manuscript_version:task.approval.version}
  if (task.role === 'release_auditor') return {manuscript_version:task.approval.version,decision:'deliver',
    checks:{numbers_match_logs:true,method_matches_code:true,citations_complete:true,reproducibility_ready:true},
    blocking_issues:[]}
  const decision = { idea_proposer:'rethink', experiment_coder:'supplement', analysis_coder:'supplement' }[to] || 'retain'
  const finding = {id:'C1', status:'keep', tested:true, control_result:'Fixed batch slower',
    evidence:'artifacts/paired.csv', locator:'row 2', observation:'1 second', conclusion:'Faster on CPU'}
  return {
    options:['Spare time','Throughput'].map(angle => ({angle, hook:'Idle time', comparison:'Same budget', takeaway:angle, claim_ids:['C1']})),
    choice:'Spare time', reason:'Explains the gap', page:'manuscript/opening.md',
    blueprint: blueprintFixture,
    feedback: 'Align section 2 hook with Fig. 1',
    visual_check: 'Checked rendered figure at column width; labels crisp and legible',
    cohesion_check: 'Checked narrative flow, appendix cuts, and unified lexicon across text and figures',
    figure:{derivation:'An algebraic example in paragraph 1'}, preview:'manuscript/draft.md',
    objection:'Weak contrast', missing_evidence:'Matched comparison',
    ...(task.role === 'experiment_critic' && {outcome:'supported',scope:'fullset',
      assessment:{action:to === 'idea_proposer' ? 'redesign' : 'continue',basis:'valid', match:'aligned', actual:'1 second',reason:'Test latency'}}),
    questions, control_check:'Fixed batch on identical inputs',
    known_answer_check: { fixture:'src/checks/A.1', command:'python src/checks/A.1/run.py',
      stages:['load','decide','report'], rerun:true, passed:true, comparisons:'src/eval/comparisons.json' },
    value:{decision, headline:'Latency',
      strongest_objection:'GPU untested', findings:[finding]},
    manuscript_version:'paper-v2', story:{claim_ids:['C1'], title:'Batch selection', question:'Latency?',
      mechanism:'Batch size', main_comparison:'Fixed', boundary:'CPU', mechanism_figure:'Figure 1',
      difficulty:'Static batching', implication:'Lower latency on CPU only', emphasis:'method: Section 3', discussion:'Section 6'},
    verdict: task.writing?.phase === 'read' ? 'expand' : task.story && ['story_architect','figure_designer','paper_writer'].includes(to) ? 'revise' : 'approve_review',
    science:to === 'analysis_coder' ? 'missing' : 'supported',
    expression:['story_architect','figure_designer','paper_writer'].includes(to) ? 'revise' : 'clear',
    reader_summary:'Lower latency', figure_readback:'Figure 1', claim_check:'Table 3',
    major_count:0, rebuttal_verified:true, story_verified:true
  }
}
function score(task, overrides = {}) {
  const dimensions = Object.fromEntries(
    ['novelty','soundness','experiments','significance','readability','reproducibility']
      .map(id => [id, { score: 3, basis: 'Table 4 compared to Reference 2' }]))
  const base = {
    readability:{verdict:'clear'}, manuscript_version: 'paper-v2', confidence: 'Partial coverage', blocking_ids: [],
    issues: [],
    response_assessment: 'The revision clarifies the scope and resolves R1.',
    recommendation: task.role === 'peer_reviewer' ? 'revise' : 'release',
    readiness:'ready', scientific_value:'Useful under load', objection_resolution:'Table 3 addresses fixed batch',
    scoring: { comparison: 'comparison.json', mode: 'official', overall: '4',
      rationale: 'Missing matched controls', dimensions, confidence_level: 'medium' }
  }
  const data = { ...base, ...overrides }
  if (!('readiness' in overrides)) data.readiness = {revise:'revise', reject:'rethink', stop:'rethink',
    supplement_analysis:'more_evidence', supplement_experiment:'more_evidence', supplement:'more_evidence'}[data.recommendation] || 'ready'
  return { task_id: task.id, role: task.role, idea_id: task.idea_id, data }
}
function finishEvidence(root, task, step, index = 0, to) {
  if (task.writing?.phase === 'read') step('page_read', pageRead, index)
  if (task.role === 'paper_editor' && task.story) step('first_read', {...firstRead, manuscript_version:task.manuscript_version}, index)
  if (task.role === 'blind_ranker') {
    const packet = JSON.parse(fs.readFileSync(path.join(root, task.blind_packet), 'utf8'))
    let ranking
    if (packet.skipped) {
      ranking = { skipped: true, reason: packet.reason }
    } else {
      const key = JSON.parse(fs.readFileSync(path.join(root, 'memory/blind', task.id + '.json'), 'utf8'))
      // Order higher tiers first so happy-path fixtures pass concordance checks.
      const sorted = packet.passes[0].slice().sort((a, b) => (key.items[b].tier_rank ?? 0) - (key.items[a].tier_rank ?? 0))
      ranking = {
        skipped: false,
        passes: packet.passes.map((_, idx) => ({
          pass: idx + 1,
          value: sorted,
          credibility: sorted,
          rationale: 'Pass ' + (idx + 1) + ' compares value and empirical support across all anonymized cards.'
        })),
        suspected_leaks: []
      }
    }
    writeReview(root, task, 'ranking.json', ranking)
    writeReview(root, task, 'result.json', {
      task_id: task.id, role: 'blind_ranker', idea_id: task.idea_id, summary: 'ranked',
      inputs: [task.blind_packet],
      data: { skipped: packet.skipped, blind_packet: task.blind_packet, ranking: 'artifacts/' + task.id + '/ranking.json',
        passes_completed: packet.skipped ? 0 : packet.passes.length, suspected_leaks: [] }
    })
    return 'artifacts/' + task.id + '/result.json'
  }
  if (!['peer_reviewer', 'meta_reviewer'].includes(task.role)) {
    const rel = 'artifacts/' + task.id + '/result.json'
    if (task.role === 'release_packager') packageFixture(root,task)
    const data = taskData(task, to)
    if (task.role === 'paper_editor' && task.story) data.manuscript_version = task.manuscript_version
    if (['paper_writer', 'story_architect'].includes(task.role) && (task.fix || task.writing?.revision_origin)) {
      const prior = task.writing?.revision_origin?.version || task.manuscript_version || 'paper-v2'
      const num = Number(prior.match(/(\d+)$/)?.[1] || 2)
      data.manuscript_version = 'paper-v' + (num + 1)
    } else if (task.role === 'story_architect' && task.writing?.phase === 'integrate' && task.manuscript_version) {
      data.manuscript_version = task.manuscript_version
    }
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
    base_comparison: 'artifacts/' + prior + '/comparison.json', audited_base: true,
    candidate_dossier: makeDossier('revised dynamic batching'),
    delta_summary: 'Verified base pool and audited v2 revisions against anchors.'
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
  for (const name of ['opening.md','draft.md','blueprint.md']) fs.writeFileSync(path.join(root,'manuscript',name), '# Example')
  fs.writeFileSync(path.join(root,'artifacts/paired.csv'), 'claim,delta\nC1,-1')
  const step = (action, fields = {}, index = 0) => {
    const s = current(root), task = s.tasks[index]
    if (task?.role === 'release_packager' && action === 'handoff' && !fields.evidence) packageFixture(root,task)
    let evidence = fields.evidence
    if (evidence === undefined && ['handoff', 'deliver'].includes(action) && task) {
      evidence = 'artifacts/' + task.id + '/result.json'
      const full = path.join(root, evidence)
      if (!fs.existsSync(full)) {
        fs.mkdirSync(path.dirname(full), { recursive: true })
        const data = taskData(task, fields.next?.[0].role)
        if (task.role === 'novelty_critic' && fields.next.length > 1) {
          data.candidates = Object.fromEntries(fields.next.map(({idea_id}) => [idea_id,
            {candidate_id:idea_id, questions, verdict:'approve', ...novelty, difference:'Test ' + idea_id}]))
        }
        fs.writeFileSync(full, JSON.stringify({ task_id: task.id, role: task.role, idea_id: task.idea_id, data }))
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

test('all 16 roles (intake + 3+1 writing studio + adversarial stages + blind_ranker) have a path from the user to delivery, with zero loops back to intake', () => {
  assert.equal(Object.keys(roles).length, 16)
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
    const nextTarget = role === 'peer_reviewer' ? 'blind_ranker' : 'release_packager'
    const handoff = (to = nextTarget) => step('handoff', { evidence: 'artifacts/' + task.id + '/result.json',
      next: [{ role: to, idea_id: task.idea_id, request: 'Check' }] })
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
      candidate_dossier: makeDossier('updated dynamic batching'),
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
      result.data.readiness = 'ready'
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
  step('handoff', { actor: 's-ana-critic', next: [{ role: 'story_architect', idea_id: 'A.1', request: 'pitch story' }] })
  step('claim', { actor: 's-architect' })
  const roleActor = { story_architect: 's-architect', figure_designer: 's-designer', paper_writer: 's-writer', paper_editor: 's-editor' }
  for (const role of storySteps.split(' ')) {
    const t = current(root).tasks[0]
    if (t.writing.phase === 'read') step('page_read', {actor:t.owner,...pageRead})
    step('handoff',{actor:t.owner,next:[{role,idea_id:'A.1',request:'Prepare manuscript'}]})
    step('claim',{actor:roleActor[role]})
  }
  step('handoff', { actor: 's-architect', next: [{ role: 'paper_editor', idea_id: 'A.1', request: 'edit' }] })
  // Cross-hop: none of the three writing authors can claim paper_editor.
  assert.throws(() => step('claim', { actor: 's-architect' }), /不同会话|story_architect/)
  assert.throws(() => step('claim', { actor: 's-designer' }), /figure_designer/)
  assert.throws(() => step('claim', { actor: 's-writer' }), /paper_writer/)
  step('claim', { actor: 's-editor' })
  step('first_read', {actor:'s-editor', ...firstRead})
  step('handoff', { actor: 's-editor', next: [{ role: 'peer_reviewer', idea_id: 'A.1', request: 'review' }] })
  // Cross-hop: none of the writing team can claim peer_reviewer even though editor was sender.
  assert.throws(() => step('claim', { actor: 's-architect' }), /story_architect/)
  assert.throws(() => step('claim', { actor: 's-designer' }), /figure_designer/)
  assert.throws(() => step('claim', { actor: 's-writer' }), /paper_writer/)
  const pr = step('claim', { actor: 's-peer' }).tasks[0]
  const prEv = finishEvidence(root, pr, (a, f) => step(a, { actor: 's-peer', ...f }))
  step('handoff', { actor: 's-peer', evidence: prEv, next: [{ role: 'blind_ranker', idea_id: 'A.1', request: 'rank' }] })
  // Cross-hop: writing team, editor and peer reviewer cannot claim blind_ranker.
  assert.throws(() => step('claim', { actor: 's-architect' }), /story_architect/)
  assert.throws(() => step('claim', { actor: 's-designer' }), /figure_designer/)
  assert.throws(() => step('claim', { actor: 's-writer' }), /paper_writer/)
  assert.throws(() => step('claim', { actor: 's-editor' }), /paper_editor/)
  assert.throws(() => step('claim', { actor: 's-peer' }), /不同会话|peer_reviewer/)
  const br = step('claim', { actor: 's-ranker' }).tasks[0]
  const brEv = finishEvidence(root, br, (a, f) => step(a, { actor: 's-ranker', ...f }))
  step('handoff', { actor: 's-ranker', evidence: brEv, next: [{ role: 'meta_reviewer', idea_id: 'A.1', request: 'meta' }] })
  // Cross-hop: writing team, editor, peer reviewer and blind ranker cannot claim meta_reviewer.
  assert.throws(() => step('claim', { actor: 's-architect' }), /story_architect/)
  assert.throws(() => step('claim', { actor: 's-designer' }), /figure_designer/)
  assert.throws(() => step('claim', { actor: 's-writer' }), /paper_writer/)
  assert.throws(() => step('claim', { actor: 's-editor' }), /paper_editor/)
  assert.throws(() => step('claim', { actor: 's-peer' }), /不同会话|peer_reviewer/)
  assert.throws(() => step('claim', { actor: 's-ranker' }), /不同会话|blind_ranker/)
  const mr = step('claim', { actor: 's-meta' }).tasks[0]
  const mrEv = finishEvidence(root, mr, (a, f) => step(a, { actor: 's-meta', ...f }))
  step('handoff', { actor: 's-meta', evidence: mrEv, next: [{ role: 'release_packager', idea_id: 'A.1', request: 'pack' }] })
  step('claim', { actor: 's-packager' })
  step('handoff', { actor: 's-packager', next: [{ role: 'release_auditor', idea_id: 'A.1', request: 'audit' }] })
  // Cross-hop: experiment_coder, analysis_coder, and writing trio cannot claim release_auditor.
  assert.throws(() => step('claim', { actor: 's-exp-coder' }), /experiment_coder/)
  assert.throws(() => step('claim', { actor: 's-ana-coder' }), /analysis_coder/)
  assert.throws(() => step('claim', { actor: 's-architect' }), /story_architect/)
  assert.throws(() => step('claim', { actor: 's-designer' }), /figure_designer/)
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
      const fixKind = { story_architect: 'story', figure_designer: 'figure', paper_writer: 'writing' }[to]
      const repair = task.role === 'paper_editor' && task.story && fixKind ? fix(fixKind)
        : task.role === 'experiment_critic' && to === 'experiment_coder' ? fix('design') : undefined
      step('handoff', { actor: owner, evidence, next: [{ role: to, request: 'evaluate', idea_id: 'cand-0', fix:repair }] })
      owner = actorFor(to)
      step('claim', { actor: owner })
    }
  }
  walk('idea_proposer novelty_critic idea_proposer novelty_critic experiment_coder experiment_critic experiment_coder experiment_critic')
  walk('idea_proposer novelty_critic experiment_coder experiment_critic analysis_coder analysis_critic analysis_coder analysis_critic')
  walk('idea_proposer novelty_critic experiment_coder experiment_critic analysis_coder analysis_critic experiment_coder experiment_critic analysis_coder analysis_critic')
  walk('story_architect paper_editor analysis_coder analysis_critic')
  // Full 3-author flow + internal pushbacks (figure_designer->story_architect, paper_writer->figure_designer, paper_writer->story_architect)
  // + story_architect->paper_writer direct branch + editor triage (story / figure / writing).
  walk('story_architect paper_editor story_architect figure_designer story_architect figure_designer paper_writer paper_editor figure_designer paper_writer figure_designer paper_writer story_architect paper_editor')
  walk('paper_writer paper_editor figure_designer paper_writer paper_editor peer_reviewer blind_ranker meta_reviewer peer_reviewer blind_ranker meta_reviewer')
  walk('story_architect paper_writer story_architect paper_editor story_architect paper_writer story_architect paper_editor peer_reviewer blind_ranker meta_reviewer figure_designer paper_writer paper_editor')
  walk('peer_reviewer blind_ranker meta_reviewer paper_writer paper_editor peer_reviewer blind_ranker meta_reviewer analysis_coder analysis_critic story_architect ' + storySteps + ' paper_editor')
  walk('peer_reviewer blind_ranker meta_reviewer experiment_coder experiment_critic analysis_coder analysis_critic story_architect ' + storySteps + ' paper_editor')
  walk('peer_reviewer blind_ranker meta_reviewer release_packager release_auditor release_packager release_auditor story_architect paper_writer story_architect paper_editor')
  walk('peer_reviewer blind_ranker meta_reviewer release_packager release_auditor figure_designer paper_writer paper_editor')
  walk('peer_reviewer blind_ranker meta_reviewer release_packager release_auditor paper_writer paper_editor')
  walk('peer_reviewer blind_ranker meta_reviewer release_packager release_auditor experiment_coder experiment_critic')
  // Verify the other one-way mid-stream shortcuts from research_intake exist on the graph:
  for (const shortcut of ['novelty_critic', 'experiment_coder', 'analysis_coder', 'story_architect']) {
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
  const main = ('analysis_critic story_architect ' + storySteps + ' paper_editor peer_reviewer blind_ranker meta_reviewer release_packager release_auditor').split(' ')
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
  if (task.role === 'release_packager') packageFixture(root,task)
  writeReview(root, task, 'result.json', {
    task_id:task.id, role:task.role, idea_id:task.idea_id, data:{...taskData(task, to), ...patch}
  })
  step('handoff', {evidence, next:[{role:to, idea_id:'A', request:'Read', ...fields}]})
  return step('claim').tasks[0]
}

const primary = {subject:'最小档设备',metric:'准确率',cutoff:'末五轮',control:'直接融合'}
const reading = { comparison:'K200', observation:'最小档下降 0.21 点', evidence:'artifacts/paired.csv',locator:'最小档第 2 行' }
function directionStudy(t) {
  const fixture = create(t), {root,step,routes} = fixture
  fs.mkdirSync(path.join(root,'skills'))
  fs.writeFileSync(path.join(root,'skills/index.json'),JSON.stringify({skills:[]}))
  snapshotWorkflow(root,{},workflow,{routes,conditions:{}})
  step('claim')
  step('brief',{title:'设备',research_goal:'最小档获益吗？',protocol:{target:primary}})
  const comparisons = [
    {id:'K30',...primary,cutoff:'第 26–30 轮'},
    {id:'K200',...primary},
    {id:'all',...primary,subject:'全网'},
    {id:'speed',...primary,metric:'耗时'},
    {id:'weak',...primary,control:'不训练'}
  ]
  const save = () => fs.writeFileSync(path.join(root,'src/eval/comparisons.json'), JSON.stringify({comparisons}))
  save()
  return {...fixture, comparisons,save,move:(role,patch={},fields={}) => moveStudy(root,step,role,fields,patch)}
}

test('a shortened handoff cannot replace the target population, metric or control, even if the file is rewritten', t => {
  const {root,move,comparisons,save} = directionStudy(t)
  const coder = move('experiment_coder',{}, {request:'优化平均值'})
  assert.match(taskPrompt(root,coder),/最小档设备/)
  assert.throws(()=>move('experiment_critic'),/data.reading/)
  for (const [comparison,key] of [['all','subject'],['speed','metric'],['weak','control']]) {
    const critic = move('experiment_critic',{reading:{...reading,comparison}})
    assert.deepEqual(critic.inquiry.reading.issues,[key])
    assert.throws(()=>move('analysis_coder'),/未回答原问题/)
    if (key === 'subject') {
      comparisons[2].subject = primary.subject
      save()
      assert.throws(()=>move('analysis_coder'),/已改变/)
    }
    move('experiment_coder',{}, {fix:fix('implementation')})
  }
  move('experiment_critic',{reading})
  const valid = move('analysis_coder',{outcome:'negative'})
  assert.equal(valid.inquiry.reading.outcome,'negative')
  assert.deepEqual(valid.inquiry.reading.issues,[])
})

test('a short lead funds a matched comparison, not a conclusion. The reversal reaches writing without losing the early result', t => {
  const {root,step,move,comparisons,save} = directionStudy(t)
  move('experiment_coder')
  const early = {...reading,comparison:'K30',observation:'早期 +1.427 点'}
  const audit = move('experiment_critic',{reading:early})
  assert.throws(()=>move('analysis_coder'),/截止点/)
  function extend(final_comparison) {
    writeReview(root,audit,'result.json',{task_id:audit.id,role:audit.role,idea_id:'A',data:{...taskData(audit),final_comparison}})
    step('handoff',{scale_to_fullset:true,next:[{role:'experiment_coder',idea_id:'A',request:'比较两个方法'}]})
  }
  assert.throws(()=>extend(),/final_comparison/)
  assert.throws(()=>extend('all'),/测量对象/)
  extend('K200')
  step('claim')
  comparisons.push({id:'other',...primary})
  save()
  move('experiment_critic',{reading:{...reading,comparison:'other'}})
  assert.throws(()=>move('analysis_coder'),/保留的比较 K200/)
  move('experiment_coder',{}, {fix:fix('implementation')})
  move('experiment_critic',{reading:{...reading,observation:'末期 −7.532 点'}})
  const a = move('analysis_coder',{outcome:'negative'})
  assert.equal(a.inquiry.reading.proxy.observation,early.observation)
  assert.match(taskPrompt(root,a),/排序反转/)
  const critic = move('analysis_critic')
  const value = taskData(critic).value
  assert.throws(()=>move('story_architect',{value}),/绑定原问题/)
  const f = value.findings[0]
  Object.assign(f,{comparison:'K30',status:'narrow',conclusion:'同一分区观察到反转'})
  assert.throws(()=>move('story_architect',{value}),/截止点/)
  f.comparison='K200'
  const architect = move('story_architect',{value})
  assert.deepEqual(architect.inquiry.primary_ids,['C1'])
  assert.match(architect.inquiry.reading.observation,/7.532/)
  for (const role of ['paper_editor','peer_reviewer','blind_ranker','meta_reviewer']) {
    assert.doesNotMatch(taskPrompt(root,{...architect,role,story:{}}),/1\.427|7\.532|最小档设备/)
  }
})

test('direct writing and story selection cannot substitute a supporting claim for the main answer', t => {
  const {move} = directionStudy(t)
  const value = taskData({role:'research_intake'}).value
  value.findings.push({...value.findings[0],id:'C2'})
  const data = {questions:[...questions,{...questions[0],id:'C2'}],value}
  value.findings[0].comparison = 'all'
  assert.throws(()=>move('story_architect',data),/测量对象/)
  value.findings[0].comparison = 'K200'
  const architect = move('story_architect',data)
  const options = taskData(architect).options
  options[0].claim_ids=['C2']
  assert.throws(()=>move('paper_editor',{options}),/主线须回答原问题/)
})

test('an exploratory branch has its own return condition and never changes the other task', t => {
  const {root,step} = directionStudy(t)
  const explore = {why:'排除参照漂移',return_when:'重放后恢复主比较'}
  const next = [{role:'idea_proposer',idea_id:'A',request:'主实验'},
    {role:'idea_proposer',idea_id:'B',request:'零更新重放',explore}]
  assert.throws(()=>step('handoff',{next:[{...next[1],explore:{why:'漂移'}}]}),/return_when/)
  const [main,other] = step('handoff',{next}).tasks
  assert.equal(main.explore,undefined)
  assert.match(taskPrompt(root,other),/重放后恢复主比较/)
  assert.doesNotMatch(taskPrompt(root,main),/重放后恢复主比较/)
})

test('a failed implementation, interrupted run and corrected retry retain distinct evidence on one branch', t => {
  const {root,step,move} = directionStudy(t)
  move('idea_proposer')
  assert.throws(()=>move('novelty_critic',{route:null}),/problem/)
  const review = move('novelty_critic')
  const file = path.join(root,review.evidence)
  const original = JSON.parse(fs.readFileSync(file,'utf8'))
  original.data.expected = 'post hoc'
  fs.writeFileSync(file,JSON.stringify(original))
  move('experiment_coder')
  move('experiment_critic',{scope:'subset',reading:{...reading,comparison:'K30'},tuning:'same mechanism, smaller batches'})
  const bug = {basis:'bug',action:'continue',match:'unknown',actual:'queue length stays zero',reason:'wrong index'}
  const invalid = {assessment:bug,outcome:'invalid',scope:'subset'}
  assert.throws(()=>move('experiment_coder',{...invalid,scope:'fullset'},{fix:fix('implementation')}),/scope/)
  assert.throws(()=>move('experiment_coder',invalid,{fix:fix('design')}),/implementation/)
  move('experiment_coder',invalid,{fix:fix('implementation')})
  move('experiment_critic',{scope:'subset',reading:{...reading,comparison:'K30'}})
  const hold = {basis:'truncated',action:'hold',match:'unknown',actual:'clock stopped early',reason:'cannot compare'}
  const pause = (a, outcome='inconclusive') => move('idea_proposer',{assessment:a,outcome,scope:'subset'},{idea_id:'B'})
  assert.throws(()=>pause(hold),/revisit/)
  assert.throws(()=>pause({...hold,action:'close'}),/正式负结果/)
  assert.throws(()=>pause({...hold,action:'close',basis:'valid',match:'opposite'},'negative'),/正式负结果/)
  const next = pause({...hold,revisit:'resume at full duration'})
  const prompt = taskPrompt(root,next)
  assert.match(prompt,/resume at full duration/)
  assert.doesNotMatch(prompt,/post hoc/)
  for (const role of ['peer_reviewer','meta_reviewer','paper_editor','blind_ranker']) {
    assert.doesNotMatch(taskPrompt(root,{...next,role,story:{}}),/resume at full duration|clock stopped early/)
  }
  const route = {...proposalFixture.route,retry:''}
  const retry = () => move('novelty_critic',{route,candidate_id:'B'},{idea_id:'B'})
  assert.throws(retry,/route.retry/)
  route.retry = 'A reached the time cap, budget now covers full duration'
  retry()
  const {nodes,problems} = readExploration(root)
  assert.deepEqual(nodes.map(n=>n.id),['A','B'])
  assert.equal(nodes[1].from,'A')
  assert.deepEqual(nodes[1].parents,[])
  assert.equal(nodes[0].steps[0].expected,proposalFixture.expected)
  assert.deepEqual(nodes[0].steps.map(s=>s.kind),['proposal','review','tuning','assessment','assessment'])
  assert.deepEqual(nodes[0].steps.slice(-2).map(s=>s.basis),['bug','truncated'])
  assert.equal(nodes[0].action,'hold')
  assert.deepEqual(problems[0].choices.find(c=>c.mechanism==='Priority queue').ids,[])
  const cli = JSON.parse(execFileSync(process.execPath,['state.mjs','exploration'],{cwd:root,encoding:'utf8'}))
  assert.deepEqual(cli.nodes,nodes)
})

test('closing a candidate requires the original full comparison, leaves the goal alive and passes the counterexample', t => {
  const {root,move,step,comparisons,save} = directionStudy(t)
  move('idea_proposer')
  move('novelty_critic')
  move('experiment_coder')
  const critic = move('experiment_critic',{scope:'fullset',reading})
  const assessment = {basis:'valid',match:'opposite',actual:'waiting grew',reason:'the queue estimate lags',action:'close'}
  const close = () => move('idea_proposer',{outcome:'negative',assessment},{idea_id:'C'})
  comparisons[1].metric='different'
  save()
  assert.throws(close,/已改变/)
  comparisons[1].metric=primary.metric
  save()
  assert.throws(()=>step('stop',{evidence:'artifacts/'+critic.id+'/result.json'}),/最后一个分支/)
  const c = close()
  assert.equal(c.pivot.objection,assessment.reason)
  const first = readExploration(root).nodes[0]
  assert.equal(first.action,'close')
  assert.equal(first.steps.at(-1).source,reading.evidence)
  assert.equal(first.steps.at(-1).match,'opposite')
  assert.equal(readPlan(root).research_goal,'最小档获益吗？')
})

test('related evidence survives recent unrelated work and switched mechanisms replace untested alternatives', t => {
  const {root,step,move} = directionStudy(t)
  move('idea_proposer')
  step('learn',{kind:'lesson',observation:'blocked requests',takeaway:'preserve original queue order',evidence:'artifacts/paired.csv'})
  const review = move('novelty_critic')
  const subject = readExploration(root)
  const unrelated = Array.from({length:35},(_,i)=>({idea_id:'other',observation:'different',takeaway:'new'+i}))
  const picked = relevantHistory(review,'',subject,[...readLessons(root),...unrelated])
  assert.deepEqual(picked.lessons.map(l=>l.takeaway),['preserve original queue order'])
  assert.match(taskPrompt(root,review),/preserve original queue order/)
  move('idea_proposer')
  move('novelty_critic',{candidate_id:'B',parents:['A'],route:{...proposalFixture.route,mechanism:'Priority queue',alternatives:[]}},{idea_id:'B'})
  const after = readExploration(root)
  assert.deepEqual(after.problems[0].choices.find(c=>c.mechanism==='Priority queue').ids,['B'])
  assert.deepEqual(after.nodes[1].parents,['A'])
})

test('novelty approval preserves the comparison for the tested idea and drops it on redesign', t => {
  const {root,step} = create(t)
  step('claim')
  step('brief', {title:'A', research_goal:'Latency'})
  const move = (role, data, fields) => moveStudy(root, step, role, fields, data)
  move('novelty_critic')
  assert.throws(() => move('experiment_coder', {verdict:'reject_revise'}), /approve/)
  assert.throws(() => move('experiment_coder', {}, {idea_id:'B'}), /同一候选/)
  for (const key of Object.keys(novelty)) {
    assert.throws(() => move('experiment_coder', {[key]:' '}), new RegExp(key))
  }
  for (const role of ['experiment_coder','experiment_critic','analysis_coder','analysis_critic']) {
    assert.deepEqual(move(role).inquiry.novelty, novelty)
  }
  assert.equal(move('idea_proposer').inquiry, undefined)
  assert.equal(move('novelty_critic').inquiry, undefined)
  assert.equal(move('experiment_coder',{difference:'Switch by deadline'}).inquiry.novelty.difference, 'Switch by deadline')
})

test('a missing simplification challenge, unsupported claim or stale evidence cannot silently reach writing', t => {
  const {root, step} = create(t)
  step('claim')
  step('brief', {title:'A', research_goal:'Latency'})
  const move = (role, data) => moveStudy(root, step, role, {}, data)
  assert.throws(() => move('experiment_coder', {questions:[]}), /简化对照/)
  assert.throws(() => move('analysis_coder', {questions:[...questions,...questions]}), /重复/)
  assert.throws(() => move('story_architect', {value:null}), /研究价值/)
  move('analysis_coder')
  const critic = move('analysis_critic')
  const {value} = taskData(critic)
  const submit = () => move('story_architect', {value})
  const f = value.findings[0]
  f.evidence = 'artifacts/' + critic.id + '/result.json'
  assert.throws(submit, /本次裁决本身/)
  f.evidence = 'artifacts/paired.csv'
  assert.throws(() => move('story_architect', {value:{...value,findings:[]}}), /尚未回应/)
  assert.throws(() => move('story_architect', {value:{...value,decision:'supplement'}}), /补证/)
  f.evidence = 'artifacts/missing.csv'
  assert.throws(submit, /不存在/)
  f.evidence = 'artifacts/' + critic.id + '/metrics.csv'
  fs.writeFileSync(path.join(root,f.evidence), 'id,delta\nC1,0.1')
  f.tested = false
  assert.throws(submit, /简化对照/)
  f.status = 'narrow'
  f.limitation = 'Only the system comparison is available'
  value.decision = 'reframe'
  const architect = submit()
  assert.equal(architect.inquiry.value.findings[0].status, 'narrow')
  assert.equal(architect.writing.phase,'pitch')
  assert.throws(() => move('paper_editor',{options:[]}), /两到三个/)
  assert.throws(() => move('paper_editor',{options:taskData(architect).options.map(o=>({...o,claim_ids:['C2']}))}), /claim_ids/)
  assert.equal(move('paper_editor').writing.phase,'select')
  assert.throws(() => move('peer_reviewer'),/不能送审/)
  assert.throws(() => move('story_architect',{choice:'missing'}),/已有的故事/)
  assert.equal(move('story_architect').writing.phase,'blueprint')
  assert.throws(() => move('figure_designer',{blueprint:{...blueprintFixture,appendix_cuts:null}}),/appendix_cuts/)
  assert.throws(() => move('figure_designer',{blueprint:{...blueprintFixture,sections:[]}}),/sections/)
  for (const key of ['insight','design_rationale']) {
    assert.throws(() => move('figure_designer',{blueprint:{...blueprintFixture,running_example:'seed 352',[key]:''}}),new RegExp(key))
  }
  const outline = [{title:'Experiment',question:'What happens?',next_hook:'What happens next?'}]
  assert.throws(() => move('figure_designer',{blueprint:{...blueprintFixture,sections:outline}}),/answer/)
  assert.equal(move('figure_designer').writing.phase,'opening_figure')
  assert.throws(() => move('paper_writer',{figure:{source:'manuscript/screenshot.png'}}),/pptx/)
  assert.equal(move('paper_writer').writing.phase,'opening')
  assert.throws(() => move('paper_editor',{page:'manuscript/missing.pdf'}),/缺少稿件/)
  assert.equal(move('paper_editor').writing.phase,'read')
  assert.throws(() => move('figure_designer'),/page_read/)
  fs.unlinkSync(path.join(root,'artifacts',current(root).tasks[0].id,'result.json'))
  step('page_read',pageRead)
  const figs = move('figure_designer')
  assert.equal(figs.writing.phase,'figures')
  assert.equal(figs.round,1)
  assert.deepEqual(figs.writing.reader,pageRead)
  const draftTask = move('paper_writer')
  assert.equal(draftTask.writing.phase,'draft')
  assert.throws(() => move('story_architect',{preview:'manuscript/opening.md'}),/不能复用/)
  assert.throws(() => move('story_architect',{preview:'manuscript/missing.pdf'}), /缺少稿件/)
  const integrate = move('story_architect')
  assert.equal(integrate.writing.phase,'integrate')
  assert.throws(() => move('paper_editor', {cohesion_check:''}), /cohesion_check/)
  assert.throws(() => move('paper_editor', {story:{...taskData(architect).story,claim_ids:['C2']}}), /claim_ids/)
  assert.throws(() => move('paper_editor', {story:{}}), /title/)
  for (const key of ['difficulty','implication','emphasis','discussion']) {
    const story = {...taskData(architect).story, [key]:' '}
    assert.throws(() => move('paper_editor', {story}), new RegExp(key))
  }
  move('paper_editor')
  assert.throws(() => step('first_read',{...firstRead,figure_skim:''}), /figure_skim/)
  step('first_read',firstRead)
  assert.throws(() => move('peer_reviewer', {story_verified:false}), /主图/)
  assert.throws(() => move('release_packager', {local_only:true,verified_diff:'typo'}), /局部勘误/)
})

test('a measured bottleneck or TikZ diagram can open a paper without PowerPoint', t => {
  for (const plot of [true,false]) {
    const {root,step} = create(t)
    step('claim')
    step('brief',{title:'Batching',research_goal:'Explain the bottleneck'})
    for (const role of ['story_architect','paper_editor','story_architect','figure_designer']) moveStudy(root,step,role)
    const figure = {source:'manuscript/plot.' + (plot ? 'py' : 'tex'),preview:'manuscript/time.svg'}
    fs.writeFileSync(path.join(root,figure.source),plot ? 'raise Exception("must not execute")' : '\\begin{tikzpicture}')
    fs.writeFileSync(path.join(root,figure.preview),'<svg/>')
    const submitFig = () => moveStudy(root,step,'paper_writer',{}, {figure})
    if (plot) {
      figure.kind = 'data'
      assert.throws(submitFig,/data/)
      figure.data = '../times.csv'
      assert.throws(submitFig,/相对路径/)
      figure.data = 'manuscript/times.csv'
      assert.throws(submitFig,/非空/)
      fs.writeFileSync(path.join(root,figure.data),'batch,slowest,next\n1,10,9\n')
    }
    assert.deepEqual(submitFig().writing.figure,figure)
    assert.deepEqual(moveStudy(root,step,'paper_editor',{}, {figure}).writing.figure,figure)
    step('page_read',pageRead)
    // Visual-first: non-derivation figure must go to figure_designer before drafting.
    assert.throws(() => moveStudy(root,step,'paper_writer',{}, {verdict:'expand',edit_check:'10 - 9 = 1'}), /figure_designer/)
    moveStudy(root,step,'figure_designer',{}, {verdict:'expand',edit_check:'10 - 9 = 1'})
    moveStudy(root,step,'paper_writer',{}, {figure})
    moveStudy(root,step,'story_architect')
    const editor = moveStudy(root,step,'paper_editor',{}, {figure})
    assert.deepEqual(editor.figure,figure)
    step('first_read',firstRead)
    assert.equal(moveStudy(root,step,'peer_reviewer',{}, {edit_check:'Checked source'}).role,'peer_reviewer')
  }
})

test('example papers guide a paragraph, only registered findings support the claim and the first reader stays independent', t => {
  const {root,step,routes} = create(t)
  fs.mkdirSync(path.join(root,'skills'))
  fs.writeFileSync(path.join(root,'skills/index.json'),JSON.stringify({skills:[]}))
  snapshotWorkflow(root,{},workflow,{routes,conditions:{}})
  step('claim')
  step('brief',{title:'Latency',research_goal:'Check under load'})
  const move = (role,data={}) => moveStudy(root,step,role,{},data)
  for (const r of ['story_architect','paper_editor','story_architect']) move(r)
  const example = {paper:'Example A, edition 2',locator:'Fig. 2, p. 5',move:'Hold load fixed',use:'Evaluation paragraph 1'}
  const main = {section:'Evaluation',claim_id:'C1',purpose:'main'}
  const submit = (plan,examples=[example]) => move('figure_designer',{
    blueprint:{...blueprintFixture,exemplars:examples,evidence_plan:plan}})
  assert.throws(()=>submit([{...main,claim_id:example.paper}]),/范文/)
  assert.throws(()=>submit([{...main,section:'Old heading'}]),/section/)
  assert.throws(()=>submit([{...main,purpose:'boundary'}]),/main/)
  assert.throws(()=>submit([main],[{...example,locator:''}]),/locator/)
  const designer = submit([{...main,evidence:'example.pdf'}, {...main,purpose:'boundary'}])
  assert.equal(designer.blueprint.evidence_plan[0].evidence,'artifacts/paired.csv')
  assert.deepEqual(designer.blueprint.exemplars,[example])
  assert.equal(move('paper_writer').writing.blueprint.exemplars[0].move,example.move)
  const opening = move('paper_editor')
  assert.doesNotMatch(taskPrompt(root,opening),/Example A, edition 2/)
  step('page_read',pageRead)
  for (const role of ['figure_designer','paper_writer','story_architect']) move(role)
  const editor = move('paper_editor')
  assert.doesNotMatch(taskPrompt(root,editor),/Example A, edition 2/)
  assert.throws(()=>step('first_read',{...firstRead,reverse_outline:''}),/reverse_outline/)
  assert.throws(()=>step('first_read',{...firstRead,comparison:{contrast:'two methods'}}),/conditions/)
  const missing = 'The reader cannot tell which batch sizes are held fixed'
  step('first_read',{...firstRead,comparison:{missing}})
  const read = JSON.parse(fs.readFileSync(path.join(root,'artifacts',editor.id,'first-read.json'),'utf8'))
  assert.equal(read.reverse_outline,firstRead.reverse_outline)
  assert.equal(read.comparison.missing,missing)
  assert.throws(()=>move('peer_reviewer'),/还原主要比较/)
  const retry = moveStudy(root,step,'paper_writer',{fix:fix('writing')},{verdict:'revise',science:'supported',expression:'revise'})
  assert.equal(retry.reader_gap.reason,missing)
  assert.equal(retry.inquiry.value.headline,'Latency')
})

test('writing gaps stay in editing while a missing decisive comparison goes back to analysis', t => {
  const {root,step} = create(t)
  step('claim')
  step('brief',{title:'Latency',research_goal:'Check under load'})
  const move = (role,data) => moveStudy(root,step,role,{},data)
  for (const r of ['story_architect',...storySteps.split(' '),'paper_editor']) {
    if (current(root).tasks[0].writing?.phase === 'read') step('page_read',pageRead)
    move(r)
  }
  step('first_read',firstRead)
  assert.throws(()=>move('peer_reviewer',{science:'narrow',expression:'clear'}),/收窄/)
  assert.throws(()=>move('peer_reviewer',{science:'supported',expression:'revise'}),/表达/)
  assert.throws(()=>move('analysis_coder',{science:'supported',expression:'revise'}),/直接修订/)
  assert.throws(()=>move('peer_reviewer',{science:'missing',expression:'clear'}),/缺证据/)
  assert.equal(move('analysis_coder',{science:'missing',expression:'clear',missing_evidence:'No paired run'}).role,'analysis_coder')
})

test('full drafts get a fresh read before the editor sees the author, blueprint or previous objection', async t => {
  const {root,step} = create(t)
  fs.mkdirSync(path.join(root,'skills'))
  fs.writeFileSync(path.join(root,'skills/index.json'), JSON.stringify({skills:[]}))
  snapshotWorkflow(root, {research_intake:{agent:'codex'}}, workflow, {routes:routesFor(workflow), conditions:{}})
  const show = async () => JSON.parse((await promisify(execFile)(process.execPath, ['state.mjs','show'], {cwd:root})).stdout).tasks[0]
  step('claim')
  step('brief',{title:'Batching',research_goal:'Compare latency'})
  for (const role of ['story_architect', ...storySteps.split(' ')]) {
    if (current(root).tasks[0].writing?.phase === 'read') step('page_read',pageRead)
    moveStudy(root,step,role)
  }

  const architect = current(root).tasks[0]
  const draft = path.join(root,'manuscript/draft.md')
  fs.writeFileSync(draft, 'Batching reduces latency on all devices. Table 1 compares CPU latency only.')
  const evidence = finishEvidence(root,architect,step)
  step('handoff',{evidence,next:[{role:'paper_editor',idea_id:'A',request:'Author notes: focus on GPU speed'}]})
  const launches = []
  await dispatchStudy(root, {
    send:async () => assert.fail('editor must not reuse the opening session'),
    launch:async ({prompt}) => { launches.push(prompt); return {ok:true,sessionId:'fresh'} }
  })
  assert.match(launches[0], /first_read/)
  assert.match(launches[0], /figure_skim/)
  assert.match(launches[0], /manuscript\/draft.md/)
  assert.doesNotMatch(launches[0], /Author notes|Lower latency on CPU only|Fixed batch slower|Static batching stalls/)
  step('claim')
  const blind = await show()
  assert.equal(blind.preview, 'manuscript/draft.md')
  for (const key of ['story','blueprint','inquiry','evidence','solution','figure']) assert.ok(!(key in blind))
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

test('co-author pushbacks are bounded at two rounds and editor triage routes story, figure and prose fixes by root cause', t => {
  const {root,step} = create(t)
  step('claim')
  step('brief',{title:'Story',research_goal:'Test 3-author writing triage'})
  const move = (to, data = {}, fields = {}) => moveStudy(root,step,to,fields,data)
  move('story_architect')
  move('paper_editor')
  move('story_architect')
  move('figure_designer')
  // Round 1 & 2 internal pushback between figure_designer and story_architect succeed; round 3 hits cap.
  assert.equal(move('story_architect',{feedback:'Split Fig. 1 into bottleneck + mechanism'}).writing.coauthor_rounds, 1)
  move('figure_designer')
  assert.equal(move('story_architect',{feedback:'Simplify method diagram'}).writing.coauthor_rounds, 2)
  move('figure_designer')
  assert.throws(() => move('story_architect',{feedback:'One more tweak'}), /内部回退协商已达上限/)
  // Proceed forward through opening -> read -> figures -> draft -> integrate -> editor.
  move('paper_writer')
  move('paper_editor')
  step('page_read',pageRead)
  move('figure_designer')
  move('paper_writer')
  // Drafting pushback to story_architect via verdict=revise_blueprint resets after read.
  const backToBlueprint = move('story_architect',{verdict:'revise_blueprint',feedback:'Section 2-3 bridge missing'})
  assert.equal(backToBlueprint.writing.phase,'blueprint')
  assert.equal(backToBlueprint.writing.coauthor_rounds,1)
  move('figure_designer')
  move('paper_writer')
  move('paper_editor')
  step('page_read',pageRead)
  move('figure_designer')
  move('paper_writer')
  move('story_architect')
  move('paper_editor')
  step('first_read',firstRead)
  // Editor routes a story/report-smell issue to story_architect -> fresh session + revise_plan!
  const storyFix = {kind:'story', issue:'Section 4 reads like a tech report', verify:'Cut ablation dump to Appendix'}
  const refactor = move('story_architect',{verdict:'revise'}, {fix:storyFix})
  assert.equal(refactor.writing.phase,'revise_plan')
  assert.equal(refactor.fresh_session,true)
  const freshDraft = move('paper_writer')
  assert.equal(freshDraft.writing.phase,'draft')
  assert.equal(freshDraft.fresh_session,true)
  assert.throws(() => move('story_architect',{manuscript_version:'paper-v2'}), /版本号/)
  move('story_architect',{manuscript_version:'paper-v3'})
  const edV3 = move('paper_editor',{manuscript_version:'paper-v3'})
  assert.equal(edV3.revision.kind,'story')
  assert.equal(edV3.revision.version,'paper-v2')
  step('first_read',{...firstRead,manuscript_version:'paper-v3'})
  // Editor routes a pure figure defect directly to figure_designer -> paper_writer sync_figures -> paper_editor!
  const figFix = {kind:'figure', issue:'Fig. 2 axis ticks unreadable', verify:'Round ticks and larger labels'}
  const figTask = move('figure_designer',{verdict:'revise',manuscript_version:'paper-v3'}, {fix:figFix})
  assert.equal(figTask.writing.phase,'figures')
  assert.equal(figTask.writing.figure_only,true)
  const syncTask = move('paper_writer')
  assert.equal(syncTask.writing.phase,'sync_figures')
  const edV4 = move('paper_editor',{manuscript_version:'paper-v4'})
  assert.equal(edV4.revision.kind,'figure')
  assert.equal(edV4.revision.version,'paper-v3')
  step('first_read',{...firstRead,manuscript_version:'paper-v4'})
  assert.equal(move('peer_reviewer',{manuscript_version:'paper-v4'}).role,'peer_reviewer')
})

test('an opening that only reports scores or operations goes back to the architect before producing all figures', t => {
  for (const gap of ['problem','design','both']) {
    const {root,step} = create(t)
    step('claim')
    step('brief',{title:'Late replies',research_goal:'Choose a correction'})
    const move = (to,data={}) => moveStudy(root,step,to,{},data)
    for (const role of ['story_architect','paper_editor','story_architect','figure_designer','paper_writer','paper_editor']) move(role)
    assert.throws(()=>step('page_read',{...pageRead,argument_gap:undefined}),/argument_gap/)
    const objection = 'I see the update formula but cannot tell why an untouched branch needs correction.'
    step('page_read',{...pageRead,argument_gap:gap,objection})
    assert.throws(()=>move('figure_designer',{verdict:'expand'}),/独立读者/)
    assert.throws(()=>move('paper_writer',{verdict:'revise'}),/独立读者/)
    const revision = move('story_architect',{verdict:'revise',reason:'Explain the dependency'})
    assert.equal(revision.writing.phase,'blueprint')
    assert.equal(revision.reader_gap.reason,objection)
  }
})

test('integration can replace its own outline and a missing design reason still blocks review', t => {
  const {root,step} = create(t)
  step('claim')
  step('brief',{title:'Latency',research_goal:'Explain the bottleneck'})
  const move = (to,data={},fields={})=>moveStudy(root,step,to,fields,data)
  for (const role of ['story_architect','paper_editor','story_architect','figure_designer','paper_writer','paper_editor']) move(role)
  step('page_read',pageRead)
  for (const role of ['figure_designer','paper_writer','story_architect']) move(role)
  const blueprint = {...blueprintFixture,insight:'A tie makes a single edit ineffective.',appendix_cuts:[]}
  const writer = move('paper_writer',{verdict:'revise_blueprint',blueprint,feedback:'Lead with the bound'})
  assert.equal(writer.fresh_session,true)
  assert.equal(writer.blueprint.insight,blueprint.insight)
  assert.equal(writer.writing.blueprint.insight,blueprint.insight)
  move('story_architect')
  move('paper_editor')
  step('first_read',{...firstRead,argument_gap:'design',objection:'No reason for changing both replies'})
  assert.throws(()=>move('peer_reviewer',{report_smell_check:'All figures match'}),/独立读者/)
  const revised = move('story_architect',{verdict:'revise'},{fix:fix('story')})
  assert.equal(revised.reader_gap.kind,'design')
  assert.equal(revised.writing.phase,'revise_plan')
})

test('an editor can request another opening without losing the selected angle', t => {
  const {root,step} = create(t)
  step('claim')
  step('brief',{title:'Example',research_goal:'Inspect a bottleneck'})
  const move = (to, data) => moveStudy(root,step,to,{},data)
  for (const to of ['story_architect','paper_editor','story_architect','figure_designer','paper_writer','paper_editor']) move(to)
  step('page_read',pageRead)
  const revision = move('paper_writer',{verdict:'revise',reason:'Start with the counterexample'})
  assert.equal(revision.writing.phase,'opening')
  assert.equal(revision.writing.pick.angle,'Spare time')
  assert.equal(revision.round,2)
  assert.equal(revision.writing.reader.lost,pageRead.lost)
  move('paper_editor')
  step('page_read',pageRead)
  assert.equal(move('figure_designer').round,2)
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
  assert.throws(() => moveStudy(root,step,'story_architect',{}, {solution_entry:'missing.sh'}),/入口/)
  assert.deepEqual(fs.readdirSync(path.join(root,'src/final')),[])
  const architect = moveStudy(root,step,'story_architect')
  const folder = path.join(root,'src/final/B.5')
  assert.equal(architect.solution.directory,'B.5')
  assert.equal(architect.solution.entry,'formal/run.sh')
  assert.ok(!fs.existsSync(path.join(folder,'__pycache__')))
  assert.ok(!fs.existsSync(path.join(folder,'.env')))
  assert.match(fs.readFileSync(path.join(folder,'SOLUTION.md'),'utf8'),/artifacts\/paired.csv/)
  fs.writeFileSync(path.join(source,'formal/config.json'),'{"version":2}')
  assert.equal(fs.readFileSync(path.join(folder,'formal/config.json'),'utf8'),'{}')
  const editor = moveStudy(root,step,'paper_editor')
  assert.deepEqual(editor.solution,architect.solution)
  assert.deepEqual(moveStudy(root,step,'story_architect').solution,architect.solution)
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

test('only a complete, version-matched package with a passing final audit can be delivered', t => {
  const {root,step} = create(t)
  step('claim')
  step('brief',{title:'A',research_goal:'Time',review_target:target})
  for (const role of ['story_architect',...storySteps.split(' '),'paper_editor','peer_reviewer','blind_ranker','meta_reviewer','release_packager']) {
    const task = current(root).tasks[0]
    const evidence = finishEvidence(root,task,step,0,role)
    const send = idea_id => step('handoff',{evidence,next:[{role,idea_id,request:'Check'}]})
    if (role === 'release_packager') assert.throws(()=>send('B'),/不能更换候选/)
    send('A')
    step('claim')
  }
  const pack = current(root).tasks[0]
  const evidence = 'artifacts/' + pack.id + '/result.json'
  writeReview(root,pack,'result.json',{task_id:pack.id,role:pack.role,idea_id:'A',data:taskData(pack)})
  const send = () => step('handoff',{evidence,next:[{role:'release_auditor',idea_id:'A',request:'Verify'}]})
  assert.throws(send,/delivery.json/)
  const folder = packageFixture(root,pack)
  const index = path.join(folder,'delivery.json')
  const info = JSON.parse(fs.readFileSync(index))
  for (const key of Object.keys(info.files)) {
    fs.writeFileSync(index,JSON.stringify({...info,files:{...info.files,[key]:'README.md.missing'}}))
    assert.throws(send,new RegExp(key))
  }
  fs.writeFileSync(index,JSON.stringify({...info,manuscript_version:'v1'}))
  assert.throws(send,/版本不一致/)
  fs.writeFileSync(index,JSON.stringify(info))
  send()
  const audit = step('claim').tasks[0]
  assert.throws(()=>step('deliver',{evidence}),/本次审计/)
  const finish = (patch={}) => {
    writeReview(root,audit,'result.json',{task_id:audit.id,role:audit.role,idea_id:'A',data:{...taskData(audit),...patch}})
    return step('deliver')
  }
  assert.throws(()=>finish({decision:'return_manuscript'}),/终验/)
  assert.throws(()=>finish({blocking_issues:['V1']}),/终验/)
  assert.throws(()=>finish({checks:{...taskData(audit).checks,numbers_match_logs:false}}),/终验/)
  fs.writeFileSync(path.join(folder,'paper.tex'),'')
  assert.throws(()=>finish(),/LaTeX/)
  fs.writeFileSync(path.join(folder,'paper.tex'),'source')
  const state = finish()
  assert.equal(state.status,'completed')
  assert.equal(state.deliveries.A.files.latex,'paper.tex')
  assert.equal(state.deliveries.A.edition,pack.id)
})

test('only a released manuscript with two confirmations can use the local correction path', t => {
  const {root, step} = create(t)
  step('claim')
  step('brief', {title:'A',research_goal:'Time',review_target:target})
  for (const role of ['story_architect',...storySteps.split(' '),'paper_editor','peer_reviewer']) {
    if (current(root).tasks[0].writing?.phase === 'read') step('page_read',pageRead)
    if (role === 'peer_reviewer') step('first_read',firstRead)
    moveStudy(root,step,role)
  }
  for (const role of ['blind_ranker','meta_reviewer','release_packager']) {
    const task = current(root).tasks[0]
    const evidence = finishEvidence(root,task,step)
    const send = () => step('handoff',{evidence,next:[{role,idea_id:'A',request:'Read'}]})
    if (role === 'release_packager') {
      writeReview(root,task,'result.json',score(task,{readiness:'more_evidence'}))
      assert.throws(send,/readiness 只能是 ready/)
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
  fs.copyFileSync(new URL('./zotero.mjs', import.meta.url), path.join(root, 'zotero.mjs'))
  fs.copyFileSync(new URL('./review.mjs', import.meta.url), path.join(root, 'review.mjs'))
  fs.copyFileSync(new URL('./exploration.mjs', import.meta.url), path.join(root, 'exploration.mjs'))
  fs.copyFileSync(new URL('./decisions.mjs', import.meta.url), path.join(root, 'decisions.mjs'))
  fs.copyFileSync(new URL('./delivery.mjs', import.meta.url), path.join(root, 'delivery.mjs'))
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
  fs.writeFileSync(path.join(runDir, 'artifacts', p2.id, 'result.json'), JSON.stringify({ task_id: p2.id, role: 'idea_proposer', idea_id: 'A.1', data: proposalFixture }))
  runStep('handoff', { actor: 's-proposer', evidence: 'artifacts/' + p2.id + '/result.json', next: [{ role: 'novelty_critic', idea_id: 'A.1', request: 're-audit' }] })
  const nc2 = runStep('claim', { actor: 's-critic' }).tasks[0]
  fs.writeFileSync(path.join(runDir, 'artifacts', nc2.id, 'result.json'), JSON.stringify({
    task_id: nc2.id, role: 'novelty_critic', idea_id: 'A.1',
    data: { questions, ...novelty, verdict: 'approve', contract_check: { compliant: true, checked: 'All constraints & non_goals satisfied' } }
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
  assert.deepEqual(current(root).tasks.map(t => t.inquiry.novelty.difference), ['Test A','Test B'])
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

test('the study gives each role a distinct systems question without exposing skills or upstream material to blind ranking', t => {
  const {root,routes} = create(t)
  const skillDir = path.join(root,'skills')
  fs.mkdirSync(skillDir)
  const index = path.join(skillDir,'index.json')
  const snapshot = skills => {
    fs.writeFileSync(index,JSON.stringify({skills}))
    snapshotWorkflow(root,{},workflow,{routes,conditions:{}})
  }
  snapshot([{id:'good-paper-taste',path:'good-paper-taste/SKILL.md',description:'PRIVATE USER OVERRIDE'}])
  const ask = role => taskPrompt(root,{id:'t0',role,story:role === 'paper_editor' ? {} : undefined})
  const questions = new Set()
  for (const role of Object.keys(roles)) {
    const prompt = ask(role)
    const focus = prompt.match(/^系统视角：(.+)$/m)?.[1]
    assert.ok(focus,role)
    questions.add(focus)
    if (role !== 'blind_ranker') assert.match(prompt,/skills\/good-paper-taste\/ORCA.md/)
    if (['paper_editor','peer_reviewer','meta_reviewer'].includes(role)) assert.match(prompt,/独立初读并提交后/)
  }
  assert.equal(questions.size,16)
  assert.match(ask('analysis_coder'),/上限、阈值或方向预测/)
  assert.match(ask('release_auditor'),/分母、未达与反例/)
  assert.match(ask('research_intake'),/最终想改善什么/)
  fs.writeFileSync(path.join(root,'prompts/roles/custom_role.md'),'# Custom role')
  assert.match(ask('custom_role'),/核对当前步骤对最终目标的影响/)
  assert.match(ask('paper_writer'),/纯格式或文件操作无需重复分析/)
  fs.unlinkSync(index)
  assert.match(ask('blind_ranker'),/仅凭每张匿名卡/)
  assert.doesNotMatch(ask('blind_ranker'),/PRIVATE USER OVERRIDE|skills\/|SKILL.md|ORCA.md/)
  snapshot([])
  for (const role of Object.keys(roles)) assert.doesNotMatch(ask(role),/good-paper-taste|GoodPaperTaste|系统视角：/)
})

test('role files and dispatched prompts prefer the study skill before a host equivalent', t => {
  const {root,routes} = create(t)
  fs.mkdirSync(path.join(root,'skills'))
  fs.writeFileSync(path.join(root,'skills/index.json'),JSON.stringify({skills:[
    {id:'paperdraw',path:'paperdraw/SKILL.md'},
    {id:'project-plot',path:'project-plot/SKILL.md'}
  ]}))
  snapshotWorkflow(root,{},workflow,{routes,conditions:{}})
  for (const role of Object.keys(roles)) {
    const prompt = taskPrompt(root,{id:'t1',role})
    const file = fs.readFileSync(path.join(root,'prompts/roles',role+'.md'),'utf8')
    if (role === 'blind_ranker') {
      assert.match(prompt,/盲排期间不调用框架或宿主平台的技能/)
      assert.doesNotMatch(prompt,/paperdraw|project-plot|skills\//)
      continue
    }
    assert.match(file,/优先使用 ResearchCopilot.*同名或用途重叠.*宿主平台（Harness）/)
    assert.match(prompt,/先从本次研究的 skills\/ 目录选用 ResearchCopilot 技能/)
    assert.match(prompt,/全部已启用共享技能：paperdraw、project-plot/)
    assert.doesNotMatch(prompt,/good-paper-taste|GoodPaperTaste/)
  }
  const read = taskPrompt(root,{id:'t2',role:'paper_editor',writing:{phase:'read',page:'opening.pdf'}})
  assert.match(read,/独立初读并提交后，.*先从本次研究的 skills\//)
  assert.match(taskPrompt(root,{id:'t3',role:'figure_designer'}),/本角色建议优先查阅：paperdraw\n/)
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

test('a major issue raised by the peer reviewer needs an explicit outcome from the meta reviewer', t => {
  const { root, step, pass } = create(t)
  const wf = workflow.replace('human --> research_intake',
    'human --> research_intake\n  research_intake --> peer_reviewer')
  snapshotWorkflow(root, { research_intake: { agent: 'codex' } }, wf, { routes: routesFor(wf), conditions: {} })
  step('claim')
  step('brief', { title: 'Paper', research_goal: 'Classify tables', review_target: target })
  pass('peer_reviewer')
  let task = step('claim').tasks[0]
  const send = to => step('handoff', { evidence: 'artifacts/' + task.id + '/result.json',
    next: [{ role: to, idea_id: task.idea_id, request: 'Check' }] })
  const save = overrides => writeReview(root, task, 'result.json', score(task, overrides))
  const issue = { id: 'R1', category: 'technical', severity: 'major', location: 'Table 2',
    concern: 'No matched baseline', resolution_test: 'Table 2 reports a matched baseline' }
  finishEvidence(root, task, step)
  save({ issues: [issue], readiness: 'ready' })
  assert.throws(() => send('meta_reviewer'), /readiness 不能为 ready/)
  save({ recommendation: 'reject', readiness: 'ready' })
  assert.throws(() => send('meta_reviewer'), /readiness 只能是/)
  save({ recommendation: 'accept', readability: { verdict: 'needs_revision' } })
  assert.throws(() => send('meta_reviewer'), /可读性仍需修改/)
  save({ issues: [issue] })
  send('blind_ranker')

  task = step('claim').tasks[0]
  assert.equal(task.role, 'blind_ranker')
  assert.equal(task.open_majors, undefined)
  const brEv = finishEvidence(root, task, step)
  step('handoff', { evidence: brEv, next: [{ role: 'meta_reviewer', idea_id: task.idea_id, request: 'Check' }] })

  task = step('claim').tasks[0]
  assert.deepEqual(task.open_majors.map(row => row.id), ['R1'])
  assert.equal(task.blind_ranking.skipped, false)
  finishEvidence(root, task, step)
  assert.throws(() => send('release_packager'), /R1 尚无处理结论/)
  save({ recommendation: 'revise', blocking_ids: ['R1', 'R9'] })
  assert.throws(() => send('paper_writer'), /R9 不对应/)
  save({ recommendation:'revise', issues:[{...issue,id:'m2',severity:'minor'}], blocking_ids:['R1','m2'] })
  assert.throws(() => send('paper_writer'), /m2 不对应/)
  save({ recommendation:'rereview', readiness:'ready', blocking_ids:['R1'] })
  assert.throws(() => send('peer_reviewer'), /阻断问题/)
  save({ recommendation:'revise', blocking_ids:['R1'], resolved_issues:[{id:'R1',evidence:'Table 2'}] })
  assert.throws(() => send('paper_writer'), /同时标为/)
  save({ recommendation: 'revise', issues: [{ ...issue, id: 'M1' }], blocking_ids: ['R1'] })
  assert.throws(() => send('paper_writer'), /M1 须列入 blocking_ids/)
  save({ resolved_issues: [{ id: 'R1', evidence: '' }] })
  assert.throws(() => send('release_packager'), /resolved_issues/)
  save({ readability:{verdict:'needs_revision'}, resolved_issues:[{id:'R1',evidence:'Table 2'}] })
  assert.throws(()=>send('release_packager'),/可读性/)
  save({ resolved_issues: [{ id: 'R1', evidence: 'Table 2 now reports the matched baseline' }] })
  send('release_packager')
  assert.equal(current(root).tasks[0].open_majors, undefined)
})

test('blind ranking strips cues, checks tier concordance and blocks release on inversion', async t => {
  const { root, step, pass } = create(t)
  const wf = workflow.replace('human --> research_intake',
    'human --> research_intake\n  research_intake --> peer_reviewer')
  snapshotWorkflow(root, { research_intake: { agent: 'codex' } }, wf, { routes: routesFor(wf), conditions: {} })
  step('claim')
  step('brief', { title: 'Paper', research_goal: 'Classify tables', review_target: target })
  pass('peer_reviewer')
  let task = step('claim').tasks[0]
  step('first_read', firstRead)

  // Leakage checks on candidate_dossier and paper dossiers.
  for (const [mutate, err] of [
    [c => c.candidate_dossier.problem += ' submitted to Venue A', /目标场所名称/],
    [c => c.candidate_dossier.contribution += ' 本稿 proposes better caching', /泄露了候选身份线索/],
    [c => c.papers[0].dossier.method += ' see Reference 0 for details', /论文题名/],
    [c => c.papers[2].dossier.method += ' see Reference 5 for details', /论文题名/],
    [c => c.papers[0].dossier.method += ' https://example.net/elsewhere', /论文链接/],
    [c => c.candidate_dossier.problem += ' 10.12345/elsewhere', /论文 DOI/],
    [c => c.candidate_dossier = { problem: 'x', contribution: 'x', method: 'x', experiments: 'x', limitations: 'x' }, /篇幅/],
    [c => c.papers.push({ ...c.papers[0], title: 'Rejected 1', url: 'https://example.org/rej/1', doi: null,
      published: false, outcome: 'rejected', tier: 'rejected', review_score: undefined }), /review_score/]
  ]) {
    const bad = comparison()
    mutate(bad)
    writeReview(root, task, 'comparison.json', bad)
    if (err.source === '篇幅') {
      step('compare')
      writeReview(root, task, 'result.json', score(task))
      assert.throws(() => step('handoff', { evidence: 'artifacts/' + task.id + '/result.json',
        next: [{ role: 'blind_ranker', idea_id: task.idea_id, request: 'Rank' }] }), err)
      fs.unlinkSync(path.join(root, 'artifacts', task.id, 'result.json'))
    } else {
      assert.throws(() => step('compare'), err)
    }
  }

  // Valid conference pool with accepted tiers + 2 OpenReview rejected papers.
  const pool = comparison()
  pool.papers.push(
    { title: 'Rejected A', url: 'https://openreview.net/rej/a', doi: null, venue: target.venue,
      direction: target.direction, year: 2025, published: false, outcome: 'rejected', tier: 'rejected',
      review_score: 3.5, dossier: makeDossier('rej-a'), match: 'Same task', locator: 'Forum', comparison: 'Weaker controls' },
    { title: 'Rejected B', url: 'https://openreview.net/rej/b', doi: null, venue: target.venue,
      direction: target.direction, year: 2024, published: false, outcome: 'rejected', tier: 'rejected',
      review_score: 3.0, dossier: makeDossier('rej-b'), match: 'Same task', locator: 'Forum', comparison: 'Missing ablations' }
  )
  writeReview(root, task, 'comparison.json', pool)
  step('compare')
  writeReview(root, task, 'result.json', score(task))
  step('handoff', { evidence: 'artifacts/' + task.id + '/result.json',
    next: [{ role: 'blind_ranker', idea_id: task.idea_id, request: 'Secret: our candidate is dynamic batching' }] })

  // Blind ranker must launch fresh and see zero context leaks.
  const launches = []
  await dispatchStudy(root, {
    send: async () => assert.fail('blind_ranker must not reuse a session'),
    launch: async ({ prompt }) => { launches.push(prompt); return { ok: true, sessionId: 'fresh-ranker' } }
  })
  assert.doesNotMatch(launches[0], /Venue A|Classify tables|dynamic batching|Secret:|manuscript\/draft\.md|paper-v2/)
  assert.match(launches[0], /blind-packet\.json/)

  task = step('claim').tasks[0]
  assert.equal(task.role, 'blind_ranker')
  for (const hidden of ['story', 'inquiry', 'preview', 'figure', 'open_majors']) assert.ok(!(hidden in task))
  const packet = JSON.parse(fs.readFileSync(path.join(root, task.blind_packet), 'utf8'))
  assert.equal(packet.skipped, false)
  assert.equal(packet.card_count, 13)
  assert.equal(new Set(packet.passes.map(p=>p.join(','))).size, 3)
  assert.equal(packet.passes.length, 3)
  const packetText = JSON.stringify(packet)
  assert.doesNotMatch(packetText, /Venue A|Reference 0|Rejected A|openreview\.net|tier|outcome|review_score|candidate_id/)

  // Deliberately invert every tier (rejected first, oral last) to trigger concordance failure.
  const key = JSON.parse(fs.readFileSync(path.join(root, 'memory/blind', task.id + '.json'), 'utf8'))
  const inverted = Object.entries(key.items)
    .sort((a, b) => (a[1].tier_rank ?? -2) - (b[1].tier_rank ?? -2))
    .map(([id]) => id)
  writeReview(root, task, 'ranking.json', {
    skipped: false,
    passes: packet.passes.map((_, idx) => ({ pass: idx + 1, value: inverted, credibility: inverted, rationale: 'Inverted test' })),
    suspected_leaks: []
  })
  writeReview(root, task, 'result.json', {
    task_id: task.id, role: 'blind_ranker', idea_id: task.idea_id, summary: 'done',
    inputs: [task.blind_packet], data: { skipped: false, passes_completed: 3, suspected_leaks: [] }
  })
  step('handoff', { evidence: 'artifacts/' + task.id + '/result.json',
    next: [{ role: 'meta_reviewer', idea_id: task.idea_id, request: 'Arbitrate' }] })

  task = step('claim').tasks[0]
  assert.equal(task.blind_ranking.concordance.status, 'failed')
  assert.equal(task.evidence, task.peer_evidence)
  assert.match(task.evidence, /result\.json$/)
  fs.mkdirSync(path.join(root,'skills'),{recursive:true})
  fs.writeFileSync(path.join(root,'skills/index.json'), JSON.stringify({skills:[]}))
  const prompt = taskPrompt(root,task)
  assert.ok(!prompt.includes(task.blind_ranking.summary_file))
  assert.doesNotMatch(prompt, /below_rejected|value_percentile_vs_accepted/)
  assert.equal(task.blind_ranking.rejected_comparison.count, 2)
  assert.ok(fs.existsSync(path.join(root, task.blind_ranking.summary_file)))
  finishEvidence(root, task, step)
  assert.throws(() => step('handoff', { evidence: 'artifacts/' + task.id + '/result.json',
    next: [{ role: 'release_packager', idea_id: 'A', request: 'Pack' }] }), /等级一致性/)
})

test('journal review enforces 24-month pool, desk review, open review benchmark, assessment and first round', t => {
  const { root, step, pass } = create(t)
  const journalTarget = { venue: 'Journal X', edition: '2026-12', direction: 'clinical prediction', type: 'journal' }
  const journalComparison = () => ({
    mode: 'venue_full',
    manuscript_version: 'paper-v2',
    target: journalTarget,
    rubric: {
      mode: 'simulation', reason: 'Journal publishes qualitative criteria only.',
      source_url: 'https://example.org/journal-guide', locator: 'Reviewer guidelines',
      criteria: 'Significance, methodological rigor, clinical relevance.',
      official_accept_rate: 0.14,
      scale: { 1: 'reject', 2: 'major', 3: 'borderline', 4: 'minor', 5: 'accept' }
    },
    candidate_dossier: makeDossier('clinical calibration'),
    papers: Array.from({ length: 10 }, (_, i) => ({
      title: 'Journal Paper ' + i, url: 'https://example.org/j/' + i, doi: '10.8888/' + i,
      venue: journalTarget.venue, direction: journalTarget.direction,
      year: 2026, published_date: '2026-0' + (1 + i % 9), published: true,
      tier: i === 0 ? 'award' : i < 3 ? 'editors_choice' : 'regular',
      dossier: makeDossier('journal-ref-' + i),
      match: 'Same clinical prediction task', locator: 'Methods and Table 2', comparison: 'Reports external cohort'
    })),
    desk_review: {
      scope_fit: 'high', article_type_fit: true, risk: 'low',
      rationale: 'Matches aims and scope and recent 2026 articles.'
    },
    open_review_benchmark: {
      status: 'available', source_type: 'same_journal',
      cases: [{
        title: 'Open Review Case 1', url: 'https://example.org/peer-review/1',
        outcome: 'accepted_after_revision',
        first_round_issues: 'Missing external validation cohort',
        resolution_summary: 'Added second hospital cohort in one revision round',
        locator: 'Reviewer report 1'
      }]
    },
    synthesis: 'Recent articles require external validation.'
  })
  const wf = workflow.replace('human --> research_intake',
    'human --> research_intake\n  research_intake --> peer_reviewer')
  snapshotWorkflow(root, { research_intake: { agent: 'codex' } }, wf, { routes: routesFor(wf), conditions: {} })
  step('claim')
  step('brief', { title: 'Clinical Study', research_goal: 'Predict risk', review_target: journalTarget })
  pass('peer_reviewer')
  const task = step('claim').tasks[0]
  step('first_read', firstRead)

  for (const [mutate, err] of [
    [c => delete c.desk_review, /desk_review/],
    [c => c.papers[0].direction='other', /投稿方向/],
    [c => c.papers[0].published_date='2026-02-29', /published_date/],
    [c => c.papers[0].published_date='2025-07', /不一致/],
    [c => Object.assign(c.papers[0],{year:2024,published_date:'2024-12'}), /24 个月/],
    [c => Object.assign(c.papers[0],{year:2024,published_date:null}), /24 个月/],
    [c => Object.assign(c.papers[0],{outcome:'rejected',review_score:3,tier:'rejected'}), /期刊参照池/],
    [c => { c.desk_review.scope_fit = 'low'; c.desk_review.risk = 'low' }, /必须为 high/],
    [c => delete c.open_review_benchmark, /open_review_benchmark/],
    [c => { c.open_review_benchmark = { status: 'unavailable', checked_sources: [], reason: 'None' } }, /checked_sources/],
    [c => { c.papers[0].published_date = '2022-01'; c.papers[0].year = 2022 }, /24 个月/]
  ]) {
    const bad = journalComparison()
    mutate(bad)
    writeReview(root, task, 'comparison.json', bad)
    assert.throws(() => step('compare'), err)
  }

  // Unavailable open review records are permitted when checked_sources and reason are documented.
  const noBench = journalComparison()
  noBench.open_review_benchmark = { status: 'unavailable', checked_sources: ['eLife', 'Nature Portfolio'], reason: 'No matching subfield records' }
  writeReview(root, task, 'comparison.json', noBench)
  step('compare')

  const valid = journalComparison()
  Object.assign(valid.papers[0],{year:2025,published_date:'2025-01'})
  writeReview(root, task, 'comparison.json', valid)
  step('compare')

  const send = () => step('handoff', { evidence: 'artifacts/' + task.id + '/result.json',
    next: [{ role: 'blind_ranker', idea_id: task.idea_id, request: 'Rank' }] })
  const baseResult = overrides => score(task, {
    scoring: undefined,
    recommendation: 'revise',
    readiness: 'revise',
    assessment: { significance: 'important', evidence_strength: 'solid', basis: 'Table 2 vs Reference cohort' },
    first_round_prediction: { outcome: 'major_revision', revisable_in_one_round: true, rationale: 'Matches Open Review Case 1' },
    ...overrides
  })
  writeReview(root, task, 'result.json', baseResult({ assessment: undefined }))
  assert.throws(send, /assessment/)
  writeReview(root, task, 'result.json', baseResult({ first_round_prediction: undefined }))
  assert.throws(send, /first_round_prediction/)
  writeReview(root, task, 'result.json', baseResult({
    recommendation: 'accept', readiness: 'ready',
    assessment: { significance: 'important', evidence_strength: 'incomplete', basis: 'Missing external validation' }
  }))
  assert.throws(send, /证据强度/)
  writeReview(root, task, 'result.json', baseResult({
    recommendation: 'accept', readiness: 'ready',
    first_round_prediction: { outcome: 'reject', revisable_in_one_round: false, rationale: 'Fatal gap' }
  }))
  assert.throws(send, /reject/)
  writeReview(root, task, 'result.json', baseResult({}))
  send()
  const ranker = step('claim').tasks[0]
  const evidence = finishEvidence(root,ranker,step)
  step('handoff',{evidence,next:[{role:'meta_reviewer',idea_id:ranker.idea_id,request:'Assess'}]})
  const meta = step('claim').tasks[0]
  step('first_read',firstRead)
  const delta = {mode:'venue_delta',target:journalTarget,manuscript_version:'paper-v2',
    base_comparison:'artifacts/'+task.id+'/comparison.json',audited_base:true,delta_summary:'Same data'}
  const compare = patch => {
    writeReview(root,meta,'comparison.json',{...delta,...patch})
    return checkComparison(root,meta,journalTarget)
  }
  const inherited = compare({})
  assert.deepEqual(inherited.effectiveDeskReview, valid.desk_review)
  assert.deepEqual(inherited.effectiveOpenReviewBenchmark, valid.open_review_benchmark)
  assert.deepEqual(inherited.effectiveCandidateDossier, valid.candidate_dossier)
  assert.throws(()=>compare({manuscript_version:'paper-v3'}),/新版 candidate_dossier/)
  assert.throws(()=>compare({added_papers:[valid.papers[0]]}),/重复/)
  assert.throws(()=>compare({added_papers:[{...valid.papers[0],title:'Another sample',url:'https://example.org/other',
    doi:null,dossier:makeDossier('Journal Paper 2')}]}),/论文题名/)
  const secondPeer = {id:'t-next',role:'peer_reviewer'}
  fs.mkdirSync(path.join(root,'artifacts',secondPeer.id))
  const revised = makeDossier('revised candidate')
  const extra = {...valid.papers[0],title:'Additional work',url:'https://example.org/additional',doi:null}
  writeReview(root,secondPeer,'comparison.json',{...delta,manuscript_version:'paper-v3',candidate_dossier:revised,
    added_papers:[extra],desk_review:{...valid.desk_review,risk:'high'}})
  writeReview(root,meta,'comparison.json',{...delta,manuscript_version:'paper-v3'})
  const latest = checkComparison(root,{...meta,peer_evidence:'artifacts/t-next/result.json'},journalTarget)
  assert.deepEqual(latest.effectiveCandidateDossier,revised)
  assert.equal(latest.effectiveDeskReview.risk,'high')
  assert.equal(latest.effectivePapers.length,11)
  compare({desk_review:{...valid.desk_review, risk:'high'}})
  step('compare')
  writeReview(root,meta,'result.json',score(meta,{...baseResult({}).data, recommendation:'release',readiness:'ready'}))
  assert.throws(()=>step('handoff',{next:[{role:'release_packager',idea_id:meta.idea_id,request:'Pack'}]}), /初审风险/)
})

test('small blind pools have distinct orders, exact percentiles and no context in the ranker CLI', async t => {
  const { root, step, pass } = create(t)
  const wf = workflow.replace('human --> research_intake','human --> research_intake\n  research_intake --> peer_reviewer')
  snapshotWorkflow(root,{},wf,{routes:routesFor(wf),conditions:{}})
  step('claim')
  step('brief',{title:'Private title',research_goal:'Private goal'})
  pass('peer_reviewer')
  const peer = step('claim').tasks[0]
  step('first_read',firstRead)
  const record = {...generalComparison(), candidate_dossier:makeDossier('method'),
    reference_works:['One','Two'].map(title=>({title,comparison:'Control',dossier:makeDossier('baseline')}))}
  writeReview(root,peer,'comparison.json',record)
  step('compare')
  writeReview(root,peer,'result.json',score(peer,{scoring:undefined}))
  const send = idea_id=>step('handoff',{next:[{role:'blind_ranker',idea_id,request:'Confidential'}]})
  assert.throws(()=>send('another'),/同一候选/)
  const ranker = send(peer.idea_id).next[0]
  const cli = async (...args)=>JSON.parse((await promisify(execFile)(process.execPath,['state.mjs',...args],{
    cwd:root,env:{...process.env,ORCA_AGENT_SESSION_ID:'rank-session',ORCA_TERMINAL_HANDLE:''}})).stdout)
  const view = await cli('blind',ranker.id)
  assert.deepEqual(Object.keys(view).sort(),['packet','rev','state','task'])
  const claimed = await cli('claim',ranker.id,'blind_ranker',String(view.rev))
  await assert.rejects(()=>cli('show'),/盲排会话/)
  await assert.rejects(()=>cli('plan'),/盲排会话/)
  const packet=JSON.parse(fs.readFileSync(path.join(root,ranker.blind_packet)))
  assert.equal(new Set(packet.passes.map(ids=>ids.join(','))).size,3)
  const key=JSON.parse(fs.readFileSync(path.join(root,'memory/blind',ranker.id+'.json')))
  const refs=key.card_ids.filter(id=>id!==key.candidate_id)
  const value=[key.candidate_id,...refs]
  const passes=packet.passes.map((_,i)=>({pass:i+1,value,credibility:value.slice().reverse(),rationale:'Evidence vs novelty'}))
  writeReview(root,ranker,'ranking.json',{passes:[passes[0],passes[1],{...passes[2],value:[refs[0],...refs]}]})
  assert.throws(()=>finalizeBlindRanking(root,ranker),/无重复/)
  writeReview(root,ranker,'ranking.json',{passes})
  const result=await cli('rank',ranker.id,String(claimed.rev))
  assert.deepEqual(Object.keys(result).sort(),['rev','submitted'])
  const meta=current(root).tasks[0]
  assert.equal(meta.role,'meta_reviewer')
  assert.equal(meta.idea_id,peer.idea_id)
  const summary=meta.blind_ranking
  assert.equal(summary.candidate.value_percentile_vs_accepted,1)
  assert.equal(summary.candidate.credibility_percentile_vs_accepted,0)
  assert.equal(summary.candidate.combined_percentile_vs_accepted,0.5)
  assert.equal(summary.candidate.combined_std,0)
  assert.equal(summary.concordance.status,'insufficient_tiers')
})
