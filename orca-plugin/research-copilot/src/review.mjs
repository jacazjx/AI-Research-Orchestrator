// Agents select and read the papers. The study CLI validates the recorded
// comparison (venue_full, venue_delta, or general), prepares blind ranking
// packets with stripped identity cues, and summarizes blinded multi-pass ranks.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

export const isReviewer = role => role === 'peer_reviewer' || role === 'meta_reviewer'
export const isBlindRanker = role => role === 'blind_ranker'
// Editors select an angle and test an opening before they see a complete draft.
export const readsManuscript = task => isReviewer(task.role) || (task.role === 'paper_editor' && !!task.story)
const dimensions = ['novelty', 'soundness', 'experiments', 'significance', 'readability', 'reproducibility']
export const DOSSIER_FIELDS = ['problem', 'contribution', 'method', 'experiments', 'limitations']
export const SIGNIFICANCE_LEVELS = ['landmark', 'fundamental', 'important', 'valuable', 'useful']
export const EVIDENCE_LEVELS = ['exceptional', 'compelling', 'convincing', 'solid', 'incomplete', 'inadequate']
const CONFERENCE_TIERS = { rejected: -1, regular: 0, spotlight: 1, oral: 2, award: 3 }
const JOURNAL_TIERS = { regular: 0, editors_choice: 1, highly_cited: 1, award: 2 }
const BLIND_PASSES = 3
const SELF_CUES = [
  '候选稿', '本稿', '本投稿', '待评稿',
  'this submission', 'our submission', 'candidate paper', 'candidate draft', 'candidate manuscript'
]

function check(ok, message) {
  if (!ok) throw new Error(message)
}

const filled = value => typeof value === 'string' && value.trim().length > 0
const normalize = value => value.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ')
const isJournal = target => target?.type === 'journal'

