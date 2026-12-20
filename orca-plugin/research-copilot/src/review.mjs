// Agents select and read the papers. The study CLI checks the recorded
// comparison before allowing either reviewer to hand off a score.
import fs from 'node:fs'
import path from 'node:path'

export const isReviewer = role => role === 'peer_reviewer' || role === 'meta_reviewer'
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

function readArtifact(root, task, file) {
  const artifact = path.join(root, 'artifacts', task.id, file)
  check(fs.existsSync(artifact), '缺少评审材料 artifacts/' + task.id + '/' + file)
  return JSON.parse(fs.readFileSync(artifact, 'utf8'))
}

function source(value) {
  check(filled(value) && /^https?:\/\//i.test(value), '请提供可核对的原始来源 URL')
  const url = new URL(value)
  return normalize(url.host + url.pathname.replace(/\/+$/, '') + url.search)
}

export function checkComparison(root, task, target) {
  check(isReviewer(task.role), '只有同行评审和元评审可以提交评分前比较')
  check(target, '评分前请先与研究者确认投稿目标 review_target')
  const record = readArtifact(root, task, 'comparison.json')
  const { manuscript_version, rubric, papers, synthesis } = record
  const actual = reviewTarget(record.target)
  check(Object.keys(actual).every(key => actual[key] === target[key]), '比较对象与当前计划中的投稿目标不一致')
  check(filled(manuscript_version) && filled(synthesis), '缺少稿件版本或历年质量比较结论')
  check(['official', 'simulation'].includes(rubric?.mode) && filled(rubric.locator) && filled(rubric.criteria),
    '请说明目标场所的评审规则、定位和评分依据')
  source(rubric.source_url)
  if (rubric.mode === 'simulation') check(filled(rubric.reason), '需说明公开量表缺失的原因和模拟评分依据')
  const scale = rubric.scale
  check(scale && !Array.isArray(scale) && typeof scale === 'object' && Object.keys(scale).length >= 2 &&
    Object.entries(scale).every(([key, label]) => filled(key) && filled(label)), '请提供总分量表和各档含义')
  if (rubric.mode === 'simulation') {
    check(Object.keys(scale).join(',') === '1,2,3,4,5', '内部模拟总分使用 1–5 档')
  }
  check(Array.isArray(papers) && papers.length >= 10, '评分前至少需要目标场所的 10 篇正式论文，同方向不足时可用该场所其他方向的论文补足')
  const editionYear = Number(target.edition.match(/\b(?:19|20)\d{2}\b/)?.[0])
  const titles = new Set(), urls = new Set(), years = new Set(), dois = new Set()
  for (const paper of papers) {
    check(paper.venue === target.venue && paper.published === true, '对照论文必须由目标场所正式发表')
    check(filled(paper.direction), '请填写每篇对照论文的实际研究方向')
    check(Number.isInteger(paper.year) && paper.year > 0 && paper.year <= new Date().getFullYear() && (!editionYear || paper.year <= editionYear), '请填写实际发表年份')
    check([paper.title, paper.match, paper.locator, paper.comparison].every(filled),
      '每篇都要填写标题、质量可比理由、原文定位和与本稿的质量比较')
    const title = normalize(paper.title).replace(/[\p{P}\s]+/gu, '')
    const url = source(paper.url)
    const doi = filled(paper.doi) ? normalize(paper.doi).replace(/^(https?:\/\/(dx\.)?doi\.org\/|doi:\s*)/, '') : null
    check(title && !titles.has(title) && !urls.has(url) && (!doi || !dois.has(doi)), '对照论文重复，请按论文去重并补齐样本')
    titles.add(title)
    urls.add(url)
    if (doi) dois.add(doi)
    years.add(paper.year)
  }
  check(years.size >= 2, '历年对照至少覆盖两个发表年份')
  return record
}

export function checkReviewHandoff(root, task, target, change) {
  check(task.compared_version, '请先用 compare 提交历年论文比较，再评分并交接')
  const comparison = checkComparison(root, task, target)
  const evidence = 'artifacts/' + task.id + '/result.json'
  check(change.evidence === evidence && change.next.every(item => !item.evidence || item.evidence === evidence),
    '评审交接必须引用本任务的 ' + evidence)
  const result = readArtifact(root, task, 'result.json')
  const { scoring, manuscript_version, confidence, recommendation } = result.data || {}
  check(result.role === task.role && result.task_id === task.id && result.idea_id === task.idea_id &&
    manuscript_version === task.compared_version && manuscript_version === comparison.manuscript_version,
    '评分与任务、候选或已比较的稿件版本不符')
  check(scoring?.comparison === 'comparison.json' && scoring.mode === comparison.rubric.mode &&
    filled(scoring.overall) && Object.hasOwn(comparison.rubric.scale, scoring.overall), '总分必须使用本次比较确认的评分量表')
  check(filled(scoring.rationale) && filled(confidence) && ['low', 'medium', 'high'].includes(scoring.confidence_level), '请提供总分理由与评分置信度依据')
  for (const key of dimensions) {
    const item = scoring.dimensions?.[key]
    check(Number.isInteger(item?.score) && item.score >= 1 && item.score <= 5 && filled(item.basis),
      '请填写 ' + key + ' 的 1–5 分及对照依据')
  }
  if (task.role === 'peer_reviewer') {
    check(['accept', 'revise', 'reject'].includes(recommendation), '请给出同行评审建议')
    check(recommendation !== 'accept' || !result.data.issues?.some(i => i.category === 'readability' && i.severity === 'major'),
      '重大可读性问题未解决，不能建议接受')
  } else {
    check(['release', 'supplement', 'stop'].includes(recommendation) && filled(scoring.response_assessment),
      '元评审需说明回应和修改对最终评分的影响并给出建议')
    check(recommendation !== 'release' || result.data.blocking_ids?.length === 0, '仍有阻断问题，不能建议交付')
  }
}
