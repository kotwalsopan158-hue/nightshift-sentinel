# NightShift Sentinel

NightShift Sentinel is a Node repository guardian that applies seven Omega duties over a configurable six‑hour shift, handling triage, verified local fixes, and escalation.

## Quick start

```bash
# Node 22.18+ is required
npm ci --ignore-scripts
npm run demo
# Open the generated report
open runs/morning-report.html
```

On Windows, double-click Start-Sentinel.cmd to run the demo and open the dashboard.

## Testing

```bash
npm test
npm run test:plug-pull
```

`npm run test:plug-pull` starts the real demo process, kills it mid‑work, restarts from `state/checkpoint.json`, and verifies that no replay occurs.

## Production run

```bash
npm start -- --shift-hours 6 --poll-seconds 300 --dry-run
```

- `--dry-run` runs in isolated worktrees, local commits and verified patches.
- `--publish` creates draft PRs only after tests and gate OK.
- `--once` performs a single sweep.
- `AI_TRIAGE=1` enables Tirion ranking.

## Duties

NightShift Sentinel uses the following Omega SDK duty names:

- `scout`
- `flakes`
- `dependencies`
- `triage`
- `fixer`
- `gatekeeper`
- `handover`

```mermaid
flowchart TD
  scout --> flakes
  flakes --> dependencies
  dependencies --> triage
  triage --> fixer
  fixer --> gatekeeper
  gatekeeper --> handover
gatekeeper -->|Retry up to twice| fixer
  gatekeeper -->|failure| human
```

After two failed retries the item is sent to a human for review. Demo tasks require human review because they skip the live quality gate.

## Real mode

When running in real mode, the following environment variables must be set:

- `TARGET_REPO_PATH`
- `SONAR_PROJECT_KEY`
- `SONAR_ORGANIZATION`
- `SONAR_TOKEN`

The project also requires `sonar-scanner`, the Tirion CLI, and authentication credentials. The `--publish` option will create a verified draft PR using `GITHUB_REPOSITORY` and `GITHUB_TOKEN`.

## Logs

All runtime logs are written to:

- `runs/night-shift.log` (plain text)
- `runs/night-shift.jsonl` (JSON Lines)
- `runs/morning-report.html` (HTML)
- `runs/morning-report.md` (Markdown)

## AI Disclosure

The primary code author is the Tirion CLI. OpenAI’s `gpt-oss-20b` model is served through `llama.cpp`. Codex was used for coordination and testing. No Vortex or other third‑party AI services are involved.
