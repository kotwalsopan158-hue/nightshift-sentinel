Build a crash‑safe, 6‑hour NightShift Sentinel that monitors a target GitHub repo for SonarQube issues, flaky tests, and outdated dependencies, automatically applies safe fixes via Tirion, verifies them, and generates a morning report.

Constraints

* Node.js 22.18+ with strict TypeScript.
* Only `@future-agi/omega-core`, `@future-agi/omega-sdk`, `@future-agi/omega-memory` may be installed from npm.
* Follow the reference architecture examples 39, 41, and 52 from `future‑agi/omega`.
* Zero SonarQube violations (bugs, vulnerabilities, code‑smells, hardcoded secrets).
* Persist workflow state atomically in `state/checkpoint.json`.
* Log to `runs/night‑shift.log` (human‑readable) and `runs/night‑shift.jsonl` (structured).
* Include a bundled demo repo in `demo‑target‑app/`.
* Provide `.env.example`, `README.md`, `sonar‑project.properties`, `LICENSE`.
* All tests must pass with high coverage (Vitest or node:test).

High‑level steps

1. **Project scaffold** – Create `src/` with four agent modules (`ScoutAgent.ts`, `FixerAgent.ts`, `GatekeeperAgent.ts`, `HandoverAgent.ts`), `state/`, `runs/`, `demo‑target‑app/`, and configuration files.
2. **TypeScript & tooling setup** – `tsconfig.json`, `vitest.config.ts`, ESLint, Prettier, and SonarQube config.
3. **Crash‑safe state persistence** – Implement `StateManager` that writes to a temp file and renames to `state/checkpoint.json`.
4. **Logging infrastructure** – `Logger` singleton that writes to both log files.
5. **Omega agent implementation** – Each agent implements `OmegaAgent` interface, uses `StateManager` and `Logger`.
   * `ScoutAgent` queries SonarQube API, runs `npm test` (detect flaky tests via `--runInBand --detectOpenHandles`), and `npm audit`/`npm outdated`.
   * `FixerAgent` creates a branch, runs `tirion --prompt` with strict instructions, records the branch.
   * `GatekeeperAgent` runs `npm run lint`, `npm test`, polls SonarQube Quality Gate; rejects on failure, retries up to 2 times.
   * `HandoverAgent` aggregates run data, builds Markdown report, generates `runs/morning‑report.html`.
6. **Shift orchestration** – `index.ts` orchestrates agents, respects shift hours, polls at configurable intervals, writes heartbeats.
7. **Demo target repo** – Add intentional SonarQube issues, a flaky test, and an outdated dependency.
8. **Testing & CI** – Unit tests for each agent and helper, integration test for crash‑safe resume (`npm run test:plug‑pull`).
9. **Documentation** – `README.md` with architecture diagram (Mermaid), setup/run instructions, Pull‑the‑Plug test.
10. **Release artifacts** – `sonar-project.properties`, MIT `LICENSE`, `.env.example`.

Acceptance criteria

* All tests pass locally (`npm test`).
* SonarQube scan reports 0 bugs, vulnerabilities, code‑smells, secrets.
* `npm run test:plug-pull` simulates a crash and upon restart no duplicate work occurs.
* A 6‑hour unattended run completes successfully and produces a complete morning report.
* All generated files (`state/checkpoint.json`, `runs/*`, `demo‑target‑app/`) are present and correct.

Deliverables

* `src/` with four agent implementations and supporting modules.
* `state/`, `runs/`, `demo‑target‑app/` directories.
* Configuration files: `.env.example`, `tsconfig.json`, `vitest.config.ts`, `.eslintrc.json`, `.prettierrc`, `sonar-project.properties`.
* `README.md`, `LICENSE`.

Carry out in: **Build** – this plan requires creating and editing source files, installing dependencies, and setting up the repository structure.
