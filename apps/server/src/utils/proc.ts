import { spawn, spawnSync, type ChildProcess, type SpawnOptions } from 'node:child_process';

export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Run a command to completion, capturing output (bounded). */
export function run(cmd: string, args: string[], opts: SpawnOptions & { timeoutMs?: number } = {}): Promise<RunResult> {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let child: ChildProcess;
    try {
      child = spawn(cmd, args, { windowsHide: true, ...opts });
    } catch (e) {
      resolve({ code: -1, stdout: '', stderr: String(e) });
      return;
    }
    const cap = (s: string, d: Buffer) => (s.length > 4_000_000 ? s : s + d.toString());
    child.stdout?.on('data', (d: Buffer) => (stdout = cap(stdout, d)));
    child.stderr?.on('data', (d: Buffer) => (stderr = cap(stderr, d)));
    const t = opts.timeoutMs
      ? setTimeout(() => {
          killTree(child);
          stderr += '\n[timeout]';
        }, opts.timeoutMs)
      : null;
    child.on('error', (e) => {
      if (t) clearTimeout(t);
      resolve({ code: -1, stdout, stderr: stderr + String(e) });
    });
    child.on('close', (code) => {
      if (t) clearTimeout(t);
      resolve({ code, stdout, stderr });
    });
  });
}

/** Kill a process and all its children. On Windows uses taskkill /T /F for reliability. */
export function killTree(child: ChildProcess | null | undefined) {
  if (!child || child.exitCode !== null || child.pid == null) return;
  if (process.platform === 'win32') {
    try {
      spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    } catch {
      child.kill('SIGKILL');
    }
  } else {
    child.kill('SIGKILL');
  }
}
