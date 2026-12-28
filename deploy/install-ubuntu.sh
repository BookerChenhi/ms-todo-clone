#!/usr/bin/env bash
set -euo pipefail
# Compatibility wrapper pointing to deploy/self-hosted/install-ubuntu.sh
exec bash "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/self-hosted/install-ubuntu.sh" "$@"
