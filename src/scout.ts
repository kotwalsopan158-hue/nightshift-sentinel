import type { Shift, Task } from './state.ts';
import { log } from './state.ts';
import { execFileSync, spawnSync, type SpawnSyncOptionsWithStringEncoding } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

/** deterministic task id from a key */
function taskIdFromKey(key: string): string {
  return createHash('sha256').update(key).digest('hex').slice(0, 16);
}

/** create a task without evidence field */
function createTask(
  kind: string,
  id: string,
  title: string,
  detail: string,
  priority = 100
): Task {
  return { id, kind, title, detail, priority, status: 'queued' };
}

/** fetch with timeout */
async function fetchWithTimeout(
  url: string,
  token?: string,
  timeoutMs = 15000
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    const res = await fetch(url, { headers, signal, redirect: 'error' });
    if (res.ok) return res;
    if (res.status === 429 || res.status === 503) {
      log('scout', `Retrying after 2000ms due to status ${res.status}`);
      await new Promise(r => setTimeout(r, 2000));
      const res2 = await fetch(url, { headers, signal, redirect: 'error' });
      return res2;
    }
    return res;
  } catch (e) {
    throw e;
  }
}

/** quality gate */
async function fetchQualityGate(
  projectKey: string,
  token?: string
): Promise<string | null> {
  const url = `https://sonarcloud.io/api/qualitygates/project_status?projectKey=${encodeURIComponent(
    projectKey
  )}`;
  try {
    const res = await fetchWithTimeout(url, token);
    if (!res.ok) return null;
    const data = await res.json();
    return data.projectStatus?.status ?? null;
  } catch {
    return null;
  }
}

/** issues */
async function fetchIssues(
  componentKey: string,
  token?: string
): Promise<any[]> {
const url = `https://sonarcloud.io/api/issues/search?componentKeys=${encodeURIComponent(
  componentKey
)}&ps=500&resolved=false`;
  try {
    const res = await fetchWithTimeout(url, token);
    if (!res.ok) {
      log('scout', `Scan failed with status ${res.status}`);
      return [];
    }
    const data = await res.json();
    return data.issues ?? [];
  } catch (e) {
    log('scout', 'Generic scan failure');
    return [];
  }
}

/** hotspots */
async function fetchHotspots(
  projectKey: string,
  token?: string
): Promise<any[]> {
  const url = `https://sonarcloud.io/api/hotspots/search?projectKey=${encodeURIComponent(
    projectKey
  )}&ps=500`;
  try {
    const res = await fetchWithTimeout(url, token);
    if (!res.ok) {
      log('scout', `Hotspot scan failed with status ${res.status}`);
      return [];
    }
    const data = await res.json();
    return data.hotspots ?? [];
  } catch (e) {
    log('scout', 'Generic hotspot failure');
    return [];
  }
}

/** run npm test twice */
function runNpmTest(cwd: string): { stable: boolean; flaky: boolean; error?: string } {
  const npmPath = process.env.npm_execpath ?? 'npm';
  const args = ['test'];
  const opts: SpawnSyncOptionsWithStringEncoding = {
    cwd,
    encoding: 'utf8' as const,
    timeout: 120000,
    env: { ...process.env, GITHUB_TOKEN: undefined, GH_TOKEN: undefined, SONAR_TOKEN: undefined, WEBHOOK_URL: undefined },
  };
  const first = spawnSync(process.execPath, [npmPath, ...args], opts);
  if (first.error) {
    log('flaky', `first test error: ${first.error.message}`);
    return { stable: false, flaky: false, error: first.error.message };
  }
  const second = spawnSync(process.execPath, [npmPath, ...args], opts);
  if (second.error) {
    log('flaky', `second test error: ${second.error.message}`);
    return { stable: false, flaky: false, error: second.error.message };
  }
  const stable = first.status === 0 && second.status === 0;
  const flaky = (first.status === 0) !== (second.status === 0);
  return { stable, flaky };
}

