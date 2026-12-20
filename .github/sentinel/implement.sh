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
  --alias gpt-oss-20b --host 127.0.0.1 --port 8080 -np 1 -c 24576 -t 4 --jinja --temp 0.25 \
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
cat "$root/.github/sentinel/fragments.md" > "$scratch/assignment.md"
context="$RUNNER_TEMP/earlier/$EARLIER"
python3 - "$context" "$root/.github/sentinel/$UNIT.md" > "$scratch/request.txt" <<'REQUEST'
from pathlib import Path
import sys
src=Path(sys.argv[1]).read_text().splitlines()
print("This is a text-repair exercise on a generated file. No exploring, no edits on disk, no tools. Return only corrected fragments. Write exactly the @@ marker line provided for each fragment then its raw replacement text on subsequent lines. Preserve the indentation of code. No introductions, no enclosing code fences and no additional headers. For README.md use Markdown including the necessary embedded fences. Return each fragment, once, in order. Work in native strict TypeScript ESM Node 24, except .cmd is Windows command script and README.md is Markdown. Do not insert fake results or tokens.")
for item in Path(sys.argv[2]).read_text().strip().splitlines():
    span, requirement = item.split(" ",1)
    left,right=map(int,span.split("-"))
    assert 0<left<=right<=len(src)
    print("\nRequirement:",requirement)
    fresh=requirement.startswith("FRESH:")
    print("Write this new section only." if fresh else "Original fragment follows. Replace only this portion.")
    print("@@",span)
    if not fresh: print("\n".join(src[left-1:right]))
print("\nAnswer now. Output only corrected replacement sections with the original @@ numeric range header on its own line before every replacement.")
REQUEST
prompt="$(cat "$scratch/request.txt")"
echo "Tirion starting $UNIT"
env -i PATH="$PATH" HOME="$scratch/client" LANG=C.UTF-8 TERM=dumb CI=true \
  NO_COLOR=1 TIRION_HOME="$TIRION_HOME" TIRION_OFFLINE=1 \
  NPM_CONFIG_CACHE="$NPM_CONFIG_CACHE" NPM_CONFIG_OFFLINE=true NPM_CONFIG_IGNORE_SCRIPTS=true \
  GIT_TERMINAL_PROMPT=0 "$cli" --in-process --access workspace --mode build \
  --reasoning-effort low --max-output-tokens 7000 --allow-tool decl_search --no-subagents --no-memory-auto-save --timeout 2450 --max-model-requests 3 \
  --instructions-file "$scratch/assignment.md" --output-last-message "$scratch/response.txt" \
  --prompt "$prompt" >"$scratch/cli.log" 2>&1 || {
  tail -n 15 "$scratch/cli.log"
  exit 1
}
grep '^tirion:' "$scratch/cli.log" | tail -n 5 || true
test -s "$scratch/response.txt"
echo "Tirion output received: $(wc -c < "$scratch/response.txt") bytes"
if ( cd "$scratch" && "$cli" secrets scan --no-progress --no-examples response.txt > /dev/null ) && ! grep -qE 'github_pat_|gh[pousr]_|sk-[A-Za-z0-9_-]{18,}|BEGIN [A-Z ]*PRIVATE KEY|https?://[^/@ ]+:[^/@ ]+@|(SONAR_TOKEN|GITHUB_TOKEN|API_KEY)[[:space:]]*=[[:space:]]*[^[:space:]]{6,}' "$scratch/response.txt"; then
  echo BEGIN_TIRION_REVIEW
  base64 -w 1000 "$scratch/response.txt"
  echo END_TIRION_REVIEW
fi
python3 - "$scratch/response.txt" "$context" "$EARLIER" "$root/.github/sentinel/$UNIT.md" <<'APPLY'
import sys, re, pathlib
p=pathlib.Path
answer=p(sys.argv[1]).read_text()
src=p(sys.argv[2]).read_text().splitlines()
target=p(sys.argv[3])
expected=[item.split(" ",1)[0] for item in p(sys.argv[4]).read_text().strip().splitlines()]
parts=re.split(r'(?m)^[ \t]*@@[ \t]+(\d+-\d+)[ \t]*$',answer)
print('Requested',expected,'received',parts[1::2])
if not parts[1::2] and len(expected)==1: parts=['',expected[0],answer]
if parts[1::2]!=expected: raise ValueError("Incomplete Tirion replacement set")
for span,text in reversed(list(zip(parts[1::2],parts[2::2]))):
    a,b=map(int,span.split('-'))
    code=text.strip('\n').splitlines()
    if code and code[0].strip().startswith(chr(96)*3) and code[-1].strip()==chr(96)*3: code=code[1:-1]
    if not code or (target.suffix!='.md' and any(row.strip().startswith(chr(96)*3) for row in code)): raise ValueError("Invalid fragment")
    src[a-1:b]=[row.rstrip() for row in code]
target.parent.mkdir(exist_ok=True,parents=True)
target.write_text("\n".join(src)+"\n",encoding="utf8")
print('Applied',len(expected),'Tirion code fragments to',target)
APPLY
if [[ "$EARLIER" == *.ts || "$EARLIER" == *.mjs ]]; then node --input-type=module -e 'import {stripTypeScriptTypes} from "node:module";import {readFileSync} from "node:fs";process.stdout.write(stripTypeScriptTypes(readFileSync(process.argv[1],"utf8")))' "$EARLIER" | node --input-type=module --check; fi
git status --short
