import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { saveShift } from './state.ts';
import type { Shift, Task } from './state.ts';
import assert from 'node:assert/strict';

const MAX_SONAR_POLL_MS = 5 * 60 * 1000; // 5 minutes
const POLL_INTERVAL_MS = 5000;

function safeEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const filtered: NodeJS.ProcessEnv = {};
  const allowlist = new Set([
    'PATH', 'HOME', 'USERPROFILE', 'TEMP', 'TMP', 'SYSTEMROOT',
    'PATHEXT', 'COMSPEC', 'APPDATA', 'LOCALAPPDATA', 'LANG',
    'CI', 'NPM_EXECPATH'
  ]);
  for (const [k, v] of Object.entries(env)) {
    if (allowlist.has(k.toUpperCase())) {
      filtered[k] = v;
    }
  }
  return filtered;
}

function runCommandSync(
  cmd: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv = process.env,
  timeoutMs: number = 120000
): { stdout: string; stderr: string } {
  const result = spawnSync(cmd, args, {
    cwd,
    env,
    encoding: 'utf8',
    timeout: timeoutMs,
    shell: false,
    windowsHide: true,
  });
  if (result.error) {
    throw new Error(`Command failed: ${cmd}`);
  }
  if (result.status !== 0) {
    throw new Error(`Command exited ${result.status}: ${cmd}`);
  }
  const stdout = (cmd === 'git' && args[0] === 'format-patch')
    ? result.stdout
    : result.stdout.trim();
  return { stdout, stderr: result.stderr.trim() };
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal, redirect: 'error' });
    if (!res.ok) {
      throw new Error(`HTTP error ${res.status} ${res.statusText}`);
    }
    return res;
  } finally {
    clearTimeout(timeout);
  }
}

