#!/usr/bin/env bash
set -euo pipefail
source /etc/os-release
[[ "$ID" == debian ]] || { echo "Unsupported Debian target: $ID" >&2; exit 1; }
export DEBIAN_FRONTEND=noninteractive
install -d -m 1777 /tmp
# Retry transient archive failures, and make `apt-get update` fail when an index
# cannot be fetched instead of warning and failing later with "no installation
# candidate".
cat > /etc/apt/apt.conf.d/80openinspect-network <<'APT'
Acquire::Retries "5";
Acquire::http::Timeout "30";
Acquire::https::Timeout "30";
APT::Update::Error-Mode "any";
APT
apt-get update
apt-get install -y --no-install-recommends git curl build-essential ca-certificates gnupg openssh-client jq unzip \
  passwd adduser sysvinit-utils procps util-linux xz-utils ffmpeg xvfb fluxbox x11vnc \
  websockify novnc libnss3 libnspr4 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 \
  libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libgbm1 libasound2 \
  libpango-1.0-0 libcairo2
curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg -o /usr/share/keyrings/githubcli-archive-keyring.gpg
printf '%s\n' 'deb [arch=amd64 signed-by=/usr/share/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main' > /etc/apt/sources.list.d/github-cli.list
apt-get update
apt-get install -y --no-install-recommends gh
