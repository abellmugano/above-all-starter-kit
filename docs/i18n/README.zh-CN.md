# Above All — Starter Kit（简体中文）

[English](../../README.md) · [Português](./README.pt.md) · [हिन्दी](./README.hi.md) · [العربية](./README.ar.md)

Starter Kit 简体中文摘要。完整主文档仍为英文 [README](../../README.md)。

- **Omni Model Router**：简单任务和 PII 数据路由到本地 Ollama；复杂任务路由到 DeepSeek/其他已配置 provider。
- **Cyber Sentinel**：阻止提示注入和 SQL 注入，执行速率限制，并在触发 Safe Mode 时发送 HITL 告警。
- **默认 fail-closed**：PII 不会发往云端；本地 Ollama 不可用时请求被阻止。
- **仓库不含密钥**：API key 只放在环境变量/本地 `.env`（不版本化）。

相关文档：[数据驻留](../DATA_RESIDENCY.md) · [Unicode 规范化与 JCS](../CANONICALIZATION.md) · [HITL/告警模板](./HITL_TEMPLATES.md)。

**许可证：** 代码采用 Apache-2.0。**Brand:** Above All emblem — brand asset of Abel Mugano（徽章不在此许可证范围内）。
