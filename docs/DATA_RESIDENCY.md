# Data Residency — Above All

Este documento define modos de residência de dados para o Omni Model Router e
para a operação do Above All. O objetivo é preservar **fail-closed**,
canonicalização e auditoria sem assumir que todos os clientes podem usar a
mesma nuvem.

> Os exemplos em `providers.asia.example.json` são **templates**.
> Não contêm chaves reais. O router lê apenas `fallback_enabled`, `routing` e
> `providers` do `providers.json` ativo; copie um perfil para esse ficheiro.

## Princípios

- **PII nunca vai para cloud:** o Omni Router força Ollama local; se o Ollama
  estiver offline, o pedido é bloqueado.
- **Fail-closed:** sem provider permitido/auditoria, a operação não segue.
- **Sem segredos em ficheiros:** usar sempre `api_key_env`; o valor vive no
  ambiente/gestor de segredos.
- **Idioma não altera dados:** locales e UI traduzem apresentação; chaves
  canónicas de estado e payloads de auditoria do MDS permanecem em inglês
  canónico e o hash JCS/SHA-256 não muda.
- **Auditoria local:** MDS, BFF, HITL e ledger de proveniência devem ficar na
  jurisdição acordada; logs e evidências seguem a mesma política.

## Modos

| Modo | Router | Egress cloud | Notas |
| --- | --- | --- | --- |
| `global` | Ollama local + DeepSeek/outros ativos em `providers.json` | Permitido conforme política | Configuração por omissão; validar região de cada provider. |
| `enterprise-on-premise` | Apenas Ollama local; todos os providers cloud desativados; `fallback_enabled=false` | Nenhum | Rede isolada, MDS/PostgreSQL/MinIO/BFF/HITL on-premise. |
| `china-local-only` | Qwen via Ollama local; `fallback_enabled=false`; DeepSeek cloud desativado | Nenhum por omissão | Qualquer cloud doméstica só após aprovação legal/segurança e reconfiguração explícita. |
| `india-edge` | Ollama local + DeepSeek cloud + opção regional desativada por omissão | Aprovação por provider/DPA | Edge local para tarefas simples/PII; endpoint regional opcional no slot `openai`. |
| `mena-residency` | Ollama local + gateway regional OpenAI-compatible no slot `deepseek` | Apenas região aprovada | Restringir egress ao gateway contratado; logs/ledger na região acordada. |

## Detalhe dos modos

### `global`

Usa o `providers.json` atual: Ollama local para tarefas simples/PII e
DeepSeek como cloud por omissão. `fallback_enabled=true` permite fallback
entre providers, mas nunca para PII. Rever regiões e DPAs de cada provider
antes de produção.

### `enterprise-on-premise`

- `fallback_enabled: false`.
- `ollama.enabled: true`; `deepseek`, `openai` e `anthropic` desativados.
- Sem egress para APIs LLM; idealmente sem egress à Internet.
- MDS-Core, PostgreSQL, MinIO, BFF, HITL e Sentinel no mesmo perímetro.
- Fazer backup do ledger e dos volumes de dados.

### `china-local-only`

- `ollama` com modelo Qwen local (ex.: `qwen2.5-coder:7b`).
- `fallback_enabled: false` para impedir fuga automática para cloud.
- O slot `deepseek` fica **desativado** no perfil local-only; se a organização
  aprovar uma cloud doméstica, ativar explicitamente o provider e documentar a
  base legal.
- Modelos/pesos e prompts devem residir em infraestrutura local aprovada.

### `india-edge`

- Ollama local para tarefas simples, PII e operação edge.
- DeepSeek cloud para tarefas complexas, com contrato/DPA aplicável.
- Opção regional: slot `openai` com `base_url` para endpoint regional
  aprovado e `api_key_env: INDIA_REGIONAL_API_KEY`. Fica desativada até
  aprovação; o router escolhe `deepseek` enquanto estiver ativo.
- Preferir processamento e armazenamento na região indiana acordada.

### `mena-residency`

- Ollama local como primeiro nível.
- Gateway regional OpenAI-compatible no slot `deepseek`, com `base_url`
  regional e `api_key_env: MENA_CLOUD_API_KEY`.
- Restringir egress ao endpoint regional; validar residência de logs, backups
  e ledger.
- Não usar um endpoint global como fallback silencioso.

## Exemplo de ativação (sem segredos)

```powershell
$src = 'providers.asia.example.json'
$profile = (Get-Content $src -Raw | ConvertFrom-Json).profiles.'china-local-only'
$active = Get-Content 'providers.json' -Raw | ConvertFrom-Json
$active.fallback_enabled = $profile.fallback_enabled
$active.routing = $profile.routing
$active.providers = $profile.providers
$active | ConvertTo-Json -Depth 10 | Set-Content 'providers.json' -Encoding utf8
```

No Starter Kit, o `providers.json` ativo está na raiz do repositório. Na edição
Enterprise/Harness, o equivalente fica em `dsh-harness/providers.json`.

Depois definir a chave apenas no ambiente do Harness, por exemplo
`DEEPSEEK_API_KEY` ou `MENA_CLOUD_API_KEY`, e reiniciar o plugin. Nunca
versionar valores reais.

## Checklist de operação

- [ ] Modo de residência escolhido e documentado.
- [ ] `fallback_enabled` coerente com o modo.
- [ ] Providers não permitidos com `enabled: false`.
- [ ] Egress restringido por firewall/proxy aos destinos aprovados.
- [ ] Chaves apenas em variáveis de ambiente/segredos.
- [ ] Teste de PII com Ollama offline bloqueia o pedido.
- [ ] `uia_pass_token`/hash JCS validados com os testes de paridade do repositório privado de referência.
- [ ] Logs, ledger e backups na jurisdição acordada.
