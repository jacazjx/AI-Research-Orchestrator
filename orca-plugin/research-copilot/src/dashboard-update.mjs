// Windows desktop opt-in. Nothing is installed into OS startup or the user's projects.
import fs from 'node:fs'
import path from 'node:path'
import { execFile, spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'

const run = promisify(execFile)
const patch = fileURLToPath(new URL('../tools/orca_dashboard_left_patch.py', import.meta.url))
const indicator = 'dashboard-update'

// Use only the PID returned by this installation's CLI. Never kill by image name.
// The helper survives the desktop exiting, and only relaunches that same executable.
const restartScript = `
$ErrorActionPreference = 'Stop'
$app = Get-Process -Id ([int]$env:RC_DESKTOP_PID)
$exe = $env:RC_DESKTOP_EXE
if ($app.Path -ne $exe -or ((Get-Date) - $app.StartTime).TotalSeconds -gt 90) { exit 2 }
if (-not $app.CloseMainWindow() -or -not $app.WaitForExit(5000)) {
  if (-not $app.HasExited) { Stop-Process -InputObject $app -Force }
}
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
if ($app.WaitForExit(10000)) { Start-Process -FilePath $exe -WorkingDirectory (Split-Path -Parent $exe) }
`

async function restartDesktop(exe, pid) {
  const child = spawn('powershell.exe', ['-NoProfile','-NonInteractive','-Command',restartScript], {
    windowsHide:true, detached:true, stdio:'ignore',
    env:{ ...process.env, RC_DESKTOP_EXE:exe, RC_DESKTOP_PID:String(pid) }
  })
  // A late plugin reload must leave the current desktop running. Wait for
  // the helper's decision so the user knows when a normal restart is needed.
  const result = new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', code => resolve(code === 0))
  })
  child.unref()
  return result
}

// The plugin can activate while the desktop's local status service is starting.
// Only retry this read, never the renderer write or the restart.
async function desktopPid(cli, version, execute, wait, log) {
  const backoff = [1000, 2500, 5000]
  for (let attempt = 0; ; attempt++) {
    try {
      const {stdout} = await execute(cli, ['status','--environment','local','--json'],
        {windowsHide:true, timeout:7000, encoding:'utf8'})
      const {app, runtime} = JSON.parse(stdout).result
      if (app?.running && !app.restarting && Number.isInteger(app.pid) && runtime?.appVersion &&
          runtime.reachable !== false && (!runtime.state || runtime.state === 'ready')) {
        return runtime.appVersion === version ? app.pid : null
      }
      throw new Error('Orca desktop not ready: ' + (runtime?.state || 'starting'))
    } catch (error) {
      if (attempt === backoff.length) throw error
      log('Dashboard status attempt ' + (attempt + 1) + ' failed: ' + error.message +
        '. Retrying in ' + backoff[attempt] + ' ms.')
      await wait(backoff[attempt])
    }
  }
}

export async function checkDashboardUpdate(orca, configFile, execute = run, restart = restartDesktop, wait = delay) {
  const status = params => orca.host.call('statusBar.update', {id:indicator, ...params})
  try {
    if (!fs.existsSync(configFile)) return
    const config = JSON.parse(fs.readFileSync(configFile,'utf8'))
    const {resources} = config
    const current = JSON.parse(fs.readFileSync(path.join(resources,'app.asar.unpacked','out','package.json'),'utf8'))
    if (current.version === config.version) return
    const cli = path.join(resources,'bin','orca.exe')
    await status({text:'正在恢复科研总览',visible:true})
    const pid = await desktopPid(cli, current.version, execute, wait, message => orca.log(message))
    if (pid === null) return
    const result = await execute(config.python, [patch,'startup','--orca-resources',resources],
      {windowsHide:true, timeout:45000, encoding:'utf8'})
    if (result.stdout.split(/\r?\n/).includes('RESTART_REQUIRED')) {
      orca.log('Dashboard restored for Orca ' + current.version + '. Requesting a single startup restart.')
      if (!await restart(path.resolve(resources,'..','Orca.exe'), pid)) {
        await orca.host.call('notifications.show', {
          title:'ResearchCopilot',body:'左侧「科研总览」已修复。请保存工作后重启 Orca 使入口生效。当前可从右侧打开 Dashboard。'
        })
      }
    }
  } catch (error) {
    orca.log('Dashboard update: ' + error.message)
    await orca.host.call('notifications.show', {
      title:'ResearchCopilot',body:'本次未能自动恢复左侧仪表盘。请查看插件日志，右侧 Dashboard 仍可使用。'
    })
  } finally {
    await status({visible:false})
  }
}