/** npm audit */
function readNpmAudit(cwd: string): any[] {
  const npmPath = process.env.npm_execpath ?? 'npm';
  const args = ['audit', '--json'];
  const opts: SpawnSyncOptionsWithStringEncoding = {
    cwd,
    encoding: 'utf8' as const,
    timeout: 120000,
    env: { ...process.env, GITHUB_TOKEN: undefined, GH_TOKEN: undefined, SONAR_TOKEN: undefined, WEBHOOK_URL: undefined },
  };
  const result = spawnSync(process.execPath, [npmPath, ...args], opts);
  const stdout = result.stdout ?? '';
  try {
    const data = JSON.parse(stdout);
if (data.vulnerabilities) {
  const vulns = data.vulnerabilities as Record<string, { severity: string }>;
  return Object.entries(vulns).map(([pkg, vuln]) => ({
    id: taskIdFromKey(pkg),
    title: `${pkg} (${vuln.severity})`,
  }));
}
    if (data.advisories) return Object.values(data.advisories);
    return [];
  } catch {
    return [];
  }
}

/** npm outdated */
function readNpmOutdated(cwd: string): any[] {
  const npmPath = process.env.npm_execpath ?? 'npm';
  const args = ['outdated', '--json'];
  const opts: SpawnSyncOptionsWithStringEncoding = {
    cwd,
    encoding: 'utf8' as const,
    timeout: 120000,
    env: { ...process.env, GITHUB_TOKEN: undefined, GH_TOKEN: undefined, SONAR_TOKEN: undefined, WEBHOOK_URL: undefined },
  };
  const result = spawnSync(process.execPath, [npmPath, ...args], opts);
  const stdout = result.stdout ?? '';
  try {
    const data = JSON.parse(stdout);
return Object.entries(
  data as Record<string, { current: string; latest: string }>
).map(([name, info]) => ({
  name,
  current: info.current,
  latest: info.latest,
}));
  } catch {
    return [];
  }
}

/** scout before */
export async function scout(shift: Shift): Promise<void> {
  if (shift.demo) {
    shift.before = 'NOT ANALYZED';
    shift.after = 'NOT ANALYZED';
    return;
  }

  const projectKey = process.env.SONAR_PROJECT_KEY;
  if (!projectKey) {
    log('scout', 'Missing SONAR_PROJECT_KEY');
    shift.before = 'UNKNOWN';
    shift.after = 'UNKNOWN';
    return;
  }
  const token = process.env.SONAR_TOKEN;

const status = await fetchQualityGate(projectKey, token);
if (!shift.before) shift.before = status ?? 'UNKNOWN';
shift.after = status ?? 'UNKNOWN';

  const issues = await fetchIssues(projectKey, token);
  const hotspots = await fetchHotspots(projectKey, token);

  const existing = new Set(shift.tasks.map(t => t.id));
  const completed = new Set(shift.completed_task_ids ?? []);

  for (const issue of issues) {
    const id = taskIdFromKey(issue.key);
    if (existing.has(id) || completed.has(id)) continue;
    const detail = `https://sonarcloud.io/project/issues?id=${projectKey}&issues=${issue.key}`;
    shift.tasks.push(createTask('security', id, issue.message, detail));
  }

  for (const hotspot of hotspots) {
    const id = taskIdFromKey(hotspot.key);
    if (existing.has(id) || completed.has(id)) continue;
    const detail = `https://sonarcloud.io/project/issues?id=${projectKey}&hotspots=${hotspot.key}`;
    shift.tasks.push(createTask('security', id, hotspot.message, detail));
  }

    log('scout', `Shift after: ${shift.after}, tasks: ${shift.tasks.length}`);
}

/** flakes */
export async function flakes(shift: Shift): Promise<void> {
  if (shift.demo) {
    const cwd = shift.target;
    const testPath = join(cwd, 'test.js');
    if (!existsSync(testPath)) return;
    const opts: SpawnSyncOptionsWithStringEncoding = {
      cwd,
      encoding: 'utf8' as const,
      timeout: 120000,
      env: { ...process.env, GITHUB_TOKEN: undefined, GH_TOKEN: undefined, SONAR_TOKEN: undefined, WEBHOOK_URL: undefined },
    };
    const first = spawnSync(process.execPath, [testPath], opts);
    const second = spawnSync(process.execPath, [testPath], opts);
    const id = 'demo-flake';
    const existing = new Set(shift.tasks.map(t => t.id));
    const completed = new Set(shift.completed_task_ids ?? []);
    if (!existing.has(id) && !completed.has(id)) {
    if ((first.status === 0) !== (second.status === 0)) {
        shift.tasks.push(createTask('flake', id, 'Demo flaky test detected', 'demo-flake'));
      }
    }
    return;
  }

  const cwd = shift.target;
  const { stable, flaky, error } = runNpmTest(cwd);
  if (error) {
    log('flaky', `test run error: ${error}`);
    return;
  }
  const existing = new Set(shift.tasks.map(t => t.id));
  const completed = new Set(shift.completed_task_ids ?? []);
  if (flaky && !existing.has('flake-test') && !completed.has('flake-test')) {
    shift.tasks.push(createTask('flake', 'flake-test', 'Test flaky on second run', 'npm test'));
  }
    if (!stable && !existing.has('stable-failure') && !completed.has('stable-failure') && !flaky) {
    shift.tasks.push(createTask('flake', 'stable-failure', 'Test failed on both runs', 'npm test'));
  }
}

