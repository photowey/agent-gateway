import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

// Hooks and scheduled tasks share the same Windows command-line quoting rules.
function windowsArguments(command, env) {
  const args = [...command, ...Object.entries(env).map(([key, value]) => key + '=' + value)];
  return args.map(arg => '"' + arg.replace(/(\\+)$/, '$1$1') + '"').join(' ');
}

function windows(action, { env, serverPath, running }) {
  // FIXED: Windows verification pending.
  const script = fs.readFileSync(path.join(__dirname, 'windows.ps1'), 'utf8');
  // Preserve quotes and line breaks in the Windows PowerShell script.
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const request = {
    action, running, node: process.execPath, args: windowsArguments([serverPath], env),
    port: Number(env.AGENT_GATEWAY_CODEX_PORT),
  };
  try {
    const output = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
      env: { ...process.env, AGENT_GATEWAY_TASK: JSON.stringify(request) },
      windowsHide: true, encoding: 'utf8', stdio: 'pipe', timeout: 15000,
    });
    return JSON.parse(output.trim() || 'null');
  } catch (err) {
    const failure = err as NodeJS.ErrnoException & { stderr?: string; status?: number };
    const detail = failure.stderr?.trim().split(/\r?\n/)[0] || failure.code || failure.status || failure.message;
    throw new Error('Windows Task Scheduler operation failed: ' + detail, { cause: err });
  }
}

export { windows, windowsArguments };
