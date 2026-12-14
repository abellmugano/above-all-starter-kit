# Omni Model Router

Roteamento provider-agnostic para `llm/stream`, configurado por
[`providers.json`](../../providers.json).

## Cascata

| Entrada | Rota |
|---|---|
| PII (CPF/cartão) | Ollama local; se offline, **bloqueia** (sem cloud) |
| Simples (saudação/resumo curto) | Ollama; se falhar e `fallback_enabled` -> DeepSeek |
| Complexa (código/arquitetura) | DeepSeek; OpenAI/Anthropic se o primeiro estiver desativado |

Tarefas complexas com ferramentas seguem pelo adapter DSH para preservar
`tool-call`; chamadas diretas OpenAI/Anthropic suportam resposta textual.

## Configuração

`providers.json` define `enabled`, `base_url`, `model`, `timeout_ms` e
`api_key`/`api_key_env`. `fallback_enabled` controla a resiliência.

## Log

`dsh-harness/.cache/omni-model-router.log`:

```text
[Model-Router] Tarefa simples -> Roteada para Ollama (Local)
[Model-Router] Tarefa complexa -> Roteada para DeepSeek (Cloud)
[Model-Router] Tarefa com PII -> Forçada para Ollama (Local)
```

O mesmo texto é emitido via `ctx.logger.info`.
