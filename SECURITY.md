# Security Policy

Above All is a governance layer for AI agents. Security reports are treated as
first-class engineering work, not as public bug reports.

## Supported versions

| Version | Supported |
| --- | --- |
| `0.1.x` (current) | ✅ |
| `< 0.1` | ❌ |

Security fixes land on `main` and in the latest `0.1.x` release. There are no
backports to unreleased snapshots.

## Reporting a vulnerability

**Do not open a public issue, discussion, or pull request for a suspected
vulnerability.**

Use GitHub **Private Vulnerability Reporting** (preferred):

1. Open the repository on GitHub.
2. Go to **Security → Advisories → Report a vulnerability**.
3. Describe the issue privately; the maintainers can reply and coordinate a
   fix in the same advisory.

If Private Vulnerability Reporting is unavailable, open a **minimal** issue
titled `Security contact request` that contains no technical details, and a
maintainer will provide a private channel. Never paste a working exploit,
secrets, customer data, or production URLs into a public thread.

### What to include

- Affected component and version/commit (for example
  `omni-model-router@0.1.0`, `cyber-sentinel`, MDS-Core API, BFF).
- Impact: what an attacker gains (prompt-injection bypass, PII reaching a
  cloud provider, authentication bypass, signature forgery, secret exposure).
- Reproduction: minimal steps, configuration, and a sanitized proof of
  concept. Do not include real API keys, tokens, or personal data.
- Whether the issue is already public anywhere.
- Optional: a suggested fix or patch.

## What to expect

| Stage | Target |
| --- | --- |
| Acknowledgement | within 72 hours |
| Initial assessment and severity | within 7 days |
| Fix or mitigation plan | within 30 days for HIGH/CRITICAL |
| Coordinated disclosure | 90 days after acknowledgement, or earlier by agreement |

We will keep you informed, credit you in the advisory if you want, and tell
you before any public disclosure. If a fix takes longer than 90 days, we will
agree on a new date with you rather than publish silently.

## Scope

In scope:

- `omni-model-router`: PII detection bypass, silent cloud fallback, routing
  rules that leak sensitive prompts, cost-accounting manipulation.
- `cyber-sentinel`: prompt/SQL injection bypass, rate-limit evasion, Safe
  Mode escape, ledger tampering, fail-open behaviour.
- MDS-Core: canonical-hash collisions, state-machine bypass, authorization
  forgery, provenance tampering, API-key handling.
- UIA and UIA Gatekeeper: forged audit evidence, `uia_pass_token` forgery,
  gate bypass.
- Async HITL: decision-token replay, approval forgery, webhook spoofing.
- Above All UI / BFF: authentication bypass, secret exposure to the browser,
  SSRF, XSS.
- Starter Kit: `docker-compose.yml`, `providers.json`, plugin packaging, and
  install instructions that would make a default deployment unsafe.

Out of scope:

- Vulnerabilities in Ollama, DeepSeek, OpenAI, Anthropic, Telegram, or other
  third-party services — report them upstream.
- Known CVEs in dependencies that already have a public advisory and no
  exploitable path through this project.
- Volumetric denial of service, spam, and brute force without a bypass.
- Social engineering, physical access, and attacks that require a already
  compromised host or stolen credentials.
- Findings that require disabling a security control (for example running
  with an intentionally empty secret) and then calling the result a bypass.

## Safe harbour

We welcome good-faith research. If you act in good faith, stay within the
scope above, avoid privacy violations and data destruction, and give us a
reasonable window to fix the issue before disclosure, we will not pursue
legal action or report you to authorities for your research.

Please do not: access, modify, or exfiltrate data that is not yours; test
against production systems you do not own; degrade service for other users;
or use social engineering against maintainers.

## Security design notes

These are intentional properties, not bugs. Reports that show a deviation
from them are in scope:

- **Fail-closed.** Prompt-injection hits block the model call; PII requests
  never fall back to the cloud; a failed audit does not receive a pass token.
- **Human-in-the-loop.** Destructive actions and irreversible artefacts wait
  for an explicit human decision; rejection keeps the block.
- **Secrets stay out of the repository.** `.env`, databases, logs, and drafts
  are ignored; only `*.example` templates are versioned.
- **Provenance is append-only.** Artefact hashes and parent edges are not
  rewritten after submission.

## For maintainers

Enable **Private Vulnerability Reporting** in Settings → Code security for
every public repository, keep branch protection on `main`, and rotate any
credential that appears in a report before publishing the advisory.
