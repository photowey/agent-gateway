# Agent Gateway

**English** | [简体中文](README.zh_CN.md)

A lightweight local gateway for Codex with a dashboard for managing upstreams. Supports Linux, macOS, and Windows with Node.js 22.13.0 or later.

## Getting started

```sh
npm install -g @happycoding-ai/agent-gateway
```

If you have a legacy `config.json`, [import it](#migrate-from-json) before starting the gateway.

```sh
aga serve
```

1. Open the [dashboard](http://127.0.0.1:8899). Sign in with `admin/admin` and change the management password in **Account settings**.
2. In **Upstreams**, add the provider's base URL and API key, then choose **Set active**.
3. In `~/.codex/config.toml` (typically `%USERPROFILE%\.codex\config.toml` on Windows), set the active provider's `base_url` and open a new Codex session.

```toml
base_url = "http://127.0.0.1:8899/v1"
```

### CLI commands

Run these commands from any directory after a global install. `agent-gateway` and `aga` are interchangeable.

| Command | Purpose |
| --- | --- |
| `aga serve` or `aga` | Run in the foreground. Press Ctrl+C to stop |
| `aga start` | Start the gateway in the background if needed |
| `aga import [config.json]` | Import legacy configuration into a new SQLite database |
| `aga upgrade` | Check npm for a newer release and update the active global installation |
| `aga hook install` | Register or update the Codex startup hooks |
| `aga hook uninstall` | Remove the gateway's Codex startup hooks |
| `aga autostart install` | Register or update startup at system login for the current user |
| `aga autostart status` | Check the Codex hook, login startup, and gateway health |
| `aga autostart uninstall` | Stop and remove the system-managed service |
| `aga --help` | Show CLI help |
| `aga --version` | Show the installed version |

`aga upgrade` checks the configured npm registry's `latest` tag. The running gateway picks up the new version after a restart. For versions without this command, use `npm install -g @happycoding-ai/agent-gateway@latest`.

## Local data

The default runtime directory is `~/.agent-gateway/codex/` (`%USERPROFILE%\.agent-gateway\codex` on Windows).

| Environment variable | Default | Purpose |
| --- | --- | --- |
| `AGENT_GATEWAY_HOME` | `~/.agent-gateway` | Root directory for all gateways |
| `AGENT_GATEWAY_CODEX_HOME` | `$AGENT_GATEWAY_HOME/codex` | Codex gateway runtime directory |
| `AGENT_GATEWAY_CODEX_DB` | `$AGENT_GATEWAY_CODEX_HOME/app.db` | SQLite database path |
| `AGENT_GATEWAY_CODEX_CONFIG` | `$AGENT_GATEWAY_CODEX_HOME/config.json` | Default legacy file for `aga import` and for first startup |
| `AGENT_GATEWAY_CODEX_PORT` | `8899` | Local listening port |

Relative paths resolve from the working directory. Assign a separate database path to each independent instance.

- `app.db` stores settings, encrypted upstream keys, and the dashboard password hash.
- `keys.db` holds the encryption key. Keep it private and back it up separately from `app.db`. For a custom database filename, the key database is named `<filename>.keys.db`. npm installation or the first startup provisions the key.
- `logs/gateway.log` holds request logs. Rotation keeps one previous file. An optional `index.html` replaces the dashboard.

### Migrate from JSON

Stop the old gateway, then run `aga import` before starting the new one. Pass a path to use a file outside the runtime directory.

```sh
aga import /path/to/config.json
```

Quote paths that contain spaces. Import keeps the source JSON files, encrypts upstream keys, and imports the credentials in `web-auth.json` when it is beside the source.

The target must be an uninitialized database. To import into a separate database, set `AGENT_GATEWAY_CODEX_DB` for both the import and subsequent starts. First startup also imports legacy files found in the runtime directory.

### Running on a different port

Set the port before starting and update the port in Codex's `base_url`.

```bash
# Linux / macOS
export AGENT_GATEWAY_CODEX_PORT=9000
aga start
```

```powershell
# Windows PowerShell
$env:AGENT_GATEWAY_CODEX_PORT = "9000"
aga start
```

```bat
rem Windows CMD
set "AGENT_GATEWAY_CODEX_PORT=9000"
aga start
```

## Background operation and automatic startup

- `aga hook install` starts the gateway on demand. It registers `SessionStart` and `UserPromptSubmit` so prompts also work in a session Codex already has loaded. Rerun it after upgrading or changing the saved paths or port. Review new hooks in Codex if prompted.
- `aga autostart install` starts the gateway at login for the current user. Linux uses a systemd user service, macOS uses a LaunchAgent, and Windows uses Task Scheduler. On Linux, enabling systemd lingering also allows startup before login.
- `aga autostart status` checks both startup methods and the port. `aga start` and the hooks reuse a healthy gateway.

## Routing and logs

- Manual mode uses the active upstream. Automatic mode can try the next enabled upstream after a connection failure, a response-header timeout, or HTTP 5xx.
- The gateway forwards SSE as it arrives. Retries are limited to attempts that have yet to relay a response to the client.
- The upstream base URL should include the provider's version prefix when required. Both `/v1/responses` and `/responses` are accepted.
- The request log keeps 1,000 entries by default. Change retention in **Gateway settings**. Upstream errors include up to 64 KiB of uncompressed response text with recognized credentials redacted.
- **Overview** summarizes retained HTTP responses over 1 or 24 hours. `GET /healthz` checks gateway availability without contacting an upstream.

## Legacy configuration example

```json
{
  "active": "u1",
  "upstreams": [
    {
      "id": "u1",
      "name": "Primary",
      "base_url": "https://api.example.com/v1",
      "api_key": "",
      "enabled": true
    }
  ]
}
```

## Development and publishing

```sh
make install
make start
```

You can also run `npm ci`, `npm run build`, and `npm start` directly. After building, use `node scripts/gateway-cli.js` in place of `aga` to run the CLI from source. The npm package exports [`createGateway`](https://github.com/photowey/agent-gateway/blob/main/src/app.ts). See the [management API handler](https://github.com/photowey/agent-gateway/blob/main/src/api/handler.ts) for endpoint details.

Run `make` or `make help` to list the available commands.

- `make release-check` runs type checks and tests, then previews the npm release.
- `make pack` creates the tarball in the repository root. `make pack-dry-run` lists its files.
- `make publish` publishes the version in `package.json` to `https://registry.npmjs.org/`. Publish previews use the same registry. To change it or select a tag, pass `REGISTRY=<url>` or `TAG=next` to both `make release-check` and `make publish`.
