import type { Shift } from './state.ts';
import { log, saveShift } from './state.ts';
import { fixer, gatekeeper } from './worker.ts';

export async function processQueue(
  shift: Shift,
  invoke: (name: string, action: () => Promise<void>) => Promise<void>
): Promise<void> {
  // Sort tasks by descending priority
  const sortedTasks = [...shift.tasks].sort((a, b) => b.priority - a.priority);

  // Filter out already completed tasks
  const pendingTasks = sortedTasks.filter(
    (t) => !shift.completed_task_ids.includes(t.id)
  );

  // If there is an unfinished active task, move it to the front
  if (shift.active_task_id) {
    const idx = pendingTasks.findIndex((t) => t.id === shift.active_task_id);
    if (idx > 0) {
      const [task] = pendingTasks.splice(idx, 1);
      pendingTasks.unshift(task);
    }
  }

  for (const task of pendingTasks) {
    // Ensure active_task_id and retries are set
    if (!shift.active_task_id) {
      shift.active_task_id = task.id;
      shift.retries = 0;
      shift.active_step = 'fixer';
      shift.current_step_index = 4;
      saveShift(shift);
    }

    // Demo mode: immediately mark as human
    if (shift.demo) {
      task.status = 'human';
      task.reason = 'Needs Human Approval: Demo mode';
      shift.completed_task_ids.push(task.id);
      shift.active_task_id = null;
      shift.retries = 0;
      saveShift(shift);
      log('agent', `Completed task ${task.id}`);
      if (
        shift.demo &&
        process.env.SENTINEL_TEST_PAUSE === '1' &&
        shift.completed_task_ids.length === 1
      ) {
        log('agent', 'TEST_PAUSE');
        while (true) {
          await new Promise((r) => setTimeout(r, 1000));
        }
      }
      continue;
    }

    let attempt = shift.retries ?? 0;

    while (attempt < 3) {
      // Fixer step
      if (
        shift.active_step !== 'gatekeeper' &&
        !(
          task.status === 'fixed' &&
          task.revision &&
          shift.retries === 0
        )
      ) {
        shift.active_step = 'fixer';
        shift.current_step_index = 4;
        saveShift(shift);
        try {
          await invoke('fixer', async () => {
            await fixer(shift, task);
          });
        } catch (e) {
          const err = e instanceof Error ? e.message : String(e);
          task.reason = err;
          shift.failures.push(err);
          log('agent', err);
          attempt++;
          shift.retries = attempt;
          saveShift(shift);
          continue; // retry fixer
        }
      }

      // Gatekeeper step
      shift.active_step = 'gatekeeper';
      shift.current_step_index = 5;
      saveShift(shift);
      try {
        await invoke('gatekeeper', async () => {
          await gatekeeper(shift, task);
        });
        // Success
        task.status = 'verified';
        shift.completed_task_ids.push(task.id);
        shift.active_task_id = null;
        shift.retries = 0;
        shift.active_step = 'fixer';
        shift.current_step_index = 4;
        saveShift(shift);
        log('agent', `Completed task ${task.id}`);
        break; // exit attempt loop
      } catch (e) {
        const err = e instanceof Error ? e.message : String(e);
        task.reason = err;
        shift.failures.push(err);
        log('agent', err);
        attempt++;
        shift.retries = attempt;
        task.status = 'queued';
        shift.active_step = 'fixer';
        shift.current_step_index = 4;
        saveShift(shift);
      }
    }

    // If all attempts failed
    if (attempt >= 3 && task.status !== 'verified') {
      task.status = 'human';
      task.reason = `Needs Human Approval: ${task.reason}`;
      shift.completed_task_ids.push(task.id);
      shift.active_task_id = null;
      shift.retries = 0;
      shift.active_step = 'fixer';
      shift.current_step_index = 4;
      saveShift(shift);
      log('agent', `Completed task ${task.id}`);
    }
  }

  // All tasks processed
  shift.active_step = 'handover';
  shift.current_step_index = 6;
  saveShift(shift);
}
