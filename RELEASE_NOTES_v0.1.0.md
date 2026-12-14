# Above All Starter Kit — v0.1.0

Primeira release pública do **Above All Starter Kit**: dois plugins para
transformar um DeepSeek Harness num agente de IA mais seguro e com custos
previsíveis, sem dependências npm.

## O que inclui

- **Omni Model Router `0.1.0`** — encaminha cada pedido para o modelo mais
  barato que resolve o problema. Tarefas simples e pedidos com PII (CPF,
  cartão, etc.) são forçados para o Ollama local; código, arquitetura e
  raciocínio complexo seguem para DeepSeek/OpenAI/Anthropic. Se o Ollama
  estiver offline, pedidos com PII são bloqueados (sem fallback silencioso
  para a cloud).
- **Cyber Sentinel `0.1.0`** — detecta e bloqueia prompt injection e SQL
  injection, aplica rate limiting HTTP e ativa Safe Mode com alerta HITL
  (a integração assíncrona HITL faz parte da edição Enterprise).
- **Configuração pronta a usar** — `providers.json`, `.env.example` e
  `docker-compose.yml` para subir apenas o Ollama local.
- **Documentação e governança** — README, política de segurança
  (`SECURITY.md`) e licença **Apache-2.0**.

## Quick start

Pré-requisitos: Docker (com Compose) e um DeepSeek Harness com suporte a
plugins. As chaves cloud são opcionais; o Ollama local funciona sem chaves.

1. Suba o Ollama e descarregue os modelos por defeito:

   ```bash
   docker compose up -d
   docker exec above-all-ollama ollama pull qwen2.5-coder:0.5b
   docker exec above-all-ollama ollama pull nomic-embed-text
   ```

2. Copie os plugins e a configuração para o Harness (substitua
   `<dsh-harness>` pelo caminho do seu Harness):

   ```bash
   cp -r plugins/omni-model-router  <dsh-harness>/plugins/
   cp -r plugins/cyber-sentinel     <dsh-harness>/plugins/
   cp providers.json <dsh-harness>/providers.json
   cp .env.example   <dsh-harness>/.env
   ```

   Preencha as chaves de API apenas no `.env` do Harness, se usar providers
   cloud. Em Windows/PowerShell, use `Copy-Item -Recurse` para as pastas e
   `Copy-Item` para os ficheiros.

3. Ative os plugins no DeepSeek Harness e valide o Sentinela:

   ```bash
   curl http://127.0.0.1:8092/health
   ```

   Depois confirme no agente que a ferramenta `cyber_sentinel_status`
   responde.

## Aviso de segurança

- **Nunca faça commit de segredos.** Chaves de API, tokens e passwords vivem
  apenas no `.env` do Harness. `providers.json` referencia variáveis
  (`api_key_env`) e não contém chaves.
- **Fail-closed por defeito.** Uma injeção detectada bloqueia a chamada ao
  modelo. Um pedido com PII nunca é enviado para a cloud como fallback.
- **Safe Mode precisa de aprovação humana.** Sem o HITL da edição Enterprise,
  o agente permanece bloqueado após um Safe Mode — é o comportamento
  pretendido.
- **Isto é um ponto de partida, não um hardening de produção.** Para produção,
  corra o Sentinela em contentor isolado, restrinja a rede e persista o ledger
  num volume dedicado. O `docker-compose.yml` publica o Ollama na porta 11434
  em todas as interfaces; restrinja o acesso em ambientes partilhados.
- **Reporte vulnerabilidades em privado.** Não abra issues públicas com
  detalhes técnicos; siga [`SECURITY.md`](SECURITY.md).

## Licença

Apache-2.0. Os componentes Enterprise (MDS-Core, UIA, HITL, Command Center)
são proprietários e não fazem parte desta release.

**Enterprise Grade. Fail-Closed. Human-in-the-Loop.**
