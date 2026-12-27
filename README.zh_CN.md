# Agent Gateway

[English](README.md) | **简体中文**

Agent Gateway 是给 Codex 用的轻量级本地网关。可以在管理界面添加、测试和切换中转站。网关监听本机 `127.0.0.1`，支持 Linux、macOS 和 Windows，需要 Node.js 22.13.0 或更高版本。npm 包无需额外的运行时依赖。

## 启动与接入

通过 npm 安装后，使用 `agent-gateway` 或简写 `aga`。

```sh
npm install -g @happycoding-ai/agent-gateway
aga
```

从源码运行时，先安装开发依赖并构建。

```sh
npm ci
npm run build
npm start
```

1. 打开 [管理界面](http://127.0.0.1:8899)。使用默认密码时会填入 `admin/admin`，可在「账户设置」里修改。这个密码用于管理页面和管理接口，转发 Codex 请求时网关会向上游发送已配置的 API Key。
2. 打开「中转站」，填写上游地址和 API Key，再选择「设为活跃」。
3. 在 `~/.codex/config.toml` 中找到当前使用的模型提供方。Windows 上通常是 `%USERPROFILE%\.codex\config.toml`。将该提供方的 `base_url` 改为下方地址，再开启一个 Codex 会话。

```toml
base_url = "http://127.0.0.1:8899/v1"
```

接入后，在管理界面即可切换中转站。右上角可切换简体中文和 English，浏览器会记住选择。

### 请求统计

「概览」显示已完成请求数、HTTP 2xx 占比、平均首包时间和平均总耗时。首包时间以收到响应头为准。可切换近 1 小时和近 24 小时查看各中转站的请求量。

统计基于保留日志中记录的最终上游 HTTP 响应。重试只计一次，归入返回最终响应的中转站。连接失败和中途断开的响应不计入统计。

## Node.js 工程结构

CLI、服务端和 Web 前端都使用 TypeScript。构建产物包含 Node.js 运行入口和静态管理界面。

| 命令 | 用途 |
| --- | --- |
| `npm start` | 前台运行，按 Ctrl+C 停止 |
| `npm run dev` | 使用 Node 的 `--watch` 监听已加载的 JS 文件并自动重启 |
| `npm run start:background` | 检查本机服务并按需后台启动 |
| `npm run hook:install` | 注册或更新 Codex 的 SessionStart Hook |
| `npm run hook:uninstall` | 仅移除本网关的 SessionStart 命令 |
| `npm run autostart:install` | 为当前用户注册或更新登录自启 |
| `npm run autostart:status` | 检查 Hook 注册、系统托管状态和本机端口 |
| `npm run autostart:uninstall` | 停止并移除系统托管的服务 |
| `npm test` | 执行单元、集成和平台测试 |

```text
cli/gateway-cli.ts     命令行入口
scripts/autostart/     systemd、任务计划程序和 launchd 适配
src/agents/codex/      Codex 路由、请求增强、探测与 Hook
src/server.ts          监听与进程启动
src/http/              HTTP 分流、鉴权和静态资源
src/api/               管理接口、上游配置和探测
src/proxy/             路由与响应转发
src/logger.ts          请求日志与轮转存储
web/                   TypeScript 管理台、登录界面和翻译字典
public/                HTML 模板和静态资源
test/                  单元与集成测试
```

从 [HTTP 入口](src/http/router.ts) 开始追踪请求。`/api/*` 进入 [管理接口](src/api/handler.ts)，`/v1/*` 和 `/responses` 进入 [代理流程](src/proxy/handler.ts)。修改候选站顺序时看 [routing.ts](src/proxy/routing.ts)，修改缓存增强时看 [request-body.ts](src/agents/codex/request-body.ts)，处理 SSE 和 token 统计时看 [response.ts](src/proxy/response.ts)。

npm 包附带 `createGateway` 和 `GatewayOptions` 的 TypeScript 类型声明。调用时指定运行目录，再启动返回的 HTTP 服务。可选的 `dbPath` 指定 SQLite 路径，`configPath` 指定首次导入的旧 JSON，`writeLog` 用于接收日志。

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

## 运行目录和环境变量

CLI 和启动脚本使用 [environment.ts](src/config/environment.ts) 的路径规则，默认运行目录为 `~/.agent-gateway/codex/`。

| 环境变量 | 默认值 | 用途 |
| --- | --- | --- |
| `AGENT_GATEWAY_HOME` | `~/.agent-gateway` | 所有网关的根目录 |
| `AGENT_GATEWAY_CODEX_HOME` | `$AGENT_GATEWAY_HOME/codex` | Codex 网关的运行目录 |
| `AGENT_GATEWAY_CODEX_DB` | `$AGENT_GATEWAY_CODEX_HOME/app.db` | SQLite 数据库路径 |
| `AGENT_GATEWAY_CODEX_CONFIG` | `$AGENT_GATEWAY_CODEX_HOME/config.json` | 首次启动时导入的旧配置 |
| `AGENT_GATEWAY_CODEX_PORT` | `8899` | 本机监听端口 |

只指定根目录，Codex 运行目录会自动跟随。多个独立实例共用运行目录时，请为每个实例指定不同的数据库路径。支持绝对路径和 `~/`，相对路径按执行命令时的目录解析。

| 系统 | 默认运行目录 |
| --- | --- |
| Windows | `%USERPROFILE%\.agent-gateway\codex` |
| Linux | `/home/<用户>/.agent-gateway/codex` |
| macOS | `/Users/<用户>/.agent-gateway/codex` |

```text
~/.agent-gateway/
└── codex/
    ├── app.db            网关设置、中转站、加密 API Key 和 Web 密码的加盐哈希
    ├── keys.db           用于解密上游 API Key 的主密钥
    ├── index.html        可选的自定义管理页
    └── logs/
        ├── gateway.log       启动及请求日志
        ├── gateway.log.1     上一轮请求日志
        └── gateway.err.log   进程错误日志
```

### SQLite 文件与旧版升级

npm 安装脚本会生成 32 字节随机主密钥。若跳过脚本，首次启动会补建。重装和重启都会沿用原密钥。密钥库与配置库在同一目录下。`app.db` 对应 `keys.db`，其他库名则追加 `.keys.db`。

Linux 和 macOS 上，新建的数据库只有当前用户可读写。请妥善保管 `keys.db`，并和 `app.db` 分开备份。同时拿到两个库的人可以解开上游 API Key。已有加密凭据时，密钥库缺失或不匹配会导致启动失败。

从 JSON 版升级前，先停止旧进程。如果以前使用 `~/.gateway/codex/`，请在启动新版前把要导入的旧文件复制到 `~/.agent-gateway/codex/`。首次启动会在同一个事务里导入 `config.json` 和 `web-auth.json`，保留当前活跃站、中转站顺序和密码。原文件留作恢复使用，其中含明文密钥的 `config.json` 请妥善保管。此后启动会从 `app.db` 读取配置。

### 更改监听端口

从源码启动时，在执行脚本前设置运行根目录和端口。通过 npm 安装的版本可以直接执行 `aga start`。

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

更改端口后，Codex 的 `base_url` 也要使用相同端口。环境变量只在启动时读取。旧版环境变量需改为上表中的名称。移动工程、切换 Node 版本或修改启动配置后，重新执行所用方式的安装命令，更新已保存的绝对路径和端口。

## 后台运行与自启动

**随 Codex 会话启动**，用 npm 安装后执行 `aga hook install`，从源码运行则执行 `npm run hook:install`。Codex 启动会话时会运行 `~/.codex/hooks.json` 中的 SessionStart 命令。需要提前启动时，执行 `aga start` 或 `npm run start:background`。

**登录系统后启动**，执行 `aga autostart install` 或 `npm run autostart:install`。安装器为当前用户注册服务，保存 Node、服务入口、运行路径和端口。端口空闲时立即启动。若已有独立网关在运行，系统服务可在下次登录时接管。

| 平台 | 登录自启方式 |
| --- | --- |
| Linux | systemd 用户服务 `agent-gateway.service`，需要可用的用户总线。默认放在 `~/.config/systemd/user/`，遵循 `XDG_CONFIG_HOME`。需要登录前运行时可另行启用该用户的 linger |
| Windows | 通过 Windows PowerShell 和 ScheduledTasks 模块注册当前用户的登录任务 `AgentGateway-<用户 SID>` |
| macOS | 用户级 LaunchAgent `com.codex.gateway`。源码目录也提供 `./scripts/install-macos.sh` 和 `./scripts/install-macos.sh uninstall` |

用 `aga autostart status` 或 `npm run autostart:status` 查看 Hook、登录自启和本机端口状态。Hook 和后台启动命令会复用已在该端口响应的网关。端口空闲时，先尝试启动使用该端口的登录服务，必要时再启动独立后台进程。端口被其他程序占用时会报错。

用 `aga autostart uninstall` 或 `npm run autostart:uninstall` 取消登录自启。用 `aga hook uninstall` 或 `npm run hook:uninstall` 移除 Codex 会话 Hook。两项注册可以分别管理。

| 操作 | Linux / macOS | Windows PowerShell |
| --- | --- | --- |
| 后台启动 | `./scripts/auto-start.sh` | `.\scripts\auto-start.cmd` |
| 注册 Codex SessionStart Hook | `./scripts/install-hook.sh` | `.\scripts\install-hook.cmd` |
| 管理登录自启 | `./scripts/install-autostart.sh` | `.\scripts\install-autostart.cmd` |
| 查看日志 | `tail -f ~/.agent-gateway/codex/logs/gateway.log` | `Get-Content "$HOME\.agent-gateway\codex\logs\gateway.log" -Wait` |

`install-hook` 和 `install-autostart` 脚本默认安装，追加 `uninstall` 可卸载。给 `install-autostart` 追加 `status` 可查询状态。运行日志位于 `AGENT_GATEWAY_CODEX_HOME/logs/`，独立后台启动输出的 `pid` 是进程号。

## 转发行为

- **上游地址**按服务商要求填写版本前缀。客户端请求 `/v1/responses?x=1` 时，`https://example.com/v1` 对应 `/v1/responses?x=1`，`https://example.com` 对应 `/responses?x=1`。代理也接受 `/responses` 入口。
- **手动模式**只使用已启用的活跃上游。停用或删除活跃站后需要重新选择，否则返回 503。
- **自动模式**优先使用活跃上游，再按列表顺序尝试其他启用的上游。启用故障转移时，连接失败、等待响应头超时或收到 HTTP 5xx 会尝试下一站。关闭故障转移时只尝试首选站。最后一次尝试收到的 HTTP 错误会透传，未取得响应则返回 502。备用站完整响应成功且路由设置仍有效时，网关会把它设为活跃站。
- **重试**可能让多个上游处理同一请求。需要严格限定上游时请用手动模式。开始回传响应后，即使 SSE 中断也不会重放。客户端取消时网关会中止上游请求。
- **缓存增强**仅处理 `POST /v1/responses` 和 `POST /responses` 的 JSON 对象。默认补充稳定的 `prompt_cache_key`，已有键会保留。断点默认关闭，开启后只对模型名含 `5.6` 的请求尝试注入。增强后遇到 400 或 422 时，在同一上游用客户端原始内容重试一次。压缩、文件上传等请求不做增强。
- **流式转发**保留原始字节，按客户端读取速度传输。完成日志记录响应头到达时间、总耗时和可提取的 token 计数。
- **日志**默认保留最近 1000 条，可在「网关设置」中改为 1–5000 条。页面每 3 秒刷新。请求日志达到条数限制或即将超过 16 MiB 时轮转，保留上一份。请求摘要使用缓存键的短哈希。未压缩的上游 HTTP 错误响应体最多记录 64 KiB，并对已识别的凭据脱敏。
- **大小与超时**代理请求体最多 50 MiB，管理请求体最多 1 MiB。上游超时默认 600000 毫秒，响应头到达前为总等待时间，之后为空闲时间。

## 旧版配置示例

通过管理界面修改当前配置。下面的 JSON 格式用于向新数据库首次导入旧配置。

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
      "name": "主站",
      "base_url": "https://api.example.com/v1",
      "api_key": "",
      "enabled": true,
      "timeout_ms": 600000
    }
  ]
}
```

`/api/config` 返回脱敏后的密钥。在编辑窗口点击眼睛图标可查看当前密钥，留空保存会保留原密钥。

## 本地接口

`/healthz`、登录接口和会话检查可以在登录前调用。其余管理接口需要本机管理会话。

| 方法和路径 | 用途 |
| --- | --- |
| `GET /healthz` | 确认网关进程可响应，不访问上游 |
| `GET /api/auth/session` | 查看登录状态及是否在使用默认密码 |
| `POST /api/auth/login` | 登录并设置会话 Cookie |
| `PUT /api/auth/password` | 修改 Web 密码并注销已有会话 |
| `POST /api/auth/logout` | 结束当前管理会话 |
| `GET /api/agents` | 获取当前 Agent 及其管理页地址 |
| `GET /api/config` | 读取脱敏配置与健康状态 |
| `GET /api/logs?n=100` | 读取最近的日志，上限为配置的保留条数 |
| `GET /api/stats?range=1h` | 汇总保留日志中的已完成请求，默认范围为 `24h` |
| `POST /api/upstreams` | 添加上游 |
| `GET /api/upstreams/:id/key` | 在已登录的本机管理会话中查看单个上游密钥 |
| `PUT /api/upstreams/:id` | 编辑名称、地址、密钥、启用状态和超时 |
| `DELETE /api/upstreams/:id` | 删除上游 |
| `POST /api/upstreams/:id/activate` | 设为活跃 |
| `POST /api/upstreams/:id/test` | 向该站发送一次真实的模型请求，可能产生费用 |
| `POST /api/settings` | 更新路由、缓存、测试模型或日志条数设置 |

## 测试

```sh
npm test
```

测试使用临时用户目录和本机模拟上游，无需真实密钥。也可以单独运行 `node --test test/proxy.test.js` 检查路由与缓存策略。GitHub Actions 在 Windows、Linux、macOS 上分别使用 Node.js 22 和 24 执行 `npm ci --ignore-scripts`、`npm run check` 和 `npm test`，覆盖默认目录、脚本、Hook、代理、流式响应与配置保存。
