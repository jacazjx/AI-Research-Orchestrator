// The inquiry travels with a branch, never through a global "current idea".
import fs from 'node:fs'
import path from 'node:path'

function check(ok, message) {
  if (!ok) throw new Error(message)
}

function fields(row, names) {
  for (const key of names) check(typeof row?.[key] === 'string' && row[key].trim(), '请填写 ' + key)
}

function questions(rows) {
  check(Array.isArray(rows) && rows.length, '进入实验或分析前须登记 data.questions，包含最强简化对照')
  const ids = new Set()
  for (const row of rows) {
    fields(row, ['id', 'claim', 'alternative', 'control', 'falsifier'])
    check(!ids.has(row.id), '主张编号重复 ' + row.id)
    ids.add(row.id)
  }
  return rows
}

function assess(value, registered, writing, checkFile, resultFile) {
  check(['retain', 'reframe', 'supplement', 'rethink'].includes(value?.decision), '须提交 data.value 重新判断研究价值')
  fields(value, ['headline', 'strongest_objection'])
  const ids = new Set(registered.map(q => q.id))
  check(Array.isArray(value.findings), '请逐项写入 value.findings')
  for (const f of value.findings) {
    fields(f, ['id', 'observation', 'control_result', 'evidence', 'locator'])
    check(ids.delete(f.id), '未知或重复的主张编号 ' + f.id)
    check(f.evidence.startsWith('artifacts/') && !f.evidence.includes('..'), '请引用研究目录 artifacts/ 下的实验证据或对应索引')
    check(path.normalize(f.evidence) !== path.normalize(resultFile), '价值判断不能把本次裁决本身作为证据')
    checkFile(f.evidence)
    check(['keep', 'narrow', 'drop', 'open'].includes(f.status), '主张须保留、收窄、撤回或待验证')
    if (['keep', 'narrow'].includes(f.status)) {
      fields(f, ['conclusion'])
      check(f.tested === true || (f.status === 'narrow' && f.tested === false && f.limitation?.trim()),
        '未做简化对照时只能撤回、补证或收窄，并写明 limitation')
    }
  }
  check(!ids.size, '尚未回应主张 ' + [...ids].join(', '))
  if (writing) {
    check(['retain', 'reframe'].includes(value.decision) && !value.findings.some(f => f.status === 'open'),
      '有待验证主张或尚需补证、重构，不得进入写作')
    check(value.findings.some(f => ['keep', 'narrow'].includes(f.status)), '没有可写的结论，请重新判断研究方向')
  }
}

// A local repair must name the defect and a way to tell when it is fixed.
const destinations = {
  implementation: 'experiment_coder', design: 'experiment_coder', hypothesis: 'idea_proposer',
  analysis: 'analysis_coder', writing: 'paper_writer', erratum: 'paper_writer',
  packaging: 'release_packager', review: 'peer_reviewer'
}

export function isLocalRepair(task, item) {
  return (task.role === 'experiment_critic' && item.fix?.kind === 'implementation') ||
    (task.role === 'analysis_critic' && item.fix?.kind === 'analysis') ||
    (task.role === 'paper_editor' && item.fix?.kind === 'erratum') ||
    (task.role === 'release_auditor' && item.fix?.kind === 'packaging')
}

function checkClaims(ids, inquiry) {
  const writable = inquiry.value.findings.filter(f => ['keep', 'narrow'].includes(f.status))
  check(Array.isArray(ids) && ids.length && ids.every(id => writable.some(f => f.id === id)),
    'claim_ids 只能引用已保留或收窄的主张')
}

function manuscriptFile(project, name, extensions) {
  const dir = path.join(project, 'manuscript')
  check(typeof name === 'string' && extensions.includes(path.extname(name).toLowerCase()) &&
    path.resolve(project, name).startsWith(dir + path.sep), '请指定 manuscript/ 下的文件 ' + extensions.join(' / '))
  const file = path.resolve(project, name)
  const stat = fs.statSync(file, {throwIfNoEntry:false})
  check(stat?.isFile() && stat.size, '缺少稿件或图源 ' + name)
  if (path.extname(name).toLowerCase() === '.pptx') {
    check(fs.readFileSync(file).includes('ppt/slides/slide'), '缺少 PowerPoint 幻灯片')
  }
}

