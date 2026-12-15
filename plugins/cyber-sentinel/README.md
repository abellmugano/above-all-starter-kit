# Cyber Sentinel

Defesa ativa local do Harness.

## Prompt injection

Interceta `llm/stream` e inspeciona a última mensagem do utilizador. Se
detetar injeção de prompt ou SQL, bloqueia a chamada e devolve:

```
Aviso de Segurança: Tentativa de injeção de prompt detetada.
```

Este kit é distribuído **sem exceções de bootstrap**: `allowPromptPrefixes`
fica vazio por defeito. Se precisares de uma exceção temporária durante a
instalação, adiciona-a no teu perfil e remove-a imediatamente depois.

## Rate limiting HTTP

O plugin escuta em `http://127.0.0.1:8092/check` e mantém uma janela de
60 s por IP. Mais de 50 pedidos -> blacklist de 5 min. Serviços que integram o
Sentinela podem chamar `/check`; a política de falha perante indisponibilidade
fica a cargo de cada integração.

## HITL e safe mode

Cada ataque pode enviar um alerta para um endpoint HITL opcional (a integração
HITL não faz parte deste kit):

```
🚨 ALERTA DE SEGURANÇA: <tipo> detetado. IP: <ip>. Bloqueio automático ativado. Deseja rodar os segredos?
```

Em ataques graves (SQL), o Harness entra em Safe Mode (tools + LLM bloqueados)
até a ação HITL ser aprovada. Rejeição mantém o Safe Mode.

## Alertas Discord

Defina `DISCORD_WEBHOOK_URL` no `.env` do Harness com um Incoming Webhook do
canal `#alertas-cyber-sentinel`. O Sentinel envia um embed rico com tipo, IP,
estado do Safe Mode e (quando existe) o `action_id` HITL. O webhook é opcional:
  se falhar ou o token for inválido, o alerta é registado localmente, o bloqueio
e o Safe Mode **mantêm-se** (fail-closed).

## Registo local

Eventos em `.security/` (append-only, local); o caminho pode ser configurado
por `CYBER_SENTINEL_LEDGER_FILE`.

## Health check

```bash
curl http://127.0.0.1:8092/health
```

Ferramenta: `cyber_sentinel_status`.
