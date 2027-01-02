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

// A local repair or routed writing fix must name the defect and a way to tell when it is fixed.
const destinations = {
  implementation: 'experiment_coder', design: 'experiment_coder', hypothesis: 'idea_proposer',
  analysis: 'analysis_coder', story: 'story_architect', figure: 'figure_designer',
  writing: 'paper_writer', erratum: 'paper_writer',
  packaging: 'release_packager', review: 'peer_reviewer'
}

export const WRITING_AUTHORS = ['story_architect', 'figure_designer', 'paper_writer']
export const MAX_COAUTHOR_ROUNDS = 2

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
  if (inquiry.primary_ids) check(ids.some(id => inquiry.primary_ids.includes(id)),
    '主线须回答原问题，至少引用一条主比较结论。可以报告有效的负结果')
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

// Exemplars can explain a writing decision. Only findings from this branch
// can supply evidence for a result, including a negative result.
function evidencePlan(blueprint, inquiry) {
  const rows = blueprint.evidence_plan
  check(Array.isArray(rows) && rows.length, '请在 evidence_plan 标明主证据所在章节与主张编号')
  const sections = new Set(blueprint.sections.map(s => s.title))
  const main = new Set()
  const plan = rows.map(row => {
    fields(row, ['section','claim_id','purpose'])
    const {section, claim_id, purpose} = row
    check(sections.has(section), 'evidence_plan 中的 section 应对应本版章节标题')
    check(['main','explanation','boundary'].includes(purpose), '证据用途须为 main、explanation 或 boundary')
    const finding = inquiry.value.findings.find(f => f.id === claim_id)
    check(finding, '请引用本研究已登记的发现，范文不能充当研究证据')
    if (purpose === 'main') {
      check(blueprint.claim_ids.includes(claim_id), '主证据必须对应本版已保留的 claim_ids')
      main.add(claim_id)
    }
    return {section, claim_id, purpose, evidence:finding.evidence, locator:finding.locator, status:finding.status}
  })
  check(blueprint.claim_ids.every(id => main.has(id)), '每条核心主张须在 evidence_plan 中指定 main 证据')
  return plan
}

function checkBlueprint(project, blueprint, inquiry) {
  check(blueprint && typeof blueprint === 'object' && !Array.isArray(blueprint), '请提交结构化故事蓝图 data.blueprint')
  manuscriptFile(project, blueprint.file, ['.md'])
  fields(blueprint, ['conflict', 'insight', 'design_rationale'])
  check(Array.isArray(blueprint.sections) && blueprint.sections.length,
    '请在 sections 中写出各节要解决的问题和答案')
  for (const sec of blueprint.sections) fields(sec, ['title', 'question', 'answer'])
  check(Array.isArray(blueprint.appendix_cuts) &&
    blueprint.appendix_cuts.every(x => typeof x === 'string' && x.trim()),
    '故事蓝图须填写 appendix_cuts，明确哪些次要内容移入附录或舍弃')
  const validLexicon = (Array.isArray(blueprint.lexicon) && blueprint.lexicon.length > 0) ||
    (blueprint.lexicon && typeof blueprint.lexicon === 'object' && !Array.isArray(blueprint.lexicon) &&
      Object.keys(blueprint.lexicon).length > 0)
  check(validLexicon, '故事蓝图须锁定全篇唯一术语与符号对照表 lexicon')
  check(Array.isArray(blueprint.figures) && blueprint.figures.length > 0,
    '故事蓝图须填写每张图只答一问的图表规划 figures（纯理论无图可写 derivation 项）')
  for (const fig of blueprint.figures) fields(fig, ['id', 'question'])
  checkClaims(blueprint.claim_ids, inquiry)
  const exemplars = blueprint.exemplars ?? []
  check(Array.isArray(exemplars), 'exemplars 应为数组，没有合适范文可留空')
  for (const example of exemplars) fields(example, ['paper','locator','move','use'])
  return {
    evidence_plan: evidencePlan(blueprint, inquiry),
    exemplars,
    file: blueprint.file,
    conflict: blueprint.conflict,
    insight: blueprint.insight,
    design_rationale: blueprint.design_rationale,
    ...(blueprint.running_example && {running_example:blueprint.running_example}),
    sections: blueprint.sections,
    appendix_cuts: blueprint.appendix_cuts,
    lexicon: blueprint.lexicon,
    figures: blueprint.figures,
    claim_ids: blueprint.claim_ids
  }
}

