import type { Shift, Task } from './state.ts';
import { saveShift, log } from './state.ts';
export { gatekeeper } from './gate.ts';

import { spawnSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
/* unused import removed */

const ROOT = process.cwd();
const WORKTREES_DIR = path.join(ROOT, 'state', 'worktrees');
const TIRION_BIN = process.env.TIRION_BIN ?? 'tirion';
const TIRION_MODEL = process.env.TIRION_MODEL;

function safeTaskId(id: string): boolean {
  return /^[a-zA-Z0-9_-]+$/.test(id);
}

function sanitizeEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const copy = { ...env };
  const keysToRemove = [
    'GITHUB_TOKEN',
    'SONAR_TOKEN',
    'WEBHOOK_URL',
    'GH_TOKEN',
    'OPENAI_API_KEY',
    'NPM_TOKEN',
  ];
  for (const key of keysToRemove) {
    delete copy[key];
  }
  return copy;
}

async function ensureDir(dir: string): Promise<void> {
  try {
    await fs.mkdir(dir, { recursive: true });
  } catch (e) {
    if ((e as any).code !== 'EEXIST') throw e;
  }
}

function runGit(args: string[], cwd: string, env: NodeJS.ProcessEnv): { stdout: string; stderr: string; status: number } {
const result = spawnSync('git', args, { cwd, env, encoding: 'utf8', timeout: 5 * 60 * 1000 });
// The Git result declared on the preceding line must be checked.
if (result.error) throw result.error;
if (result.status !== 0) throw new Error(`${args[0]} exited with status ${result.status}`);
return { stdout: result.stdout ?? '', stderr: result.stderr ?? '', status: result.status ?? 0 };
}

async function runTirion(args: string[], cwd: string, env: NodeJS.ProcessEnv): Promise<void> {
  const result = spawnSync(TIRION_BIN, args, { cwd, env, encoding: 'utf8', timeout: 10 * 60 * 1000 });
  if (result.error) throw result.error;
  if (result.status !== 0) {
throw new Error(`tirion exited with status ${result.status}`);
  }
}

async function getGitHead(cwd: string): Promise<string> {
  const { stdout } = runGit(['rev-parse', 'HEAD'], cwd, process.env);
  return stdout.trim();
}

async function getGitDiffCached(cwd: string): Promise<string> {
  const { stdout } = runGit(['diff', '--cached', '--check'], cwd, process.env);
  return stdout;
}

async function getGitStatusPorcelain(cwd: string): Promise<string[]> {
  const { stdout } = runGit(['status', '--porcelain'], cwd, process.env);
  return stdout.split('\n').filter(Boolean);
}

async function commitChanges(cwd: string, message: string): Promise<string> {
  const status = await runGit(['status', '--porcelain', '-z', '-uall'], cwd, process.env);
  const entries = status.stdout.split('\0').filter(Boolean);
  if (!entries.length) throw new Error('No changes to commit');
const paths = entries.map(row => {
  const status = row.slice(0,3);
  if (status !== ' M ' && status !== '?? ') {
    throw new Error(`Unexpected status: ${status}`);
  }
  const filename = row.slice(3);
  if (/secret|credential/i.test(filename)) {
    throw new Error(`Forbidden filename: ${filename}`);
  }
  const parts = filename.split('/');
  if (parts.some(p => p.startsWith('.'))) {
    throw new Error(`Hidden path component in: ${filename}`);
  }
  if (!/^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.(ts|js|tsx|jsx)$/.test(filename) &&
      !/^(?:package\.json|package-lock\.json)$/.test(filename)) {
    throw new Error(`Invalid filename: ${filename}`);
  }
  return filename;
});

runGit(['add', '--', ...paths], cwd, process.env);

const statusResult = runGit(['status', '--porcelain', '-z', '-uall'], cwd, process.env);
const newRows = statusResult.stdout.split('\0').filter(Boolean);
if (newRows.length !== paths.length) {
  throw new Error('Mismatch between added files and status output');
}
for (const row of newRows) {
  const status = row.slice(0,3);
  if (status !== 'A  ' && status !== 'M  ') {
    throw new Error(`Unexpected status after add: ${status}`);
  }
  const filename = row.slice(3);
  if (!paths.includes(filename)) {
    throw new Error(`Unexpected file in status: ${filename}`);
  }
}
  await getGitDiffCached(cwd);
  await runTirion(['secrets', 'scan', '--no-progress', '--no-examples'], cwd, sanitizeEnv(process.env));
  await runGit(['commit', '-m', message], cwd, process.env);
  return getGitHead(cwd);
}

export async function fixer(shift: Shift, task: Task): Promise<void> {
  if (shift.demo) {
    throw new Error('Shift is in demo mode; fixer aborted.');
  }

  if (!safeTaskId(task.id)) {
    throw new Error(`Unsafe task id: ${task.id}`);
  }

const worktreePath = path.join(WORKTREES_DIR, task.id);
const branchName = `nightshift/fix-${task.id}`;
await ensureDir(WORKTREES_DIR);
const gitDir = path.join(worktreePath, '.git');
let reuse = false;
try {
  await fs.stat(gitDir);
  reuse = true;
} catch {
  reuse = false;
}
if (!reuse) {
  await runGit(['worktree', 'add', '-b', branchName, worktreePath, 'HEAD'], shift.target, process.env);
}
if (reuse) {
  if (task.workdir !== worktreePath || task.branch !== branchName) {
    throw new Error('Task worktree or branch mismatch');
  }
  const current = (await runGit(['branch', '--show-current'], worktreePath, process.env)).stdout.trim();
  if (current !== branchName) {
    throw new Error('Current branch does not match expected');
  }
}
task.workdir = worktreePath;
task.branch = branchName;
await saveShift(shift);
const prompt = `Please provide a minimal safe source edit. Do not use network, git operations, or secrets. Task: ${JSON.stringify({
  title: task.title,
  detail: task.detail,
  reason: task.reason,
})}`;
const args = ['--in-process', '--access', 'workspace', '--no-subagents', '--prompt', prompt];
if (process.env.TIRION_MODEL) {
  args.push('--build-base-model', process.env.TIRION_MODEL);
}
await runTirion(args, worktreePath, sanitizeEnv(process.env));

  // Check for changes
  const status = await getGitStatusPorcelain(worktreePath);
  if (status.length === 0) {
    throw new Error('Tirion produced no changes.');
  }

  // Commit
  const commitMsg = `Fix task ${task.id}`;
  const newRev = await commitChanges(worktreePath, commitMsg);

  // Update task
  task.revision = newRev;
  task.status = 'fixed';

  // Persist shift
  await saveShift(shift);

  log('fixer', `Task ${task.id} fixed at ${newRev}`);
}
