// Run from the extracted ZIP. Orca decides whether the exact package needs consent.
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { fileURLToPath } from 'node:url'

const plugin = fileURLToPath(new URL('./research-copilot', import.meta.url))
const windowsCli = join(process.env.LOCALAPPDATA || '', 'Programs', 'orca', 'resources', 'bin', 'orca.exe')
const cli = process.env.ORCA_CLI_COMMAND || (process.platform === 'win32' && existsSync(windowsCli)
  ? windowsCli : process.platform === 'linux' ? 'orca-ide' : 'orca')

function install(...extra) {
  const child = spawnSync(cli, ['plugin', 'install', plugin, '--json', ...extra], {encoding:'utf8'})
  if (child.error) throw new Error('无法启动 Orca CLI，请确认已安装 Orca 并打开桌面应用。\n' + child.error.message)
  if (!child.stdout.trim()) throw new Error(child.stderr || 'Orca 没有返回安装结果。')
  return JSON.parse(child.stdout)
}

async function main() {
  let result = install()
  const approval = result.error?.data?.approvalFingerprint
  if (result.error?.code === 'approval_required' && approval) {
    console.log(result.error.message)
    const prompt = createInterface({input:process.stdin, output:process.stdout})
    try {
      const answer = await prompt.question('\n确认信任此安装包并授予以上权限？[y/N] ')
      if (!/^y(es)?$/i.test(answer.trim())) {
        console.log('已取消安装。')
        return
      }
    } finally {
      prompt.close()
    }
    result = install('--approve', approval)
  }
  if (!result.ok) throw new Error(result.error.message)
  console.log('ResearchCopilot 安装成功。请在 Orca 右侧打开 ResearchCopilot 或 Dashboard。')
}

main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
