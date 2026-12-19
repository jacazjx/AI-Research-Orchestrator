// ScientistTwo research console panel.
import {
  atom,
  Badge,
  Button,
  Callout,
  Card,
  Code,
  EmptyState,
  Heading,
  IconButton,
  Input,
  KeyValue,
  List,
  ListItem,
  plugin,
  read,
  Row,
  Select,
  Separator,
  set,
  Spinner,
  Stack,
  Tab,
  Tabs,
  Text,
  type PanelContext
} from 'orca'
import type { ControlAction, ControlOutcome, ProblemInfo, RunDetail, RunSummary } from './protocol'

type Tone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger'

const PHASES = ['limitations', 'ideas', 'baseline', 'experimentation', 'ablation', 'drafting', 'integrity', 'completed']
const PHASE_LABELS: Record<string, string> = {
  limitations: '局限',
  ideas: '想法',
  baseline: '基线',
  experimentation: '实验',
  ablation: '消融',
  drafting: '写作评审',
  integrity: '完整性审计',
  completed: '完成'
}
const STATUS_LABELS: Record<string, string> = {
  initialized: '已创建',
  running: '运行中',
  paused: '已暂停',
  waiting_approval: '等待审批',
  cancelling: '正在取消',
  completed: '已完成',
  failed: '失败',
  cancelled: '已取消'
}
const ROLE_OPTIONS = [
  'limitation_extractor',
  'limitation_verifier',
  'idea_generator',
  'novelty_checker',
  'baseline_coding',
  'subset_coding',
  'subset_critic',
  'subset_engineering',
  'fullset_coding',
  'fullset_critic',
  'fullset_engineering',
  'idea_evolver',
  'selector',
  'ablation_planner',
  'ablation_coding',
  'ablation_critic',
  'result_comparison',
  'initial_drafter',
  'peer_reviewer',
  'rebuttal_planner',
  'rebuttal_coding',
  'paper_enhancer',
  'meta_reviewer',
  'validation_filter',
  'reference_verifier',
  'code_auditor',
  'score_verifier'
].map((role) => ({ value: role, label: role }))
const AGENT_OPTIONS = ['claude', 'codex', 'antigravity', 'cursor', 'copilot'].map((agent) => ({ value: agent, label: agent }))
const ADAPTER_OPTIONS = [
  { value: 'orca', label: 'orca（真实多代理）' },
  { value: 'demo', label: 'demo（离线脚本示例）' },
  { value: 'mock', label: 'mock（确定性测试）' }
]

const projectPath = atom<string | null>(null)
const runs = atom<RunSummary[]>([])
const problems = atom<ProblemInfo[]>([])
const selectedRunId = atom<string | null>('selectedRunId', null, { persist: 'plugin' })
const detail = atom<RunDetail | null>(null)
const loaded = atom(false)
const busy = atom<string | null>(null)
const errorMsg = atom<string | null>(null)
const notice = atom<string | null>(null)
const tab = atom('flow')
const roleInput = atom('subset_coding')
const agentInput = atom('claude')
const problemInput = atom('')
const adapterInput = atom('orca')
const runIdInput = atom('')
const noteInput = atom('')

function statusTone(status: string): Tone {
  if (status === 'completed') return 'success'
  if (status === 'failed') return 'danger'
  if (status === 'cancelled') return 'neutral'
  if (status === 'waiting_approval' || status === 'paused') return 'warning'
  if (status === 'running' || status === 'cancelling') return 'accent'
  return 'neutral'
}

function phaseTone(phase: string, index: number, currentIndex: number, status: string): Tone {
  if (status === 'completed' || index < currentIndex) return 'success'
  if (index === currentIndex) return status === 'failed' ? 'danger' : 'accent'
  return 'neutral'
}

function fmtNum(value: unknown, digits = 4): string | number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Number.isInteger(value) ? value : value.toFixed(digits)
  }
  return value === null || value === undefined ? null : String(value)
}

async function loadDetail(runId: string): Promise<void> {
  try {
    const d = await plugin.request('run.detail', { runId })
    set(detail, d)
  } catch (e) {
    set(detail, null)
    set(errorMsg, `读取运行详情失败：${String(e)}`)
  }
}

