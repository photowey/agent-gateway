# Agent Gateway

[English](README.md) | **简体中文**

Agent Gateway 是轻量级本地多上游网关，当前支持 Codex 接入。在 Windows、Linux 和 macOS 上可通过浏览器添加、测试和切换中转站。网关只监听本机 `127.0.0.1`，最低要求为 Node.js 22，无需安装 npm 依赖。

## 启动与接入

安装已发布的 npm 包后，可使用 `agent-gateway` 或简写 `aga`。直接运行命令会在前台启动，`aga start` 会在后台启动。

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

打开 [管理界面](http://127.0.0.1:8899)，用自动填充的 `admin/admin` 登录。右上角的语言菜单可以切换简体中文和 English，浏览器会记住选择。通过账号设置修改密码，密码仅保护 Web 管理界面和管理接口。Codex 代理请求沿用原有接入方式。登录后，左侧菜单显示当前 Agent，并可打开概览、中转站、网关设置和请求日志。Agent 菜单列出本网关提供的适配器，目前支持 Codex。打开「中转站」添加上游，再选择「设为活跃」。将 Codex 当前使用的 provider 的 `base_url` 改为本地地址，重新打开 Codex 会话。之后在管理界面切换上游即可。

```toml
# Set this in the section for your active provider in ~/.codex/config.toml.
base_url = "http://127.0.0.1:8899/v1"
```

Windows 的 Codex 配置通常在 `%USERPROFILE%\.codex\config.toml`。网关自己的运行目录和 Codex 客户端配置目录相互独立。

### 请求统计

概览显示已完成请求数、HTTP 2xx 占比、平均首包时间和平均总耗时。可切换近 1 小时和近 24 小时，查看请求趋势及各中转站的请求量。

统计基于保留日志中记录的最终上游 HTTP 响应。重试只计一次，归入返回最终响应的中转站。连接失败和中途断开的响应不计入统计。

## Node.js 工程结构

CLI、服务端和 Web 前端都使用 TypeScript。构建产物包含 Node.js 运行入口和静态管理界面，npm 包没有运行时 npm 依赖。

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

在其他 Node.js 程序或测试中，可以从包入口创建独立实例。导入模块不会监听端口。调用方指定运行目录 `home`，也可单独传入 `configPath` 和日志输出函数 `writeLog`。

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

## 运行目录和环境变量

所有入口共用 [environment.ts](src/config/environment.ts) 的路径规则。代码可以保留在任意目录。运行时从用户主目录计算默认路径，与启动时所在的工作目录无关。

| 环境变量 | 默认值 | 用途 |
| --- | --- | --- |
| `AGENT_GATEWAY_HOME` | `~/.agent-gateway` | 所有网关的根目录 |
| `AGENT_GATEWAY_CODEX_HOME` | `$AGENT_GATEWAY_HOME/codex` | Codex 网关的运行目录 |
| `AGENT_GATEWAY_CODEX_CONFIG` | `$AGENT_GATEWAY_CODEX_HOME/config.json` | 完整配置文件路径 |
| `AGENT_GATEWAY_CODEX_PORT` | `8899` | 本机监听端口 |

只指定根目录，Codex 运行目录会自动跟随。单独指定 Codex 运行目录会覆盖派生路径。单独指定配置文件只改变配置文件的位置。支持绝对路径和 `~/`，相对路径按执行命令时的目录解析。

| 系统 | 默认运行目录 |
| --- | --- |
| Windows | `%USERPROFILE%\.agent-gateway\codex` |
| Linux | `/home/<用户>/.agent-gateway/codex` |
| macOS | `/Users/<用户>/.agent-gateway/codex` |

```text
~/.agent-gateway/
└── codex/
    ├── config.json       首次保存设置或添加上游时创建
    ├── web-auth.json     改密后创建，保存加盐哈希
    ├── index.html        可选的自定义管理页
    └── logs/
        ├── gateway.log       启动及请求日志
        ├── gateway.log.1     上一轮请求日志
        └── gateway.err.log   进程错误日志
```

### 从原工程升级

从旧版升级时，先停止网关，再将 `~/.gateway/codex/` 迁到 `~/.agent-gateway/codex/`。如果目标已存在，请先核对两边的配置和日志。重新注册此前启用的 Hook 或登录自启以更新保存的绝对路径。也可以用 `AGENT_GATEWAY_CODEX_CONFIG` 指向已有文件。

如需统一更改根目录和端口，在新的终端中设置下面两个变量即可。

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

**只在使用 Codex 时需要网关**，执行一次 `npm run hook:install`。Codex 启动会话时执行 `~/.codex/hooks.json` 中的 SessionStart 命令。需要提前打开管理页时，执行 `npm run start:background` 即可单次后台启动。

**希望登录后就能访问网关**，执行 `npm run autostart:install`。安装器按当前系统为当前用户注册服务，保存 Node、服务入口的绝对路径及上面的四项配置。端口空闲时立即启动。若已有独立网关在运行，安装器保留该进程，系统服务可在下次登录时接管。

| 平台 | 登录自启方式 |
| --- | --- |
| Linux | systemd 用户服务 `agent-gateway.service`，需要可用的用户总线。默认放在 `~/.config/systemd/user/`，遵循 `XDG_CONFIG_HOME`。需要登录前运行时可另行启用该用户的 linger |
| Windows | 通过 Windows PowerShell 和 ScheduledTasks 模块注册当前用户的登录任务 `AgentGateway-<用户 SID>` |
| macOS | 用户级 LaunchAgent `com.codex.agent-gateway`。原有 `./scripts/install-macos.sh` 和 `./scripts/install-macos.sh uninstall` 继续可用 |

运行 `npm run autostart:status` 可分别查看 Hook 注册情况、登录自启和网关响应。两种方式可共用一个端口。Hook 和后台启动脚本先探测本机 `/healthz`，已有网关时直接返回，其他应用占用端口时报告错误。端口空闲时优先请求已启用的同端口系统服务，系统服务不可用时再尝试独立后台启动。

取消登录自启使用 `npm run autostart:uninstall`。保留 Hook 时，新会话仍可按需启动网关。取消会话启动使用 `npm run hook:uninstall`，其他 Hook 和已运行的独立网关会保留。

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
- **自动模式**优先使用活跃上游，其次按列表顺序选择已启用的上游。关闭自动故障转移时只尝试首选站。开启后，连接失败、首包超时或 HTTP 5xx 才尝试下一站。最后一站的 HTTP 错误会透传，连接均失败返回 502。只有完整成功的备用响应才会触发自动切换。
- **重试**可能让多个上游处理同一请求。需要严格限定上游时请用手动模式。开始回传响应后，即使 SSE 中断也不会重放。客户端取消时网关会中止上游请求。
- **缓存增强**仅处理 `POST /v1/responses` 和 `POST /responses` 的 JSON 对象。默认补充稳定的 `prompt_cache_key`，已有键会保留。断点默认关闭，开启后只对模型名含 `5.6` 的请求尝试注入。增强后遇到 400 或 422 时，在同一上游用客户端原始内容重试一次。压缩、文件上传等请求不做增强。
- **流式转发**保留原始字节并按客户端读取速度传输。日志记录响应头到达时间、总耗时和可提取的 token 计数。缓存键只记录短哈希，指令正文不写入日志。页面每 3 秒刷新。网关默认显示最近 1000 条日志，在网关设置里可设为 1–5000。网关直写日志时，文件达到该条数或即将超过 16 MiB 就会轮转，并保留上一份。上游 HTTP 错误响应详情最多记录 64 KiB，并脱敏已知凭据。
- **大小与超时**代理请求体最多 50 MiB，管理请求体最多 1 MiB。上游超时默认 600000 毫秒，响应头到达前为总等待时间，之后为空闲时间。

## 配置示例

建议使用管理页面维护配置。手动编辑文件前请先停止网关。读取到损坏的 JSON 时进程会报错退出，避免覆盖原文件。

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

**密钥以明文保存在本机配置中。** 请勿提交或分享配置文件和日志。管理接口返回脱敏后的密钥，编辑时留空可保留原密钥。网关不提供远程用户鉴权，请勿将端口暴露到公网。

## 本地接口

| 方法和路径 | 用途 |
| --- | --- |
| `GET /healthz` | 确认网关进程可响应，不访问上游 |
| `GET /api/agents` | 获取当前 Agent 及其管理页地址 |
| `GET /api/config` | 读取脱敏配置与健康状态 |
| `GET /api/logs?n=100` | 读取最近的日志，上限为配置的保留条数 |
| `GET /api/stats?range=1h` | 汇总保留日志中的已完成请求，默认范围为 `24h` |
| `POST /api/upstreams` | 添加上游 |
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
