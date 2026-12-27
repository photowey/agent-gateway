#!/usr/bin/env bash
set -eu
script_dir="$(cd "$(dirname "$0")" && pwd)"
exec node "$script_dir/gateway-cli.js" autostart "$@"
