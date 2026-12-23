// Agents select and read the papers. The study CLI validates the recorded
// comparison (venue_full, venue_delta, or general) before allowing scoring handoff.
import fs from 'node:fs'
import path from 'node:path'

export const isReviewer = role => role === 'peer_reviewer' || role === 'meta_reviewer'
// Editors select an angle and test an opening before they see a complete draft.
export const readsManuscript = task => isReviewer(task.role) || (task.role === 'paper_editor' && !!task.story)
const dimensions = ['novelty', 'soundness', 'experiments', 'significance', 'readability', 'reproducibility']

function check(ok, message) {
  if (!ok) throw new Error(message)
}

const filled = value => typeof value === 'string' && value.trim().length > 0
const normalize = value => value.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ')

export function reviewTarget(target) {
  const { venue, edition, direction } = target || {}
  check([venue, edition, direction].every(filled), '请确认 review_target 的 venue、edition、direction')
  return { venue: venue.trim(), edition: edition.trim(), direction: direction.trim() }
}

function resolveInside(root, rel) {
  check(filled(rel) && !path.isAbsolute(rel), '请提供研究目录内的相对路径')
  const base = path.resolve(root)
  const full = path.resolve(base, rel)
  check(full === base || full.startsWith(base + path.sep), '路径不能越出当前研究目录')
  return full
}

