set -euo pipefail
umask 077
root="$PWD"
export NPM_CONFIG_CACHE="$RUNNER_TEMP/npm-cache" NPM_CONFIG_IGNORE_SCRIPTS=true
export NPM_CONFIG_FUND=false NPM_CONFIG_AUDIT=false
mkdir -p "$RUNNER_TEMP/review" "$RUNNER_TEMP/job"
project="$RUNNER_TEMP/job/nightshift-sentinel"
git init -q "$project"
git -C "$project" fetch --depth 1 --quiet https://github.com/kotwalsopan158-hue/nightshift-sentinel.git ee0660d6a663e275c4cbe4352742912a06f64539
git -C "$project" checkout -q --detach FETCH_HEAD
test "$(git -C "$project" rev-parse HEAD)" = 'ee0660d6a663e275c4cbe4352742912a06f64539'
echo 'Node runtime'
node -v
cd "$project"
npm install --no-save --no-package-lock --ignore-scripts --no-fund --no-audit \
  @future-agi/omega-core@1.5.0 @future-agi/omega-sdk@1.5.0 @future-agi/omega-memory@1.5.0
test ! -d node_modules/@omega
mkdir "$project/.reference"
cd "$root"
for sample in 01-first-agent 39-crash-safe-workflow 41-nightly-scheduled-agent 52-supervise-cli-subagents; do
  curl -fsSL --retry 2 --max-time 60 "https://raw.githubusercontent.com/future-agi/omega/2667d57fc78dc391285ca84d252905fde6543d43/examples/cookbook/$sample/index.mjs" -o "$project/.reference/$sample.txt"
done