/** dependencies */
export async function dependencies(shift: Shift): Promise<void> {
  if (shift.demo) {
    const pkgPath = join(shift.target, 'package.json');
    if (!existsSync(pkgPath)) return;
    const pkgText = readFileSync(pkgPath, 'utf8');
    let pkg: any;
    try {
      pkg = JSON.parse(pkgText);
    } catch {
      return;
    }
    if (pkg.dependencies?.lodash === '4.17.20') {
      const id = 'demo-dep';
      const existing = new Set(shift.tasks.map(t => t.id));
      const completed = new Set(shift.completed_task_ids ?? []);
      if (!existing.has(id) && !completed.has(id)) {
        shift.tasks.push(createTask('dependency', id, 'Demo dependency outdated', 'demo-dep'));
      }
    }
    return;
  }

  const pkgPath = join(shift.target, 'package.json');
  if (!existsSync(pkgPath)) return;
  const pkgText = readFileSync(pkgPath, 'utf8');
  let pkg: any;
  try {
    pkg = JSON.parse(pkgText);
  } catch {
    return;
  }
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };

  const audits = readNpmAudit(shift.target);
  for (const adv of audits) {
    const id = `audit-${adv.id}`;
    const existing = new Set(shift.tasks.map(t => t.id));
    const completed = new Set(shift.completed_task_ids ?? []);
    if (existing.has(id) || completed.has(id)) continue;
    shift.tasks.push(
      createTask('security', id, adv.title, 'npm audit')
    );
  }

  const outdated = readNpmOutdated(shift.target);
  for (const dep of outdated) {
    if (!deps[dep.name]) continue;
    const id = `outdated-${taskIdFromKey(dep.name)}`;
    const existing = new Set(shift.tasks.map(t => t.id));
    const completed = new Set(shift.completed_task_ids ?? []);
    if (existing.has(id) || completed.has(id)) continue;
    shift.tasks.push(
      createTask(
        'dependency',
        id,
        `${dep.name} ${dep.current} -> ${dep.latest}`,
        'npm outdated'
      )
    );
  }
}

/** triage */
export async function triage(shift: Shift): Promise<void> {
  if (shift.demo) return;

  if (process.env.AI_TRIAGE !== '1') return;

  const queued = shift.tasks.filter(t => t.status === 'queued');
  if (queued.length === 0) return;

const prompt = `Rank the tasks by priority, one per line, using the format "id:integer" where integer is 1-100:\n${JSON.stringify(
  queued.map(t => ({ id: t.id, title: t.title }))
)}`;

  try {
    const env = { ...process.env };
    delete env.SONAR_TOKEN;
    delete env.GH_TOKEN;
    delete env.GITHUB_TOKEN;
    delete env.WEBHOOK_URL;
    const result = execFileSync('tirion', ['--in-process', '--mode', 'ask', '--deny-tool', '*', '--no-subagents', '--prompt', prompt], {
      encoding: 'utf8',
      timeout: 120000,
      env,
    });
    const lines = result.split('\n').filter(Boolean);
    for (const line of lines) {
      const [id, pr] = line.split(':').map(s => s.trim());
      const task = shift.tasks.find(t => t.id === id);
      const prInt = Number(pr);
      if (task && Number.isInteger(prInt) && prInt >= 1 && prInt <= 100) {
        task.priority = prInt;
      }
    }
  } catch {
    log('scout', 'Triage fallback applied, existing priorities preserved');
  }

  shift.tasks.sort((a, b) => b.priority - a.priority);
}
