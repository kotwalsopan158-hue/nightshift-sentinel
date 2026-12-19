#!/usr/bin/env bash
set -euo pipefail
umask 077
scratch="$(mktemp -d "${RUNNER_TEMP}/sentinel.XXXXXXXX")"
printf 'SENTINEL_ROOT=%s\n' "$scratch" >> "$GITHUB_ENV"
export TIRION_HOME="$scratch/tirion-home" TIRION_OFFLINE=1 NO_COLOR=1
mkdir -p "$TIRION_HOME/config" "$scratch/cli" "$scratch/inference"
cp .github/sentinel/profile.toml "$TIRION_HOME/config/user-settings.toml"

download() {
  local source="$1" file="$2" digest="$3"
  curl -fsSL --retry 1 --connect-timeout 20 --max-time 480 --speed-time 45 --speed-limit 500000 --proto '=https' --proto-redir '=https' "$source" -o "$file"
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