function checkFigure(project, figure) {
  if (figure?.derivation) {
    fields(figure, ['derivation'])
    return
  }
  const dataPlot = figure?.kind === 'data'
  manuscriptFile(project, figure?.source, dataPlot ? ['.py', '.r', '.tex'] : ['.pptx', '.tex'])
  manuscriptFile(project, figure.preview, ['.pdf','.svg'])
  if (dataPlot) {
    fields(figure, ['data'])
    const input = path.resolve(project, figure.data)
    check(!path.isAbsolute(figure.data) && input.startsWith(path.resolve(project) + path.sep),
      '首图数据须使用项目内的相对路径')
    const stat = fs.statSync(input, {throwIfNoEntry:false})
    check(stat?.isFile() && stat.size, '请指定项目内非空的首图数据文件')
    return
  }
  if (path.extname(figure.source).toLowerCase() === '.tex') return
  if (figure.draft) manuscriptFile(project, figure.draft, ['.png','.jpg','.webp','.jpeg'])
  else fields(figure, ['fallback'])
}

// An editor chooses the angle before the author composes a first page.
// Selection and permission to expand are milestones, not failed writing rounds.
function writingStep(task, to, data, project) {
  const w = task.writing
  if (w.phase === 'pitch') {
    check(to === 'paper_editor', '先交编辑选故事')
    const options = data.options
    check(Array.isArray(options) && [2,3].includes(options.length), '请试讲两到三个不同的故事')
    for (const option of options) {
      fields(option, ['angle','hook','comparison','takeaway'])
      checkClaims(option.claim_ids, task.inquiry)
    }
    check(new Set(options.map(o => o.angle.trim())).size === options.length, '故事切入点重复')
    return {phase:'select', options}
  }
  if (w.phase === 'opening') {
    check(to === 'paper_editor', '先交编辑试读首页')
    manuscriptFile(project, data.page, ['.pdf','.md'])
    checkFigure(project, data.figure)
    return {phase:'read', pick:w.pick, page:data.page, figure:data.figure}
  }
  check(to === 'paper_writer', '故事或首页尚未通过，不能送审')
  fields(data, ['reason'])
  if (w.phase === 'select') {
    if (data.verdict === 'revise') return {phase:'pitch', feedback:data.reason}
    const pick = w.options.find(o => o.angle === data.choice)
    check(pick, '请选择已有的故事切入点')
    return {phase:'opening', pick, feedback:data.reason}
  }
  check(task.page_read, '先提交 page_read 记录独立阅读感受')
  check(['revise','expand'].includes(data.verdict), '请选择修改首页或扩写全文')
  if (!w.figure.derivation) fields(data, ['edit_check'])
  return {phase:data.verdict === 'expand' ? 'full' : 'opening', pick:w.pick,
    feedback:data.reason, reader:task.page_read, page:w.page, figure:w.figure}
}

// One small case with a hand-computed answer must pass through the same code
// path as the formal run before the full set or the analysis may start.
function knownAnswer(row, project) {
  check(row?.rerun === true && row.passed === true,
    '升全集或交分析前，实验审计官须独立重跑已知答案样例并全部通过（data.known_answer_check，见 rules/experiments.md）')
  fields(row, ['fixture', 'command', 'comparisons'])
  check(Array.isArray(row.stages) && row.stages.length >= 3, '已知答案样例须贯穿加载、计算、保存、汇总等实际环节（stages 至少 3 项）')
  for (const rel of [row.fixture, row.comparisons]) {
    check(!path.isAbsolute(rel) && fs.existsSync(path.resolve(project, rel)), '项目中找不到 ' + rel)
  }
}

