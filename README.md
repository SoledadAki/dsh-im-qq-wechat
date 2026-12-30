<div align="center">

# dsh-im-qq-wechat

**将 QQ、微信、企业微信、飞书 / Lark 与 Telegram 无缝接入 DeepSeek Harness**

在常用聊天软件中远程派发任务、接收流式回复、切换工作区与模型、实时处理工具安全审核，打造随时随地可用的全自动 AI 工作流助理。

[简体中文](./README.md) · [English](./README.en.md)

[![CI](https://github.com/SoledadAki/dsh-im-qq-wechat/actions/workflows/ci.yml/badge.svg)](https://github.com/SoledadAki/dsh-im-qq-wechat/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/SoledadAki/dsh-im-qq-wechat?display_name=tag)](https://github.com/SoledadAki/dsh-im-qq-wechat/releases)
[![DeepSeek Harness](https://img.shields.io/badge/DeepSeek%20Harness-0.2.1--rc.5-2f6fed)](https://github.com/deepseek-ai)
[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A522.19.0-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)

</div>

---

## 目录

- [核心特性](#核心特性)
- [支持平台一览](#支持平台一览)
- [系统架构](#系统架构)
- [环境要求与兼容性](#环境要求与兼容性)
- [快速开始](#快速开始)
  - [1. 安装插件](#1-安装插件)
  - [2. 绑定聊天通道](#2-绑定聊天通道)
  - [3. 开始远程协作](#3-开始远程协作)
- [聊天控制命令](#聊天控制命令)
- [插件配置参考](#插件配置参考)
- [安全机制](#安全机制)
- [升级与卸载](#升级与卸载)
- [常见问题与排障](#常见问题与排障)
- [开发与贡献](#开发与贡献)
- [许可证与致谢](#许可证与致谢)

---

## 核心特性

- **五端统一接入**：内置 QQ、微信、企业微信、飞书 / Lark（支持中国版与国际版）和 Telegram 五个主流 IM 通道，在 Harness Web 设置页一站式扫码或凭据接入。
- **实时流式回复与容错回退**：支持 QQ 原生流式、企业微信 WebSocket 流式、飞书 CardKit 流式卡片与 Telegram 节流编辑流式；任意流式失败或超限时自动切分并回退普通消息，确保长回复和 Emoji 完整交付、绝不截断。
- **持久会话与全链路控制**：每个通道独立（或可选共享）持久 Agent 会话，直接在聊天窗口使用 `/new`、`/list`、`/use`、`/work`、`/model`、`/think`、`/safe`、`/stop` 管理工作区、模型、思考强度与权限等级。
- **原生安全审核与交互式问答**：工具权限审批与 Agent 追问按发起通道精确路由，单条待审核可直接回复 `/同意` 或 `/拒绝`，无需打开电脑浏览器；普通 Web 会话仍由浏览器处理，互不干扰。
- **默认安全加固**：128 位限时自动轮换配对码、Harness Credentials 密钥托管、QQ / 微信独立 Sidecar 认证 IPC 隔离、入站消息防重放去重，以及默认开启的本机工作区路径脱敏（兼容 Linux / macOS / Windows / WSL 路径）。
- **开箱即用的预构建安装包**：通过 GitHub Release 分发预构建 `.tgz`，无需克隆源码或手动编译，支持自动迁移 Harness 0.1.x 旧版状态。

---

## 支持平台一览

| 平台 | 接入方式 | 传输协议 | 回复形式 | 会话范围 |
| --- | --- | --- | --- | --- |
| **QQ** | 设置页扫码授权 | 独立 Sidecar（QQ Bot WebSocket Gateway） | 原生流式；失败自动冷却并回退普通消息，按 5000 字符安全分段 | 私聊（C2C） |
| **微信** | 设置页扫码授权 | 独立 Sidecar（微信 iLink 长轮询） | 完整回复，按 4000 字符安全分段 | 私聊 |
| **企业微信** | 设置页扫码 或 手动填写 Bot ID / Secret | 宿主内官方智能机器人 WebSocket 长连接 | WebSocket 原生流式（按 20480 UTF-8 字节安全切分），失败自动回退普通消息 | 私聊 |
| **飞书 / Lark** | 设置页扫码一键建应用 或 手动填写 App ID / Secret（支持飞书 / Lark 国际版） | 宿主内官方 WebSocket 长连接 | CardKit 流式卡片 + `OnIt` 状态表情，失败自动回退普通文本 | 私聊、群聊（`@机器人`） |
| **Telegram** | 填写 Bot Token + 私聊配对码绑定 | 宿主内 Bot API 长轮询（自动遵循 429 退避） | 原生 `typing` + 节流编辑流式，按 4000 字符分段，终态失败自动补发 | 私聊、群聊 / 话题（`@机器人` 或回复） |

> [!NOTE]
> 当前版本聚焦文本任务、工具审核与交互问答链路；普通文本中即使以 `/` 开头（例如 `/tmp 里有什么`、`/mnt/e/... 看看这里`）也不会被误拦截，只有已知控制命令才由桥接层处理。

---

## 系统架构

```mermaid
flowchart LR
    subgraph IM["外部即时通信平台"]
        QQ["QQ Bot"]
        WX["微信 iLink"]
        WC["企业微信 AI Bot"]
        FS["飞书 / Lark"]
        TG["Telegram Bot"]
    end

    subgraph Sidecar["独立认证 Sidecar 进程 (JSON-Lines IPC)"]
        QSC["sidecar/qq"]
        WSC["sidecar/weixin"]
    end

    subgraph Plugin["dsh-im-qq-wechat (DeepSeek Harness 插件)"]
        Adapters["通道适配器层\n去重 · 流式 · 128位配对 · 路径脱敏"]
        Bridge["Agent 桥接与追踪\nAgentManager · InboundTracker · Commands"]
        Interact["审核与问答路由\nApproval / UserQuestions Waterfall"]
        UI["Web 设置面板 (IIFE)\n/api/qqbot/* 认证 RPC"]
        State["状态与凭据层\nVolatile Config · Credentials"]
    end

    subgraph Host["DeepSeek Harness Host (0.2.1-rc.5)"]
        Agents["Agents & Sessions"]
        LLM["LLM / Presets / Tools"]
        Web["Harness Web UI"]
    end

    QQ <--> QSC <--> Adapters
    WX <--> WSC <--> Adapters
    WC <--> Adapters
    FS <--> Adapters
    TG <--> Adapters

    Adapters <--> Bridge
    Adapters <--> Interact
    Bridge <--> Agents
    Interact <--> Agents
    Agents <--> LLM
    UI <--> Web
    UI <--> State
    Adapters <--> State
```

---

## 环境要求与兼容性

| 插件版本 | DeepSeek Harness 版本 | Node.js 版本 | 说明 |
| --- | --- | --- | --- |
| **0.6.x（当前）** | `0.2.1-rc.5`（Web profile） | `>= 22.19.0`（支持 Node 22 / 24） | 状态存于 profile 的 volatile Config 字段，首次启动自动迁移 0.1.x 状态 |
| **0.5.7** | `0.1.5-rc.2`（Web profile） | `>= 22.19.0` | Harness 0.1.x 用户的最终维护版本 |

使用前请先在 DeepSeek Harness 中配置至少一个可用模型。

---

## 快速开始

### 1. 安装插件

1. 前往 [GitHub Releases](https://github.com/SoledadAki/dsh-im-qq-wechat/releases) 下载最新预构建安装包，例如 [`dsh-im-qq-wechat-0.6.1.tgz`](https://github.com/SoledadAki/dsh-im-qq-wechat/releases/download/v0.6.1/dsh-im-qq-wechat-0.6.1.tgz)。
   > [!IMPORTANT]
   > 请**保留 `.tgz` 原文件，不要解压**，也不要下载仓库源码包（`Source code (zip)`）当作安装包。

2. 在运行 Harness 的同一个终端环境中安装到目标 profile（默认 Web profile 为 `web`）：

```sh
# macOS / Linux
dsh plugin --profile web add /path/to/dsh-im-qq-wechat-0.6.1.tgz

# 验证插件配置层已加入 profile（输出中出现 qq-weixin 即表示成功）
dsh --profile web --dump-config

# 启动 DeepSeek Harness
dsh --profile web
```

<details>
<summary>Windows PowerShell 与 WSL 安装示例</summary>

**Windows PowerShell：**

```powershell
dsh plugin --profile web add "E:\Download\dsh-im-qq-wechat-0.6.1.tgz"
dsh --profile web --dump-config
dsh --profile web
```

**WSL（当 Harness 运行在 WSL 中时，请务必在 WSL 终端执行）：**

```sh
# Windows 的 E:\Download 在 WSL 中对应 /mnt/e/Download
dsh plugin --profile web add /mnt/e/Download/dsh-im-qq-wechat-0.6.1.tgz
dsh --profile web --dump-config
dsh --profile web
```

</details>

首次安装会自动联网拉取运行依赖，无需手动执行 `pnpm install` 或构建。安装或升级后请**重启 Harness 并刷新浏览器页面**。

### 2. 绑定聊天通道

1. 打开 Harness Web 界面，进入 **设置 → 接入即时通信**。
2. 选择需要启用的平台卡片：
   - **QQ / 微信**：点击 **扫码接入机器人**，使用手机扫码确认授权即可自动绑定。
   - **企业微信 / 飞书（Lark）**：可点击 **扫码接入机器人** 一键完成，也可展开 **已有机器人？手动接入** 填写机器人凭据（飞书支持切换中国版 / Lark 国际版）。
   - **Telegram**：填入从 `@BotFather` 获取的 Bot Token 并点击 **保存并连接**。
3. 若平台显示 **配对码**，点击卡片上的 **复制** 按钮，用你本人的账号私聊机器人发送该配对码完成 Owner 绑定（配对码 10 分钟有效，绑定后仅该账号可控制 Harness）。

### 3. 开始远程协作

绑定完成后，直接向机器人发消息即可驱动本机 DeepSeek Harness 执行任务：

- 发送自然语言任务：例如 `帮我检查当前仓库的 TypeScript 编译错误并修复`
- 遇到敏感工具调用时，机器人会推送审核卡片，直接回复 `/同意` 或 `/拒绝`（有多条待审时回复 `/同意 <编号>` 或 `/拒绝 <编号>`）
- 遇到 Agent 提问时，按提示回复 `/answer <编号> 答案1 | 答案2`

---

## 聊天控制命令

所有命令均支持中英文别名；未列出的斜杠开头内容会原样作为普通消息发给助手。

| 命令 | 别名 | 参数 | 说明 |
| --- | --- | --- | --- |
| `/help` | `/h`、`/帮助` | — | 查看所有可用命令说明 |
| `/status` | `/st`、`/状态` | — | 查看当前项目目录、会话、运行状态、模型、思考强度与安全等级 |
| `/new` | `/新建` | `[会话名称]` | 在当前工作目录下新建会话，并释放空闲旧 Agent |
| `/list` | `/sessions`、`/会话` | — | 列出最近 30 个会话及其编号与目录 |
| `/use` | `/switch`、`/切换` | `<序号或ID>` | 切换到指定会话（保持 `/list` 编号顺序稳定） |
| `/reset` | `/clear`、`/重置`、`/清空` | — | 清空当前会话上下文，同时保留目录、模型、思考与安全设置 |
| `/work` | `/cd`、`/project`、`/项目` | `<文件夹路径>` | 切换工作目录（支持相对路径与带空格引号路径）并新建会话 |
| `/model` | `/models`、`/模型` | `[编号 \| provider/model]` | 列出可用模型，或在保留上下文的前提下切换模型 |
| `/think` | `/effort`、`/思考` | `[off\|low\|medium\|high\|max]` | 查看或调整推理思考强度（支持中文 `关/低/中/高/极限`） |
| `/safe` | `/permission`、`/安全` | `[read\|write\|full]` | 查看或修改安全等级（`只读` / `写入` / `完全`） |
| `/stop` | `/cancel`、`/停止` | — | 中止当前正在运行的任务 |
| `/同意` | `/approve` | `[编号]` | 批准待审工具调用（仅 1 条待审时可省略编号） |
| `/拒绝` | `/reject` | `[编号]` | 拒绝待审工具调用（仅 1 条待审时可省略编号） |
| `/answer` | `/回答` | `<编号> 答案1 \| 答案2` | 回复 Agent 发起的交互式问题 |

---

## 插件配置参考

插件通过 [`cordis.patch.yml`](./cordis.patch.yml) 向 profile 注入默认条目 `qq-weixin`。可在 Harness profile 配置中按需调整以下选项：

| 配置项 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `channels` | `string[]` | `["qq", "wechat", "wecom", "feishu", "telegram"]` | 启用的 IM 通道列表；减少未使用的通道可降低资源占用与暴露面 |
| `sharedSession` | `boolean` | `false` | 为 `false` 时每个 `通道:用户` 独立会话；为 `true` 时多通道共享同一 Owner 会话 |
| `preset` | `string` | `""` | 指定 Agent Preset ID；留空使用 Harness 默认部署 Preset |
| `cwd` | `string` | `""` | 默认工作目录；留空使用 Harness 启动目录 |
| `stateDir` | `string` | `""` | QQ / 微信 Sidecar 持久化目录；留空默认 `$DSH_HOME/qq-weixin` |
| `sourceKind` | `string` | `"user"` | 入站消息来源标记（`"user"` 或通道名）；保持 `"user"` 以兼容 `dsh-tool-goal` 人工授权 |
| `approvalPolicy` | `"ask" \| "never"` | `"ask"` | 工具审批默认策略；强烈建议保持 `"ask"` |
| `replyTimeoutMs` | `number` | `0` | 单轮回复超时毫秒数（`0` 表示不限时，最大 `2147483647`） |
| `redactWorkspacePaths` | `boolean` | `true` | 向 IM 发送消息、流式片段与审批提示前自动将本机工作区绝对路径替换为 `当前工作区` |

---

## 安全机制

IM 通道连接的是具备本机工具执行能力的 Agent，本插件在设计上采用纵深防御：

- **高熵 Owner 配对**：Telegram / 飞书 / 企业微信采用 128 位随机配对码、10 分钟有效期、最多 5 次试错上限（超限自动轮换防止暴力破解与拒绝服务）及常量时间校验。
- **凭据托管与解绑吊销**：所有 Bot Token / App Secret 交由 Harness Credentials 托管，不落盘明文配置；执行解绑会通过 `replace` 彻底吊销持久化的 Owner 记录，避免重连后静默复用旧授权。
- **进程与路由隔离**：QQ / 微信运行在独立 Node.js Sidecar 中，使用每次启动随机生成的 256 位 Token 校验 JSON-Lines IPC 且限制单帧不超过 1 MB；Web 设置页复用 Harness 共享认证路由（`/api/qqbot/*`），不额外开放端口。
- **工作区路径脱敏**：默认隐藏本机绝对路径（含 Windows 大小写斜杠及 WSL `/mnt/<drive>` 映射路径），降低聊天转发泄露本地目录结构的风险。

> [!WARNING]
> **已绑定的 Owner 账号等同于本机远程操作入口**（可执行 `/work` 切换任意目录及 `/safe full` 关闭审核）。请妥善保管配对码与机器人凭据，切勿绑定到公共或共享账号。完整安全边界与漏洞报告方式请参阅 [SECURITY.md](./SECURITY.md)。

---

## 升级与卸载

### 升级

升级前建议先停止 Harness 并备份 profile 配置及凭据存储，然后安装新版 `.tgz` 并重启 Harness：

```sh
dsh plugin --profile web add /path/to/dsh-im-qq-wechat-0.6.1.tgz
dsh --profile web
```

从 `0.5.x`（Harness 0.1.x）升级到 `0.6.x`（Harness 0.2.x）时，插件会在首次启动自动导入旧 `settings.yaml`（或 `settings.yaml.imported`）中的绑定与会话记录，无需手动迁移。更多细节与回滚步骤见 [docs/OPERATIONS.md](./docs/OPERATIONS.md)。

### 卸载

```sh
dsh plugin --profile web remove dsh-im-qq-wechat
```

---

## 常见问题与排障

<details>
<summary>设置页看不到「接入即时通信」入口</summary>

1. 确认安装的是 Release 预构建 `.tgz`（而非仓库源码 zip）。
2. 执行 `dsh --profile web --dump-config` 确认配置中包含 `qq-weixin`。
3. 确认 DeepSeek Harness 版本为 `0.2.1-rc.5`（0.1.x 请使用插件 `0.5.7`）。
4. 重启 Harness 并强刷浏览器页面。

</details>

<details>
<summary>通道显示已连接，但发送消息没有响应</summary>

- 检查当前发言账号是否已完成私聊配对并成为 Owner（陌生人消息会被静默忽略）。
- 群聊场景需满足平台触发条件：飞书需 `@机器人`，Telegram 需 `@机器人` 或回复机器人消息。
- 建议先用绑定的 Owner 账号私聊发送 `/status` 测试连通性。

</details>

<details>
<summary>QQ 显示“正在思考…”后无下文，或长回复被截断</summary>

请升级至最新 `0.6.x` 版本。QQ 原生流式异常时会自动进入 5 分钟冷却并回退为普通消息，完整长回复会自动按安全字符边界分段发送，不会截断或破坏 Emoji。

</details>

<details>
<summary>Telegram 持续重连或报错</summary>

- 检查本机到 `api.telegram.org` 的网络连通性与 Bot Token 有效性。
- 确认该机器人未设置 Webhook（长轮询与 Webhook 互斥），且没有其他进程同时使用同一 Token 拉取 `getUpdates`。

</details>

更多真实通道验收清单与详细排障表，请查阅 [运维与排障指南 (docs/OPERATIONS.md)](./docs/OPERATIONS.md)。

---

## 开发与贡献

源码、测试与 CI 脚本仅保留在 Git 仓库中，不会打包进发布 `.tgz`。本地开发需要 **Node.js 22.19+** 与 **pnpm 11.19.0**。

### 目录结构

```text
dsh-im-qq-wechat/
├── src/
│   ├── index.ts                 # 插件入口、配置 Schema、命令处理、RPC 与生命周期
│   ├── client.tsx               # Harness Web 设置页组件（编译为严格模式 IIFE）
│   ├── agent-bridge.ts          # 持久 Agent 创建、恢复、分叉切模型与清理
│   ├── correlation.ts           # 入站消息 ↔ Turn ↔ 流式帧精确关联
│   ├── approval-bridge.ts       # 工具审核与交互问答 Waterfall 路由
│   ├── channel-interactions.ts  # 审核 / 问答状态机（支持单条快捷审批与格式引导）
│   ├── sidecar-channel.ts       # QQ / 微信 Sidecar 适配器
│   ├── sidecar-client.ts        # 认证 JSON-Lines IPC 客户端
│   ├── feishu-channel.ts        # 飞书 / Lark WebSocket + CardKit 流式卡片适配器
│   ├── wecom-channel.ts         # 企业微信智能机器人 WebSocket 流式适配器
│   ├── telegram-channel.ts      # Telegram 长轮询 + 编辑流式适配器
│   ├── editable-stream.ts       # 节流编辑流、安全代理对切分与 UTF-8 字节预算切分
│   ├── pairing.ts               # 128 位限时自动轮换 Owner 配对码
│   ├── redact.ts                # 跨平台工作区路径脱敏（POSIX / Windows / WSL）
│   ├── state-store.ts           # Harness 0.2 Volatile Config 状态层与 0.1 自动迁移
│   └── commands.ts              # 中英双语聊天控制命令解析与帮助文案
├── sidecar/
│   ├── qq/                      # QQ Bot 独立 Sidecar 进程与协议契约测试
│   └── weixin/                  # 微信 iLink 独立 Sidecar 进程与协议测试
├── scripts/                     # 浏览器 IIFE、安装包消费端与真实 Host 端到端验证脚本
├── test/                        # Host 单元测试与回归测试
└── docs/                        # 运维、验收与故障排查文档
```

### 常用开发命令

```sh
# 安装依赖
pnpm install --frozen-lockfile

# 运行类型检查、全部单元测试（Host + Sidecar）与构建（含浏览器 IIFE 验证）
pnpm run check

# 依赖安全审计
pnpm audit --audit-level=moderate

# 完整发布前验收：打包 dist/*.tgz → 独立目录安装冒烟 → 启动真实 Harness Host 端到端验证
pnpm run release:check
```

欢迎提交 Issue 与 Pull Request！开发规范与发版流程详见 [CONTRIBUTING.md](./CONTRIBUTING.md)，版本演进详见 [CHANGELOG.md](./CHANGELOG.md)。

---

## 许可证与致谢

本项目基于 [MIT License](./LICENSE) 开源。

第三方 SDK、协议适配来源与开源致谢清单请参阅 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)。
