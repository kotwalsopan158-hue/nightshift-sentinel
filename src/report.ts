import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import type { Shift, Task } from './state.ts';

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeMarkdown(str: string): string {
  return str
    .replace(/\\/g, '\\\\')
    .replace(/\*/g, '\\*')
    .replace(/_/g, '\\_')
    .replace(/`/g, '\\`')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function formatDuration(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return `${hours}h ${minutes}m ${seconds}s`;
}

async function readLogs(): Promise<Array<{ timestamp: string; agent: string; message: string }>> {
const logPath = join(process.cwd(), 'runs', 'night-shift.log');
  try {
    const data = await fs.readFile(logPath, 'utf8');
    const lines = data.split(/\r?\n/).filter(Boolean);
    const entries: Array<{ timestamp: string; agent: string; message: string }> = [];
    const regex = /^\[(.+?)\] \[(.+?)\] (.*)$/;
    for (const line of lines) {
      const m = line.match(regex);
      if (m) {
        entries.push({ timestamp: m[1], agent: m[2], message: m[3] });
      }
    }
    return entries;
  } catch {
    return [];
  }
}

async function generateHtmlReport(shift: Shift, logs: Array<{ timestamp: string; agent: string; message: string }>): Promise<void> {
  const durationMs = Date.now() - shift.started_at;
  const durationStr = formatDuration(durationMs);
  const startDate = new Date(shift.started_at).toISOString();
  const deadlineDate = new Date(shift.deadline).toISOString();

  const agentSet = new Set<string>();
  logs.forEach((e) => agentSet.add(e.agent));
  const agents = Array.from(agentSet).sort();

  const taskRows = shift.tasks.map((t: Task) => {
    const status = t.status ?? 'queued';
    const branch = t.branch ? escapeHtml(t.branch) : '';
    const reason = t.reason ? escapeHtml(t.reason) : '';
    const pr = t.pr ? escapeHtml(t.pr) : '';
    const patch = t.patch ? escapeHtml(t.patch) : '';
    const analysisId = t.analysisId ? escapeHtml(t.analysisId) : '';
    return `<tr>
      <td>${escapeHtml(t.id)}</td>
      <td>${escapeHtml(t.kind)}</td>
      <td>${escapeHtml(t.title)}</td>
      <td>${escapeHtml(t.detail)}</td>
      <td>${t.priority}</td>
      <td>${branch}</td>
      <td>${status}</td>
      <td>${reason}</td>
      <td>${pr}</td>
      <td>${patch}</td>
      <td>${analysisId}</td>
    </tr>`;
  }).join('\n');

  const logRows = logs.map((e) => {
    return `<tr>
      <td>${escapeHtml(e.timestamp)}</td>
      <td>${escapeHtml(e.agent)}</td>
      <td>${escapeHtml(e.message)}</td>
    </tr>`;
  }).join('\n');

  const htmlContent = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Morning Report</title>
<style>
  body{font-family:Arial,Helvetica,sans-serif;background:#0a1128;color:#f5f5f5;margin:0;padding:0;}
  h1{background:#ff9a56;color:#0a1128;padding:1rem;margin:0;}
  .container{padding:1rem;}
  table{width:100%;border-collapse:collapse;margin-bottom:1rem;}
  th,td{border:1px solid #444;padding:0.5rem;text-align:left;}
  th{background:#1e2a47;}
  tr:nth-child(even){background:#16213e;}
  .filter{margin-bottom:1rem;}
  .filter input{padding:0.5rem;width:100%;max-width:400px;}
  @media (prefers-reduced-motion: reduce){*{transition:none!important;}}
</style>
</head>
<body>
<h1>Morning Report</h1>
<div class="container">
<p><strong>Shift ID:</strong> ${escapeHtml(shift.shift_id)}</p>
<p><strong>Tasks:</strong> ${shift.completed_task_ids.length}</p>
<p><strong>Gate before to after:</strong> ${escapeHtml(shift.before)} → ${escapeHtml(shift.after)}</p>
<p><strong>Recovery count:</strong> ${shift.crash_recovery_count}</p>
  <p><strong>Started:</strong> ${escapeHtml(startDate)}</p>
  <p><strong>Deadline:</strong> ${escapeHtml(deadlineDate)}</p>
  <p><strong>Duration:</strong> ${escapeHtml(durationStr)}</p>
  <p><strong>Target:</strong> ${escapeHtml(shift.target)}</p>
  <h2>Agents</h2>
  <ul>${agents.map(a => `<li>${escapeHtml(a)}</li>`).join('')}</ul>
  <h2>Tasks</h2>
  <table>
    <thead>
      <tr>
        <th>ID</th><th>Kind</th><th>Title</th><th>Detail</th><th>Priority</th><th>Branch</th><th>Status</th><th>Reason</th><th>PR</th><th>Patch</th><th>Analysis ID</th>
      </tr>
    </thead>
    <tbody>
      ${taskRows}
    </tbody>
  </table>
<h2>What Went Wrong</h2>
<p>${escapeHtml(shift.failures.length ? shift.failures.join(', ') : 'None recorded')}</p>
<h2>Interactive timeline</h2>
  <div class="filter"><input type="text" id="logFilter" placeholder="Filter by agent or message"></div>
  <table id="logTable">
    <thead>
      <tr><th>Timestamp</th><th>Agent</th><th>Message</th></tr>
    </thead>
    <tbody>
      ${logRows}
    </tbody>
  </table>
</div>
<script>
  (function(){
    const filterInput = document.getElementById('logFilter');
    const table = document.getElementById('logTable').getElementsByTagName('tbody')[0];
    filterInput.addEventListener('input', function(){
      const filter = this.value.toLowerCase();
      Array.from(table.rows).forEach(row=>{
        const agent = row.cells[1].textContent.toLowerCase();
        const msg = row.cells[2].textContent.toLowerCase();
        row.style.display = (agent.includes(filter) || msg.includes(filter)) ? '' : 'none';
      });
    });
  })();
</script>
</body>
</html>`;

const htmlPath = join(process.cwd(), 'runs', 'morning-report.html');
  await fs.writeFile(htmlPath, htmlContent, 'utf8');
}

async function generateMarkdownReport(shift: Shift, logs: Array<{ timestamp: string; agent: string; message: string }>): Promise<void> {
  const durationMs = Date.now() - shift.started_at;
  const durationStr = formatDuration(durationMs);
  const startDate = new Date(shift.started_at).toISOString();
  const deadlineDate = new Date(shift.deadline).toISOString();

  const agentSet = new Set<string>();
  logs.forEach((e) => agentSet.add(e.agent));
  const agents = Array.from(agentSet).sort();

  const taskLines = shift.tasks.map((t: Task) => {
    const status = t.status ?? 'queued';
    const branch = t.branch ? escapeMarkdown(t.branch) : '';
    const reason = t.reason ? escapeMarkdown(t.reason) : '';
    const pr = t.pr ? escapeMarkdown(t.pr) : '';
    const patch = t.patch ? escapeMarkdown(t.patch) : '';
    const analysisId = t.analysisId ? escapeMarkdown(t.analysisId) : '';
    return `- **${escapeMarkdown(t.id)}** (${escapeMarkdown(t.kind)}): ${escapeMarkdown(t.title)} – ${escapeMarkdown(t.detail)} (Priority ${t.priority})${branch ? `, Branch: ${branch}` : ''}${status ? `, Status: ${status}` : ''}${reason ? `, Reason: ${reason}` : ''}${pr ? `, PR: ${pr}` : ''}${patch ? `, Patch: ${patch}` : ''}${analysisId ? `, Analysis ID: ${analysisId}` : ''}`;
  }).join('\n');

  const logLines = logs.map((e) => `- [${escapeMarkdown(e.timestamp)}] [${escapeMarkdown(e.agent)}] ${escapeMarkdown(e.message)}`).join('\n');

  const markdownContent = `# Morning Report

**Shift ID:** ${escapeMarkdown(shift.shift_id)}
**Started:** ${escapeMarkdown(startDate)}
**Deadline:** ${escapeMarkdown(deadlineDate)}
**Duration:** ${escapeMarkdown(durationStr)}
**Target:** ${escapeMarkdown(shift.target)}

## Agents
${agents.map(a => `- ${escapeMarkdown(a)}`).join('\n')}

## Tasks
${taskLines}

## Logs
${logLines}
`;

const mdPath = join(process.cwd(), 'runs', 'morning-report.md');
  await fs.writeFile(mdPath, markdownContent, 'utf8');
}

async function postWebhook(summary: string): Promise<void> {
  const url = process.env.WEBHOOK_URL;
  if (!url) return;
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: summary }),
      signal: controller.signal,
    });
    clearTimeout(timeout);
  } catch {
    // ignore failures
  }
}

export async function handover(shift: Shift): Promise<void> {
await fs.mkdir('runs', {recursive:true});
const logs = (await readLogs()).filter(l => Date.parse(l.timestamp) >= shift.started_at);

  await generateHtmlReport(shift, logs);
  await generateMarkdownReport(shift, logs);

const summary = `Shift ${shift.shift_id} completed. Duration ${formatDuration(Date.now() - shift.started_at)}.`;
  if (!shift.dryRun) {
    await postWebhook(summary);
  }
}