async function loadList(preferredRun?: string): Promise<void> {
  try {
    const res = await plugin.request('runs.list', {})
    set(projectPath, res.projectPath)
    set(runs, res.runs)
    set(problems, res.problems)
    const current = preferredRun ?? read(selectedRunId)
    let next: string | null = current && res.runs.some((r) => r.run_id === current) ? current : res.runs[0]?.run_id ?? null
    set(selectedRunId, next)
    if (next) {
      await loadDetail(next)
    } else {
      set(detail, null)
    }
    const firstProblem = res.problems[0]?.path ?? ''
    if (!read(problemInput) && firstProblem) set(problemInput, firstProblem)
  } catch (e) {
    set(errorMsg, `读取研究列表失败：${String(e)}`)
  } finally {
    set(loaded, true)
  }
}

async function selectRun(runId: string): Promise<void> {
  set(selectedRunId, runId)
  set(errorMsg, null)
  set(notice, null)
  await loadDetail(runId)
}

async function doControl(action: ControlAction, extra: { role?: string; agent?: string; note?: string } = {}): Promise<void> {
  const d = read(detail)
  if (!d) return
  set(busy, action)
  set(errorMsg, null)
  set(notice, null)
  try {
    const payload: { runId: string; action: ControlAction; role?: string; agent?: string; note?: string } = {
      runId: d.run.run_id,
      action
    }
    if (extra.role) payload.role = extra.role
    if (extra.agent) payload.agent = extra.agent
    if (extra.note) payload.note = extra.note
    const res: ControlOutcome = await plugin.request('run.control', payload)
    if (!res.ok) {
      setErrorMessage(res.message)
    } else {
      setNoticeMessage(res.message)
      if (res.detail) set(detail, res.detail)
      await loadList(d.run.run_id)
    }
  } catch (e) {
    set(errorMsg, String(e))
  } finally {
    set(busy, null)
  }
}

function setNoticeMessage(text: string): void {
  set(notice, text || null)
}
function setErrorMessage(text: string): void {
  set(errorMsg, text || null)
}

async function startEngine(): Promise<void> {
  const d = read(detail)
  if (!d) return
  set(busy, 'engine')
  set(errorMsg, null)
  set(notice, null)
  try {
    const res = await plugin.request('run.engine', { runId: d.run.run_id })
    if (res.started) set(notice, res.message)
    else set(errorMsg, res.message)
  } catch (e) {
    set(errorMsg, String(e))
  } finally {
    set(busy, null)
  }
}

async function createRun(): Promise<void> {
  const problemPath = read(problemInput)
  if (!problemPath) {
    setErrorMessage('请选择一个 problem.json')
    return
  }
  set(busy, 'create')
  set(errorMsg, null)
  set(notice, null)
  try {
    const payload: { problemPath: string; adapter: string; runId?: string } = {
      problemPath,
      adapter: read(adapterInput)
    }
    const typedRunId = read(runIdInput).trim()
    if (typedRunId) payload.runId = typedRunId
    const res = await plugin.request('run.create', payload)
    if (!res.ok) {
      setErrorMessage(res.message)
    } else {
      setNoticeMessage(res.message)
      const newId = res.detail?.run.run_id
      await loadList(newId)
      set(runIdInput, '')
    }
  } catch (e) {
    setErrorMessage(String(e))
  } finally {
    set(busy, null)
  }
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(plugin.on('runs.changed', () => void loadList()))
  void loadList()
}