function checkStoryFields(story, inquiry, pick, blueprint) {
  fields(story, ['title', 'question', 'mechanism', 'main_comparison', 'boundary', 'mechanism_figure',
    'difficulty', 'implication', 'emphasis', 'discussion'])
  checkClaims(story.claim_ids, inquiry)
  if (blueprint?.evidence_plan) {
    check(story.claim_ids.every(id => blueprint.evidence_plan.some(r => r.purpose === 'main' && r.claim_id === id)),
      '成稿新增核心主张须先更新蓝图的 main 证据')
  }
  if (pick) check(story.claim_ids.some(id => pick.claim_ids.includes(id)), '全文须承接选定故事的核心主张')
}

function pushbackRound(w, change) {
  const rounds = (w.coauthor_rounds || 0) + 1
  check(rounds <= MAX_COAUTHOR_ROUNDS || change.coauthor_override === true,
    '写作团队内部回退协商已达上限（' + MAX_COAUTHOR_ROUNDS + ' 轮），请收敛定稿交独立读者编辑裁决')
  return rounds
}

// Visual-first three-author writing workflow with bounded co-author pushback:
// pitch (story_architect) -> select (paper_editor) -> blueprint (story_architect)
// -> opening_figure (figure_designer) <-> blueprint -> opening (paper_writer)
// -> read (paper_editor) -> figures (figure_designer) -> draft (paper_writer)
// <-> blueprint/figures -> integrate (story_architect) -> full review (paper_editor).
// Also stays compatible with legacy single-writer custom workflows.
function writingStep(task, to, data, project, change, item, inquiry, checkFile) {
  const w = task.writing
  if (w.phase === 'pitch') {
    check(to === 'paper_editor', '先交编辑选故事')
    const options = data.options
    check(Array.isArray(options) && [2, 3].includes(options.length), '请试讲两到三个不同的故事')
    for (const option of options) {
      fields(option, ['angle', 'hook', 'comparison', 'takeaway'])
      checkClaims(option.claim_ids, inquiry)
    }
    check(new Set(options.map(o => o.angle.trim())).size === options.length, '故事切入点重复')
    return { writing: { phase: 'select', options, author_role: task.role } }
  }
  if (w.phase === 'select') {
    const author = w.author_role || 'story_architect'
    check(to === author, '故事尚未选定，应交回 ' + author + '，不能送审')
    fields(data, ['reason'])
    if (data.verdict === 'revise') return { writing: { phase: 'pitch', feedback: data.reason, author_role: author } }
    const pick = w.options.find(o => o.angle === data.choice)
    check(pick, '请选择已有的故事切入点')
    if (author === 'story_architect') {
      return { writing: { phase: 'blueprint', pick, feedback: data.reason, coauthor_rounds: 0 } }
    }
    return { writing: { phase: 'opening', pick, feedback: data.reason } }
  }
  if (w.phase === 'blueprint') {
    const blueprint = checkBlueprint(project, data.blueprint, inquiry)
    if (w.pick) check(blueprint.claim_ids.some(id => w.pick.claim_ids.includes(id)), '故事蓝图须承接选定故事的核心主张')
    if (to === 'figure_designer') {
      return { writing: { ...w, phase: 'opening_figure', blueprint, feedback: data.feedback || w.feedback }, blueprint }
    }
    if (to === 'paper_writer' && data.figure?.derivation) {
      checkFigure(project, data.figure)
      return { writing: { ...w, phase: 'opening', blueprint, figure: data.figure }, blueprint, figure: data.figure }
    }
    check(false, '蓝图定稿后请先交 figure_designer 审图并制作首图（纯推导无图可附 figure.derivation 直交 paper_writer）')
  }
  if (w.phase === 'opening_figure') {
    if (to === 'story_architect') {
      fields(data, ['feedback'])
      const coauthor_rounds = pushbackRound(w, change)
      return { writing: { ...w, phase: 'blueprint', feedback: data.feedback, coauthor_rounds } }
    }
    check(to === 'paper_writer', '首图就绪后请交 paper_writer 制作开篇试读页，或带建议回商 story_architect')
    checkFigure(project, data.figure)
    if (!data.figure?.derivation) fields(data, ['visual_check'])
    return {
      writing: {
        ...w, phase: 'opening', figure: data.figure,
        ...(data.visual_palette && { visual_palette: data.visual_palette }),
        ...(data.visual_check && { visual_check: data.visual_check })
      },
      figure: data.figure
    }
  }
  if (w.phase === 'opening') {
    if (to === 'story_architect' || to === 'figure_designer') {
      fields(data, ['feedback'])
      const coauthor_rounds = pushbackRound(w, change)
      return { writing: { ...w, phase: to === 'story_architect' ? 'blueprint' : 'opening_figure', feedback: data.feedback, coauthor_rounds } }
    }
    check(to === 'paper_editor', '先交编辑试读首页，或遇断点回商 story_architect / figure_designer')
    manuscriptFile(project, data.page, ['.pdf', '.md'])
    const figure = data.figure || w.figure
    checkFigure(project, figure)
    return {
      writing: {
        phase: 'read', pick: w.pick,
        ...(w.blueprint && { blueprint: w.blueprint }),
        ...(w.visual_palette && { visual_palette: w.visual_palette }),
        page: data.page, figure
      },
      figure, ...(w.blueprint && { blueprint: w.blueprint })
    }
  }
  if (w.phase === 'read') {
    check(task.page_read, '先提交 page_read 记录独立阅读感受')
    fields(data, ['reason'])
    check(['revise', 'expand'].includes(data.verdict), '请选择修改首页（revise）或进入全文创作（expand）')
    if (!w.figure?.derivation) fields(data, ['edit_check'])
    if (data.verdict === 'revise') {
      check(WRITING_AUTHORS.includes(to), '开篇退修须按根因交 story_architect、figure_designer 或 paper_writer')
      const nextPhase = to === 'story_architect' ? 'blueprint' : to === 'figure_designer' ? 'opening_figure' : 'opening'
      return {
        writing: { ...w, phase: nextPhase, feedback: data.reason, reader: task.page_read, coauthor_rounds: 0 }
      }
    }
    if (to === 'figure_designer') {
      return {
        writing: { ...w, phase: 'figures', feedback: data.reason, reader: task.page_read, coauthor_rounds: 0 },
        ...(w.blueprint && { blueprint: w.blueprint })
      }
    }
    if (to === 'paper_writer' && (w.figure?.derivation || !w.blueprint)) {
      return {
        writing: { ...w, phase: w.blueprint ? 'draft' : 'full', feedback: data.reason, reader: task.page_read, coauthor_rounds: 0 },
        ...(w.blueprint && { blueprint: w.blueprint })
      }
    }
    check(false, '首页试读通过后，视觉先行请先交 figure_designer 补齐图表（纯推导无图可直交 paper_writer）')
  }
  if (w.phase === 'revise_plan') {
    const blueprint = checkBlueprint(project, data.blueprint, inquiry)
    check(['figure_designer', 'paper_writer'].includes(to), '修订蓝图后请交 figure_designer 改图或 paper_writer 改文')
    const nextWriting = {
      ...w, phase: to === 'figure_designer' ? 'figures' : 'draft',
      blueprint, feedback: data.feedback || w.feedback, revising: true, from_blueprint_revision: true
    }
    return {
      writing: nextWriting, blueprint,
      ...(to === 'paper_writer' && { fresh_session: true })
    }
  }
  if (w.phase === 'figures') {
    if (to === 'story_architect') {
      fields(data, ['feedback'])
      const coauthor_rounds = pushbackRound(w, change)
      return { writing: { ...w, phase: w.revising ? 'revise_plan' : 'blueprint', feedback: data.feedback, coauthor_rounds } }
    }
    check(to === 'paper_writer', '定稿图表就绪后请交 paper_writer 展开论证或同步重编，或回商 story_architect')
    const figure = data.figure || w.figure || task.figure
    if (data.figure) checkFigure(project, data.figure)
    if (!figure?.derivation) fields(data, ['visual_check'])
    if (data.figure_manifest) {
      if (data.figure_manifest.startsWith('artifacts/')) checkFile(data.figure_manifest)
      else manuscriptFile(project, data.figure_manifest, ['.csv', '.json', '.md'])
    }
    const nextPhase = w.figure_only ? 'sync_figures' : 'draft'
    return {
      writing: {
        ...w, phase: nextPhase, figure,
        ...(data.visual_palette && { visual_palette: data.visual_palette }),
        ...(data.visual_check && { visual_check: data.visual_check }),
        ...(data.figure_manifest && { figure_manifest: data.figure_manifest })
      },
      figure,
      ...(w.from_blueprint_revision && !w.figure_only && { fresh_session: true })
    }
  }
  if (w.phase === 'draft') {
    if (to === 'figure_designer' || (to === 'story_architect' && data.verdict === 'revise_blueprint')) {
      fields(data, ['feedback'])
      const coauthor_rounds = pushbackRound(w, change)
      const nextPhase = to === 'figure_designer' ? 'figures' : (w.revising ? 'revise_plan' : 'blueprint')
      return { writing: { ...w, phase: nextPhase, feedback: data.feedback, coauthor_rounds } }
    }
    check(to === 'story_architect', '全文编译后须交 story_architect 做叙事总装把关，或遇断点回商 story_architect / figure_designer')
    fields(data, ['manuscript_version'])
    const priorVersion = w.revision_origin?.version || (w.revising ? task.manuscript_version : null)
    if (priorVersion && (w.revision_origin || task.fix)) {
      check(data.manuscript_version !== priorVersion, '修稿后请更新稿件版本号')
    }
    if (w.page) check(data.preview !== w.page, '请提供扩写后的成稿，不能复用试读页')
    manuscriptFile(project, data.preview, ['.pdf', '.md'])
    return {
      writing: {
        ...w, phase: 'integrate', preview: data.preview, manuscript_version: data.manuscript_version,
        draft_evidence: 'artifacts/' + task.id + '/result.json'
      },
      preview: data.preview, manuscript_version: data.manuscript_version
    }
  }
  if (w.phase === 'integrate') {
    if (to === 'figure_designer' || to === 'paper_writer') {
      const feedback = data.feedback || item.fix?.issue
      check(typeof feedback === 'string' && feedback.trim(), '总装退回须写明具体修改意见 feedback 或 fix.issue')
      const coauthor_rounds = pushbackRound(w, change)
      const next = { ...w, phase: to === 'figure_designer' ? 'figures' : 'draft', feedback, coauthor_rounds }
      if (data.verdict === 'revise_blueprint') {
        const blueprint = checkBlueprint(project, data.blueprint, inquiry)
        if (w.pick) check(blueprint.claim_ids.some(id => w.pick.claim_ids.includes(id)), '重排后仍须回答选定的核心问题')
        return { writing:{...next,blueprint,from_blueprint_revision:true}, blueprint, fresh_session:to === 'paper_writer' }
      }
      return { writing: next }
    }
    check(to === 'paper_editor', '叙事总装通过后交 paper_editor 独立盲读，发现硬伤退回 figure_designer 或 paper_writer')
    fields(data, ['cohesion_check', 'manuscript_version'])
    const priorVersion = w.revision_origin?.version
    if (priorVersion) check(data.manuscript_version !== priorVersion, '修稿后请更新稿件版本号')
    checkStoryFields(data.story, inquiry, w.pick, w.blueprint)
    const preview = data.preview || w.preview
    if (w.page) check(preview !== w.page, '请提供扩写后的成稿，不能复用试读页')
    manuscriptFile(project, preview, ['.pdf', '.md'])
    const figure = data.figure || w.figure || task.figure
    checkFigure(project, figure)
    return {
      complete: true,
      preview, figure, manuscript_version: data.manuscript_version, story: data.story,
      ...(w.blueprint && { blueprint: w.blueprint }),
      ...(w.revision_origin && { revision: w.revision_origin })
    }
  }
  if (w.phase === 'sync_figures') {
    if (to === 'figure_designer') {
      fields(data, ['feedback'])
      const coauthor_rounds = pushbackRound(w, change)
      return { writing: { ...w, phase: 'figures', feedback: data.feedback, coauthor_rounds } }
    }
    check(to === 'paper_editor', '图表同步重编后交 paper_editor 复读，或退回 figure_designer')
    fields(data, ['manuscript_version'])
    const priorVersion = w.revision_origin?.version || task.manuscript_version
    if (priorVersion && (w.revision_origin || task.fix)) {
      check(data.manuscript_version !== priorVersion, '修稿后请更新稿件版本号')
    }
    const preview = data.preview || task.preview
    manuscriptFile(project, preview, ['.pdf', '.md'])
    const figure = data.figure || w.figure || task.figure
    checkFigure(project, figure)
    const story = data.story || task.story
    checkStoryFields(story, inquiry, w.pick, w.blueprint)
    return {
      complete: true,
      preview, figure, manuscript_version: data.manuscript_version, story,
      ...(w.blueprint && { blueprint: w.blueprint }),
      ...(w.revision_origin && { revision: w.revision_origin })
    }
  }
  check(false, '未知写作阶段 ' + w.phase)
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

// Capture the measured scope at handoff. Editing the shared comparison file later
// cannot turn an earlier proxy or a different population into the primary result.
const axes = { subject:'测量对象', metric:'指标', cutoff:'截止点', control:'对照' }

function comparisonScope(project, id, target) {
  const file = path.join(project, 'src/eval/comparisons.json')
  check(id && fs.existsSync(file), '须在 src/eval/comparisons.json 中登记主比较并引用其编号')
  const {comparisons} = JSON.parse(fs.readFileSync(file, 'utf8'))
  check(Array.isArray(comparisons), 'src/eval/comparisons.json 需要 comparisons 数组')
  const rows = comparisons.filter(c => c.id === id)
  check(rows.length === 1, '比较编号不存在或重复：' + id)
  const keys = Object.keys(target)
  fields(rows[0], keys)
  const measured = Object.fromEntries(keys.map(k => [k, rows[0][k].trim()]))
  const issues = keys.filter(k => measured[k] !== target[k])
  return { comparison:id, measured, issues }
}

function requireMatch(scope) {
  check(!scope.issues.length, '未回答原问题：' + scope.issues.map(k => axes[k]).join('、') +
    '不符。保留诊断，按原条件重算或退回补测，不能改名替代')
}

function experimentReading(project, target, data, checkFile, file) {
  const r = data.reading
  check(r, '请在 data.reading 记录实际比较、读数与依据，见 rules/claims.md')
  fields(r, ['comparison','observation','evidence','locator'])
  check(path.normalize(r.evidence) !== path.normalize(file), '读数须引用实验记录，不能引用本次交接')
  checkFile(r.evidence)
  return { ...comparisonScope(project, r.comparison, target), observation:r.observation,
    evidence:r.evidence, locator:r.locator, source:file }
}

function reviewReading(project, target, reading, data, scale, file) {
  check(reading, '尚无实验读数，先退回实验工程师按原问题提交 data.reading')
  check(['supported','negative','inconclusive'].includes(data.outcome), '请在 data.outcome 区分支持、负结果和证据不足')
  check(data.known_answer_check.comparisons === 'src/eval/comparisons.json', '请复核登记主比较的 src/eval/comparisons.json')
  const live = comparisonScope(project, reading.comparison, target)
  check(Object.keys(target).every(k => live.measured[k] === reading.measured[k]),
    '交审后比较定义已改变，请退回工程师核对实际读数')
  const proxy = scale && live.issues.length === 1 && live.issues[0] === 'cutoff'
  if (proxy) {
    check(data.final_comparison, '短程仅供排期，须用 data.final_comparison 指定同对象、同指标的正式比较')
    requireMatch(comparisonScope(project, data.final_comparison, target))
  } else {
    requireMatch(live)
    if (reading.proxy) check(live.comparison === reading.proxy.final_comparison,
      '正式读数须对应短程复验时保留的比较 ' + reading.proxy.final_comparison)
  }
  return { ...reading, issues:live.issues, review:file, control_check:data.control_check,
    outcome:data.outcome, ...(proxy && { final_comparison:data.final_comparison }) }
}

export function checkClosedComparison(project, target, task, data, file) {
  fields(data, ['control_check'])
  knownAnswer(data.known_answer_check, project)
  if (target) reviewReading(project, target, task.inquiry?.reading, data, false, file)
}

function primaryFindings(project, target, inquiry) {
  const primary = inquiry.value.findings.filter(f => ['keep','narrow'].includes(f.status) && f.comparison)
  check(primary.length, '交写作前至少有一条结论须用 comparison 绑定原问题的主比较，负结果也可以保留')
  for (const f of primary) {
    requireMatch(comparisonScope(project, f.comparison, target))
    const r = inquiry.reading
    if (r) {
      check(r.review && !r.issues.length && f.comparison === r.comparison &&
        Object.keys(target).every(k => r.measured[k] === target[k]), '请使用已复核的正式读数，补测后再裁决')
    }
  }
  return primary.map(f => f.id)
}

export function nextContext(root, task, item, evidence, change, checkFile, project, target) {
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
  if (item.explore) {
    fields(item.explore, ['why','return_when'])
    check(['idea_proposer','novelty_critic','experiment_coder','analysis_coder'].includes(to) &&
      !change.scale_to_fullset, '探索只派给构思、查新、实验或分析，不能作为正式放行')
    next.explore = {why:item.explore.why, return_when:item.explore.return_when}
  } else if (task.explore && ['novelty_critic','experiment_critic','analysis_critic'].includes(to)) {
    next.explore = task.explore
  }
  const enteringWriting = ['story_architect', 'paper_writer'].includes(to)
  if (['research_intake', 'novelty_critic'].includes(from) &&
      ['experiment_coder', 'analysis_coder', 'story_architect', 'paper_writer'].includes(to)) {
    const record = result()
    const reviewing = from === 'novelty_critic' && !item.explore
    const data = reviewing && record.candidates ? record.candidates[item.idea_id] : record
    if (reviewing) {
      check(data?.verdict === 'approve', '正式放行须有该候选的查新结论 verdict=approve')
      check((data.candidate_id || task.idea_id) === item.idea_id, '只可放行查新通过的同一候选，并行时按编号填写 data.candidates')
    }
    inquiry = { questions: questions(data.questions), source: file }
    if (reviewing) {
      const keys = ['closest_work', 'locator', 'overlap', 'difference', 'significance', 'distinguishing_test']
      fields(data, keys)
      inquiry.novelty = Object.fromEntries(keys.map(key => [key, data[key]]))
    }
  }
  if (from === 'experiment_critic' && to === 'experiment_coder' && !change.scale_to_fullset) {
    check(['implementation', 'design'].includes(item.fix?.kind), '请用 fix 区分实现错误和实验设计问题')
  }
  if (from === 'experiment_coder' && to === 'experiment_critic' && evidence === file) {
    if (result().scope) next.testScope = result().scope
  }
  if (from === 'experiment_coder' && to === 'experiment_critic' && target) {
    const reading = experimentReading(project, target, result(), checkFile, file)
    const last = inquiry?.reading
    if (!inquiry) inquiry = {questions:questions(result().questions), source:file}
    if (last?.final_comparison) {
      reading.proxy = { observation:last.observation, evidence:last.evidence, locator:last.locator,
        final_comparison:last.final_comparison }
    } else if (last?.proxy && (!last.review || last.comparison === reading.comparison)) reading.proxy = last.proxy
    inquiry = { ...inquiry, reading }
  }
  if (from === 'experiment_critic' && (to === 'analysis_coder' || change.scale_to_fullset)) {
    const data = result()
    fields(data, ['control_check'])
    check(data.outcome !== 'invalid', '实现或测量无效，必须先修复')
    knownAnswer(data.known_answer_check, project)
    if (!inquiry) inquiry = { questions: questions(data.questions), source: file }
    if (target) inquiry = { ...inquiry, reading:reviewReading(project, target, inquiry.reading,
      data, change.scale_to_fullset, file) }
    else inquiry = { ...inquiry, control_check:data.control_check, outcome:data.outcome }
  }
  if (from === 'analysis_critic' || (from === 'research_intake' && enteringWriting)) {
    const data = result()
    if (to !== 'analysis_coder' || !item.fix) {
      const registered = inquiry?.questions || questions(data.questions)
      assess(data.value, registered, enteringWriting, checkFile, file)
      const targets = { retain: ['story_architect', 'paper_writer'], reframe: ['story_architect', 'paper_writer'],
        supplement: ['experiment_coder', 'analysis_coder'], rethink: ['idea_proposer'] }
      check(targets[data.value.decision].includes(to), '研究价值裁决与接手角色不一致')
      inquiry = { ...inquiry, source: inquiry?.source || file, questions: registered, value: data.value, assessment: file }
      delete inquiry.reconsider
      if (target && enteringWriting) inquiry.primary_ids = primaryFindings(project, target, inquiry)
    }
  }
  if (to === 'idea_proposer' || to === 'novelty_critic') {
    if (from === 'experiment_critic' && evidence === file && result().assessment) {
      const a = result().assessment
      next.pivot = {idea_id:task.idea_id, observation:a.actual, objection:a.reason, evidence:file}
    } else if (inquiry?.value || inquiry?.reading) next.pivot = {
      idea_id:task.idea_id, observation:inquiry.reading?.observation,
      objection:inquiry.value?.strongest_objection, evidence:inquiry.assessment || inquiry.reading?.source }
    else if (task.pivot) next.pivot = task.pivot
    return next
  }
  // Supplementary work reopens the decision. Never carry an old writing approval
  // forward as if the new experiment had already supported it.
  if (inquiry?.value && ['experiment_coder','analysis_coder'].includes(to)) {
    const {value, assessment, primary_ids, ...pending} = inquiry
    inquiry = {...pending, reconsider:{objection:value.strongest_objection, evidence:assessment}}
  }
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
  if (task.blueprint && !['analysis_coder','experiment_coder'].includes(to)) next.blueprint = task.blueprint
  if (task.story && WRITING_AUTHORS.includes(to)) next.story = task.story
  if (task.preview && WRITING_AUTHORS.includes(to)) next.preview = task.preview

  // Entering Stage 04 from analysis or intake starts at story pitch (fresh session if re-storying after supplement).
  if (enteringWriting && ['analysis_critic','research_intake'].includes(from)) {
    next.writing = { phase: 'pitch' }
    if (task.manuscript_version) next.fresh_session = true
    return next
  }
  if (from === 'paper_editor' && task.story && task.first_read?.comparison) {
    const data = result()
    check(['supported','narrow','missing'].includes(data.science), '请用 science 区分证据充分、可收窄与仍缺证据')
    check(['clear','revise'].includes(data.expression), '请用 expression 单独判断表达是否清楚')
    check((data.science === 'missing') === (to === 'analysis_coder'),
      '核心结论缺证据交分析，现有材料足够时请直接修订稿件')
    if (task.first_read.comparison.missing && WRITING_AUTHORS.includes(to)) {
      next.reader_gap = {kind:'comparison',reason:task.first_read.comparison.missing,location:task.first_read.locator}
    }
    if (['peer_reviewer','release_packager'].includes(to)) {
      check(!task.first_read.comparison.missing, '读者无法还原主要比较，请在正文或图表补齐后重新初读')
      check(data.science === 'supported' && data.expression === 'clear', '证据需收窄或表达仍需修改，不能送审或交付')
    }
  }
  if (from === 'paper_editor' && to === 'analysis_coder') {
    if (task.writing?.phase === 'read') check(task.page_read, '先提交 page_read')
    fields(result(), ['objection','missing_evidence'])
    return next
  }
  // A failed independent read cannot be overruled by the author's notes or a
  // successful figure check. Return the reader's actual objection to the author.
  if (from === 'paper_editor') {
    const read = task.writing?.phase === 'read' ? task.page_read : task.first_read
    if (read?.argument_gap && read.argument_gap !== 'none') {
      check(to === (task.blueprint ? 'story_architect' : 'paper_writer') && result().verdict === 'revise',
        '独立读者未读出核心贡献或设计依据，须退回重构论证；缺证据交分析')
      next.reader_gap = {kind:read.argument_gap, reason:read.objection, location:read.locator || read.lost}
    }
  }
  // Active multi-step writing workflow (pitch -> select -> blueprint -> opening_figure -> opening -> read -> figures -> draft -> integrate, or revise_plan / sync_figures).
  if (task.writing && task.writing.phase !== 'full') {
    check(task.idea_id === item.idea_id && change.next.length === 1, '写作协作须沿同一候选逐步交接')
    // Support mid-study migration if inquiry is missing at integration.
    if (!inquiry && ['integrate', 'sync_figures'].includes(task.writing.phase)) {
      const data = result()
      const registered = questions(data.questions)
      assess(data.value, registered, true, checkFile, file)
      inquiry = next.inquiry = {source:file, questions:registered, value:data.value, assessment:file}
      if (target) inquiry.primary_ids = primaryFindings(project, target, inquiry)
    }
    const step = writingStep(task, to, result(), project, change, item, inquiry, checkFile)
    if (step.complete) {
      delete next.writing
      Object.assign(next, {
        preview: step.preview, figure: step.figure,
        manuscript_version: step.manuscript_version, story: step.story,
        ...(step.blueprint && { blueprint: step.blueprint }),
        ...(step.revision && { revision: step.revision })
      })
      return next
    }
    next.writing = step.writing
    if (step.blueprint) next.blueprint = step.blueprint
    if (step.figure) next.figure = step.figure
    if (step.preview) next.preview = step.preview
    if (step.manuscript_version) next.manuscript_version = step.manuscript_version
    if (step.fresh_session) next.fresh_session = true
    return next
  }

  // Editor full-draft revision triage: route by fix.kind to story_architect, figure_designer, or paper_writer.
  if (from === 'paper_editor' && task.story && WRITING_AUTHORS.includes(to)) {
    const data = result()
    check(item.idea_id === task.idea_id && data.manuscript_version === task.manuscript_version,
      '编辑退修须对应当前候选和稿件版本')
    check(data.verdict === 'revise' && item.fix, '全文退修请写 verdict=revise，并用 fix 按根因分流（story / figure / writing / erratum）')
    next.preview = task.preview
    if (to === 'story_architect') {
      next.writing = {
        phase: 'revise_plan', revising: true, coauthor_rounds: 0,
        ...(task.blueprint && { blueprint: task.blueprint }),
        ...(task.figure && { figure: task.figure }),
        revision_origin: { ...item.fix, version: task.manuscript_version, feedback: file }
      }
      next.fresh_session = true
    } else if (to === 'figure_designer') {
      next.writing = {
        phase: 'figures', figure_only: true, revising: true, coauthor_rounds: 0,
        ...(task.blueprint && { blueprint: task.blueprint }),
        ...(task.figure && { figure: task.figure }),
        revision_origin: { ...item.fix, version: task.manuscript_version, feedback: file }
      }
    }
    return next
  }

  // Meta-reviewer or release-auditor returning to story_architect or figure_designer by root cause.
  if (['meta_reviewer', 'release_auditor'].includes(from) && ['story_architect', 'figure_designer'].includes(to)) {
    const revisionOrigin = item.fix && task.manuscript_version
      ? { ...item.fix, version: task.manuscript_version, feedback: file }
      : undefined
    if (to === 'story_architect') {
      next.writing = {
        phase: 'revise_plan', revising: true, coauthor_rounds: 0,
        ...(task.blueprint && { blueprint: task.blueprint }),
        ...(task.figure && { figure: task.figure }),
        ...(revisionOrigin && { revision_origin: revisionOrigin })
      }
      next.fresh_session = true
    } else {
      next.writing = {
        phase: 'figures', figure_only: true, revising: true, coauthor_rounds: 0,
        ...(task.blueprint && { blueprint: task.blueprint }),
        ...(task.figure && { figure: task.figure }),
        ...(revisionOrigin && { revision_origin: revisionOrigin })
      }
    }
    return next
  }

  // Fast-path paper_writer direct revision (local prose / erratum / legacy full draft).
  if (from === 'paper_writer') {
    const data = result()
    fields(data, ['manuscript_version'])
    if ((task.fix || task.correction) && task.manuscript_version) {
      check(item.idea_id === task.idea_id, '修稿须沿用原候选')
      check(data.manuscript_version !== task.manuscript_version, '修稿后请更新稿件版本号')
      next.revision = { ...task.fix, version: task.manuscript_version, feedback: task.evidence }
    }
    if (!inquiry) {
      const registered = questions(data.questions)
      assess(data.value, registered, true, checkFile, file)
      inquiry = next.inquiry = {source:file, questions:registered, value:data.value, assessment:file}
      if (target) inquiry.primary_ids = primaryFindings(project, target, inquiry)
    }
    checkStoryFields(data.story, inquiry, task.writing?.pick, task.blueprint)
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
    if (task.preview && !WRITING_AUTHORS.includes(from)) next.preview = task.preview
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
