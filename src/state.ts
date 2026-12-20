import { promises as fsPromises, openSync, closeSync, writeFileSync, readFileSync, renameSync, unlinkSync, mkdirSync, openSync as openSyncSync, fstatSync, fsyncSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

export type TaskStatus = 'queued' | 'fixed' | 'verified' | 'human';

export interface Task {
  id: string;
  kind: string;
  title: string;
  detail: string;
  priority: number;
  branch?: string;
  workdir?: string;
  revision?: string;
  reason?: string;
  pr?: string;
  patch?: string;
  analysisId?: string;
  status?: TaskStatus;
}

export type ActiveStep = 'scout' | 'fixer' | 'gatekeeper' | 'handover' | 'wait' | 'done';

export interface Shift {
  shift_id: string;
  started_at: number;
  deadline: number;
  current_step_index: number;
  completed_task_ids: string[];
  active_task_id: string | null;
  active_step: ActiveStep;
  crash_recovery_count: number;
  retries: number;
  tasks: Task[];
  before: string;
  after: string;
  failures: string[];
  dryRun: boolean;
  demo: boolean;
  target: string;
}

const STATE_DIR = resolve(process.cwd(), 'state');
const CHECKPOINT_FILE = join(STATE_DIR, 'checkpoint.json');
const LOG_DIR = resolve(process.cwd(), 'runs');
const LOG_FILE = join(LOG_DIR, 'night-shift.log');
const JSONL_FILE = join(LOG_DIR, 'night-shift.jsonl');

function ensureDir(dir: string): void {
  try {
    mkdirSync(dir, { recursive: true });
  } catch (e) {
    if ((e as any).code !== 'EEXIST') throw e;
  }
}

function redact(message: string): string {
  const secrets = ['SONAR_TOKEN', 'GITHUB_TOKEN', 'WEBHOOK_URL'];
  let redacted = message;
  for (const key of secrets) {
    const val = process.env[key];
    if (val) {
      redacted = redacted.split(val).join('[REDACTED]');
    }
  }
  // Redact bearer tokens
  redacted = redacted.replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]');
  // Replace line breaks
  redacted = redacted.replace(/[\r\n]+/g, ' ');
  return redacted;
}

function validateTask(obj: any): Task {
  if (typeof obj !== 'object' || obj === null) throw new Error('Task must be an object');
  const required = ['id', 'kind', 'title', 'detail', 'priority'];
  for (const key of required) {
    if (typeof obj[key] !== 'string' && key !== 'priority') throw new Error(`Task missing or invalid ${key}`);
  }
  if (typeof obj.priority !== 'number') throw new Error('Task priority must be a number');
  if (obj.status && !['queued', 'fixed', 'verified', 'human'].includes(obj.status)) {
    throw new Error('Task status invalid');
  }
  return obj as Task;
}

function validateShift(obj: any): Shift {
  if (typeof obj !== 'object' || obj === null) throw new Error('Shift must be an object');
  const required = [
    'shift_id', 'started_at', 'deadline', 'current_step_index',
    'completed_task_ids', 'active_task_id', 'active_step',
    'crash_recovery_count', 'retries', 'tasks',
    'before', 'after', 'failures', 'dryRun', 'demo', 'target'
  ];
  for (const key of required) {
    if (!(key in obj)) throw new Error(`Shift missing ${key}`);
  }
  if (typeof obj.shift_id !== 'string') throw new Error('shift_id must be string');
  if (typeof obj.started_at !== 'number') throw new Error('started_at must be number');
  if (typeof obj.deadline !== 'number') throw new Error('deadline must be number');
  if (typeof obj.current_step_index !== 'number') throw new Error('current_step_index must be number');
  if (!Array.isArray(obj.completed_task_ids) || !obj.completed_task_ids.every((x: any) => typeof x === 'string')) {
    throw new Error('completed_task_ids must be array of strings');
  }
  if (obj.active_task_id !== null && typeof obj.active_task_id !== 'string') throw new Error('active_task_id must be string or null');
  if (!['scout', 'fixer', 'gatekeeper', 'handover', 'wait', 'done'].includes(obj.active_step)) throw new Error('active_step invalid');
  if (typeof obj.crash_recovery_count !== 'number') throw new Error('crash_recovery_count must be number');
  if (typeof obj.retries !== 'number') throw new Error('retries must be number');
  if (!Array.isArray(obj.tasks) || !obj.tasks.every(validateTask)) throw new Error('tasks must be array of Task');
  if (typeof obj.before !== 'string') throw new Error('before must be string');
  if (typeof obj.after !== 'string') throw new Error('after must be string');
  if (!Array.isArray(obj.failures) || !obj.failures.every((x: any) => typeof x === 'string')) throw new Error('failures must be array of strings');
  if (typeof obj.dryRun !== 'boolean') throw new Error('dryRun must be boolean');
  if (typeof obj.demo !== 'boolean') throw new Error('demo must be boolean');
  if (typeof obj.target !== 'string') throw new Error('target must be string');
  return obj as Shift;
}

export function loadShift(): Shift | null {
  try {
    const data = readFileSync(CHECKPOINT_FILE, { encoding: 'utf8' });
    const obj = JSON.parse(data);
    return validateShift(obj);
  } catch (e: any) {
    if (e.code === 'ENOENT') return null;
    throw new Error(`Failed to load shift: ${e.message}`);
  }
}

export function saveShift(shift: Shift): void {
  ensureDir(STATE_DIR);
  const tempName = join(STATE_DIR, `tmp-${randomUUID()}.json`);
  let fd: number | null = null;
  try {
    fd = openSyncSync(tempName, 'wx');
    const data = JSON.stringify(shift, null, 2);
    writeFileSync(fd, data, { encoding: 'utf8' });
    fsyncSync(fd);
    closeSync(fd);
    fd = null;
    renameSync(tempName, CHECKPOINT_FILE);
  } catch (e: any) {
    if (fd !== null) {
      try { closeSync(fd); } catch (_) {}
    }
    try { unlinkSync(tempName); } catch (_) {}
    throw new Error(`Failed to save shift: ${e.message}`);
  }
}

export function log(agent: string, message: string): void {
  ensureDir(LOG_DIR);
  const timestamp = new Date().toISOString();
  const redacted = redact(message);
  const logLine = `[${timestamp}] [${agent}] ${redacted}\n`;
  writeFileSync(LOG_FILE, logLine, { flag: 'a' });
  const jsonl = JSON.stringify({ timestamp, agent, message: redacted }) + '\n';
  writeFileSync(JSONL_FILE, jsonl, { flag: 'a' });
}