export function nextContext(root, task, item, evidence, change, checkFile, project) {
  const from = task.role, to = item.role
  const next = {}
  const file = 'artifacts/' + task.id + '/result.json'
  let dataRecord
  const result = () => {
    if (dataRecord) return dataRecord
    check(evidence === file, '该交接需要当前任务的 ' + file)
    const row = JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'))
    check(row.task_id === task.id && row.role === from && row.idea_id === task.idea_id, '结果与任务、角色或候选不一致')
    dataRecord = row.data
    return dataRecord
  }
  if (item.fix) {
    fields(item.fix, ['kind', 'issue', 'verify'])
    check(destinations[item.fix.kind] === to && !change.scale_to_fullset, '按问题原因选择修复角色，修复不能同时升全集')
    next.fix = item.fix
  }
  let inquiry = task.inquiry
  if (['research_intake', 'novelty_critic'].includes(from) &&
      ['experiment_coder', 'analysis_coder', 'paper_writer'].includes(to)) {
    inquiry = { questions: questions(result().questions), source: file }
  }
  if (from === 'experiment_critic' && to === 'experiment_coder' && !change.scale_to_fullset) {
    check(['implementation', 'design'].includes(item.fix?.kind), '请用 fix 区分实现错误和实验设计问题')
  }
  if (from === 'experiment_critic' && (to === 'analysis_coder' || change.scale_to_fullset)) {
    const data = result()
    fields(data, ['control_check'])
    check(data.outcome !== 'invalid', '实现或测量无效，必须先修复')
    knownAnswer(data.known_answer_check, project)
    if (!inquiry) inquiry = { questions: questions(data.questions), source: file }
  }
  if (from === 'analysis_critic' || (from === 'research_intake' && to === 'paper_writer')) {
    const data = result()
    if (to !== 'analysis_coder' || !item.fix) {
      const registered = inquiry?.questions || questions(data.questions)
      assess(data.value, registered, to === 'paper_writer', checkFile, file)
      const targets = { retain: ['paper_writer'], reframe: ['paper_writer'],
        supplement: ['experiment_coder', 'analysis_coder'], rethink: ['idea_proposer'] }
      check(targets[data.value.decision].includes(to), '研究价值裁决与接手角色不一致')
      inquiry = { ...inquiry, source: inquiry?.source || file, questions: registered, value: data.value, assessment: file }
    }
  }
  if (to === 'idea_proposer' || to === 'novelty_critic') return next
  if (inquiry) next.inquiry = inquiry
  // Major review issues travel with the manuscript until a reviewer records how each was settled.
  if (task.open_majors?.length) next.open_majors = task.open_majors
  if (from === 'peer_reviewer' || from === 'meta_reviewer') {
    const data = result()
    next.manuscript_version = data.manuscript_version
    // A peer's proposed resolutions still require the meta reviewer's independent decision.
    const known = new Map((task.open_majors || []).map(issue => [issue.id, issue]))
    for (const issue of data.issues || []) if (issue.severity === 'major') known.set(issue.id, {
      id: issue.id, concern: issue.concern, location: issue.location, resolution_test: issue.resolution_test, raised_by: from })
    const open = from === 'peer_reviewer' ? [...known.values()]
      : (data.blocking_ids || []).map(id => known.get(id)).filter(Boolean)
    if (open.length) next.open_majors = open
    else delete next.open_majors
  }
  if (from === 'analysis_coder' && to === 'analysis_critic') {
    const selected = result().selected_candidate
    if (selected) next.selected_candidate = selected
  }
  if (task.solution && !['analysis_coder','experiment_coder'].includes(to)) next.solution = task.solution

  if (task.manuscript_version) next.manuscript_version = task.manuscript_version
  if (task.figure && !['analysis_coder','experiment_coder'].includes(to)) next.figure = task.figure
  if (to === 'paper_writer' && ['analysis_critic','research_intake'].includes(from)) next.writing = {phase:'pitch'}
  if (from === 'paper_editor' && to === 'analysis_coder') {
    if (task.writing?.phase === 'read') check(task.page_read, '先提交 page_read')
    fields(result(), ['objection','missing_evidence'])
    return next
  }
  if (task.writing && task.writing.phase !== 'full') {
    check(task.idea_id === item.idea_id && change.next.length === 1, '选题与首页试读须沿同一候选逐步交接')
    next.writing = writingStep(task, to, result(), project)
    return next
  }
  if (from === 'paper_editor' && task.story && to === 'paper_writer') {
    const data = result()
    check(item.idea_id === task.idea_id && data.manuscript_version === task.manuscript_version,
      '编辑退修须对应当前候选和稿件版本')
    check(data.verdict === 'revise' && item.fix, '全文退修请写 verdict=revise，并用 fix 指明误读位置和复读验收条件')
    next.preview = task.preview
  }
  if (from === 'paper_writer') {
    const data = result()
    fields(data, ['manuscript_version'])
    if ((task.fix || task.correction) && task.manuscript_version) {
      check(item.idea_id === task.idea_id, '修稿须沿用原候选')
      check(data.manuscript_version !== task.manuscript_version, '修稿后请更新稿件版本号')
      next.revision = { ...task.fix, version: task.manuscript_version, feedback: task.evidence }
    }
    // A mid-study migration may first encounter the new rules at revision time.
    if (!inquiry) {
      const registered = questions(data.questions)
      assess(data.value, registered, true, checkFile, file)
      inquiry = next.inquiry = {source:file, questions:registered, value:data.value, assessment:file}
    }
    fields(data.story, ['title', 'question', 'mechanism', 'main_comparison', 'boundary', 'mechanism_figure',
      'difficulty', 'implication', 'emphasis', 'discussion'])
    checkClaims(data.story.claim_ids, inquiry)
    if (task.writing?.pick) check(data.story.claim_ids.some(id => task.writing.pick.claim_ids.includes(id)),
      '全文须承接选定故事的核心主张')
    if (task.writing?.page) check(data.preview !== task.writing.page, '请提供扩写后的成稿，不能复用试读页')
    manuscriptFile(project, data.preview, ['.pdf','.md'])
    next.preview = data.preview
    next.figure = data.figure || task.writing?.figure || task.figure
    checkFigure(project, next.figure)
    next.manuscript_version = data.manuscript_version
    next.story = data.story
  }
  if (from === 'blind_ranker') return next
  if (['peer_reviewer','blind_ranker','meta_reviewer'].includes(to)) {
    const title = task.story?.title || task.manuscript_title
    if (title) next.manuscript_title = title
    if (task.preview && from !== 'paper_writer') next.preview = task.preview
  }
  if (from === 'meta_reviewer' && to === 'release_packager') {
    const data = result()
    check(item.idea_id === task.idea_id, '放行稿不能更换候选')
    check(data.recommendation === 'release' && data.readiness === 'ready', '须由元评审确认本稿具备交付条件')
    next.approval = { version: data.manuscript_version, evidence: file }
    next.manuscript_version = data.manuscript_version
  }
  if (from === 'release_auditor' && to === 'paper_writer' && item.fix?.kind === 'erratum') {
    check(task.approval && task.manuscript_version === task.approval.version && task.idea_id === item.idea_id,
      '仅已通过评审的同候选版本允许局部勘误')
    next.correction = { ...task.approval, issue: item.fix.issue, verify: item.fix.verify }
  }
  if (task.correction && ['paper_writer', 'paper_editor'].includes(from)) {
    check(task.idea_id === item.idea_id, '局部勘误不能更换候选')
    if (to === 'paper_writer' || (from === 'paper_writer' && result().local_only === true)) {
      next.correction = task.correction
    }
  }
  if (from === 'paper_editor' && ['peer_reviewer', 'release_packager'].includes(to)) {
    const data = result()
    manuscriptFile(project, task.preview, ['.pdf','.md'])
    checkFigure(project, task.figure)
    if (!task.figure.derivation) fields(data, ['edit_check'])
    check(data.manuscript_version === task.manuscript_version && data.major_count === 0 &&
      data.rebuttal_verified === true && data.verdict === 'approve_review', '稿件版本、重大问题或回应仍未核清')
    fields(data, ['reader_summary', 'figure_readback', 'claim_check'])
    check(data.story_verified === true, '请先核对标题、摘要、主图和最强对照是否支持同一结论')
    if (to === 'release_packager') {
      check(task.correction && data.local_only === true, '仅独立复核通过的局部勘误可直接重新打包')
      fields(data, ['verified_diff'])
      next.approval = { version: data.manuscript_version, evidence: file, original: task.correction.evidence }
    }
  }
  if (to === 'release_auditor' || (from === 'release_auditor' && to === 'release_packager')) {
    if (task.approval) {
      check(task.idea_id === item.idea_id, '放行后不能更换候选')
      next.approval = task.approval
    }
  }
  return next
}
