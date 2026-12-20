import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, cpSync, mkdtempSync, rmSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import os from 'node:os';

const __dirname = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(__dirname, '..');
const absoluteIndexPath = join(projectRoot, 'src', 'index.ts');

test('plug', async () => {
  const tempDir = mkdtempSync(join(os.tmpdir(), 'nightshift-'));
  const demoAppSrc = join(projectRoot, 'demo-target-app');
  const demoAppDest = join(tempDir, 'demo-target-app');
  cpSync(demoAppSrc, demoAppDest, { recursive: true });

  let child1: ReturnType<typeof spawn> | null = null;
  let child2: ReturnType<typeof spawn> | null = null;

  const waitForLogMarker = async (marker: string, timeoutMs = 90000) => {
    const logPath = join(tempDir, 'runs', 'night-shift.log');
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (existsSync(logPath)) {
        const content = readFileSync(logPath, 'utf8');
        if (content.includes(marker)) return;
      }
      await new Promise(r => setTimeout(r, 100));
    }
    throw new Error(`Timeout waiting for log marker ${marker}`);
  };

  try {
    // First run with pause
    child1 = spawn(process.execPath, [absoluteIndexPath, '--demo', '--once'], {
      cwd: tempDir,
      env: { ...process.env, SENTINEL_TEST_PAUSE: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    child1?.stdout?.on('data', data => console.log(`stdout: ${data}`));
    child1?.stderr?.on('data', data => console.error(`stderr: ${data}`));

    child1?.on('exit', (code, signal) => {
      console.log(`child1 exited with code ${code} signal ${signal}`);
    });

    // Register close promise before killing
    const child1ClosePromise = once(child1!, 'close');

    await waitForLogMarker('TEST_PAUSE', 90000);

    // Ensure child is still alive
    if (!child1?.pid) throw new Error('Child process not alive after log marker');
    try {
      process.kill(child1.pid, 0);
    } catch {
      throw new Error('Child process not alive after log marker');
    }

    child1.kill('SIGKILL');
    await child1ClosePromise;

    const shiftPath1 = join(tempDir, 'state', 'checkpoint.json');
    if (!existsSync(shiftPath1)) throw new Error('Shift file missing after first run');
    const shift1 = JSON.parse(readFileSync(shiftPath1, 'utf8'));
    assert.ok(Array.isArray(shift1.completed_task_ids));
    assert.strictEqual(shift1.completed_task_ids.length, 1);
    assert.strictEqual(typeof shift1.completed_task_ids[0], 'string');

    // Second run without pause
    child2 = spawn(process.execPath, [absoluteIndexPath, '--demo', '--once'], {
      cwd: tempDir,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 90000,
    });

    child2?.stdout?.on('data', data => console.log(`stdout: ${data}`));
    child2?.stderr?.on('data', data => console.error(`stderr: ${data}`));

    child2?.on('exit', (code, signal) => {
      console.log(`child2 exited with code ${code} signal ${signal}`);
    });

    const child2ClosePromise = once(child2!, 'close');
    await child2ClosePromise;

    if (child2?.exitCode !== 0) {
      throw new Error(`Second child exited with non-zero code ${child2?.exitCode}`);
    }

    const shiftPath2 = join(tempDir, 'state', 'checkpoint.json');
    if (!existsSync(shiftPath2)) throw new Error('Shift file missing after second run');
    const shift2 = JSON.parse(readFileSync(shiftPath2, 'utf8'));

    assert.strictEqual(shift2.active_step, 'done');
    assert.strictEqual(shift2.crash_recovery_count, 1);
    assert.strictEqual(shift2.shift_id, shift1.shift_id);

    const demoIds = shift2.completed_task_ids.filter((id: string) => id.startsWith('demo-'));
    assert.strictEqual(demoIds.length, 2);
    assert.ok(demoIds.includes('demo-dep'));
    assert.ok(demoIds.includes('demo-flake'));

    const logPath = join(tempDir, 'runs', 'night-shift.log');
    const logContent = readFileSync(logPath, 'utf8');
    assert.ok(logContent.includes('Detected unexpected stop.'));

    const flakeCount = logContent.split('Completed task demo-flake').length - 1;
    const depCount = logContent.split('Completed task demo-dep').length - 1;
    assert.strictEqual(flakeCount, 1);
    assert.strictEqual(depCount, 1);

    console.log('Crash recovery evidence:', shift2.crash_recovery_count, shift2.completed_task_ids);
  } finally {
    if (child1 && !child1.killed && child1.exitCode === null) child1.kill('SIGKILL');
    if (child2 && !child2.killed && child2.exitCode === null) child2.kill('SIGKILL');
    // Clean up temporary directory
    rmSync(tempDir, { recursive: true, force: true });
  }
});
