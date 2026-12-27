# Agent Gateway

**English** | [简体中文](README.zh_CN.md)

Agent Gateway is a lightweight local gateway for Codex. Add, test, and switch upstreams from the dashboard. It listens on `127.0.0.1` and runs on Linux, macOS, and Windows with Node.js 22.13.0 or later. The installed package has no runtime npm dependencies.

## Getting started

Install from npm. The package provides both `agent-gateway` and `aga`.

```sh
npm install -g @happycoding-ai/agent-gateway
aga
```

To run from a source checkout, install the development dependencies and build first.

```sh
npm ci
npm run build
npm start
```

1. Open the [dashboard](http://127.0.0.1:8899). The dashboard prefills `admin/admin` while the default password is in use. Change it in **Account settings**. This password protects the dashboard and management API. The gateway sends the configured API key upstream when proxying Codex requests.
2. In **Upstreams**, add the provider's base URL and API key, then choose **Set active**.
3. In `~/.codex/config.toml` (typically `%USERPROFILE%\.codex\config.toml` on Windows), set the active provider's `base_url` and open a new Codex session.

```toml
base_url = "http://127.0.0.1:8899/v1"
```

Once Codex is connected, switch upstreams from the dashboard. The language menu switches between Simplified Chinese and English and remembers your choice.

### Request statistics

**Overview** shows completed requests, the share of HTTP 2xx responses, and average time to response headers and completion. Switch between 1-hour and 24-hour views to see traffic by upstream.

The dashboard counts final upstream HTTP responses recorded in the retained logs. Retries count once, under the upstream that returned the final response. Connection failures and interrupted responses do not contribute to these statistics.

## Node.js project structure

The CLI, server, and web frontend use TypeScript. The build produces Node.js entry points and static web assets.

| Command | Purpose |
| --- | --- |
| `npm start` | Run in the foreground. Press Ctrl+C to stop |
| `npm run dev` | Use Node's `--watch` mode to restart when a loaded JavaScript file changes |
| `npm run start:background` | Check the local service and start it in the background if needed |
| `npm run hook:install` | Register or update the Codex SessionStart hook |
| `npm run hook:uninstall` | Remove the gateway's SessionStart command |
| `npm run autostart:install` | Register or update login startup for the current user |
| `npm run autostart:status` | Check hook registration, managed service status, and the local port |
| `npm run autostart:uninstall` | Stop and remove the managed service |
| `npm test` | Run unit, integration, and platform tests |

```text
cli/gateway-cli.ts     CLI entry point
scripts/autostart/     Adapters for systemd, Task Scheduler, and launchd
src/agents/codex/      Codex routing, request enrichment, probes, and hooks
src/server.ts          Process startup and port binding
src/http/              HTTP routing, authentication, and static assets
src/api/               Management API, upstream settings, and probes
src/proxy/             Routing and response forwarding
src/logger.ts          Request logs and rotation
web/                   TypeScript dashboard, login page, and translations
public/                HTML templates and static assets
test/                  Unit and integration tests
```

Start with the [HTTP entry point](src/http/router.ts) to trace a request. `/api/*` goes to the [management API](src/api/handler.ts). `/v1/*` and `/responses` go to the [proxy](src/proxy/handler.ts). See [routing.ts](src/proxy/routing.ts) for upstream order, [request-body.ts](src/agents/codex/request-body.ts) for cache enrichment, and [response.ts](src/proxy/response.ts) for SSE and token counts.

The npm package includes TypeScript declarations for `createGateway` and its `GatewayOptions`. Give it a runtime directory and start the returned HTTP server. The optional `dbPath` sets a custom SQLite path, `configPath` selects a legacy JSON file for the initial import, and `writeLog` receives log lines.

```ts
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createGateway, HOST } from '@happycoding-ai/agent-gateway';

const server = createGateway({
  home: join(homedir(), '.agent-gateway', 'codex-example'),
});
server.listen(8900, HOST);
// Call server.close() when finished.
```

## Runtime directory and environment variables

The CLI and startup scripts use the path rules in [environment.ts](src/config/environment.ts). The default runtime directory is `~/.agent-gateway/codex/`.

| Environment variable | Default | Purpose |
| --- | --- | --- |
| `AGENT_GATEWAY_HOME` | `~/.agent-gateway` | Root directory for all gateways |
| `AGENT_GATEWAY_CODEX_HOME` | `$AGENT_GATEWAY_HOME/codex` | Codex gateway runtime directory |
| `AGENT_GATEWAY_CODEX_DB` | `$AGENT_GATEWAY_CODEX_HOME/app.db` | SQLite database path |
| `AGENT_GATEWAY_CODEX_CONFIG` | `$AGENT_GATEWAY_CODEX_HOME/config.json` | Legacy configuration to import on first startup |
| `AGENT_GATEWAY_CODEX_PORT` | `8899` | Local listening port |

When you set only the root directory, the Codex runtime directory follows it. Set a different database path for each independent gateway instance that shares a runtime directory. Absolute paths and `~/` are supported. Relative paths resolve from the directory where you run the command.

| Platform | Default runtime directory |
| --- | --- |
| Windows | `%USERPROFILE%\.agent-gateway\codex` |
| Linux | `/home/<user>/.agent-gateway/codex` |
| macOS | `/Users/<user>/.agent-gateway/codex` |

```text
~/.agent-gateway/
└── codex/
    ├── app.db            Settings, upstreams, encrypted API keys, and salted Web password hash
    ├── keys.db           Master key used to decrypt the upstream API keys
    ├── index.html        Optional custom dashboard
    └── logs/
        ├── gateway.log       Startup and request logs
        ├── gateway.log.1     Previous request log file
        └── gateway.err.log   Process error log
```

### SQLite files and upgrades

The npm install hook generates a random 32-byte master key. If install scripts are skipped, the first startup generates it. Reinstalls and restarts reuse it. The key database sits beside the settings database. It is named `keys.db` for `app.db`, or `<filename>.keys.db` for another filename.

On Linux and macOS, new database files have owner-only permissions. Keep `keys.db` private and back it up separately from `app.db`. Anyone with both files can decrypt the upstream API keys. If the key database for existing credentials is missing or mismatched, startup fails.

For a JSON upgrade, stop the old process. If you used `~/.gateway/codex/`, copy the legacy files you want to import to `~/.agent-gateway/codex/` before starting the new version. The first startup imports `config.json` and `web-auth.json` in one transaction, preserving the active upstream, upstream order, and password. The original files stay available for recovery. Keep any legacy `config.json` with plaintext keys private. Subsequent starts load settings from `app.db`.

### Running on a different port

For a source checkout, set the runtime root and port before starting the gateway. With an installed package, use `aga start` in place of the script.

```bash
# Linux / macOS
export AGENT_GATEWAY_HOME="$HOME/agent-data"
export AGENT_GATEWAY_CODEX_PORT=9000
./scripts/auto-start.sh
```

```powershell
# Windows PowerShell
$env:AGENT_GATEWAY_HOME = "$HOME\agent-data"
$env:AGENT_GATEWAY_CODEX_PORT = "9000"
.\scripts\auto-start.cmd
```

```bat
rem Windows CMD
set "AGENT_GATEWAY_HOME=%USERPROFILE%\agent-data"
set "AGENT_GATEWAY_CODEX_PORT=9000"
scripts\auto-start.cmd
```

After changing the port, update the port in the Codex `base_url` too. The gateway reads environment variables at startup. Replace legacy variable names with the names in the table above. If you move the project, switch Node.js versions, or change the startup configuration, rerun the relevant install command to update the stored absolute paths and port.

## Background operation and automatic startup

**Start on demand with Codex.** Run `aga hook install` after installing the npm package, or `npm run hook:install` from source. When Codex starts a session, it runs the SessionStart command in `~/.codex/hooks.json`. Use `aga start` or `npm run start:background` to start the gateway ahead of time.

**Start at login.** Run `aga autostart install` or `npm run autostart:install`. The installer registers a service for the current user and saves the Node.js and server paths, runtime paths, and port. If the port is free, it starts the service immediately. If a standalone gateway is running, the service can take over at the next login.

| Platform | Login startup mechanism |
| --- | --- |
| Linux | The systemd user service `agent-gateway.service` requires a user bus. It defaults to `~/.config/systemd/user/` and observes `XDG_CONFIG_HOME`. To run before login, enable lingering for the user separately |
| Windows | Windows PowerShell and the ScheduledTasks module register the current user's logon task, `AgentGateway-<user SID>` |
| macOS | The user LaunchAgent `com.codex.gateway`. The source checkout also provides `./scripts/install-macos.sh` and `./scripts/install-macos.sh uninstall` |

Run `aga autostart status` or `npm run autostart:status` to check the hook, login startup, and the local port. The hook and background start command reuse a gateway that already responds on that port. On a free port they try the enabled login service for that port, then start their own process if needed. A port occupied by another application causes an error.

Remove login startup with `aga autostart uninstall` or `npm run autostart:uninstall`. Remove the Codex hook with `aga hook uninstall` or `npm run hook:uninstall`. Each registration can be managed independently.

| Action | Linux / macOS | Windows PowerShell |
| --- | --- | --- |
| Start in the background | `./scripts/auto-start.sh` | `.\scripts\auto-start.cmd` |
| Register the Codex SessionStart hook | `./scripts/install-hook.sh` | `.\scripts\install-hook.cmd` |
| Manage login startup | `./scripts/install-autostart.sh` | `.\scripts\install-autostart.cmd` |
| Follow logs | `tail -f ~/.agent-gateway/codex/logs/gateway.log` | `Get-Content "$HOME\.agent-gateway\codex\logs\gateway.log" -Wait` |

The `install-hook` and `install-autostart` scripts install by default. Append `uninstall` to remove their registrations, or append `status` to `install-autostart` to check status. Logs are in `AGENT_GATEWAY_CODEX_HOME/logs/`. The `pid` printed by a standalone background start is the process ID.

## Proxy behavior

- **Upstream URLs** follow the provider's version prefix. For a client request to `/v1/responses?x=1`, an upstream of `https://example.com/v1` receives `/v1/responses?x=1`, and `https://example.com` receives `/responses?x=1`. The proxy also accepts `/responses` directly.
- **Manual mode** uses only the enabled active upstream. If you disable or delete it, select another upstream to avoid a 503 response.
- **Automatic mode** tries the active upstream first, followed by other enabled upstreams in list order. With failover enabled, it moves to the next upstream after a connection failure, a timeout before response headers, or HTTP 5xx. Without failover it tries only the first choice. The gateway forwards the final HTTP error if one is received and returns 502 if the final attempt fails to get a response. A fallback becomes active after a complete, successful response, provided the routing settings are still current.
- **Retries** can send the same request to multiple upstreams. Use manual mode to restrict requests to one upstream. Once the gateway starts relaying a response, the request is never replayed, including when SSE is interrupted. Client cancellation aborts the upstream request.
- **Cache enrichment** applies only to JSON objects sent to `POST /v1/responses` or `POST /responses`. By default the gateway adds a stable `prompt_cache_key` and preserves any supplied key. Breakpoint injection is disabled by default. When enabled, it applies only to requests with `5.6` in the model name. If an enriched request receives 400 or 422, the gateway retries once on the same upstream with the original body. Compressed requests and file uploads are forwarded as received.
- **Streaming** preserves the original bytes and follows the client's read speed. Completion logs include time to response headers, total duration, and token counts when available.
- **Logs** keep 1,000 entries by default. Set retention from 1 to 5,000 in **Gateway settings**. The dashboard polls every three seconds. The gateway rotates its request log at the entry limit or before it exceeds 16 MiB and keeps one previous file. Request summaries use a short cache-key hash. Upstream HTTP error logs include up to 64 KiB of an uncompressed response body with recognized credentials redacted.
- **Size and timeout limits** are 50 MiB for proxy request bodies and 1 MiB for management request bodies. The default upstream timeout is 600000 milliseconds. It applies to the total wait for response headers and then to idle time.

## Legacy configuration example

Use the dashboard to change live settings. This JSON format is accepted for a first import into a new database.

```json
{
  "active": "u1",
  "mode": "auto",
  "auto_failover": true,
  "inject_cache_key": true,
  "inject_breakpoint": false,
  "test_model": "gpt-4o-mini",
  "log_limit": 1000,
  "upstreams": [
    {
      "id": "u1",
      "name": "Primary",
      "base_url": "https://api.example.com/v1",
      "api_key": "",
      "enabled": true,
      "timeout_ms": 600000
    }
  ]
}
```

`/api/config` returns masked keys. In the edit dialog, select the eye icon to reveal the saved key. Leave the field blank to keep it.

## Local endpoints

`/healthz`, the login endpoint, and the session check are available before signing in. The remaining management endpoints require a local dashboard session.

| Method and path | Purpose |
| --- | --- |
| `GET /healthz` | Check whether the gateway responds without contacting an upstream |
| `GET /api/auth/session` | Check session and default-password status |
| `POST /api/auth/login` | Sign in and set a session cookie |
| `PUT /api/auth/password` | Change the Web password and revoke existing sessions |
| `POST /api/auth/logout` | End the current dashboard session |
| `GET /api/agents` | Read the active Agent and its dashboard destination |
| `GET /api/config` | Read masked configuration and health state |
| `GET /api/logs?n=100` | Read recent logs up to the configured retention limit |
| `GET /api/stats?range=1h` | Summarize completed requests in retained logs. The default range is `24h` |
| `POST /api/upstreams` | Add an upstream |
| `GET /api/upstreams/:id/key` | Reveal one key in an authenticated local dashboard session |
| `PUT /api/upstreams/:id` | Edit an upstream's name, URL, key, enabled state, and timeout |
| `DELETE /api/upstreams/:id` | Remove an upstream |
| `POST /api/upstreams/:id/activate` | Set an upstream as active |
| `POST /api/upstreams/:id/test` | Send one real model request to the upstream, which may incur a charge |
| `POST /api/settings` | Update routing, cache, test model, or log retention settings |

## Testing

```sh
npm test
```

Tests use temporary home directories and local mock upstreams, so you can run them without real API keys. Run `node --test test/proxy.test.js` to check routing and cache behavior on their own. GitHub Actions runs `npm ci --ignore-scripts`, `npm run check`, and `npm test` on Windows, Linux, and macOS with Node.js 22 and 24. The suite covers default directories, scripts, hooks, proxying, streaming responses, and configuration persistence.
