# Agent Gateway

[English](README.md) | **简体中文**

面向 Codex 的轻量级本地网关，提供管理中转站的 Web 界面。支持 Linux、macOS 和 Windows，需要 Node.js 22.13.0 或更高版本。

## 启动与接入

```sh
npm install -g @happycoding-ai/agent-gateway
```

如果已有旧版 `config.json`，先[导入配置](#从-json-迁移)，再启动网关。

```sh
aga serve
```

1. 打开 [管理界面](http://127.0.0.1:8899)。用 `admin/admin` 登录，再到「账户设置」修改管理密码。
2. 打开「中转站」，填写上游地址和 API Key，再选择「设为活跃」。
3. 在 `~/.codex/config.toml` 中找到当前使用的模型提供方。Windows 上通常是 `%USERPROFILE%\.codex\config.toml`。将该提供方的 `base_url` 改为下方地址，再开启一个 Codex 会话。

```toml
base_url = "http://127.0.0.1:8899/v1"
```

### CLI 命令

全局安装后，可在任意目录执行以下命令。`aga` 是 `agent-gateway` 的简写，两者用法相同。

| 命令 | 用途 |
| --- | --- |
| `aga serve` 或 `aga` | 前台运行，按 Ctrl+C 停止 |
| `aga start` | 按需在后台启动网关 |
| `aga import [config.json]` | 将旧版配置导入新的 SQLite 数据库 |
| `aga upgrade` | 检查 npm 新版本并更新当前的全局安装 |
| `aga hook install` | 注册或更新 Codex 按需启动 Hook |
| `aga hook uninstall` | 移除 Agent Gateway 的 Codex 按需启动 Hook |
| `aga autostart install` | 为当前用户注册或更新系统登录自启 |
| `aga autostart status` | 查看 Codex Hook、系统登录自启和网关运行状态 |
| `aga autostart uninstall` | 停止并移除系统托管的服务 |
| `aga --help` | 查看 CLI 帮助 |
| `aga --version` | 查看已安装版本 |

`aga upgrade` 检查当前 npm 镜像的 `latest` 标签。网关重启后使用新版。旧版还没有这个命令时，可执行 `npm install -g @happycoding-ai/agent-gateway@latest`。

## 本地数据

默认运行目录是 `~/.agent-gateway/codex/`，Windows 上是 `%USERPROFILE%\.agent-gateway\codex`。

| 环境变量 | 默认值 | 用途 |
| --- | --- | --- |
| `AGENT_GATEWAY_HOME` | `~/.agent-gateway` | 所有网关的根目录 |
| `AGENT_GATEWAY_CODEX_HOME` | `$AGENT_GATEWAY_HOME/codex` | Codex 网关的运行目录 |
| `AGENT_GATEWAY_CODEX_DB` | `$AGENT_GATEWAY_CODEX_HOME/app.db` | SQLite 数据库路径 |
| `AGENT_GATEWAY_CODEX_CONFIG` | `$AGENT_GATEWAY_CODEX_HOME/config.json` | `aga import` 和首次启动使用的默认旧配置文件 |
| `AGENT_GATEWAY_CODEX_PORT` | `8899` | 本机监听端口 |

相对路径以当前工作目录为准。运行多个独立网关时，为每个实例指定不同的数据库路径。

- `app.db` 保存设置、加密的上游密钥和管理密码哈希。
- `keys.db` 保存加密密钥，请妥善保管并与 `app.db` 分开备份。自定义配置库对应 `<文件名>.keys.db`。安装 npm 包或首次启动时会初始化密钥。
- `logs/gateway.log` 记录请求，轮转时保留上一份日志。可用 `index.html` 替换默认管理页。

### 从 JSON 迁移

先停止旧网关，在新版首次启动前执行 `aga import`。如果配置文件在运行目录之外，传入文件路径。

```sh
aga import /path/to/config.json
```

路径有空格时加引号。导入会保留原 JSON 文件、加密上游 API Key，并迁移同目录 `web-auth.json` 中的管理凭据。

目标库须尚未初始化。要导入到另一个数据库，在导入和后续启动时都设置相同的 `AGENT_GATEWAY_CODEX_DB`。首次启动也会自动导入运行目录里的旧文件。

### 更改监听端口

启动前设置端口，并同步更新 Codex 的 `base_url`。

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

## 后台运行与自启动

- `aga hook install` 注册 `SessionStart` 和 `UserPromptSubmit`，新会话和已经打开的旧会话都可按需启动网关。升级或修改路径、端口后重新注册。如果 Codex 提示审核新增的 Hook，先在 Codex 中检查。
- `aga autostart install` 为当前用户注册登录自启。Linux 使用 systemd 用户服务，macOS 使用 LaunchAgent，Windows 使用任务计划程序。需要在 Linux 登录前启动时，可开启 systemd linger。
- `aga autostart status` 查看两种启动方式和端口状态。`aga start` 和 Hook 会复用可访问的网关。

## 转发与日志

- 手动模式使用活跃中转站。自动模式可在连接失败、等待响应头超时或收到 HTTP 5xx 时尝试下一个已启用的中转站。
- SSE 实时转发。开始转发响应后，该请求不会重放。
- Base URL 按上游要求填写版本前缀。网关支持 `/v1/responses` 和 `/responses`。
- 请求日志默认保留 1000 条，可在「网关设置」中调整。上游错误最多记录 64 KiB 未压缩的响应正文，并对识别到的凭据脱敏。
- 「概览」按近 1 小时或 24 小时统计已记录的 HTTP 响应。`GET /healthz` 可在不请求上游的情况下检查网关状态。

## 旧版配置示例

```json
{
  "active": "u1",
  "upstreams": [
    {
      "id": "u1",
      "name": "主站",
      "base_url": "https://api.example.com/v1",
      "api_key": "",
      "enabled": true
    }
  ]
}
```

## 开发与发布

```sh
make install
make start
```

也可以直接执行 `npm ci`、`npm run build` 和 `npm start`。构建后可用 `node scripts/gateway-cli.js` 执行上面的 CLI 子命令。npm 包导出 [`createGateway`](https://github.com/photowey/agent-gateway/blob/main/src/app.ts)，接口细节见[管理 API 实现](https://github.com/photowey/agent-gateway/blob/main/src/api/handler.ts)。

执行 `make` 或 `make help` 查看可用命令。

- `make release-check` 依次检查类型、运行测试并预览 npm 发布。
- `make pack` 在仓库根目录生成压缩包，`make pack-dry-run` 可预览打包文件。
- `make publish` 将 `package.json` 中的版本发布到 `https://registry.npmjs.org/`。发布预演使用同一个地址。要指定其他仓库或发布标签，可为 `make release-check` 和 `make publish` 都传入 `REGISTRY=<url>` 或 `TAG=next`。
