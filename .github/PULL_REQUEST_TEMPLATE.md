## 变更说明

简要说明本次 PR 的目的、修改内容及原因。

## 变更类型

- [ ] Bug 修复（fix）
- [ ] 新功能或体验优化（feat）
- [ ] 文档更新（docs）
- [ ] 工程 / 依赖 / 测试（chore / test）

## 自检清单

- [ ] `pnpm run check` 通过（类型检查、Host 与 Sidecar 测试、构建与 IIFE 校验）
- [ ] `pnpm audit --audit-level=moderate` 无中高危漏洞
- [ ] `pnpm run release:check` 通过（如涉及打包、路由、Host 契约或 UI 变更）
- [ ] 改动路由、审批或并发逻辑时已补充回归测试，且未包含任何真实 Token、二维码或本地路径
