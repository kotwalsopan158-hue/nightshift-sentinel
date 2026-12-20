3-7 FRESH: Only one statement importing types Shift and Task from './state.ts' using import type. No other code.
39-39 Change only __dirname to process.cwd() and omit '..' in the join.
118-118 FRESH: Write the inside of a TypeScript HTML template literal. 4 HTML paragraphs with bold labels for shift ID, tasks, gate before to after, and recovery count. Use escaped interpolation with escapeHtml of shift.shift_id, shift.before and shift.after, and numeric interpolation for shift.completed_task_ids.length and shift.crash_recovery_count. Do not open or close template literal.
136-136 FRESH: Inside HTML template literal. Add What Went Wrong heading and a paragraph with escaped interpolation of shift.failures joined by comma or None recorded. Add Interactive timeline heading. Escape using escapeHtml. Do not open or close template literal.
164-164 Change only __dirname to process.cwd() and omit '..' from the join.
192-192 Only replace shift.id with shift.shift_id.
208-208 Change only __dirname to process.cwd() and omit '..' from the join.
231-231 Ensure runs via await fs.mkdir('runs', {recursive:true}) then define same const logs but filter to Date.parse of timestamp after or equal shift.started_at.
236-236 Only replace shift.id with shift.shift_id.
