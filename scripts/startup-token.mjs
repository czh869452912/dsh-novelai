import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

// A Windows desktop app may still have the environment from before the variable was added.
// Only the two interactive local launchers opt into this fallback, never a plugin install or a test.
export function startupToken() {
  if (process.env.NOVELAI_TOKEN !== undefined) return process.env.NOVELAI_TOKEN
  if (process.platform !== 'win32' || !process.env.SystemRoot) return ''
  const powershell = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const read = [
    "$ErrorActionPreference='Stop'",
    "$value=[Environment]::GetEnvironmentVariable('NOVELAI_TOKEN','User')",
    "if([string]::IsNullOrWhiteSpace($value)){$value=[Environment]::GetEnvironmentVariable('NOVELAI_TOKEN','Machine')}",
    'if($value){[Console]::Out.Write($value)}'
  ].join(';')
  try {
    return execFileSync(powershell, ['-NoLogo', '-NonInteractive', '-NoProfile', '-Command', read], {
      windowsHide: true,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 8192,
      timeout: 5000
    }).trim()
  } catch {
    // Never forward child-process error details or its captured output.
    return ''
  }
}
