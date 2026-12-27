#!/usr/bin/env bash
# Resolve directories and the port through src/config/environment.js.
set -eu
script_dir="$(cd "$(dirname "$0")" && pwd)"
exec node "$script_dir/gateway-cli.js" install-macos "$@"
