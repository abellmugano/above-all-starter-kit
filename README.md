<p align="center">
  <img src="./assets/brand/above-all-emblem-512.png" alt="Above All emblem — AI Governance" width="140" />
</p>

# Above All — Starter Kit

[![License: Apache 2.0](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](LICENSE)
[![Version](https://img.shields.io/badge/version-v0.1.0-blue.svg)](RELEASE_NOTES_v0.1.0.md)
[![Discord](https://img.shields.io/badge/Discord-Join%20Community-5865F2?logo=discord&logoColor=white)](https://discord.gg/FpHfXv5vNW)

**Languages:** [English](./README.md) · [Português](./docs/i18n/README.pt.md) · [中文](./docs/i18n/README.zh-CN.md) · [हिन्दी](./docs/i18n/README.hi.md) · [العربية](./docs/i18n/README.ar.md)

> **Poupe 80% em custos de API e bloqueie injeções de prompt.**
> **O kit essencial para Agentes de IA seguros.**

O **Above All Starter Kit** traz os dois plugins que transformam um Harness
genérico num agente de IA economicamente sustentável e resistente a ataques:

| Plugin | O que faz | Impacto |
| --- | --- | --- |
| **Omni Model Router** | Encaminha cada pedido para o modelo mais barato que resolve o problema: Ollama local para tarefas simples e dados PII, DeepSeek/OpenAI/Anthropic para o que é realmente complexo. | Até **80% de redução** na fatura de API. |
| **Cyber Sentinel** | Deteta e bloqueia prompt injection e SQL injection, aplica rate limiting HTTP e ativa Safe Mode com alerta HITL. | **Zero confiança** no input do utilizador. |

Os dois foram desenhados para trabalhar em conjunto: o Router decide **onde**
corre o pedido; o Sentinela decide **se** o pedido pode correr.

---

## Porque é que isto importa

- **Custos previsíveis.** Uma saudação ou um resumo curto não precisam de um
  modelo de topo. O Router responde localmente e reserva o cloud para código,
  arquitetura e raciocínio complexo.
- **Dados sensíveis ficam em casa.** Se o pedido contém CPF, cartão ou outro
  PII, o Router força o Ollama local. Se o Ollama estiver offline, o pedido é
  **bloqueado** — nunca é enviado para a cloud como fallback silencioso.
- **Fail-closed por defeito.** Uma tentativa de injeção bloqueia a chamada ao
  modelo. Ataques graves colocam o agente em Safe Mode até aprovação humana.
- **Sem dependências npm.** Os plugins são JavaScript puro e correm no Host do
  DeepSeek Harness.

---

## Instalação em 3 passos

### 1. Suba o Ollama local

```bash
docker compose up -d

# Descarregue os modelos usados por defeito:
docker exec above-all-ollama ollama pull qwen2.5-coder:0.5b
docker exec above-all-ollama ollama pull nomic-embed-text
```

O Ollama fica disponível em `http://127.0.0.1:11434`.

### 2. Copie os plugins e configure

```bash
# Copie as duas pastas para o diretório de plugins do seu Harness:
cp -r plugins/omni-model-router  <dsh-harness>/plugins/
cp -r plugins/cyber-sentinel      <dsh-harness>/plugins/

# Copie a configuração para a raiz do Harness:
cp providers.json <dsh-harness>/providers.json
cp .env.example   <dsh-harness>/.env       # e preencha DEEPSEEK_API_KEY
```

No Windows (PowerShell), use `Copy-Item -Recurse` para as pastas e
`Copy-Item` para os ficheiros.

> O Omni Model Router lê `providers.json` e `.env` a **dois níveis acima** da
> pasta do plugin — por isso a estrutura `plugins/omni-model-router` é
> obrigatória. `providers.json` controla `enabled`, `base_url`, `model`,
> `timeout_ms` e `api_key_env` de cada provider.

### 3. Ative no DeepSeek Harness

No DSH: **Plugins → Add plugin** e aponte para cada uma das pastas, ou
adicione os bundles ao perfil:

```yaml
- insert:
    - id: omni-model-router
      name: '@local/omni-model-router'
    - id: cyber-sentinel
      name: '@local/cyber-sentinel'
```

Valide que o Sentinela está vivo:

```bash
curl http://127.0.0.1:8092/health
```

E confirme no agente que a ferramenta `cyber_sentinel_status` responde.

---

## Ver o Router a decidir

Cada decisão fica registada em `<dsh-harness>/.cache/omni-model-router.log`:

```text
[Model-Router] Tarefa simples -> Roteada para Ollama (Local)
[Model-Router] Tarefa complexa -> Roteada para DeepSeek (Cloud)
[Model-Router] Tarefa com PII -> Forçada para Ollama (Local)
```

## O que está incluído

```text
above-all-starter-kit/
├── README.md                  # Este guia
├── RELEASE_NOTES_v0.1.0.md   # Texto da release v0.1.0
├── LICENSE                    # Apache-2.0
├── assets/brand/above-all-emblem-512.png # Emblema oficial Above All
├── providers.asia.example.json # Exemplos seguros de residência regional
├── docs/                      # i18n, data residency e canonicalização
├── SECURITY.md                # Política de segurança
├── docker-compose.yml         # Apenas o Ollama (porta 11434)
├── providers.json             # Cascata de providers (sem segredos)
├── .env.example               # Template de chaves de API
└── plugins/
    ├── omni-model-router/     # Roteamento por custo e PII
    └── cyber-sentinel/        # Defesa ativa + rate limiting + HITL
```

## Cross-platform

- Corre em **Windows**, **Linux** e **macOS**, incluindo Apple Silicon/arm64.
- Python 3.11+ e Node.js 24+ para desenvolvimento; o Ollama pode correr em
  Docker Desktop (Windows/macOS) ou Docker Engine (Linux).
- O [`.gitattributes`](./.gitattributes) normaliza texto: scripts `.sh`, `.py`,
  `.js` e `.yml` em LF e `.ps1` em CRLF; evita ruído de line endings entre SOs.
- A imagem do Ollama no `docker-compose.yml` está fixada por digest e é
  multi-arch (linux/amd64 + linux/arm64). Em Apple Silicon usa-se a variante
  arm64 nativa.
- Em Linux/macOS, se adicionar ou clonar scripts `.sh`, confirme a permissão
  executável com `chmod +x <script>`.

## Segurança e limitações

- Este kit é um **ponto de partida**. Para produção, corra o Sentinela em
  contentor isolado (`plugins/cyber-sentinel/Dockerfile`), com rede restrita e
  o ledger num volume persistente.
- As chaves de API vivem **apenas** no `.env` do Harness. Nunca as coloque em
  `providers.json` nem no repositório.
- O HITL (`async-hitl`, disponível na edição Enterprise) é necessário para
  aprovar ações após um Safe Mode. Sem ele, o agente permanece bloqueado —
  que é o comportamento **fail-closed** pretendido.
- O Router não substitui revisão humana de decisões irreversíveis.

---

## Quer a plataforma completa?

Este Starter Kit é o braço **Open Core** do **Above All**. A edição
**Enterprise** acrescenta:

- **MDS-Core** — identidade de artefactos, hash canónico e grafo de proveniência.
- **UIA** — auditoria automática em três dimensões com evidência física.
- **HITL assíncrono** — aprovação humana por Telegram, com assinatura.
- **Above All UI** — Command Center Kanban `DRAFT → SUBMITTED → AUTHORIZED`.

### Interessado em Enterprise?

Para uma **Auditoria UIA**, um **Piloto Pago On-Premise de 30 dias**, uma
**Licença Enterprise anual** ou para explorar o **Cordis Hub**, abra uma issue em
[GitHub Issues](https://github.com/abellmugano/above-all-starter-kit/issues) com
o título `Enterprise:` ou contacte `abellmugano` via GitHub. Não partilhe
segredos, chaves, dados de clientes ou URLs internas em issues. IoRT é apenas
visão futura de roadmap e não faz parte do escopo v0.1.

## Community & Support

- **Dúvidas, bugs e ideias:** abra uma issue em
  [GitHub Issues](https://github.com/abellmugano/above-all-starter-kit/issues).
- **Contribuições:** pull requests são bem-vindos, desde que não incluam
  segredos, dados pessoais nem ficheiros `.env`. As contribuições são aceites
  ao abrigo da licença Apache-2.0.
- **Segurança:** **não** abra uma issue pública para vulnerabilidades. Siga a
  política de divulgação responsável em [`SECURITY.md`](SECURITY.md).
<!-- DISCORD_LINK_START -->
- **Discord:** [Entrar no servidor Above All](https://discord.gg/FpHfXv5vNW) — convite permanente.
<!-- DISCORD_LINK_END -->

---

## Languages, regional guidance and HITL templates

- [Português](./docs/i18n/README.pt.md) · [中文](./docs/i18n/README.zh-CN.md) · [हिन्दी](./docs/i18n/README.hi.md) · [العربية](./docs/i18n/README.ar.md)
- [Data residency modes](./docs/DATA_RESIDENCY.md) — global, enterprise on-premise, china-local-only, india-edge, mena-residency.
- [Unicode canonicalization and `uia_pass_token`](./docs/CANONICALIZATION.md) — paridade Python↔JS RFC 8785/JCS.
- [Localized HITL and security-alert templates](./docs/i18n/HITL_TEMPLATES.md) — Telegram, Discord e WhatsApp; Feishu, DingTalk e WeChat Work ficam como roadmap.

---

## Licença

O Starter Kit é **Open Source, Apache-2.0** — ver [`LICENSE`](LICENSE). Podes
usar, modificar e distribuir, inclusive em produtos comerciais, mantendo o
aviso de copyright. Os componentes Enterprise (MDS-Core, UIA, HITL, Command
Center) são **proprietários** e não fazem parte deste pacote.

> **Brand:** Above All emblem — brand asset of Abel Mugano. The Apache-2.0
> license covers the code; the emblem is not licensed under Apache-2.0.

**Enterprise Grade. Fail-Closed. Human-in-the-Loop.**
