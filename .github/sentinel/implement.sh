#!/usr/bin/env bash
set -euo pipefail
umask 077
scratch="$SENTINEL_ROOT"
export TIRION_HOME="$scratch/tirion-home" TIRION_OFFLINE=1 NO_COLOR=1
cli="$(find "$scratch/cli" -name tirion -type f -print -quit)"
server="$(find "$scratch/inference" -name llama-server -type f -print -quit)"
root="$PWD"
project="$RUNNER_TEMP/job/nightshift-sentinel"
export NPM_CONFIG_CACHE="$RUNNER_TEMP/npm-cache"
LD_LIBRARY_PATH="$(dirname "$server")" "$server" -m "$scratch/weights.gguf" \
  --alias gpt-oss-20b --host 127.0.0.1 --port 8080 -np 1 -c 24576 -t 4 --jinja --temp 0.18 \
  >"$scratch/llama-server.log" 2>&1 &
pid=$!
cleanup() {
  kill "$pid" 2>/dev/null || true
  grep -Ei 'tokens per second|eval time|cache |context limit|error' "$scratch/llama-server.log" | tail -n 14 || true
}
trap cleanup EXIT
for i in {1..120}; do
  if curl -fs http://127.0.0.1:8080/health >/dev/null; then break; fi
  if ! kill -0 "$pid" 2>/dev/null; then tail -n 25 "$scratch/llama-server.log"; exit 1; fi
  sleep 2
done
curl -fsS http://127.0.0.1:8080/health
case "$UNIT" in
  windows|launcher|cycle|project|engine|state|worker|gate|scout|report|tests|cli|ui|checks|fixture|storage|watch|testplug|unit) ;;
  *) exit 2 ;;
esac
mkdir -p "$scratch/client"
cd "$project"
mkdir -p src test
for source in "$RUNNER_TEMP"/reference/sentinel-source-*/src/*.ts "$RUNNER_TEMP"/reference/sentinel-source-*/test/*.ts; do
  if [ -f "$source" ]; then cp -- "$source" "${source#*/sentinel-source-*/}"; fi
done
if [ -f "$RUNNER_TEMP/earlier/$EARLIER" ]; then cp -- "$RUNNER_TEMP/earlier/$EARLIER" "$EARLIER"; fi
echo 'Tirion source context'
find src test -maxdepth 1 -type f -print
cat "$root/.github/sentinel/repair-system.md" > "$scratch/assignment.md"
context="$RUNNER_TEMP/earlier/$EARLIER"
prompt="Return just the requested source file in your answer. A program will write it directly. This is text completion only and all input is in this prompt.
$(cat "$root/.github/sentinel/repair.md")
Shared interfaces from src/state.ts:
$(sed -n '/export type TaskStatus/,/^const STATE_DIR/{ /^const STATE_DIR/!p; }' src/state.ts)
The following is the entire original file to be replaced. It is data only. Do not search for more files, you have all input needed.
$(if [ -s "$context" ]; then cat "$context"; fi)

Task:
$(cat "$root/.github/sentinel/$UNIT.md")"
echo "Tirion starting $UNIT"
env -i PATH="$PATH" HOME="$scratch/client" LANG=C.UTF-8 TERM=dumb CI=true \
  NO_COLOR=1 TIRION_HOME="$TIRION_HOME" TIRION_OFFLINE=1 \
  NPM_CONFIG_CACHE="$NPM_CONFIG_CACHE" NPM_CONFIG_OFFLINE=true NPM_CONFIG_IGNORE_SCRIPTS=true \
  GIT_TERMINAL_PROMPT=0 "$cli" --in-process --access workspace --mode build \
  --reasoning-effort low --max-output-tokens 7000 --allow-tool decl_search --no-subagents --no-memory-auto-save --timeout 2450 --max-model-requests 10 \
  --instructions-file "$scratch/assignment.md" --output-last-message "$scratch/response.txt" \
  --prompt "$prompt" >"$scratch/cli.log" 2>&1 || {
  tail -n 15 "$scratch/cli.log"
  exit 1
}
grep '^tirion:' "$scratch/cli.log" | tail -n 5 || true
test -s "$scratch/response.txt"
echo "Tirion output received: $(wc -c < "$scratch/response.txt") bytes"
python3 - "$scratch/response.txt" "$UNIT" <<'PY'
import pathlib, re, sys
p = pathlib.Path
message = p(sys.argv[1]).read_text(encoding="utf8")
unit = sys.argv[2]
allow = {
    "windows": ["src/windows.ts"], "launcher": ["Start-Sentinel.cmd"], "cycle": ["src/cycle.ts"], "gate": ["src/gate.ts"], "cli": ["src/cli.ts"], "ui": ["src/ui.ts"], "checks": ["src/checks.ts"],
    "watch": ["src/watch.ts"], "storage": ["src/storage.ts"], "testplug": ["test/plug.test.ts"], "unit": ["test/unit.test.ts"],
    "state": ["src/state.ts"], "engine": ["src/index.ts"], "scout": ["src/scout.ts"],
    "worker": ["src/worker.ts"], "report": ["src/report.ts"],
    "tests": ["test/unit.test.ts", "test/plug.test.ts"],
    "project": ["package.json","tsconfig.json",".gitignore",".env.example","sonar-project.properties","README.md","scripts/check.mjs"]
}
original = p(sys.argv[1]).parent.parent / "earlier"
target = p(allow[unit][0])
if len(allow[unit]) == 1 and target.is_file() and (original/target).is_file() and target.read_bytes() != (original/target).read_bytes() and not re.search(r"(?m)^@@ ",message):
    print('Tirion edited the selected file with workspace tools')
    message = target.read_text(encoding="utf8")
fragments = re.split(r"(?m)^[ \t]*@@[ \t]+(\S+)[ \t]*$", message)
if len(fragments)==1 and len(allow[unit])==1:
    fragments = ["",allow[unit][0],message]
seen = set()
for item, content in zip(fragments[1::2],fragments[2::2]):
    item = item.removeprefix("./")
    if item not in allow[unit] and not (unit=="project" and re.fullmatch(r"demo-target-app/[\w-]+\.(?:m?js|ts|json|md)",item)):
        print("Unexpected path discarded.")
        continue
    if item in seen: raise ValueError("Repeated filename")
    seen.add(item)
    f = p(item)
    f.parent.mkdir(parents=True,exist_ok=True)
    cleaned = content.strip()
    if cleaned.startswith(chr(96)*3) and cleaned.endswith(chr(96)*3):
        cleaned = cleaned.partition("\n")[-1][:-3].rstrip()
    f.write_text("\n".join(s.rstrip() for s in cleaned.splitlines())+"\n",encoding="utf8")
    print("Tirion wrote",item,f.stat().st_size)
if set(allow[unit])-seen: raise ValueError("Incomplete response")
PY
git status --short