export async function gatekeeper(shift: Shift, task: Task): Promise<void> {
  // Demo mode check
  assert(!shift.demo, 'Gatekeeper cannot run in demo mode');

  // Validate required fields
  assert(task.workdir, 'Task missing workdir');
  assert(task.branch, 'Task missing branch');
  assert(task.revision, 'Task missing revision');
  assert(/^[A-Za-z0-9_-]+$/.test(task.id), 'Invalid task id');
  assert(task.branch === `nightshift/fix-${task.id}`, 'Invalid task branch');

  // Resolve expected workdir
  const expectedWorkdir = resolve('state', 'worktrees', task.id);
  const workdir = resolve(task.workdir);
  assert(workdir === expectedWorkdir, `Task workdir ${workdir} does not match expected ${expectedWorkdir}`);

  // Validate branch name safety
  assert(/^[A-Za-z0-9_\-\/]+$/.test(task.branch), `Invalid branch name: ${task.branch}`);

  // Ensure git working tree is clean
  const gitStatus = runCommandSync('git', ['status', '--porcelain'], workdir);
  assert(gitStatus.stdout === '', 'Git working tree is not clean');

  // Validate current revision
  const rev = runCommandSync('git', ['rev-parse', 'HEAD'], workdir).stdout;
  assert(rev === task.revision, `Current revision ${rev} does not match task.revision ${task.revision}`);

  // Validate current branch
  const currentBranch = runCommandSync('git', ['branch', '--show-current'], workdir).stdout;
  assert(currentBranch === task.branch, `Current branch ${currentBranch} does not match task.branch ${task.branch}`);

  // Prepare environment for child processes
  const childEnv = safeEnv(process.env);

  const npmPath = process.env.npm_execpath;
  const npmCmd = npmPath ? process.execPath : 'npm';
  const lintArgs = npmPath ? [npmPath, 'run', 'lint'] : ['run', 'lint'];
  runCommandSync(npmCmd, lintArgs, workdir, childEnv);
  const testArgs = npmPath ? [npmPath, 'test'] : ['test'];
  runCommandSync(npmCmd, testArgs, workdir, childEnv);

  // SonarQube scan
  const sonarOrg = process.env.SONAR_ORGANIZATION;
  const sonarToken = process.env.SONAR_TOKEN;
  const sonarProjectKey = process.env.SONAR_PROJECT_KEY;
  assert(sonarOrg, 'Missing SONAR_ORGANIZATION env');
  assert(sonarToken, 'Missing SONAR_TOKEN env');
  assert(sonarProjectKey, 'Missing SONAR_PROJECT_KEY env');

  const sonarEnv = { ...childEnv, SONAR_TOKEN: sonarToken };
  const sonarArgs = [
    `-Dsonar.projectKey=${sonarProjectKey}`,
    `-Dsonar.organization=${sonarOrg}`,
    `-Dsonar.branch.name=${task.branch}`,
    '-Dsonar.branch.target=main',
    `-Dsonar.scm.revision=${task.revision}`,
    '-Dsonar.host.url=https://sonarcloud.io',
  ];

  const scanStart = Date.now();
  runCommandSync('sonar-scanner', sonarArgs, workdir, sonarEnv, 10 * 60 * 1000);
  const reportPath = join(workdir, '.scannerwork', 'report-task.txt');
  assert(existsSync(reportPath), 'Missing report-task.txt after sonar scan');
  assert(statSync(reportPath).mtimeMs >= scanStart, 'Report modified before scan start');
  const reportContent = readFileSync(reportPath, 'utf8');
  const ceTaskIdMatch = reportContent.match(/ceTaskId=([A-Za-z0-9_-]+)/);
  assert(ceTaskIdMatch, 'ceTaskId not found in report-task.txt');
  const ceTaskId = ceTaskIdMatch[1];

  // Poll CE task status
  const ceUrl = `https://sonarcloud.io/api/ce/task?id=${ceTaskId}`;
  const ceHeaders = { Authorization: `Basic ${Buffer.from(sonarToken + ':').toString('base64')}` };
  let analysisId: string | undefined;
  const ceStart = Date.now();
  while (Date.now() - ceStart < MAX_SONAR_POLL_MS) {
    const res = await fetchWithTimeout(ceUrl, { headers: ceHeaders }, MAX_SONAR_POLL_MS);
    const data = await res.json();
    const status = data.task.status;
    if (status === 'SUCCESS') {
      analysisId = data.task.analysisId;
      break;
    } else if (status === 'FAILED') {
      throw new Error(`SonarCE task failed`);
    }
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
  }
  assert(analysisId, 'Failed to get analysisId from SonarCE');

  // Poll quality gate
  const gateUrl = `https://sonarcloud.io/api/qualitygates/project_status?analysisId=${analysisId}`;
  const gateStart = Date.now();
  let gateStatus: string | undefined;
  while (Date.now() - gateStart < MAX_SONAR_POLL_MS) {
    const res = await fetchWithTimeout(gateUrl, { headers: ceHeaders }, MAX_SONAR_POLL_MS);
    const data = await res.json();
    gateStatus = data.projectStatus.status;
    shift.after = gateStatus || 'UNKNOWN';
    if (gateStatus === 'OK') break;
    if (gateStatus === 'ERROR' || gateStatus === 'WARN') {
      throw new Error(`Sonar quality gate failed: ${gateStatus}`);
    }
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
  }
  assert(gateStatus === 'OK', 'Sonar quality gate not OK');

  // Verify current revision matches git HEAD
  const gitHead = runCommandSync('git', ['rev-parse', 'HEAD'], workdir, childEnv).stdout.trim();
  assert.strictEqual(gitHead, task.revision, 'Git HEAD does not match task revision');
  // Ensure working tree is clean excluding .scannerwork
  const status = runCommandSync('git', ['status', '--porcelain', ':!*.scannerwork'], workdir, childEnv).stdout.trim();
  assert.strictEqual(status, '', 'Working tree is not clean');
  // Record analysisId
  task.analysisId = analysisId;

  // Dry run: create patch
  if (shift.dryRun) {
    const patchDir = join(process.cwd(), 'runs', 'patches');
    mkdirSync(patchDir, { recursive: true });
    const patchPath = join(patchDir, `${task.id}.patch`);
    const patchOutput = runCommandSync('git', ['format-patch', '-1', '--stdout', task.revision], workdir, childEnv).stdout;
    writeFileSync(patchPath, patchOutput);
    task.patch = patchPath;
    task.status = 'verified';
    // shift.after already set earlier
    saveShift(shift);
    return;
  }

  // Live: push branch and create PR
  const githubRepo = process.env.GITHUB_REPOSITORY;
  const githubToken = process.env.GITHUB_TOKEN;
  assert(githubRepo, 'Missing GITHUB_REPOSITORY');
  assert(githubToken, 'Missing GITHUB_TOKEN');

  // Verify origin matches exact owner/repo github.com URL
  const remoteUrl = runCommandSync('git', ['remote', 'get-url', 'origin'], workdir).stdout;
  const expectedRemote = `https://github.com/${githubRepo}.git`;
  assert(remoteUrl === expectedRemote, 'Remote origin does not match expected');

  // Ensure clean again
  const gitStatus2 = runCommandSync('git', ['status', '--porcelain'], workdir);
  assert(gitStatus2.stdout === '', 'Git working tree not clean before push');

  // Reject .env and secret paths
  const diffFiles = runCommandSync('git', ['diff-tree', '-r', '--no-commit-id', '--name-only', 'HEAD'], workdir).stdout;
  assert(!diffFiles.includes('.env'), 'Change includes .env file');
  assert(!diffFiles.includes('secret'), 'Change includes secret path');

  // Scan with tirion
  runCommandSync('tirion', ['secrets', 'scan', '--no-progress', '--no-examples'], workdir, childEnv);

  // Push branch
  runCommandSync('git', ['push', 'origin', `${task.branch}:${task.branch}`], workdir, childEnv);

  // Create or update draft PR via GitHub API
  const prUrl = `https://api.github.com/repos/${githubRepo}/pulls`;
  const prHeaders = {
    Authorization: `Bearer ${githubToken}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
  };
  const prBody = JSON.stringify({
    title: `Fix ${task.title}`,
    head: task.branch,
    base: 'main',
    draft: true,
  });

  const prUrlWithQuery = `${prUrl}?state=open&head=${encodeURIComponent(githubRepo.split('/')[0] + ':' + task.branch)}`;
  const prResponse = await fetchWithTimeout(prUrlWithQuery, { headers: prHeaders }, MAX_SONAR_POLL_MS);
  const prResults = await prResponse.json();
  for (const pr of prResults) {
    if (pr.draft && pr.head.sha === task.revision && pr.base.ref === 'main') {
      task.pr = pr.html_url;
      task.status = pr.status;
      await saveShift(shift);
      return;
    }
  }
  const prRes = await fetchWithTimeout(prUrl, {
    method: 'POST',
    headers: prHeaders,
    body: prBody,
  }, MAX_SONAR_POLL_MS);
  const prData = await prRes.json();
  assert(prRes.ok, `GitHub PR creation failed: ${prData.message}`);
  task.pr = prData.html_url;
  task.status = 'verified';
  // shift.after already set earlier
  saveShift(shift);
}
