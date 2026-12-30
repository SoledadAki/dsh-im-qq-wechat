<div align="center">

# dsh-im-qq-wechat

**Connect QQ, WeChat, WeCom, Feishu / Lark, and Telegram seamlessly to DeepSeek Harness**

Dispatch tasks, receive live streaming replies, switch workspaces and models, and handle tool security approvals straight from your favorite messaging apps.

[简体中文](./README.md) · [English](./README.en.md)

[![CI](https://github.com/SoledadAki/dsh-im-qq-wechat/actions/workflows/ci.yml/badge.svg)](https://github.com/SoledadAki/dsh-im-qq-wechat/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/SoledadAki/dsh-im-qq-wechat?display_name=tag)](https://github.com/SoledadAki/dsh-im-qq-wechat/releases)
[![DeepSeek Harness](https://img.shields.io/badge/DeepSeek%20Harness-0.2.1--rc.5-2f6fed)](https://github.com/deepseek-ai)
[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A522.19.0-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)

</div>

---

## Features

- **5 Messaging Channels in One Plugin**: Built-in adapters for **QQ**, **WeChat**, **WeCom**, **Feishu / Lark** (China & Global), and **Telegram**, all configured inside Harness Web Settings.
- **Live Streaming & Automatic Fallback**: Native QQ streaming, WeCom WebSocket streaming, Feishu CardKit streaming cards, and throttled Telegram message edits—with UTF-16 surrogate-safe / UTF-8 byte-budget chunking and automatic plain-message fallback so long answers are never truncated or dropped.
- **Persistent Agent Sessions & Remote Control**: Manage sessions, project directories, models, reasoning effort, and safety presets directly from chat (`/new`, `/list`, `/use`, `/work`, `/model`, `/think`, `/safe`, `/stop`).
- **Channel-Routed Tool Approvals & Elicitation**: Approval prompts and agent questions route back to the originating IM channel without disturbing regular Harness Web sessions. Reply `/approve` or `/reject` directly (shorthand without ID supported when a single approval is pending).
- **Security Hardened by Default**: 128-bit expiring self-rotating pairing codes, Harness Credentials secret management, authenticated JSON-Lines sidecar IPC for QQ/WeChat, inbound message deduplication, and cross-platform workspace path redaction (POSIX, Windows, WSL).

---

## Supported Channels

| Channel | Onboarding | Transport | Reply Delivery | Scope |
| --- | --- | --- | --- | --- |
| **QQ** | QR scan in Settings | Isolated Sidecar (QQ Bot WebSocket Gateway) | Native stream with 5-min failure cooldown & plain chunked fallback (5,000 chars) | Direct chat (C2C) |
| **WeChat** | QR scan in Settings | Isolated Sidecar (Weixin iLink long-poll) | Chunked plain replies (4,000 chars) | Direct chat |
| **WeCom** | QR scan or Bot ID / Secret | Host WebSocket (`@wecom/aibot-node-sdk`) | Native WebSocket stream (20,480 UTF-8 bytes) with Markdown fallback | Direct chat |
| **Feishu / Lark** | One-click QR Device Flow or App ID / Secret (Feishu & Global Lark) | Host WebSocket (`@larksuiteoapi/node-sdk`) | CardKit streaming cards + `OnIt` reaction with plain-text fallback | Direct chat, groups (`@bot`) |
| **Telegram** | Bot Token + DM pairing code | Host Bot API long-poll (with 429 `retry_after` backoff) | Typing action + throttled editable stream (4,000 chars) with fallback | Direct chat, groups / topics (`@bot` or reply) |

---

## Compatibility

| Plugin Version | DeepSeek Harness | Node.js | Notes |
| --- | --- | --- | --- |
| **0.6.x (Current)** | `0.2.1-rc.5` (Web profile) | `>= 22.19.0` (tested on 22 & 24) | Stores state in volatile Config fields; auto-migrates 0.1.x `settings.yaml` |
| **0.5.7** | `0.1.5-rc.2` (Web profile) | `>= 22.19.0` | Final release for Harness 0.1.x |

---

## Quick Start

1. Download the prebuilt tarball [`dsh-im-qq-wechat-0.6.1.tgz`](https://github.com/SoledadAki/dsh-im-qq-wechat/releases/download/v0.6.1/dsh-im-qq-wechat-0.6.1.tgz) from [GitHub Releases](https://github.com/SoledadAki/dsh-im-qq-wechat/releases). **Keep the `.tgz` file intact—do not extract it or download the source zip.**
2. Install into your Harness profile (default Web profile is `web`):

```sh
dsh plugin --profile web add /path/to/dsh-im-qq-wechat-0.6.1.tgz
dsh --profile web --dump-config
dsh --profile web
```

3. Restart Harness, refresh the browser, open **Settings → 接入即时通信**, scan a QR code or enter your bot credentials, and complete pairing if prompted.

---

## Chat Commands

| Command | Aliases | Description |
| --- | --- | --- |
| `/help` | `/h`, `/帮助` | Show command help |
| `/status` | `/st`, `/状态` | Show active workspace, session, model, effort, and safety preset |
| `/new [name]` | `/新建` | Start a fresh session in the current workspace |
| `/list` | `/sessions`, `/会话` | List recent sessions |
| `/use <index\|id>` | `/switch`, `/切换` | Switch to an existing session |
| `/reset` | `/clear`, `/重置` | Clear current conversation context while keeping settings |
| `/work <path>` | `/cd`, `/project`, `/项目` | Switch workspace directory and start a new session |
| `/model [selector]` | `/models`, `/模型` | List models or switch model while preserving conversation context |
| `/think [level]` | `/effort`, `/思考` | View or set reasoning effort (`off`, `low`, `medium`, `high`, `max`) |
| `/safe [level]` | `/permission`, `/安全` | View or set safety preset (`read`, `write`, `full`) |
| `/stop` | `/cancel`, `/停止` | Cancel the currently running turn |
| `/approve [id]` | `/同意` | Approve a pending tool call (ID optional when only one approval is pending) |
| `/reject [id]` | `/拒绝` | Reject a pending tool call (ID optional when only one approval is pending) |
| `/answer <id> a1 \| a2` | `/回答` | Answer pending agent questions |

> Only recognized commands are intercepted; ordinary messages starting with `/` (such as `/tmp` or `/mnt/e/...`) pass straight to the agent.

---

## Configuration

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `channels` | `string[]` | `["qq", "wechat", "wecom", "feishu", "telegram"]` | Enabled channel adapters |
| `sharedSession` | `boolean` | `false` | Share one session across all channels instead of isolating per `channel:userId` |
| `preset` | `string` | `""` | Agent preset ID (empty = deployment default) |
| `cwd` | `string` | `""` | Default workspace directory |
| `stateDir` | `string` | `""` | Sidecar state directory (default: `$DSH_HOME/qq-weixin`) |
| `sourceKind` | `string` | `"user"` | Inbound `MessageSource` kind (`"user"` preserves `dsh-tool-goal` human authorization) |
| `approvalPolicy` | `"ask" \| "never"` | `"ask"` | Default tool approval policy |
| `replyTimeoutMs` | `number` | `0` | Per-turn timeout in ms (`0` = unlimited) |
| `redactWorkspacePaths` | `boolean` | `true` | Redact local workspace paths before sending messages externally |

---

## Development

Requires **Node.js 22.19+** and **pnpm 11.19.0**:

```sh
pnpm install --frozen-lockfile
pnpm run check
pnpm audit --audit-level=moderate
pnpm run release:check
```

See [CONTRIBUTING.md](./CONTRIBUTING.md), [docs/OPERATIONS.md](./docs/OPERATIONS.md), [SECURITY.md](./SECURITY.md), [CHANGELOG.md](./CHANGELOG.md), and [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) for full details.

## License

[MIT](./LICENSE)