export function reviewTarget(target) {
  const { venue, edition, direction, type } = target || {}
  check([venue, edition, direction].every(filled), '请确认 review_target 的 venue、edition、direction')
  if (type !== undefined) check(['conference', 'journal'].includes(type), 'review_target.type 须为 conference 或 journal')
  return {
    venue: venue.trim(),
    edition: edition.trim(),
    direction: direction.trim(),
    ...(type !== undefined && { type })
  }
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

function cleanDossier(dossier, label) {
  check(dossier && typeof dossier === 'object' && !Array.isArray(dossier), '缺少摘要卡 ' + label)
  const out = {}
  for (const field of DOSSIER_FIELDS) {
    check(filled(dossier[field]), label + ' 摘要卡须填写 ' + field)
    out[field] = dossier[field].trim()
  }
  return out
}

function dossierLength(dossier) {
  return DOSSIER_FIELDS.reduce((sum, field) => sum + dossier[field].replace(/\s+/g, '').length, 0)
}

function checkCardLeakage(dossier, label, { titles = [], venue = '', urls = [], dois = [] } = {}) {
  const text = normalize(DOSSIER_FIELDS.map(field => dossier[field]).join(' '))
  for (const cue of SELF_CUES) {
    check(!text.includes(cue), label + ' 摘要卡泄露了候选身份线索：' + cue)
  }
  if (filled(venue)) {
    const v = normalize(venue)
    const escaped = v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const hit = /^[a-z0-9 ]+$/i.test(v) ? new RegExp('\\b' + escaped + '\\b').test(text) : text.includes(v)
    check(!hit, label + ' 摘要卡不得出现目标场所名称：' + venue)
  }
  for (const title of titles) {
    const norm = normalize(title)
    if (norm.length >= 8) check(!text.includes(norm), label + ' 摘要卡不得出现论文题名')
  }
  check(!/(?:https?:\/\/|www\.|doi\.org\/)/i.test(text), label + ' 摘要卡不得出现论文链接')
  check(!/\b10\.\d{4,9}\/\S+/i.test(text), label + ' 摘要卡不得出现论文 DOI')
  for (const rawUrl of urls) {
    const u = normalize(String(rawUrl || '')).replace(/^https?:\/\//, '').replace(/\/+$/, '')
    if (u.length >= 10) check(!text.includes(u), label + ' 摘要卡不得出现论文链接')
  }
  for (const rawDoi of dois) {
    const d = normalize(String(rawDoi || '')).replace(/^(https?:\/\/(dx\.)?doi\.org\/|doi:\s*)/, '')
    if (d.length >= 6) check(!text.includes(d), label + ' 摘要卡不得出现论文 DOI')
  }
}

// Check against the entire pool, including added references, not just each card's own metadata.
function checkPoolCards(papers, candidate, target, task) {
  const cues = {
    titles: [...papers.map(p => p.title), task.manuscript_title].filter(filled),
    venue: target?.venue, urls: papers.map(p => p.url), dois: papers.map(p => p.doi)
  }
  for (const paper of papers) {
    if (paper.dossier) checkCardLeakage(cleanDossier(paper.dossier, paper.title), paper.title, cues)
  }
  if (candidate) checkCardLeakage(candidate, 'candidate_dossier', cues)
}

function validateRubric(rubric, { requireSource = true } = {}) {
  check(['official', 'simulation'].includes(rubric?.mode) && filled(rubric.criteria),
    '请说明评审规则和评分依据')
  if (requireSource) {
    check(filled(rubric.locator), '请说明目标场所的评审规则、定位和评分依据')
    source(rubric.source_url)
  }
  if (rubric.mode === 'simulation') check(filled(rubric.reason), '需说明公开量表缺失的原因和模拟评分依据')
  if (rubric.official_accept_rate !== undefined && rubric.official_accept_rate !== null) {
    check(typeof rubric.official_accept_rate === 'number' && rubric.official_accept_rate >= 0 && rubric.official_accept_rate <= 1,
      'rubric.official_accept_rate 须为 0–1 之间的小数或 null')
  }
  const scale = rubric.scale
  check(scale && !Array.isArray(scale) && typeof scale === 'object' && Object.keys(scale).length >= 2 &&
    Object.entries(scale).every(([key, label]) => filled(key) && filled(label)), '请提供总分量表和各档含义')
  if (rubric.mode === 'simulation') {
    check(Object.keys(scale).join(',') === '1,2,3,4,5', '内部模拟总分使用 1–5 档')
  }
  return rubric
}

function validateDeskReview(desk) {
  check(desk && typeof desk === 'object' && !Array.isArray(desk), '期刊模式须填写 desk_review（编辑初审风险评估）')
  check(['high', 'medium', 'low'].includes(desk.scope_fit), 'desk_review.scope_fit 须为 high / medium / low')
  check(typeof desk.article_type_fit === 'boolean', 'desk_review.article_type_fit 须为布尔值')
  check(['low', 'medium', 'high'].includes(desk.risk), 'desk_review.risk 须为 low / medium / high')
  check(filled(desk.rationale), 'desk_review.rationale 须引用 Aims & Scope 或近期选题依据')
  if (desk.scope_fit === 'low' || desk.article_type_fit === false) {
    check(desk.risk === 'high', '选题不符或文章类型/篇幅不合规时 desk_review.risk 必须为 high')
  }
  return desk
}

function validateOpenReviewBenchmark(bench) {
  check(bench && typeof bench === 'object' && !Array.isArray(bench),
    '期刊模式须填写 open_review_benchmark（公开审稿记录标尺）')
  check(['available', 'unavailable'].includes(bench.status),
    'open_review_benchmark.status 须为 available 或 unavailable')
  if (bench.status === 'unavailable') {
    check(Array.isArray(bench.checked_sources) && bench.checked_sources.length > 0 && bench.checked_sources.every(filled),
      '公开审稿记录不可得时，须在 checked_sources 列出已核查的公开审稿库')
    check(filled(bench.reason), '公开审稿记录不可得时，须在 reason 说明原因')
    return bench
  }
  check(['same_journal', 'same_field'].includes(bench.source_type),
    'open_review_benchmark.source_type 须为 same_journal 或 same_field')
  check(Array.isArray(bench.cases) && bench.cases.length > 0,
    'open_review_benchmark.status 为 available 时至少须提供 1 例公开审稿记录')
  for (const item of bench.cases) {
    check([item?.title, item?.first_round_issues, item?.resolution_summary, item?.locator].every(filled),
      '每条公开审稿记录须填写 title、first_round_issues、resolution_summary 与 locator')
    check(['accepted_after_revision', 'rejected', 'not_passed'].includes(item.outcome),
      '公开审稿记录 outcome 须为 accepted_after_revision / rejected / not_passed')
    source(item.url)
  }
  return bench
}

function tierRankOf(paper, journal) {
  const table = journal ? JOURNAL_TIERS : CONFERENCE_TIERS
  if (paper.outcome === 'rejected') return -1
  if (!filled(paper.tier)) return null
  return Object.hasOwn(table, paper.tier) ? table[paper.tier] : null
}

function validateVenuePapers(papers, target, { minCount = 10, minYears = 2, priorSeen = null } = {}) {
  const journal = isJournal(target)
  const tierTable = journal ? JOURNAL_TIERS : CONFERENCE_TIERS
  check(Array.isArray(papers) && papers.length > 0,
    '评分前至少需要目标场所的 ' + minCount + ' 篇正式论文，同方向不足时可用该场所其他方向的论文补足')
  const editionYear = Number(target.edition.match(/\b(?:19|20)\d{2}\b/)?.[0])
  const now = new Date()
  const currentMonth = now.getFullYear() * 12 + now.getMonth() + 1
  const edition = target.edition.match(/\b((?:19|20)\d{2})-(\d+)\b/)
  if (journal && edition) check(/^(0[1-9]|1[0-2])$/.test(edition[2]), '期刊目标月份须为 YYYY-MM')
  const refMonth = Math.min(currentMonth, edition ? Number(edition[1]) * 12 + Number(edition[2])
    : (editionYear || now.getFullYear()) * 12 + now.getMonth() + 1)
  const titles = priorSeen ? new Set(priorSeen.titles) : new Set()
  const urls = priorSeen ? new Set(priorSeen.urls) : new Set()
  const dois = priorSeen ? new Set(priorSeen.dois) : new Set()
  const acceptedYears = new Set()
  let acceptedCount = 0

  for (const paper of papers) {
    const outcome = paper.outcome ?? 'accepted'
    check(['accepted', 'rejected'].includes(outcome), '对照论文 outcome 须为 accepted 或 rejected')
    check(paper.venue === target.venue, '对照论文必须来自目标场所')
    if (outcome === 'accepted') {
      check(paper.published === true, '对照论文必须由目标场所正式发表')
    } else {
      check(!journal, '期刊参照池只收录已发表论文，被拒案例请写入 open_review_benchmark')
      check(Number.isFinite(paper.review_score) || filled(paper.review_score),
        '被拒对照论文须附带公开审稿分数 review_score')
    }
    if (paper.tier !== undefined && paper.tier !== null) {
      check(Object.hasOwn(tierTable, paper.tier),
        (journal ? '期刊' : '会议') + '对照论文 tier 不合法：' + paper.tier)
      if (outcome === 'rejected') check(paper.tier === 'rejected', '被拒论文 tier 应为 rejected 或省略')
      else check(paper.tier !== 'rejected', '已录用论文 tier 不能为 rejected')
    }
    check(filled(paper.direction), '请填写每篇对照论文的实际研究方向')
    check(Number.isInteger(paper.year) && paper.year > 0 && paper.year <= new Date().getFullYear() &&
      (!editionYear || paper.year <= editionYear), '请填写实际发表年份')
    if (journal) {
      check(normalize(paper.direction) === normalize(target.direction), '期刊参照论文须与投稿方向一致')
      // The target month counts as one of the 24 calendar months.
      const first = refMonth - 23
      if (paper.published_date != null) {
        const date = String(paper.published_date)
        const m = date.match(/^((?:19|20)\d{2})-(0[1-9]|1[0-2])(?:-(\d{2}))?$/)
        check(m && (!m[3] || (Number(m[3]) >= 1 && Number(m[3]) <= new Date(Number(m[1]), Number(m[2]), 0).getDate())),
          '期刊论文 published_date 须为有效的 YYYY-MM 或 YYYY-MM-DD')
        check(Number(m[1]) === paper.year, '期刊论文 published_date 与 year 不一致')
        const month = paper.year * 12 + Number(m[2])
        check(month >= first && month <= refMonth, '期刊参照论文须落在近 24 个月窗口内')
      } else {
        const jan = paper.year * 12 + 1
        check(jan + 11 >= first && jan <= refMonth, '期刊参照论文须落在近 24 个月窗口内')
        check(jan >= first && jan + 11 <= refMonth, '仅凭年份无法确认近 24 个月窗口，请填写 published_date')
      }
    }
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
    cleanDossier(paper.dossier, paper.title)
    if (outcome === 'accepted') {
      acceptedCount++
      acceptedYears.add(paper.year)
    }
  }
  check(acceptedCount >= minCount,
    '评分前至少需要目标场所的 ' + minCount + ' 篇已录用正式论文（被拒样本单独计算），同方向不足时可用该场所其他方向的论文补足')
  if (!journal && minYears > 0) check(acceptedYears.size >= minYears, '历年对照至少覆盖两个发表年份')
  return { titles, urls, dois }
}

function validateVenueFull(record, target) {
  check(target, '使用 venue_full 评分前请先确认投稿目标 review_target')
  const actual = reviewTarget(record.target)
  const sameType = (actual.type || 'conference') === (target.type || 'conference')
  check(sameType && ['venue', 'edition', 'direction'].every(key => actual[key] === target[key]),
    '比较对象与当前计划中的投稿目标不一致')
  check(filled(record.manuscript_version) && filled(record.synthesis), '缺少稿件版本或历年质量比较结论')
  const journal = isJournal(target)
  const rubric = validateRubric(record.rubric, { requireSource: true })
  const seen = validateVenuePapers(record.papers, target)
  const candidateDossier = cleanDossier(record.candidate_dossier, 'candidate_dossier')
  const deskReview = journal ? validateDeskReview(record.desk_review) : (record.desk_review ? validateDeskReview(record.desk_review) : null)
  const openReviewBench = journal
    ? validateOpenReviewBenchmark(record.open_review_benchmark)
    : (record.open_review_benchmark ? validateOpenReviewBenchmark(record.open_review_benchmark) : null)
  return {
    ...record,
    mode: 'venue_full', seen,
    effectiveRubric: rubric,
    effectivePapers: record.papers,
    effectiveCandidateDossier: candidateDossier,
    effectiveDeskReview: deskReview,
    effectiveOpenReviewBenchmark: openReviewBench
  }
}

// A venue sample is built once per study and target, then reused by every later review.
function existingPool(root, task, target) {
  const dir = path.join(root, 'artifacts')
  for (const id of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    const file = path.join(dir, id, 'comparison.json')
    if (id === task.id || !fs.existsSync(file)) continue
    const record = JSON.parse(fs.readFileSync(file, 'utf8'))
    const sameType = (record.target?.type || 'conference') === (target.type || 'conference')
    const same = record.target && sameType && ['venue', 'edition', 'direction'].every(key => record.target[key] === target[key])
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
    const candidateDossier = record.candidate_dossier === undefined ? null : cleanDossier(record.candidate_dossier, 'candidate_dossier')
    checkPoolCards(record.reference_works || [], candidateDossier, target, task)
    return {
      ...record,
      mode: 'general',
      effectiveRubric: rubric,
      effectivePapers: record.reference_works || [],
      effectiveCandidateDossier: candidateDossier,
      effectiveDeskReview: null,
      effectiveOpenReviewBenchmark: null
    }
  }

  check(target, '评分前请先与研究者确认投稿目标 review_target，或未定投稿目标时使用 general 模式')
  if (mode === 'venue_full') {
    const pool = existingPool(root, task, target)
    check(!pool, '本研究已有该投稿目标的对照样本 ' + pool + '，请用 venue_delta 引用它')
    const full = validateVenueFull(record, target)
    checkPoolCards(full.effectivePapers, full.effectiveCandidateDossier, target, task)
    return full
  }

  // venue_delta: incremental re-review or meta-review auditing a verified venue_full pool.
  const actual = reviewTarget(record.target)
  const sameType = (actual.type || 'conference') === (target.type || 'conference')
  check(sameType && ['venue', 'edition', 'direction'].every(key => actual[key] === target[key]),
    '比较对象与当前计划中的投稿目标不一致')
  check(filled(record.manuscript_version) && filled(record.delta_summary),
    'venue_delta 须填写 manuscript_version 与 delta_summary')
  check(record.audited_base === true, 'venue_delta 须确认已复核基线样本（audited_base: true）')
  check(/^artifacts\/[^/\\]+\/comparison\.json$/.test(record.base_comparison) &&
    record.base_comparison === existingPool(root, task, target), 'base_comparison 须引用同一投稿目标已登记的 venue_full 样本池')
  const basePath = resolveInside(root, record.base_comparison)
  const base = readJson(basePath, record.base_comparison)
  check((base.mode || 'venue_full') === 'venue_full', 'base_comparison 必须指向有效的 venue_full 比较文件')
  let validatedBase = validateVenueFull(base, target)
  // Arbitration must see the revised dossier, new references and desk assessment
  // that actually went to the ranker, even when its own delta omits them.
  if (task.role === 'meta_reviewer' && task.peer_evidence) {
    const peerId = path.basename(path.dirname(task.peer_evidence))
    const peer = readArtifact(root, {id:peerId}, 'comparison.json')
    if (peer.mode === 'venue_delta' && peer.base_comparison === record.base_comparison &&
        peer.manuscript_version === record.manuscript_version) {
      validatedBase = checkComparison(root, {id:peerId,role:'peer_reviewer',manuscript_title:task.manuscript_title}, target)
    }
  }
  const added = record.added_papers || []
  check(Array.isArray(added), 'added_papers 须为数组')
  const seen = added.length
    ? validateVenuePapers(added, target, { minCount: 0, minYears: 0, priorSeen: validatedBase.seen })
    : validatedBase.seen
  const effectivePapers = [...validatedBase.effectivePapers, ...added]
  let candidateDossier = validatedBase.effectiveCandidateDossier
  if (record.candidate_dossier !== undefined) {
    candidateDossier = cleanDossier(record.candidate_dossier, 'candidate_dossier')
  } else if (record.manuscript_version !== validatedBase.manuscript_version) {
    check(false, '稿件版本已更新，venue_delta 须提供新版 candidate_dossier')
  }
  checkPoolCards(effectivePapers, candidateDossier, target, task)
  const effectiveRubric = record.rubric
    ? validateRubric(record.rubric, { requireSource: true })
    : validatedBase.effectiveRubric
  const effectiveDeskReview = record.desk_review
    ? validateDeskReview(record.desk_review)
    : validatedBase.effectiveDeskReview
  const effectiveOpenReviewBenchmark = record.open_review_benchmark
    ? validateOpenReviewBenchmark(record.open_review_benchmark)
    : validatedBase.effectiveOpenReviewBenchmark
  return {
    ...record,
    mode: 'venue_delta', seen,
    effectiveRubric,
    effectivePapers,
    effectiveCandidateDossier: candidateDossier,
    effectiveDeskReview,
    effectiveOpenReviewBenchmark
  }
}

function shuffle(list) {
  const arr = list.slice()
  for (let i = arr.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1)
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
  }
  return arr
}

function median(values) {
  const sorted = values.slice().sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

// Builds a sanitized, randomly shuffled blind ranking packet for blind_ranker,
// and stores the key plus carried workflow context in memory/blind/<id>.json.
export function buildBlindPacket(root, peerTask, blindTaskId, target, carry = {}) {
  const comparison = checkComparison(root, peerTask, target)
  const journal = isJournal(target)
  const outDir = path.join(root, 'artifacts', blindTaskId)
  const keyDir = path.join(root, 'memory', 'blind')
  fs.mkdirSync(outDir, { recursive: true })
  fs.mkdirSync(keyDir, { recursive: true })
  const packetRel = 'artifacts/' + blindTaskId + '/blind-packet.json'
  const keyFile = path.join(keyDir, blindTaskId + '.json')

  const refs = comparison.effectivePapers.filter(p => p.dossier)
  const cand = comparison.effectiveCandidateDossier
  if (comparison.mode === 'general' && (!cand || refs.length < 2)) {
    const reason = 'general 模式缺少候选稿或至少 2 篇带摘要卡的参考工作，跳过盲排'
    fs.writeFileSync(path.join(root, packetRel), JSON.stringify({ skipped: true, blind_id: blindTaskId, reason }, null, 2))
    fs.writeFileSync(keyFile, JSON.stringify({ blind_task_id: blindTaskId, skipped: true, reason, carry }, null, 2))
    return { packetRel, skipped: true }
  }
  check(cand && refs.length >= 2, '盲排至少需要候选稿和 2 篇带摘要卡的参照论文')

  const medLen = median(refs.map(p => dossierLength(p.dossier)))
  const candLen = dossierLength(cand)
  check(medLen > 0 && candLen <= medLen * 2.5 && candLen >= medLen * 0.4,
    '候选稿摘要卡篇幅（' + candLen + ' 字）与参照卡片中位数（' + Math.round(medLen) + ' 字）差距过大，容易泄露身份，请调整到相近长度')

  const pool = shuffle([
    { kind: 'candidate', dossier: cand },
    ...refs.map(paper => ({
      kind: 'reference',
      dossier: cleanDossier(paper.dossier, paper.title),
      title: paper.title,
      direction: paper.direction || null,
      year: paper.year || null,
      outcome: paper.outcome ?? 'accepted',
      tier: paper.tier || (paper.outcome === 'rejected' ? 'rejected' : null),
      tier_rank: tierRankOf(paper, journal),
      review_score: paper.review_score ?? null
    }))
  ])

  const pad = String(pool.length).length < 2 ? 2 : String(pool.length).length
  const cards = []
  const items = {}
  let candidateId = null
  for (const [idx, entry] of pool.entries()) {
    const id = 'P' + String(idx + 1).padStart(pad, '0')
    cards.push({ id, ...entry.dossier })
    if (entry.kind === 'candidate') {
      candidateId = id
      items[id] = { kind: 'candidate' }
    } else {
      const { dossier: _d, ...meta } = entry
      items[id] = meta
    }
  }
  const ids = cards.map(c => c.id)
  const passes = []
  while (passes.length < BLIND_PASSES) {
    const order = shuffle(ids)
    if (!passes.some(prior => prior.every((id, i) => order[i] === id))) passes.push(order)
  }
  // Store cards in display order of pass 1 so even array position cannot leak identity.
  const orderedCards = passes[0].map(id => cards.find(c => c.id === id))
  const packet = {
    skipped: false,
    blind_id: blindTaskId,
    card_count: cards.length,
    passes,
    cards: orderedCards
  }
  fs.writeFileSync(path.join(root, packetRel), JSON.stringify(packet, null, 2))
  fs.writeFileSync(keyFile, JSON.stringify({
    blind_task_id: blindTaskId,
    skipped: false,
    target_type: journal ? 'journal' : 'conference',
    candidate_id: candidateId,
    card_ids: ids,
    passes_count: BLIND_PASSES,
    items,
    carry
  }, null, 2))
  return { packetRel, skipped: false }
}

function mean(values) {
  return values.reduce((sum, v) => sum + v, 0) / values.length
}

function stdDev(values) {
  const m = mean(values)
  return Math.sqrt(values.reduce((sum, v) => sum + (v - m) ** 2, 0) / values.length)
}

function isPermutation(arr, expected) {
  if (!Array.isArray(arr) || arr.length !== expected.length) return false
  const seen = new Set(arr)
  return seen.size === expected.length && expected.every(id => seen.has(id))
}

function concordanceFor(scoredRefs) {
  let pairs = 0
  let wins = 0
  for (let i = 0; i < scoredRefs.length; i++) {
    for (let j = i + 1; j < scoredRefs.length; j++) {
      const a = scoredRefs[i], b = scoredRefs[j]
      if (a.tier_rank === null || b.tier_rank === null || a.tier_rank === b.tier_rank) continue
      pairs++
      const hi = a.tier_rank > b.tier_rank ? a : b
      const lo = a.tier_rank > b.tier_rank ? b : a
      if (hi.score > lo.score) wins += 1
      else if (hi.score === lo.score) wins += 0.5
    }
  }
  if (pairs < 4) return { pairs, score: null, status: 'insufficient_tiers' }
  const score = wins / pairs
  const status = score < 0.35 ? 'failed' : score < 0.55 ? 'warning' : 'passed'
  return { pairs, score: Number(score.toFixed(3)), status }
}

// Validates blind_ranker's ranking.json, maps P01..PN back through the private
// key, computes percentiles and tier concordance, and returns { summary, carry }.
export function finalizeBlindRanking(root, blindTask) {
  const keyFile = path.join(root, 'memory', 'blind', blindTask.id + '.json')
  check(fs.existsSync(keyFile), '找不到盲排映射表 ' + blindTask.id)
  const key = JSON.parse(fs.readFileSync(keyFile, 'utf8'))
  const ranking = readArtifact(root, blindTask, 'ranking.json')
  const summaryRel = 'artifacts/' + blindTask.id + '/ranking-summary.json'

  if (key.skipped) {
    check(ranking.skipped === true && filled(ranking.reason), '跳过盲排须填写 skipped: true 与 reason')
    const summary = { skipped: true, reason: ranking.reason, summary_file: summaryRel }
    fs.writeFileSync(path.join(root, summaryRel), JSON.stringify(summary, null, 2))
    return { summary, carry: key.carry || {} }
  }

  check(ranking.skipped !== true, '本次盲排包有效，不能跳过')
  check(Array.isArray(ranking.passes) && ranking.passes.length === key.passes_count,
    'ranking.json 须完成全部 ' + key.passes_count + ' 趟独立排序')
  const expected = key.card_ids
  for (const [idx, pass] of ranking.passes.entries()) {
    check(pass?.pass === undefined || pass.pass === idx + 1, '盲排趟次须按展示顺序从 1 连续编号')
    check(isPermutation(pass?.value, expected), '第 ' + (idx + 1) + ' 趟 value 排名须包含全部卡片且无重复')
    check(isPermutation(pass?.credibility, expected), '第 ' + (idx + 1) + ' 趟 credibility 排名须包含全部卡片且无重复')
    check(filled(pass?.rationale), '第 ' + (idx + 1) + ' 趟须填写简短排序依据 rationale')
  }
  const leaks = Array.isArray(ranking.suspected_leaks) ? ranking.suspected_leaks.filter(filled) : []

  const perCard = Object.fromEntries(expected.map(id => [id, { value: [], credibility: [], valueVsAcc: [], credVsAcc: [] }]))
  const acceptedSet = new Set(expected.filter(id => key.items[id].kind === 'reference' && key.items[id].outcome === 'accepted'))
  const rejectedIds = expected.filter(id => key.items[id].kind === 'reference' && key.items[id].outcome === 'rejected')
  const topIds = expected.filter(id => key.items[id].kind === 'reference' && (key.items[id].tier_rank ?? 0) >= 1 &&
    (key.target_type === 'journal' ? key.items[id].tier_rank >= 1 : key.items[id].tier_rank >= 2))

  for (const pass of ranking.passes) {
    for (const [dim, accKey] of [['value', 'valueVsAcc'], ['credibility', 'credVsAcc']]) {
      pass[dim].forEach((id, idx) => perCard[id][dim].push(idx + 1))
      const sub = pass[dim].filter(id => id === key.candidate_id || acceptedSet.has(id))
      sub.forEach((id, idx) => perCard[id][accKey].push(idx + 1))
    }
  }

  const stats = expected.map(id => {
    const valueMean = mean(perCard[id].value)
    const credMean = mean(perCard[id].credibility)
    return {
      id,
      ...key.items[id],
      value_mean_rank: Number(valueMean.toFixed(2)),
      value_std: Number(stdDev(perCard[id].value).toFixed(2)),
      credibility_mean_rank: Number(credMean.toFixed(2)),
      credibility_std: Number(stdDev(perCard[id].credibility).toFixed(2)),
      combined_mean_rank: Number(((valueMean + credMean) / 2).toFixed(2)),
      combined_std: Number(stdDev(perCard[id].value.map((v,i) => (v + perCard[id].credibility[i]) / 2)).toFixed(2))
    }
  })

  const candStat = stats.find(row => row.id === key.candidate_id)
  const kAcc = acceptedSet.size
  const pct = ranks => kAcc ? 1 - (mean(ranks) - 1) / kAcc : null
  const valuePct = pct(perCard[key.candidate_id].valueVsAcc)
  const credPct = pct(perCard[key.candidate_id].credVsAcc)
  const combPct = kAcc ? (valuePct + credPct) / 2 : null
  const rounded = value => value == null ? null : Number(value.toFixed(3))

  const refStats = stats.filter(row => row.kind === 'reference')
  const concordance = {
    ...concordanceFor(refStats.map(r => ({ tier_rank: r.tier_rank, score: -r.combined_mean_rank }))),
    value: concordanceFor(refStats.map(r => ({ tier_rank: r.tier_rank, score: -r.value_mean_rank }))).score,
    credibility: concordanceFor(refStats.map(r => ({ tier_rank: r.tier_rank, score: -r.credibility_mean_rank }))).score
  }

  const rejMean = rejectedIds.length ? mean(stats.filter(r => rejectedIds.includes(r.id)).map(r => r.combined_mean_rank)) : null
  const topMean = topIds.length ? mean(stats.filter(r => topIds.includes(r.id)).map(r => r.combined_mean_rank)) : null
  let band = 'lower_accepted'
  if (topMean !== null && candStat.combined_mean_rank <= topMean) band = 'above_top_tier'
  else if (rejMean !== null && candStat.combined_mean_rank >= rejMean) band = 'below_rejected'
  else if (combPct !== null && combPct >= 0.5) band = 'upper_accepted'
  else if (combPct !== null && combPct < 0.25) band = rejMean !== null ? 'borderline' : 'below_accepted_pool'

  const ranked = stats.slice().sort((a, b) => a.combined_mean_rank - b.combined_mean_rank)
  const rejectedComparison = rejectedIds.length ? {
    count: rejectedIds.length,
    ahead_of: stats.filter(r => rejectedIds.includes(r.id) && candStat.combined_mean_rank < r.combined_mean_rank).length,
    behind: stats.filter(r => rejectedIds.includes(r.id) && candStat.combined_mean_rank > r.combined_mean_rank).length,
    rejected_mean_rank: Number(rejMean.toFixed(2))
  } : null

  const summary = {
    skipped: false,
    summary_file: summaryRel,
    target_type: key.target_type,
    pool_size: expected.length,
    accepted_refs: kAcc,
    rejected_refs: rejectedIds.length,
    band,
    candidate: {
      value_mean_rank: candStat.value_mean_rank,
      value_std: candStat.value_std,
      value_percentile_vs_accepted: rounded(valuePct),
      credibility_mean_rank: candStat.credibility_mean_rank,
      credibility_std: candStat.credibility_std,
      credibility_percentile_vs_accepted: rounded(credPct),
      combined_mean_rank: candStat.combined_mean_rank,
      combined_std: candStat.combined_std,
      combined_percentile_vs_accepted: rounded(combPct)
    },
    rejected_comparison: rejectedComparison,
    concordance,
    suspected_leaks: leaks,
    ranking_table: ranked.map(({ id: _id, ...row }) => row)
  }
  fs.writeFileSync(path.join(root, summaryRel), JSON.stringify(summary, null, 2))
  const compact = {
    skipped: false,
    summary_file: summaryRel,
    band,
    candidate: summary.candidate,
    rejected_comparison: rejectedComparison,
    concordance,
    suspected_leaks: leaks
  }
  return { summary: compact, carry: key.carry || {} }
}

function validateAssessment(assessment, required) {
  if (assessment === undefined) {
    check(!required, '期刊模式须填写 assessment（significance 与 evidence_strength）')
    return null
  }
  check(assessment && typeof assessment === 'object' && !Array.isArray(assessment), 'assessment 须为对象')
  check(SIGNIFICANCE_LEVELS.includes(assessment.significance),
    'assessment.significance 须为 ' + SIGNIFICANCE_LEVELS.join(' / '))
  check(EVIDENCE_LEVELS.includes(assessment.evidence_strength),
    'assessment.evidence_strength 须为 ' + EVIDENCE_LEVELS.join(' / '))
  check(filled(assessment.basis), 'assessment.basis 须写明对应盲排与证据位置')
  return assessment
}

function validateFirstRound(prediction, required) {
  if (prediction === undefined) {
    check(!required, '期刊模式须填写 first_round_prediction（第一轮预期结果）')
    return null
  }
  check(prediction && typeof prediction === 'object' && !Array.isArray(prediction), 'first_round_prediction 须为对象')
  check(['reject', 'major_revision', 'minor_revision'].includes(prediction.outcome),
    'first_round_prediction.outcome 须为 reject / major_revision / minor_revision')
  check(typeof prediction.revisable_in_one_round === 'boolean',
    'first_round_prediction.revisable_in_one_round 须为布尔值')
  check(filled(prediction.rationale), 'first_round_prediction.rationale 须写明依据')
  return prediction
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
  check(!major || data.readiness !== 'ready', '仍有重大问题时 readiness 不能为 ready')

  if (['accept','release'].includes(recommendation)) {
    check(data.readability?.verdict === 'clear', '可读性仍需修改或尚未独立判断，不能建议接受或交付')
  }

  // Journal-specific gates and shared eLife-style value/evidence vocabulary.
  const journal = isJournal(target)
  const assessment = validateAssessment(data.assessment, journal)
  if (assessment && ['incomplete', 'inadequate'].includes(assessment.evidence_strength)) {
    check(!['accept', 'release'].includes(recommendation) && data.readiness !== 'ready',
      '证据强度为 ' + assessment.evidence_strength + ' 时不能建议接受/交付或标为 ready')
  }
  const firstRound = validateFirstRound(data.first_round_prediction, journal)
  if (journal) {
    if (comparison.effectiveDeskReview?.risk === 'high') {
      check(!['accept', 'release'].includes(recommendation) && data.readiness !== 'ready',
        '编辑初审风险为 high 时不能建议接受/交付或标为 ready')
    }
    if (firstRound?.outcome === 'reject') {
      check(!['accept', 'release'].includes(recommendation) && data.readiness !== 'ready',
        '第一轮预期结果为 reject 时不能建议接受/交付或标为 ready')
    }
  }

  // Every major issue still open from an earlier review needs an explicit outcome in this one.
  const resolved = data.resolved_issues ?? []
  check(Array.isArray(resolved) && resolved.every(row => filled(row?.id) && filled(row?.evidence)),
    'resolved_issues 每项须写 id 与 evidence（正文修改位置或核查依据）')
  const settled = new Set(resolved.map(row => row.id))
  const issues = data.issues ?? []
  const kept = new Set(issues.filter(issue => issue.severity === 'major').map(issue => issue.id))
  const ids = new Set(issues.map(issue => issue.id))
  check(ids.size === issues.length && settled.size === resolved.length, '同一问题编号不能重复登记')
  const priorIds = new Set((task.open_majors || []).map(issue => issue.id))
  const blocking = Array.isArray(data.blocking_ids) ? new Set(data.blocking_ids) : new Set()
  for (const id of settled) {
    check(priorIds.has(id), 'resolved_issues 中的 ' + id + ' 不对应已登记的重大问题')
    check(!ids.has(id) && !blocking.has(id), '重大问题 ' + id + ' 不能同时标为已解决和未解决')
  }
  for (const prior of task.open_majors || []) {
    const still = task.role === 'peer_reviewer' ? kept.has(prior.id) : blocking.has(prior.id)
    check(still || settled.has(prior.id),
      '重大问题 ' + prior.id + ' 尚无处理结论：已解决写入 resolved_issues 并给出证据，未解决' +
      (task.role === 'peer_reviewer' ? '沿用原编号列入 issues' : '列入 blocking_ids'))
  }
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
    check(readinessFor.peer[recommendation].includes(data.readiness),
      'recommendation=' + recommendation + ' 时 readiness 只能是 ' + readinessFor.peer[recommendation].join(' / '))
  } else {
    check(['release', 'rereview', 'revise', 'supplement_analysis', 'supplement_experiment', 'stop', 'supplement'].includes(recommendation) &&
      filled(data.response_assessment) && Array.isArray(data.blocking_ids),
      '元评审需给出建议、response_assessment 和 blocking_ids')
    check(recommendation !== 'release' || data.blocking_ids.length === 0, '仍有阻断问题，不能建议交付')
    check(recommendation !== 'release' || task.blind_ranking?.concordance?.status !== 'failed',
      '盲排等级一致性检查未通过（严重倒挂），不能直接放行，请先退回 peer_reviewer 重审或调整参照池')
    check(readinessFor.meta[recommendation].includes(data.readiness),
      'recommendation=' + recommendation + ' 时 readiness 只能是 ' + readinessFor.meta[recommendation].join(' / '))
    check(!blocking.size || data.readiness !== 'ready', '仍有阻断问题时 readiness 不能为 ready')
    check(blocking.size === data.blocking_ids.length, 'blocking_ids 不能重复')
    const known = new Set([...priorIds, ...kept])
    for (const issue of data.issues ?? []) if (issue.severity === 'major') {
      check(blocking.has(issue.id), '元评审自己提出的重大问题 ' + issue.id + ' 须列入 blocking_ids')
    }
    for (const id of blocking) check(known.has(id) && (!ids.has(id) || kept.has(id)), 'blocking_ids 中的 ' + id + ' 不对应任何已登记的重大问题')
  }
}

// Which readiness values each recommendation may carry. Anything else is a self-contradiction.
const readinessFor = {
  peer: { accept: ['ready'], revise: ['revise', 'more_evidence'], reject: ['more_evidence', 'rethink'] },
  meta: {
    release: ['ready'], revise: ['revise'], rereview: ['ready', 'revise', 'more_evidence', 'rethink'],
    supplement_analysis: ['more_evidence'], supplement_experiment: ['more_evidence'], supplement: ['more_evidence'],
    stop: ['rethink']
  }
}
