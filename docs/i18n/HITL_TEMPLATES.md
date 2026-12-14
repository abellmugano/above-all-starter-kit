# HITL / Security alert message templates

Templates localizados para mensagens de aprovação HITL e alertas de segurança.
Os textos são parametrizados; **não incluir tokens, webhooks, chaves ou URLs
internas** nas mensagens.

Ficheiro máquina-legível: [`hitl-templates.json`](./hitl-templates.json).

## Placeholders

`{title}`, `{plain_summary}`, `{risk_level}`, `{action_id}`,
`{alert_type}`, `{ip}`, `{safe_mode}`, `{approve}`, `{reject}`.

## Renderização por canal

| Canal | Formato | Ações |
| --- | --- | --- |
| Telegram | HTML (`<b>`/`<code>` conforme suporte) | Botões inline com links de decisão assinados HMAC |
| Discord | Embed (título, descrição, campos) | Link buttons com decisão assinada |
| WhatsApp | Texto curto (ou botões interativos se o provider suportar) | Referenciar o `action_id`; links assinados quando aplicável |

O template de cada locale está em `hitl-templates.json`. Exemplo (pt):

```text
Título: Aprovação HITL necessária
Corpo: {plain_summary}

Risco: {risk_level}
Ação: {action_id}
Botões: ✅ Aprovar / ❌ Rejeitar
```

Para alertas de segurança, o corpo usa `alert_type`, `ip`, `safe_mode` e
`action_id`. O Safe Mode continua fail-closed até decisão humana.

## Roadmap para canais asiáticos

A adaptação a **Feishu**, **DingTalk** e **WeChat Work** fica registada como
roadmap. A mesma mensagem localizada pode ser renderizada nos cards/botões
nativos de cada canal, mantendo a regra de decisão única e os links assinados.
Não há integração implementada nesta release e nenhum webhook é incluído nos
templates.