function readJson(file, label) {
  check(fs.existsSync(file) && fs.statSync(file).isFile(), '缺少评审材料 ' + label)
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function readArtifact(root, task, file) {
  const rel = 'artifacts/' + task.id + '/' + file
  return readJson(resolveInside(root, rel), rel)
}

function source(value) {
  check(filled(value) && /^https?:\/\//i.test(value), '请提供可核对的原始来源 URL')
  const url = new URL(value)
  return normalize(url.host + url.pathname.replace(/\/+$/, '') + url.search)
}

function validateRubric(rubric, { requireSource = true } = {}) {
  check(['official', 'simulation'].includes(rubric?.mode) && filled(rubric.criteria),
    '请说明评审规则和评分依据')
  if (requireSource) {
    check(filled(rubric.locator), '请说明目标场所的评审规则、定位和评分依据')
    source(rubric.source_url)
  }
  if (rubric.mode === 'simulation') check(filled(rubric.reason), '需说明公开量表缺失的原因和模拟评分依据')
  const scale = rubric.scale
  check(scale && !Array.isArray(scale) && typeof scale === 'object' && Object.keys(scale).length >= 2 &&
    Object.entries(scale).every(([key, label]) => filled(key) && filled(label)), '请提供总分量表和各档含义')
  if (rubric.mode === 'simulation') {
    check(Object.keys(scale).join(',') === '1,2,3,4,5', '内部模拟总分使用 1–5 档')
  }
  return rubric
}

function validateVenuePapers(papers, target, { minCount = 10, minYears = 2 } = {}) {
  check(Array.isArray(papers) && papers.length >= minCount,
    '评分前至少需要目标场所的 ' + minCount + ' 篇正式论文，同方向不足时可用该场所其他方向的论文补足')
  const editionYear = Number(target.edition.match(/\b(?:19|20)\d{2}\b/)?.[0])
  const titles = new Set(), urls = new Set(), years = new Set(), dois = new Set()
  for (const paper of papers) {
    check(paper.venue === target.venue && paper.published === true, '对照论文必须由目标场所正式发表')
    check(filled(paper.direction), '请填写每篇对照论文的实际研究方向')
    check(Number.isInteger(paper.year) && paper.year > 0 && paper.year <= new Date().getFullYear() &&
      (!editionYear || paper.year <= editionYear), '请填写实际发表年份')
    check([paper.title, paper.match, paper.locator, paper.comparison].every(filled),
      '每篇都要填写标题、质量可比理由、原文定位和与本稿的质量比较')
    const title = normalize(paper.title).replace(/[\p{P}\s]+/gu, '')
    const url = source(paper.url)
    const doi = filled(paper.doi) ? normalize(paper.doi).replace(/^(https?:\/\/(dx\.)?doi\.org\/|doi:\s*)/, '') : null
    check(title && !titles.has(title) && !urls.has(url) && (!doi || !dois.has(doi)),
      '对照论文重复，请按论文去重并补齐样本')
    titles.add(title)
    urls.add(url)
    if (doi) dois.add(doi)
    years.add(paper.year)
  }
  if (minYears > 0) check(years.size >= minYears, '历年对照至少覆盖两个发表年份')
}

function validateVenueFull(record, target) {
  check(target, '使用 venue_full 评分前请先确认投稿目标 review_target')
  const actual = reviewTarget(record.target)
  check(Object.keys(actual).every(key => actual[key] === target[key]), '比较对象与当前计划中的投稿目标不一致')
  check(filled(record.manuscript_version) && filled(record.synthesis), '缺少稿件版本或历年质量比较结论')
  const rubric = validateRubric(record.rubric, { requireSource: true })
  validateVenuePapers(record.papers, target, { minCount: 10, minYears: 2 })
  return { ...record, mode: 'venue_full', effectiveRubric: rubric }
}

// A venue sample is built once per study and target, then reused by every later review.
function existingPool(root, task, target) {
  const dir = path.join(root, 'artifacts')
  for (const id of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    const file = path.join(dir, id, 'comparison.json')
    if (id === task.id || !fs.existsSync(file)) continue
    const record = JSON.parse(fs.readFileSync(file, 'utf8'))
    const same = record.target && ['venue', 'edition', 'direction'].every(key => record.target[key] === target[key])
    if ((record.mode || 'venue_full') === 'venue_full' && same) return 'artifacts/' + id + '/comparison.json'
  }
  return null
}

export function checkComparison(root, task, target) {
  check(isReviewer(task.role), '只有同行评审和元评审可以提交评分前比较')
  const record = readArtifact(root, task, 'comparison.json')
  const mode = record.mode || 'venue_full'
  check(['venue_full', 'venue_delta', 'general'].includes(mode),
    'comparison.json 的 mode 须为 venue_full、venue_delta 或 general')

  if (mode === 'general') {
    check(!target, '已确认投稿目标 review_target，请使用 venue_full 或 venue_delta 模式比较')
    check(filled(record.manuscript_version) && filled(record.synthesis), '缺少稿件版本或总体质量比较结论')
    check(record.rubric?.mode === 'simulation', 'general 模式请使用 simulation 模拟量表')
    const rubric = validateRubric(record.rubric, { requireSource: false })
    if (record.reference_works !== undefined) {
      check(Array.isArray(record.reference_works), 'reference_works 须为数组')
      for (const work of record.reference_works) {
        check(filled(work?.title) && filled(work?.comparison), '每项参考工作须填写 title 与 comparison')
      }
    }
    return { ...record, mode: 'general', effectiveRubric: rubric }
  }

  check(target, '评分前请先与研究者确认投稿目标 review_target，或未定投稿目标时使用 general 模式')
  if (mode === 'venue_full') {
    const pool = existingPool(root, task, target)
    check(!pool, '本研究已有该投稿目标的对照样本 ' + pool + '，请用 venue_delta 引用它')
    return validateVenueFull(record, target)
  }

  // venue_delta: incremental re-review or meta-review auditing a verified venue_full pool.
  const actual = reviewTarget(record.target)
  check(Object.keys(actual).every(key => actual[key] === target[key]), '比较对象与当前计划中的投稿目标不一致')
  check(filled(record.manuscript_version) && filled(record.delta_summary),
    'venue_delta 须填写 manuscript_version 与 delta_summary')
  check(record.audited_base === true, 'venue_delta 须确认已复核基线样本（audited_base: true）')
  const basePath = resolveInside(root, record.base_comparison)
  const base = readJson(basePath, record.base_comparison)
  check((base.mode || 'venue_full') === 'venue_full', 'base_comparison 必须指向有效的 venue_full 比较文件')
  const validatedBase = validateVenueFull(base, target)
  if (record.added_papers !== undefined) {
    check(Array.isArray(record.added_papers), 'added_papers 须为数组')
    if (record.added_papers.length) {
      validateVenuePapers(record.added_papers, target, { minCount: 1, minYears: 0 })
    }
  }
  const effectiveRubric = record.rubric
    ? validateRubric(record.rubric, { requireSource: true })
    : validatedBase.effectiveRubric
  return { ...record, mode: 'venue_delta', effectiveRubric }
}

export function checkReviewHandoff(root, task, target, change) {
  check(task.compared_version, '请先用 compare 提交论文比较，再评分并交接')
  const comparison = checkComparison(root, task, target)
  const rubric = comparison.effectiveRubric
  const evidence = 'artifacts/' + task.id + '/result.json'
  check(change.evidence === evidence && change.next.every(item => !item.evidence || item.evidence === evidence),
    '评审交接必须引用本任务的 ' + evidence)
  const result = readArtifact(root, task, 'result.json')
  const data = result.data || {}
  const { scoring, manuscript_version, confidence, recommendation } = data
  check(result.role === task.role && result.task_id === task.id && result.idea_id === task.idea_id &&
    manuscript_version === task.compared_version && manuscript_version === comparison.manuscript_version,
    '结果与任务、候选或已比较的稿件版本不符')
  check(filled(data.scientific_value) && filled(data.objection_resolution) && filled(confidence) &&
    ['ready', 'revise', 'more_evidence', 'rethink'].includes(data.readiness),
    '须分别判断科学价值、初读反例、交付准备度和置信度来源')
  check(Array.isArray(data.issues ?? []), 'issues 须为数组')
  for (const issue of data.issues ?? []) {
    check(['id', 'location', 'concern', 'resolution_test'].every(key => filled(issue?.[key])) &&
      ['technical', 'readability'].includes(issue.category) && ['major', 'minor'].includes(issue.severity),
      '每条问题须写 id、category、severity、location、concern 和 resolution_test')
  }
  const major = data.issues?.some(issue => issue.severity === 'major')
  check(!major || !['accept', 'release'].includes(recommendation),
    '技术或可读性重大问题未解决，不能建议接受或交付')
  // Scores are optional. When given, they must use the scale recorded in the comparison.
  if (scoring !== undefined) {
    check(scoring?.comparison === 'comparison.json' && scoring.mode === rubric.mode &&
      filled(scoring.overall) && Object.hasOwn(rubric.scale, scoring.overall), '总分必须使用本次比较确认的评分量表')
    check(filled(scoring.rationale) && ['low', 'medium', 'high'].includes(scoring.confidence_level), '请提供总分理由与评分置信度')
    for (const key of dimensions) {
      const item = scoring.dimensions?.[key]
      if (item === undefined) continue
      check(Number.isInteger(item.score) && item.score >= 1 && item.score <= 5 && filled(item.basis),
        '请填写 ' + key + ' 的 1–5 分及对照依据')
    }
  }
  if (task.role === 'peer_reviewer') {
    check(Array.isArray(data.issues), '同行评审须提交问题清单 issues（可为空数组）')
    check(['accept', 'revise', 'reject'].includes(recommendation), '请给出同行评审建议')
  } else {
    check(['release', 'rereview', 'revise', 'supplement_analysis', 'supplement_experiment', 'stop', 'supplement'].includes(recommendation) &&
      filled(data.response_assessment) && Array.isArray(data.blocking_ids),
      '元评审需给出建议、response_assessment 和 blocking_ids')
    check(recommendation !== 'release' || data.blocking_ids.length === 0, '仍有阻断问题，不能建议交付')
  }
}
