# Agent Gateway

**English** | [简体中文](README.zh_CN.md)

Agent Gateway is a lightweight local gateway for multiple upstreams. It currently supports Codex. On Windows, Linux, and macOS, you can add, test, and switch upstreams in your browser. The gateway listens only on `127.0.0.1`. It requires Node.js 22 or later and has no npm dependencies.

## Getting started

Once the package is published, install it to use either `agent-gateway` or its short alias `aga`. Run the command directly to serve in the foreground or use `aga start` to run in the background.

```sh
npm install -g @happycoding-ai/agent-gateway
aga
```

To run from source, install the development dependencies and build first.

```sh
npm ci
npm run build
npm start
```

Open the [dashboard](http://127.0.0.1:8899) and sign in with the prefilled `admin/admin` credentials. Use the language menu in the top-right corner to switch between Simplified Chinese and English. Your browser remembers the selection. Change the password in Account settings. It protects the web dashboard and management API. Codex continues to use the same proxy connection. The left sidebar shows the current Agent and links to Overview, Upstreams, Gateway settings, and Request logs. The Agent menu lists the adapters available on this gateway. Codex is the supported adapter. In Upstreams, add a station and set it as active. Set `base_url` for the provider that Codex currently uses to the local URL below, then open a new Codex session. After that, you can switch upstreams from the dashboard.

```toml
# Set this in the section for your active provider in ~/.codex/config.toml.
base_url = "http://127.0.0.1:8899/v1"
```

On Windows, the Codex configuration is usually at `%USERPROFILE%\.codex\config.toml`. The gateway has its own runtime directory separate from the Codex client configuration.

### Request statistics

Overview shows completed requests, the share of HTTP 2xx responses, and average time to first byte and total duration. Use the 1-hour and 24-hour views to see traffic over time and which upstreams handled it.

The dashboard counts final upstream HTTP responses recorded in the retained logs. Retries count once, under the upstream that returned the final response. Connection failures and interrupted responses do not contribute to these statistics.

## Node.js project structure

The CLI, server, and web frontend use TypeScript. The build produces Node.js entry points and static web assets. The installed package has no runtime npm dependencies.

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

Other Node.js programs and tests can create independent instances through the package entry point. The caller starts listening and sets the runtime directory with `home`. It can also supply a `configPath` and a `writeLog` function.

```js
const { createGateway, HOST } = require('.');
const { resolveEnvironment } = require('./src/config/environment');

const env = resolveEnvironment();
const server = createGateway({
  home: env.AGENT_GATEWAY_CODEX_HOME,
  configPath: env.AGENT_GATEWAY_CODEX_CONFIG,
});
server.listen(Number(env.AGENT_GATEWAY_CODEX_PORT), HOST);
// Call server.close() when finished.
```

## Runtime directory and environment variables

All entry points use the same path rules in [environment.ts](src/config/environment.ts). You can keep the source anywhere. Default runtime paths are relative to the user's home directory.

| Environment variable | Default | Purpose |
| --- | --- | --- |
| `AGENT_GATEWAY_HOME` | `~/.agent-gateway` | Root directory for all gateways |
| `AGENT_GATEWAY_CODEX_HOME` | `$AGENT_GATEWAY_HOME/codex` | Codex gateway runtime directory |
| `AGENT_GATEWAY_CODEX_CONFIG` | `$AGENT_GATEWAY_CODEX_HOME/config.json` | Full path to the configuration file |
| `AGENT_GATEWAY_CODEX_PORT` | `8899` | Local listening port |

When you set only the root directory, the Codex runtime directory follows it. An explicit Codex runtime directory takes precedence over the derived path. An explicit configuration path changes only the location of the configuration file. Absolute paths and `~/` are supported. Relative paths resolve from the directory where you run the command.

| Platform | Default runtime directory |
| --- | --- |
| Windows | `%USERPROFILE%\.agent-gateway\codex` |
| Linux | `/home/<user>/.agent-gateway/codex` |
| macOS | `/Users/<user>/.agent-gateway/codex` |

```text
~/.agent-gateway/
└── codex/
    ├── config.json       Created when you first save settings or add an upstream
    ├── web-auth.json     Salted password hash, created when you change the password
    ├── index.html        Optional custom dashboard
    └── logs/
        ├── gateway.log       Startup and request logs
        ├── gateway.log.1     Previous request log file
        └── gateway.err.log   Process error log
```

### Upgrading from an earlier version

When upgrading, stop the gateway and migrate `~/.gateway/codex/` to `~/.agent-gateway/codex/`. If the destination exists, check the configuration and logs in both directories first. Register any existing hook or login service again to update its saved absolute paths. You can also point `AGENT_GATEWAY_CODEX_CONFIG` to an existing file.

To change both the root directory and port, set these variables in a new terminal.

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

**Start on demand with Codex.** Run `npm run hook:install` once. When Codex starts a session, it runs the SessionStart command in `~/.codex/hooks.json`. To open the dashboard ahead of time, run `npm run start:background` to start a background process.

**Start at login.** Run `npm run autostart:install`. The installer registers a service for the current user on your platform and saves the absolute paths to Node.js and the server entry point, along with the four settings above. If the port is free, it starts the service immediately. If a standalone gateway is already running, it stays up and the service can take over at the next login.

| Platform | Login startup mechanism |
| --- | --- |
| Linux | The systemd user service `agent-gateway.service` requires a user bus. It defaults to `~/.config/systemd/user/` and observes `XDG_CONFIG_HOME`. To run before login, enable lingering for the user separately |
| Windows | Windows PowerShell and the ScheduledTasks module register the current user's logon task, `AgentGateway-<user SID>` |
| macOS | The user LaunchAgent `com.codex.agent-gateway`. The existing `./scripts/install-macos.sh` and `./scripts/install-macos.sh uninstall` commands still work |

Run `npm run autostart:status` to see hook registration, login startup status, and whether the gateway responds. Both methods can share a port. The hook and background start script probe the local `/healthz` endpoint first. They return if the gateway is already running and report an error if another application occupies the port. When the port is free, they try an enabled service on the same port first, then fall back to a standalone background process if the service is unavailable.

Run `npm run autostart:uninstall` to disable login startup. With the hook still installed, new Codex sessions can start the gateway on demand. Run `npm run hook:uninstall` to remove session startup. Other hooks and any running standalone gateway are preserved.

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
- **Automatic mode** tries the active upstream first, then other enabled upstreams in list order. With automatic failover disabled, it tries only the first choice. With failover enabled, it moves to the next upstream after a connection failure, a timeout before the first byte, or HTTP 5xx. The gateway relays the final upstream's HTTP error or returns 502 if every connection fails. Automatic switching requires a complete, successful fallback response.
- **Retries** can send the same request to multiple upstreams. Use manual mode to restrict requests to one upstream. Once the gateway starts relaying a response, the request is never replayed, including when SSE is interrupted. Client cancellation aborts the upstream request.
- **Cache enrichment** applies only to JSON objects sent to `POST /v1/responses` or `POST /responses`. By default the gateway adds a stable `prompt_cache_key` and preserves any supplied key. Breakpoint injection is disabled by default. When enabled, it applies only to requests with `5.6` in the model name. If an enriched request receives 400 or 422, the gateway retries once on the same upstream with the original body. Compressed requests and file uploads are forwarded as received.
- **Streaming** preserves the original bytes and follows the client's read speed. Logs include the time until response headers arrive, total duration, and token counts when available. Logs record only a short hash of the cache key and omit instruction text. The dashboard refreshes every three seconds and shows the latest 1,000 entries by default. Set retention from 1 to 5,000 in Gateway settings. When the gateway writes its own log files, it rotates them at the entry limit or before exceeding 16 MiB and keeps the previous file. Upstream HTTP error details are logged up to 64 KiB, with known credentials redacted.
- **Size and timeout limits** are 50 MiB for proxy request bodies and 1 MiB for management request bodies. The default upstream timeout is 600000 milliseconds. It applies to the total wait for response headers and then to idle time.

## Example configuration

Use the dashboard to maintain configuration. Stop the gateway before editing the file manually. If it reads invalid JSON, the process exits with an error to protect the original file.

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

**The local configuration stores keys in plaintext.** Keep configuration files and logs private. The management API returns masked keys. Leave the key field blank when editing to preserve the current key. The gateway is designed for local use. Keep the port off the public internet because the gateway lacks remote user authentication.

## Local endpoints

| Method and path | Purpose |
| --- | --- |
| `GET /healthz` | Check whether the gateway responds without contacting an upstream |
| `GET /api/agents` | Read the active Agent and its dashboard destination |
| `GET /api/config` | Read masked configuration and health state |
| `GET /api/logs?n=100` | Read recent logs up to the configured retention limit |
| `GET /api/stats?range=1h` | Summarize completed requests in retained logs. The default range is `24h` |
| `POST /api/upstreams` | Add an upstream |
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
