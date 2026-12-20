1-1 Remove unused Task type.
28-32 Keep existing and set shift.active_step to fixer with current_step_index 4 when selecting a new task, before saving.
59-75 Wrap the entire existing fixer block in a conditional to skip fixer if shift.active_step is gatekeeper OR task.status is fixed and task.revision exists and retries are zero. Persist with saveShift(shift) after updating retries in the catch before continue. Keep existing calls.
86-102 Set verified, push task id, set active_task_id null and retries zero as now. Set active_step fixer and current_step_index 4 for next task, save, log completed and break. Remove unreachable demo pause here.
109-110 Assign retries, change task.status to queued, shift.active_step to fixer and shift.current_step_index to 4 then persist via saveShift(shift).
121-132 Set active_step fixer and current_step_index 4 then save and log as before. Remove unreachable duplicate demo pause here.