export default function Panel() {
  const isLoaded = read(loaded)
  const project = read(projectPath)
  const runList = read(runs)
  const problemList = read(problems)
  const selected = read(selectedRunId)
  const d = read(detail)
  const activeTab = read(tab)
  const currentBusy = read(busy)
  const error = read(errorMsg)
  const note = read(notice)

  if (!isLoaded) {
    return (
      <Stack gap="md">
        <Heading level={2}>ScientistTwo 科研控制台</Heading>
        <Spinner label="正在加载研究记录" />
      </Stack>
    )
  }

  const phaseIndex = d ? PHASES.indexOf(d.run.phase) : -1
  const activeTasks = d ? d.tasks.filter((t) => t.status === 'running' || t.status === 'starting') : []
  const gate = d?.summary.pending_gate ?? null
  const terminal = d ? ['completed', 'failed', 'cancelled'].includes(d.run.status) : false
  const best = (d?.progress.best_idea ?? null) as Record<string, any> | null
  const baselineMetrics = ((d?.progress.baseline as Record<string, any> | null)?.full_metrics ?? null) as Record<string, any> | null
  const bestMetrics = (best?.full_metrics ?? null) as Record<string, any> | null
  const integrityReport = ((d?.progress.integrity as Record<string, any> | null)?.report ?? null) as Record<string, any> | null
  const drafting = (d?.progress.drafting ?? {}) as Record<string, any>
  const ablation = (d?.progress.ablation ?? {}) as Record<string, any>
  const finalInfo = (d?.progress.final ?? null) as Record<string, any> | null

  return (
    <Stack gap="md">
      <Row justify="between" align="center">
        <Heading level={2}>ScientistTwo 科研控制台</Heading>
        <IconButton icon="refresh" label="刷新" tooltip="刷新研究列表与运行详情" onPress={() => void loadList(selected ?? undefined)} />
      </Row>
      {project ? (
        <Text muted size="xs" truncate>
          项目：<Code>{project}</Code>
        </Text>
      ) : null}

      {error ? (
        <Callout tone="danger" title="操作失败" icon="warning">
          <Text size="xs">{error}</Text>
        </Callout>
      ) : null}
      {note ? (
        <Text muted size="xs">
          {note}
        </Text>
      ) : null}
      {currentBusy ? <Spinner label="正在执行操作" /> : null}

      {runList.length > 0 ? (
        <Select
          label="研究运行"
          value={selected ?? ''}
          options={runList.map((r) => ({ value: r.run_id, label: `${r.title || r.run_id} · ${STATUS_LABELS[r.status] || r.status}` }))}
          onChange={(value) => void selectRun(value)}
        />
      ) : null}

      {runList.length === 0 && !problemList.length ? (
        <EmptyState icon="activity" title="还没有研究运行" description="在项目 examples/*/problem.json 放置问题包后，可在下方创建运行，或使用 scientist-two init 命令。" />
      ) : null}

      {d ? (
        <Card title={d.run.title || d.run.run_id} description={d.run.research_question || undefined}>
          <Stack gap="sm">
            <Row gap="xs" wrap>
              <Badge tone={statusTone(d.run.status)}>{STATUS_LABELS[d.run.status] || d.run.status}</Badge>
              <Badge tone="accent">{PHASE_LABELS[d.run.phase] || d.run.phase}</Badge>
              {d.run.adapter ? <Badge tone="neutral">{d.run.adapter}</Badge> : null}
              {d.summary.active_tasks ? <Badge tone="warning">{`${d.summary.active_tasks} 个任务运行中`}</Badge> : null}
              {d.summary.review_score !== null && d.summary.review_score !== undefined ? (
                <Badge tone={d.summary.review_score >= 8 ? 'success' : 'warning'}>{`评审 ${d.summary.review_score}`}</Badge>
              ) : null}
            </Row>
            <Row gap="xs" wrap>
              {!terminal ? (
                <Button
                  size="sm"
                  variant="outline"
                  icon={d.run.status === 'paused' ? 'play' : 'pause'}
                  disabled={currentBusy !== null}
                  onPress={() => void doControl(d.run.status === 'paused' ? 'resume' : 'pause')}
                >
                  {d.run.status === 'paused' ? '继续' : '暂停'}
                </Button>
              ) : null}
              {!terminal ? (
                <Button size="sm" variant="solid" tone="accent" icon="terminal" disabled={currentBusy !== null} tooltip="在 Orca 终端里运行 scientist-two run" onPress={() => void startEngine()}>
                  在终端推进
                </Button>
              ) : null}
              {!terminal && d.run.status !== 'cancelled' ? (
                <Button size="sm" variant="ghost" tone="danger" icon="stop" disabled={currentBusy !== null} tooltip="停止派发新任务并取消正在运行的任务" onPress={() => void doControl('cancel')}>
                  取消运行
                </Button>
              ) : null}
            </Row>
            {d.run.error ? (
              <Callout tone="danger" title="运行错误" icon="error">
                <Text size="xs">{d.run.error}</Text>
              </Callout>
            ) : null}

            {gate ? (
              <Callout tone="warning" title={`等待人工确认：${gate.id}`} icon="flag">
                <Stack gap="xs">
                  <Text size="sm">{gate.message || '请确认后继续'}</Text>
                  <Input label="备注（可选）" labelHidden value={read(noteInput)} placeholder="审批/拒绝备注" onChange={(v) => set(noteInput, v)} />
                  <Row gap="xs">
                    <Button size="sm" tone="success" icon="check" disabled={currentBusy !== null} onPress={() => void doControl('approve', { note: read(noteInput) || undefined })}>
                      批准并继续
                    </Button>
                    <Button size="sm" variant="outline" tone="danger" icon="close" disabled={currentBusy !== null} onPress={() => void doControl('reject', { note: read(noteInput) || undefined })}>
                      拒绝并终止
                    </Button>
                  </Row>
                </Stack>
              </Callout>
            ) : null}

            <Separator />
            <Text weight="medium" size="sm">
              跨代理分工与改派
            </Text>
            <Row gap="xs" wrap align="end">
              <Select label="角色" value={read(roleInput)} options={ROLE_OPTIONS} onChange={(v) => set(roleInput, v)} />
              <Select label="改派给" value={read(agentInput)} options={AGENT_OPTIONS} onChange={(v) => set(agentInput, v)} />
              <Button
                size="sm"
                variant="outline"
                icon="agent"
                disabled={currentBusy !== null}
                onPress={() => void doControl('reassign', { role: read(roleInput), agent: read(agentInput) })}
              >
                改派下一任务
              </Button>
            </Row>
            <Text muted size="xs">
              改派只影响尚未派发的后续任务；已派发的 Orca 代理不会被中断。
            </Text>
          </Stack>
        </Card>
      ) : null}

      {d ? (
        <Tabs label="研究视图" value={activeTab} onChange={(v) => set(tab, v)}>
          <Tab value="flow" label="流程" icon="activity">
            <Stack gap="sm">
              <Row gap="xs" wrap>
                {PHASES.map((phase, idx) => (
                  <Badge key={phase} tone={phaseTone(phase, idx, phaseIndex, d.run.status)}>
                    {PHASE_LABELS[phase]}
                  </Badge>
                ))}
              </Row>
              <KeyValue
                items={[
                  { label: '局限', value: `${d.summary.limitations ?? 0} 条${d.progress.limitations_sufficient ? '（已核验）' : ''}` },
                  { label: '想法', value: `${d.summary.ideas ?? 0} 个 / 成功 ${d.summary.successful_ideas ?? 0}` },
                  { label: '实验轮次', value: d.summary.round ?? 0 },
                  { label: '当前最优', value: d.summary.best_idea ?? '尚未选出', code: Boolean(d.summary.best_idea) },
                  { label: '元评审', value: d.summary.meta_decision ?? '未进行' },
                  {
                    label: '完整性审计',
                    value: d.summary.integrity_passed === null || d.summary.integrity_passed === undefined ? '未进行' : d.summary.integrity_passed ? '4/4 通过' : '未通过',
                    tone: d.summary.integrity_passed === null || d.summary.integrity_passed === undefined ? 'neutral' : d.summary.integrity_passed ? 'success' : 'danger'
                  }
                ]}
              />
              {activeTasks.length > 0 ? (
                <List label="正在执行的任务">
                  {activeTasks.map((t) => (
                    <ListItem key={t.id} icon="agent" title={`${t.title}（${t.role} → ${t.agent}）`} description={t.summary || (t.isolated ? '隔离 Orca worktree' : '当前工作区')} />
                  ))}
                </List>
              ) : null}
              <List label="最近事件">
                {[...d.events].slice(-10).reverse().map((e, idx) => (
                  <ListItem key={`${e.ts || ''}-${idx}`} title={e.message || e.event || ''} description={`${(e.ts || '').replace('T', ' ').replace('Z', '')} · ${e.event || ''}`} />
                ))}
              </List>
            </Stack>
          </Tab>

          <Tab value="tasks" label="任务" icon="layers">
            <List label={`任务记录（最近 ${Math.min(30, d.tasks.length)} 条）`}>
              {[...d.tasks].slice(-30).reverse().map((t) => (
                <ListItem
                  key={t.id}
                  icon={t.status === 'completed' ? 'check' : t.status === 'failed' ? 'error' : t.status === 'running' ? 'play' : 'layers'}
                  title={`${t.title}`}
                  description={`${t.role} → ${t.agent}${t.model ? ' / ' + t.model : ''} · ${t.status}${t.isolated ? ' · 隔离 worktree' : ''}${t.error ? ' · ' + t.error : ''}`}
                />
              ))}
            </List>
          </Tab>

          <Tab value="evidence" label="证据" icon="file-text">
            <Stack gap="sm">
              {best ? (
                <Card title={String(best.title || '最优想法')} description={String(best.hypothesis || '')}>
                  <Stack gap="xs">
                    <KeyValue
                      items={[
                        { label: 'ID', value: String(best.id || ''), code: true },
                        { label: '来源', value: String(best.source || '') },
                        { label: '新颖性', value: best.novelty_score ?? null },
                        { label: '组件', value: Array.isArray(best.components) ? best.components.join(' / ') : '' }
                      ]}
                    />
                    <Text muted size="xs">
                      {String(best.method_sketch || '')}
                    </Text>
                  </Stack>
                </Card>
              ) : (
                <EmptyState icon="lightbulb" title="尚未选出最优想法" description="完成基线复现与想法实验后，这里会显示被验证的假设与指标。" />
              )}
              {bestMetrics ? (
                <KeyValue
                  label="全集指标对比（基线 vs 候选）"
                  items={[
                    {
                      label: '覆盖率（目标 0.95）',
                      value: `${fmtNum(bestMetrics.overall?.coverage)} vs ${fmtNum(baselineMetrics?.overall?.coverage)}`
                    },
                    { label: '平均宽度', value: `${fmtNum(bestMetrics.overall?.avg_width)} vs ${fmtNum(baselineMetrics?.overall?.avg_width)}` },
                    {
                      label: '最长连续未覆盖',
                      value: `${fmtNum(bestMetrics.overall?.longest_error_run)} vs ${fmtNum(baselineMetrics?.overall?.longest_error_run)}`
                    }
                  ]}
                />
              ) : null}
              {ablation && Array.isArray(ablation.plans) && ablation.plans.length > 0 ? (
                <List label="消融实验">
                  {(ablation.plans as Array<Record<string, any>>).map((plan) => {
                    const row = (ablation.results || {})[String(plan.id)] || {}
                    const m = row.metrics?.overall || {}
                    return (
                      <ListItem
                        key={String(plan.id)}
                        icon="layers"
                        title={String(plan.name || plan.id)}
                        description={`coverage ${fmtNum(m.coverage)} · width ${fmtNum(m.avg_width)} · longest run ${fmtNum(m.longest_error_run)}`}
                      />
                    )
                  })}
                </List>
              ) : null}
              {best?.codebase_path ? (
                <Text muted size="xs">
                  代码：<Code>{String(best.codebase_path)}</Code>
                </Text>
              ) : null}
              {drafting?.draft?.manuscript_path ? (
                <Text muted size="xs">
                  稿件：<Code>{String(drafting.draft.manuscript_path)}</Code>
                </Text>
              ) : null}
              {finalInfo?.report_path ? (
                <Text muted size="xs">
                  最终报告：<Code>{String(finalInfo.report_path)}</Code>
                </Text>
              ) : null}
            </Stack>
          </Tab>

          <Tab value="audit" label="审计" icon="check">
            <Stack gap="sm">
              {integrityReport ? (
                <Stack gap="sm">
                  <Callout tone={integrityReport.passed ? 'success' : 'danger'} title={integrityReport.passed ? 'CoE 完整性审计通过' : 'CoE 完整性审计未通过'} icon={integrityReport.passed ? 'check' : 'warning'}>
                    <Text size="sm">{String(integrityReport.summary || '')}</Text>
                  </Callout>
                  <List label="四项检查">
                    {Object.entries((integrityReport.checks || {}) as Record<string, any>).map(([name, row]) => (
                      <ListItem
                        key={name}
                        icon={row.passed ? 'check' : 'error'}
                        title={name}
                        description={`${row.passed ? 'PASS' : 'FAIL'} · ${String(row.title || '')}`}
                      />
                    ))}
                  </List>
                </Stack>
              ) : (
                <EmptyState icon="check" title="尚未执行完整性审计" description="写作评审完成后会自动运行：分数复现、规范合规、参考文献核验、方法-代码对齐。" />
              )}
            </Stack>
          </Tab>
        </Tabs>
      ) : null}

      <Separator />
      <Card title="新建研究运行" description="从项目中的 problem.json 创建新的 ScientistTwo 研究运行。">
        {problemList.length > 0 ? (
          <Stack gap="sm">
            <Select
              label="问题包"
              value={read(problemInput)}
              options={problemList.map((p) => ({ value: p.path, label: `${p.title}（${p.relative}）` }))}
              onChange={(v) => set(problemInput, v)}
            />
            <Select label="执行适配器" value={read(adapterInput)} options={ADAPTER_OPTIONS} onChange={(v) => set(adapterInput, v)} />
            <Input label="运行 ID（可选）" value={read(runIdInput)} placeholder="留空自动生成" onChange={(v) => set(runIdInput, v)} />
            <Row gap="xs">
              <Button size="sm" tone="accent" icon="play" disabled={currentBusy !== null} onPress={() => void createRun()}>
                创建研究运行
              </Button>
            </Row>
            <Text muted size="xs">
              使用 <Code>orca</Code> 适配器时，每个角色任务会启动选定的 Orca 代理；编码任务自动使用隔离 worktree。
            </Text>
          </Stack>
        ) : (
          <EmptyState icon="folder" title="未找到问题包" description="请在项目 examples/<name>/problem.json 放置问题specification后刷新。" />
        )}
      </Card>
    </Stack>
  )
}
