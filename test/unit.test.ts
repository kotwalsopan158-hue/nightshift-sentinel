import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fsPromises, mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Shift } from '../src/state.ts';

const __dirname = resolve(fileURLToPath(import.meta.url));
const projectRoot = resolve(__dirname, '..');

test('State module functionality', async () => {
  const tempDir = mkdtempSync(join(projectRoot, 'tmp-'));
  const originalCwd = process.cwd();
  try {
    process.chdir(tempDir);
    const { loadShift, saveShift, log } = await import('../src/state.ts');

    // Roundtrip save and load
    const shift: Shift = {
      shift_id: 'test-shift',
      started_at: Date.now(),
      deadline: Date.now() + 100000,
      current_step_index: 0,
      completed_task_ids: [],
      active_task_id: null,
      active_step: 'scout',
      crash_recovery_count: 0,
      retries: 0,
      tasks: [
        {
          id: 'task-1',
          kind: 'bug',
          title: 'Fix bug',
          detail: 'Details',
          priority: 10,
          status: 'queued',
        },
      ],
      before: '',
      after: '',
      failures: [],
      dryRun: false,
      demo: false,
      target: '/tmp',
    };
    saveShift(shift);
    const loaded = loadShift();
    assert.deepEqual(loaded, shift);

    // Corrupted JSON throws and file remains unchanged
    const stateDir = join(tempDir, 'state');
    mkdirSync(stateDir, { recursive: true });
    const corruptPath = join(stateDir, 'checkpoint.json');
    writeFileSync(corruptPath, 'invalid json');
    const originalContent = readFileSync(corruptPath, 'utf8');
    assert.throws(() => loadShift());
    const afterContent = readFileSync(corruptPath, 'utf8');
    assert.strictEqual(afterContent, originalContent);

    // Log writes both files and strips embedded line breaks
    const runsDir = join(tempDir, 'runs');
    mkdirSync(runsDir, { recursive: true });
    log('agent1', 'test message');
    const logPath = join(runsDir, 'night-shift.log');
    const jsonPath = join(runsDir, 'night-shift.jsonl');
    const logContent = readFileSync(logPath, 'utf8');
    assert.match(logContent, /test message/);
    const jsonData = readFileSync(jsonPath, 'utf8')
    if (!jsonData.includes('agent1')) throw new Error('agent1 not found')
    const { gatekeeper } = await import('../src/gate.ts')
    await assert.rejects(
      gatekeeper({ ...shift, demo: true }, shift.tasks[0]),
    /demo mode/
    );
    await assert.rejects(
      gatekeeper(shift, shift.tasks[0]),
      /missing workdir/
    );
  } finally {
    process.chdir(originalCwd);
    rmSync(tempDir, { recursive: true, force: true });
  }
});
