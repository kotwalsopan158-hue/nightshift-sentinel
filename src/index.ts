import { defineHarness } from '@future-agi/omega-sdk';
import { loadShift, saveShift, log } from './state.ts';
import { scout, flakes, dependencies, triage } from './scout.ts';
import { handover } from './report.ts';
import { processQueue } from './cycle.ts';
import { randomUUID } from 'node:crypto';
import * as path from 'path';
import type { Shift } from './state.ts';
import { windowsWorkspace } from './windows.ts';

const STEPS = ['scout', 'flakes', 'dependencies', 'triage'] as const;
// Step type removed

function parseFlags(): {
  demo: boolean;
  once: boolean;
  shiftHours: number;
  pollSeconds: number;
  dryRun: boolean;
  publish: boolean;
} {
  const args = process.argv.slice(2);
  const flags = {
    demo: false,
    once: false,
    shiftHours: 6,
    pollSeconds: 300,
    dryRun: true,
    publish: false,
  };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--demo') {
      flags.demo = true;
      flags.once = true;
      flags.dryRun = true;
    } else if (a === '--once') {
      flags.once = true;
    } else if (a === '--shift-hours' && i + 1 < args.length) {
      const v = Number(args[++i]);
      if (Number.isFinite(v) && v > 0) flags.shiftHours = v;
    } else if (a === '--poll-seconds' && i + 1 < args.length) {
      const v = Number(args[++i]);
      if (Number.isFinite(v) && v > 0) flags.pollSeconds = v;
    } else if (a === '--dry-run') {
      flags.dryRun = true;
    } else if (a === '--publish') {
      flags.publish = true;
    }
  }
  if (!flags.demo && flags.publish) flags.dryRun = false;
  return flags;
}

async function initShift(flags: ReturnType<typeof parseFlags>): Promise<Shift> {
  let shift = loadShift();
  if (!shift || shift.active_step === 'done') {
    const target = flags.demo
      ? path.join(process.cwd(), 'demo-target-app')
      : process.env.TARGET_REPO_PATH;
    if (!target) {
      console.error('TARGET_REPO_PATH required for non-demo runs');
      process.exit(1);
    }
    shift = {
      shift_id: randomUUID(),
      started_at: Date.now(),
      deadline: Date.now() + flags.shiftHours * 3600 * 1000,
      current_step_index: 0,
      completed_task_ids: [],
      active_task_id: null,
      active_step: 'scout',
      crash_recovery_count: 0,
      retries: 0,
      tasks: [],
      before: '',
      after: '',
      failures: [],
      dryRun: flags.dryRun,
      demo: flags.demo,
      target,
    };
    saveShift(shift);
  } else {
    if (shift.demo !== flags.demo || shift.dryRun !== flags.dryRun) {
      log('system', `Fail closed before resume due to demo/dryRun mismatch at step ${shift.current_step_index + 1} of 8`);
      throw new Error('demo/dryRun mismatch');
    }
    shift.crash_recovery_count += 1;
    log(
      'system',
      `Detected unexpected stop. Resuming from step ${shift.current_step_index + 1} of 8 (skipping ${shift.completed_task_ids.length} completed tasks).`
    );
    saveShift(shift);
  }
  return shift;
}

async function runStep(shift: Shift, index: number, invoke: (name: string, fn: () => Promise<void>) => Promise<void>): Promise<void> {
  shift.current_step_index = index;
shift.active_step = 'scout';
  saveShift(shift);
  const duty = STEPS[index];
  await invoke(duty, async () => {
    switch (duty) {
      case 'scout':
        await scout(shift);
        break;
      case 'flakes':
        await flakes(shift);
        break;
      case 'dependencies':
        await dependencies(shift);
        break;
      case 'triage':
        await triage(shift);
        break;
    }
  });
  saveShift(shift);
}

async function runShift(flags: ReturnType<typeof parseFlags>, invoke: (name: string, fn: () => Promise<void>) => Promise<void>): Promise<void> {
  const shift = await initShift(flags);
  while (true) {
    if (shift.active_step === 'done') break;
    if (shift.active_step === 'scout' && shift.current_step_index < STEPS.length) {
      await runStep(shift, shift.current_step_index, invoke);
      if (shift.current_step_index + 1 < STEPS.length) {
        shift.current_step_index += 1;
        saveShift(shift);
      } else {
shift.active_step = 'fixer';
shift.current_step_index = 4;
saveShift(shift);
      }
      continue;
    }
    if (shift.active_step === 'fixer' || shift.active_step === 'gatekeeper') {
      await processQueue(shift, invoke);
      continue;
    }

    if (shift.active_step === 'handover') {
      await invoke('handover', async () => handover(shift));
      if (flags.once || Date.now() >= shift.deadline) {
        shift.active_step = 'done';
        saveShift(shift);
        break;
      } else {
        shift.active_step = 'wait';
        shift.current_step_index = 7;
        saveShift(shift);
        continue;
      }
    }

    if (shift.active_step === 'wait') {
      log('system', 'Heartbeat');
      const timeout = Math.max(
        0,
        Math.min(
          flags.pollSeconds * 1000,
          shift.deadline - Date.now()
        )
      );
      await new Promise(resolve => setTimeout(resolve, timeout));
      shift.active_step = 'scout';
      shift.current_step_index = 0;
      saveShift(shift);
      continue;
    }

    throw new Error(`Unmatched step: ${shift.active_step}`);
  }
}

async function main(): Promise<void> {
  const flags = parseFlags();
  const harness = await defineHarness({
    name: 'nightshift',
rootDir: path.resolve('state', 'omega'),
    sandbox: process.platform === 'win32' ? windowsWorkspace : 'local',
  }).start();
  try {
const invoke = async (name: string, fn: () => Promise<void>) => {
  log(name, 'Started');
  const handle = await harness.defineAgentProcess({
    name,
    duty: name,
    main: fn,
  });
  const { error } = await handle.start();
  if (error) throw error;
};

await runShift(flags, invoke);
  } finally {
    await harness.stop();
  }
}

main().catch((e) => {
  console.error('Fatal error:', e);
  process.exit(1);
});
