# Above All — Starter Kit (Português)

[English](../../README.md) · [中文](./README.zh-CN.md) · [हिन्दी](./README.hi.md) · [العربية](./README.ar.md)

Resumo em português do Starter Kit. O guia completo e principal continua em inglês no [README principal](../../README.md).

- **Omni Model Router** — encaminha tarefas simples e dados PII para Ollama local; tarefas complexas para DeepSeek/outros providers configurados.
- **Cyber Sentinel** — bloqueia prompt injection e SQL injection, aplica rate limiting e ativa Safe Mode com alerta HITL.
- **Fail-closed por defeito** — PII nunca é enviado para cloud; se o Ollama local falhar, o pedido é bloqueado.
- **Sem segredos no repositório** — chaves apenas via variáveis de ambiente/`.env` local (nunca versionado).

Documentação útil: [Data residency](../DATA_RESIDENCY.md) · [Canonicalização Unicode](../CANONICALIZATION.md) · [Templates HITL/alerta](./HITL_TEMPLATES.md).

**Licença:** código Apache-2.0. **Brand:** Above All emblem — brand asset of Abel Mugano (o emblema não é abrangido pela Apache-2.0).
