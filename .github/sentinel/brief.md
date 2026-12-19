You are building "NightShift Sentinel" — a production-grade, crash-safe multi-agent system for the WeMakeDevs Night Shift Hackathon.

CORE GOAL:
Build an autonomous overnight developer crew on Omega that monitors a target GitHub repository for SonarQube issues, failing/flaky tests, and outdated vulnerable dependencies; delegates safe fixes headlessly to Tirion (`tirion --prompt`); verifies every change with tests and the SonarQube Quality Gate; and delivers an honest, high-signal Morning Report when the shift ends.

STRICT TECHNICAL CONSTRAINTS:

1. Runtime: Node.js 22.18+ with TypeScript (strict mode).
2. Omega Packages: Install ONLY `@future-agi/omega-core`, `@future-agi/omega-sdk`, and `@future-agi/omega-memory` from npm. NEVER install anything from the `@omega` scope.
3. Reference Architecture: Follow `github.com/future-agi/omega` patterns, specifically:
* `examples/cookbook/39-crash-safe-workflow` (disk checkpointing & exact-step resume)
* `examples/cookbook/41-nightly-scheduled-agent` (long-running 6+ hour scheduled shifts)
* `examples/cookbook/52-*` (running a coding agent like `tirion --prompt` as a worker)


4. Code Quality: Plan first before writing code. Keep all SonarQube checks passing on every commit (zero bugs, zero vulnerabilities, zero code smells, no hardcoded secrets, high test coverage).

MULTI-AGENT ARCHITECTURE (4 DISTINCT OMEGA AGENTS):

1. Scout Agent (`scout`): Queries SonarQube Cloud API for open issues/code smells/security hotspots, runs the target repo's test suite to detect flaky tests, and checks `npm audit` / outdated dependencies. Writes a prioritized job queue to persistent state.
2. Fixer Agent (`fixer`): Picks one queued task at a time on an isolated git branch (`nightshift/fix-<task-id>`). Invokes Tirion headlessly via child process (`tirion --prompt "<strict fix instructions>"`) to apply the minimal, clean fix. Never edits files directly without going through Tirion.
3. Gatekeeper Agent (`gatekeeper`): Runs lint, unit tests, and triggers/polls the SonarQube Quality Gate check on the branch. STRICT RULE: If tests fail or SonarQube Quality Gate is not `OK`, reject the branch, log the exact reason honestly, and pass feedback back to `fixer` (max 2 retries before escalating to "Needs Human Approval"). Only creates a Draft PR (or local verified patch in dry-run mode) when all checks and SonarQube pass.
4. Handover Agent (`handover`): Generates the Morning Report in two formats:
* Crisp Markdown + optional Discord/Slack webhook summary.
* Self-contained single-page HTML dashboard (`runs/morning-report.html`) showing shift duration, tasks processed, PRs ready for approval, an honest "What Went Wrong" section (skipped tasks, failed retries, exact crash/recovery timestamps), an interactive timeline from `runs/night-shift.log`, and SonarQube Quality Gate before/after status.



CRASH-SAFE PERSISTENCE ("PULL-THE-PLUG" REQUIREMENT):

* Persist workflow state atomically to disk (`state/checkpoint.json` using write-to-temp + rename).
* Track `shift_id`, `current_step_index`, `completed_task_ids`, `active_task_id`, `active_step`, and `crash_recovery_count`.
* On startup, detect an unfinished shift, log `[TIMESTAMP] [system] Detected unexpected stop. Resuming from step X of Y (skipping N completed tasks).`, and resume from the exact interrupted step without repeating finished work.
* Add `npm run test:plug-pull` that simulates a mid-task crash and verifies zero duplicate work upon restart.

6-HOUR UNATTENDED RUN & LOGGING:

* Write clean, human-readable timestamped logs to `runs/night-shift.log` and structured JSONL to `runs/night-shift.jsonl`.
* Support `--shift-hours 6` (default 6) with configurable polling intervals, rate-limit backoff, and heartbeat logs so it runs unattended for 6+ hours without stalling.
* Include a bundled realistic sample target repo in `demo-target-app/` (with intentional SonarQube issues, a flaky test, and an outdated package) so judges can test locally out-of-the-box.

DELIVERABLES:

1. Complete TypeScript source in `src/` with unit tests (`vitest` or `node:test`).
2. `.env.example` with all required variables (`SONAR_TOKEN`, `SONAR_PROJECT_KEY`, `GITHUB_TOKEN`, `TARGET_REPO_PATH`, `WEBHOOK_URL`, model config) and `.gitignore` excluding `.env` and `node_modules/`.
3. Clean `README.md` with Mermaid architecture diagram, setup & run commands, Pull-the-Plug test instructions, and AI tool disclosure (Tirion as primary).
4. `sonar-project.properties` and MIT `LICENSE`.

EXECUTION ORDER:
Step 1: Output a concise implementation plan and folder structure first, then wait for approval.
Step 2: Scaffold the project, install packages, and configure TypeScript + SonarQube.
Step 3: Implement crash-safe state persistence and logging with passing unit tests.
Step 4: Implement the 4 Omega agents and `demo-target-app/`.
Step 5: Run all tests, fix any SonarQube issues, and run a local Pull-the-Plug test.
