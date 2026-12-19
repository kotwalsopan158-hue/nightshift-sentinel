#!/usr/bin/env bash
set -euo pipefail
umask 077
scratch="$(mktemp -d "${RUNNER_TEMP}/sentinel.XXXXXXXX")"
export TIRION_HOME="$scratch/tirion-home" TIRION_OFFLINE=1 NO_COLOR=1
mkdir -p "$TIRION_HOME/config" "$scratch/cli" "$scratch/inference"
cp .github/sentinel/profile.toml "$TIRION_HOME/config/user-settings.toml"

download() {
  local source="$1" file="$2" digest="$3"
  curl -fsSL --retry 3 --connect-timeout 30 --max-time 600 --proto '=https' --proto-redir '=https' "$source" -o "$file"
  printf '%s  %s\n' "$digest" "$file" | sha256sum --check -
}

echo 'Installing the pinned Tirion CLI for this job'
download "https://github.com/tirioncode/tirion/releases/download/v0.5.0.983/tirion-x86_64-unknown-linux-musl.tar.gz" \
  "$scratch/cli.tgz" "1f6485f557e6669a2d766d57c0500490cc8fe2ecbd40a606ba7b7773d5b0529e"
tar -xzf "$scratch/cli.tgz" -C "$scratch/cli"
rm -- "$scratch/cli.tgz"
cli="$(find "$scratch/cli" -name tirion -type f -print -quit)"
test -x "$cli"
"$cli" --version
"$cli" config validate

echo 'Preparing llama.cpp on loopback'
download "https://github.com/ggml-org/llama.cpp/releases/download/b13492/llama-b13492-bin-ubuntu-x64.tar.gz" \
  "$scratch/inference.tgz" "2e1998e92089a3a73d70e1123cabbfcf912645329e043615ca2d1359d1241873"
tar -xzf "$scratch/inference.tgz" -C "$scratch/inference"
rm -- "$scratch/inference.tgz"
server="$(find "$scratch/inference" -name llama-server -type f -print -quit)"
test -x "$server"
echo 'Downloading the official GGUF conversion of the OpenAI open-weight model'
df -h "$scratch"
download 'https://huggingface.co/ggml-org/gpt-oss-20b-GGUF/resolve/41e8a94d15d62070b36cf4553a0250717ecf46b8/gpt-oss-20b-MXFP4.gguf' \
  "$scratch/weights.gguf" '27cd6c432c7672cb812a92f611cf3ba7bbc35928262bb1e1253ff4ee6ae35901'
LD_LIBRARY_PATH="$(dirname "$server")" "$server" -m "$scratch/weights.gguf" \
  --alias gpt-oss-20b --host 127.0.0.1 --port 8080 -np 1 -c 24576 -t 4 --jinja \
  >"$scratch/llama-server.log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
for i in {1..120}; do
  if curl -fs http://127.0.0.1:8080/health >/dev/null; then break; fi
  if ! kill -0 "$pid" 2>/dev/null; then tail -n 25 "$scratch/llama-server.log"; exit 1; fi
  sleep 2
done
curl -fsS http://127.0.0.1:8080/health
echo 'Requesting the first implementation plan only'
"$cli" --in-process --access workspace --no-subagents --no-memory-auto-save \
  --mode plan --session-id sentinel-plan --timeout 1500 --max-model-requests 8 \
  --extra-instructions 'Only produce the requested concise plan and folder tree. Name the three exact packages, four primary agents, atomic state/checkpoint.json and runs/night-shift.log. Include dedicated Omega agents for AI triage, dependency analysis and flake analysis, genuine AI evidence summaries and an accessible dashboard. Use SonarQube Cloud without Vortex. Do not modify files or run commands. Wait for approval.' \
  --output-last-message "$scratch/plan.md" --prompt "$(cat .github/sentinel/brief.md)"
test -s "$scratch/plan.md"
git status --short
test -z "$(git status --porcelain)"
