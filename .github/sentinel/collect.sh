set -euo pipefail
cd "$RUNNER_TEMP/job/nightshift-sentinel"
export TIRION_HOME="$RUNNER_TEMP/scan" NO_COLOR=1 TIRION_OFFLINE=1
mkdir -p "$TIRION_HOME"
echo 'Inventory of files produced by Tirion'
git status --short --untracked-files=normal | head -n 80
if [[ -d node_modules/@omega ]]; then echo 'Disallowed dependency scope'; exit 1; fi
mkdir -p "$RUNNER_TEMP/result"
find . -type d \( -name .git -o -name node_modules -o -name .tirion -o -name runs -o -name state -o -name .github -o -name coverage -o -name dist \) -prune -o \
  -type f \( -name 'Start-Sentinel.cmd' -o -name '*.ts' -o -name '*.mts' -o -name '*.json' -o -name '*.mjs' -o -name '*.js' -o -name '*.md' -o -name '*.html' -o -name '*.css' -o -name 'LICENSE' -o -name '.gitignore' -o -name '.env.example' -o -name 'sonar-project.properties' \) -size -2M -print0 | \
  while IFS= read -r -d '' file; do
    select_unit="$UNIT"
    case "$select_unit:$file" in
      worker:./src/worker.ts|report:./src/report.ts|scout:./src/scout.ts|engine:./src/index.ts|cycle:./src/cycle.ts|gate:./src/gate.ts|windows:./src/windows.ts|state:./src/state.ts|unit:./test/unit.test.ts|testplug:./test/plug.test.ts|tests:./test/*.ts|project:./package.json|project:./README.md|project:./tsconfig.json|project:./.env.example|project:./.gitignore|project:./sonar-project.properties|project:./scripts/*|project:./demo-target-app/*|launcher:./Start-Sentinel.cmd) ;;
      *) continue ;;
    esac
    case "$file" in *credential*|*secret.json*|*auth.json*|*token.json*|*/.env.*.json) exit 2;; esac
    if [[ "$file" == */.env.example ]] && grep -qEv '^[[:space:]]*(#.*|[A-Za-z_][A-Za-z0-9_]*[[:space:]]*=[[:space:]]*)?$' "$file"; then
      echo 'Omitting non-empty environment example'; continue
    fi
    case "$file" in
      ./Start-Sentinel.cmd|./src/*|./tests/*|./test/*|./demo-target-app/*|./scripts/*|./package.json|./package-lock.json|./README.md|./LICENSE|./.env.example|./.gitignore|./sonar-project.properties|./tsconfig.json) ;;
      *) continue;;
    esac
    if [[ "$file" =~ [^a-zA-Z0-9./_-] ]]; then exit 1; fi
    cp --parents -- "$file" "$RUNNER_TEMP/result/"
  done
cd "$RUNNER_TEMP/result"
cli="$(find "$RUNNER_TEMP"/sentinel.*/cli -type f -name tirion -print -quit)"
test -x "$cli"
"$cli" secrets scan --untracked --no-progress --no-examples .
if grep -rIlE 'github_pat_[[:alnum:]_]{18,}|gh[pousr]_[[:alnum:]]{20,}|sk-[A-Za-z0-9_-]{20,}|BEGIN [A-Z ]*PRIVATE KEY|https?://[^/@ ]+:[^/@ ]+@|(SONAR_TOKEN|GITHUB_TOKEN|API_KEY)[[:space:]]*=[[:space:]]*[^[:space:]]{6,}' .; then exit 1; fi
find . -type f -printf '%P (%s bytes)\n' | sort
echo 'safe=true' >> "$GITHUB_OUTPUT"
cd "$RUNNER_TEMP/result"
echo BEGIN_SENTINEL_FILES
tar -czf - --exclude=package-lock.json . | base64 -w 1000
echo END_SENTINEL_FILES
