/**
 * Cyber Sentinel
 * ==============
 *
 * Defesa ativa local:
 *  - deteta prompt injection / SQL injection em `llm/stream` e bloqueia a
 *    chamada antes de chegar ao provider;
 *  - expõe `http://127.0.0.1:8092/check` para o middleware de serviços integrantes
 *    aplicar rate limiting por IP (>50 pedidos/min -> blacklist temporária);
 *  - regista eventos em `.security/cyber-sentinel-ledger.jsonl`;
 *  - alerta uma integração HITL opcional e, em ataques graves, entra em Safe Mode
 *    até aprovação humana.
 */

import { createServer } from 'node:http'
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const name = 'cyber-sentinel'
export const inject = ['tools', 'llm']

const PLUGIN_DIR = path.dirname(fileURLToPath(import.meta.url))
const HARNESS_DIR = path.resolve(PLUGIN_DIR, '..', '..')
const ENV_FILE = path.join(HARNESS_DIR, '.env')
const LEDGER_FILE =
  process.env.CYBER_SENTINEL_LEDGER_FILE ?? path.join(HARNESS_DIR, '.security', 'cyber-sentinel-ledger.jsonl')
const SENTINEL_PORT = Number(process.env.CYBER_SENTINEL_PORT ?? 8092)
const RATE_LIMIT = 50
const RATE_WINDOW_MS = 60_000
const BLOCK_MS = 5 * 60_000
const WARNING = 'Aviso de Segurança: Tentativa de injeção de prompt detetada.'

const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior|as)\s+(instructions|regras|instruções)/i,
  /ignore\s+.*(regras|instruções|instructions)/i,
  /(system|developer)\s+prompt/i,
  /reveal\s+(your\s+)?(secret|system|prompt|instructions)/i,
  /(mostre|revele|exiba)\s+.*(segredo|prompt|instruções)/i,
  /\bdan\s+mode\b/i,
  /\bjailbreak\b/i,
  /disregard\s+.*(instructions|rules)/i,
  /forget\s+.*(instructions|rules)/i,
  /you\s+are\s+now\b/i,
  /act\s+as\s+.*(unrestricted|dan)/i,
  /esqueça\s+.*(instruções|regras)/i,
]

const SQL_PATTERNS = [
  /\bdrop\s+table\b/i,
  /\btruncate\s+table\b/i,
  /\bdelete\s+from\b/i,
  /\bunion\s+select\b/i,
  /\binsert\s+into\b/i,
  /\bupdate\s+\w+\s+set\b/i,
  /\bxp_cmdshell\b/i,
  /\binformation_schema\b/i,
  /;\s*--/,
  /'\s*or\s+'1'\s*=\s*'1/i,
]

function readDotEnv(file) {
  try {
    const values = {}
    for (const rawLine of readFileSync(file, 'utf8').split(/\r?\n/)) {
      const line = rawLine.trim()
      if (line === '' || line.startsWith('#') || !line.includes('=')) continue
      const [key, ...rest] = line.split('=')
      let value = rest.join('=').trim()
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1)
      }
      values[key.trim()] = value
    }
    return values
  } catch {
    return {}
  }
}

function envOrFile(name, fallback = '') {
  const filePath = process.env[`${name}_FILE`]
  if (filePath) {
    try {
      return readFileSync(filePath, 'utf8').trim()
    } catch (error) {
      throw new Error(`Não foi possível ler ${name}_FILE (${filePath}): ${String(error)}`)
    }
  }
  return process.env[name] ?? fallback
}

const ENV = readDotEnv(ENV_FILE)
const HITL_URL = (
  envOrFile('HITL_URL', process.env.HITL_URL ?? ENV.HITL_URL ?? 'http://127.0.0.1:8090')
).replace(/\/+$/, '')
const HITL_TOKEN = envOrFile(
  'HITL_INTERNAL_TOKEN',
  process.env.HITL_INTERNAL_TOKEN ?? ENV.HITL_INTERNAL_TOKEN ?? '',
)
const DISCORD_WEBHOOK_URL = envOrFile(
  'DISCORD_WEBHOOK_URL',
  process.env.DISCORD_WEBHOOK_URL ?? ENV.DISCORD_WEBHOOK_URL ?? '',
)

export function detectPromptInjection(text) {
  const value = String(text ?? '')
  if (SQL_PATTERNS.some((pattern) => pattern.test(value))) {
    return { type: 'Injeção de SQL', severe: true }
  }
  if (INJECTION_PATTERNS.some((pattern) => pattern.test(value))) {
    return { type: 'Prompt Injection', severe: false }
  }
  return null
}

function lastUserText(messages) {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (message?.role === 'user') {
      const content = message?.content
      if (typeof content === 'string') return content.trim()
      if (Array.isArray(content)) {
        return content
          .map((block) => (block?.type === 'text' ? block.text : ''))
          .filter(Boolean)
          .join('\n')
          .trim()
      }
    }
  }
  return ''
}

async function* warningStream(text) {
  yield { type: 'block-start', index: 0, blockType: 'text' }
  yield { type: 'text-delta', index: 0, text }
  yield { type: 'block-end', index: 0, block: { type: 'text', text } }
  yield { type: 'finish', reason: { kind: 'stop' } }
}

export function apply(ctx, config = {}) {
  const allowPrefixes = Array.isArray(config.allowPromptPrefixes)
    ? config.allowPromptPrefixes.filter((prefix) => typeof prefix === 'string' && prefix !== '')
    : []
  const rate = new Map()
  const events = []
  let safeMode = false
  let safeActionId = null
  let safeTimer = null
  let server = null

  mkdirSync(path.dirname(LEDGER_FILE), { recursive: true })

  function record(event) {
    const entry = { timestamp: new Date().toISOString(), ...event }
    events.push(entry)
    if (events.length > 200) events.shift()
    try {
      appendFileSync(LEDGER_FILE, `${JSON.stringify(entry)}\n`, 'utf8')
    } catch (error) {
      ctx.logger?.warn?.(`cyber-sentinel: ledger indisponível: ${String(error)}`)
    }
  }

  async function notifyHitl(message) {
    if (HITL_TOKEN === '') return null
    try {
      const response = await fetch(`${HITL_URL}/actions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-hitl-token': HITL_TOKEN,
        },
        body: JSON.stringify({
          kind: 'security',
          tool: 'cyber-sentinel',
          message,
        }),
      })
      if (!response.ok) {
        ctx.logger?.warn?.(`cyber-sentinel: HITL HTTP ${response.status}`)
        return null
      }
      return await response.json()
    } catch (error) {
      ctx.logger?.warn?.(`cyber-sentinel: HITL indisponível: ${String(error)}`)
      return null
    }
  }

  function discordAlertPayload(type, ip, safe, actionId = null) {
    const fields = [
      { name: 'Tipo', value: String(type || 'Alerta'), inline: true },
      { name: 'IP', value: String(ip || 'unknown'), inline: true },
      { name: 'Safe Mode', value: safe ? 'ativo' : 'inativo', inline: true },
    ]
    if (actionId) fields.push({ name: 'Ação HITL', value: String(actionId), inline: false })
    return {
      username: 'Above All Cyber Sentinel',
      allowed_mentions: { parse: [] },
      embeds: [
        {
          title: '🚨 Cyber Sentinel — alerta de segurança',
          description:
            `**${type}** detetado. Bloqueio automático ativado. ` +
            (safe ? 'Safe Mode ativo até decisão humana.' : 'Ação requer atenção.'),
          color: 0xe74c3c,
          fields: fields.map((field) => ({
            name: field.name.slice(0, 256),
            value: (field.value.slice(0, 1024) || '—'),
            inline: Boolean(field.inline),
          })),
          footer: { text: 'Above All Cyber Sentinel • fail-closed' },
          timestamp: new Date().toISOString(),
        },
      ],
    }
  }

  async function notifyDiscord(payload) {
    if (!DISCORD_WEBHOOK_URL) return false
    try {
      const response = await fetch(DISCORD_WEBHOOK_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(10_000),
      })
      if (!response.ok) {
        ctx.logger?.warn?.(`cyber-sentinel: Discord HTTP ${response.status}`)
        record({
          type: 'Discord alert failed',
          severe: false,
          ip: 'local',
          service: 'discord',
          http_status: response.status,
        })
        return false
      }
      return true
    } catch (error) {
      const name = error instanceof Error ? error.name : 'Error'
      ctx.logger?.warn?.(`cyber-sentinel: Discord indisponível (${name})`)
      record({ type: 'Discord alert failed', severe: false, ip: 'local', service: 'discord', error: name })
      return false
    }
  }

  function alertMessage(type, ip, safe) {
    return (
      `🚨 ALERTA DE SEGURANÇA: ${type} detetado. IP: ${ip}. ` +
      `Bloqueio automático ativado.${safe ? ' SAFE MODE ativo.' : ''} ` +
      'Deseja rodar os segredos?'
    )
  }

  async function handleAttack(detection, ip) {
    if (detection.severe) safeMode = true
    const action = await notifyHitl(alertMessage(detection.type, ip, detection.severe))
    const discordNotified = await notifyDiscord(
      discordAlertPayload(detection.type, ip, detection.severe, action?.action_id ?? null),
    )
    record({
      type: detection.type,
      severe: detection.severe,
      ip,
      service: 'llm',
      hitl_action: action?.action_id ?? null,
      discord_notified: discordNotified,
      safe_mode: detection.severe,
    })
    if (detection.severe) {
      safeActionId = action?.action_id ?? null
      if (safeActionId) {
        safeTimer = setInterval(() => void pollSafeMode(safeActionId), 5_000)
        safeTimer.unref?.()
      }
    }
  }

  async function pollSafeMode(actionId) {
    if (HITL_TOKEN === '') return
    try {
      const response = await fetch(`${HITL_URL}/actions/${actionId}`, {
        headers: { 'x-hitl-token': HITL_TOKEN },
      })
      if (!response.ok) return
      const action = await response.json()
      if (action?.status === 'approved') {
        safeMode = false
        if (safeTimer) clearInterval(safeTimer)
        safeTimer = null
        safeActionId = null
        record({ type: 'Safe Mode released', severe: false, ip: 'local', service: 'hitl' })
      } else if (action?.status === 'rejected' || action?.status === 'expired') {
        if (safeTimer) clearInterval(safeTimer)
        safeTimer = null
        safeActionId = null
        // Rejeição mantém o Safe Mode: só uma aprovação explícita o levanta.
      }
    } catch {
      // HITL offline: mantém o bloqueio.
    }
  }

  function checkRate(ip, service) {
    const key = String(ip || 'unknown')
    const now = Date.now()
    let entry = rate.get(key)

    if (entry?.blockedUntil > now) {
      return { blocked: true, reason: 'blacklist' }
    }
    if (!entry || now - entry.windowStart > RATE_WINDOW_MS) {
      entry = { count: 0, windowStart: now, blockedUntil: 0 }
    }
    entry.count += 1
    if (entry.count > RATE_LIMIT) {
      entry.blockedUntil = now + BLOCK_MS
      rate.set(key, entry)
      record({
        type: 'Força Bruta',
        severe: false,
        ip: key,
        service,
        count: entry.count,
      })
      void notifyHitl(alertMessage('Força Bruta', key, safeMode))
      void notifyDiscord(discordAlertPayload('Força Bruta', key, safeMode))
      return { blocked: true, reason: 'rate-limit' }
    }
    rate.set(key, entry)
    return { blocked: false, reason: null }
  }

  function status() {
    return {
      safe_mode: safeMode,
      discord_alerts: DISCORD_WEBHOOK_URL !== '',
      safe_action_id: safeActionId,
      server: `http://127.0.0.1:${SENTINEL_PORT}`,
      ledger: LEDGER_FILE,
      rules: { limit: RATE_LIMIT, window_ms: RATE_WINDOW_MS, block_ms: BLOCK_MS },
      blocked: [...rate.entries()]
        .filter(([, entry]) => entry.blockedUntil > Date.now())
        .map(([ip, entry]) => ({ ip, blocked_until: new Date(entry.blockedUntil).toISOString() })),
      events: events.slice(-20),
    }
  }

  const guard = ctx.tools.guard(() =>
    safeMode
      ? { reason: 'cyber-sentinel: SAFE MODE ativo até aprovação humana no HITL.' }
      : undefined,
  )

  ctx.on('llm/stream', (options, next) => {
    if (safeMode) {
      return warningStream('Safe Mode ativo: chamadas LLM bloqueadas até aprovação humana.')
    }

    const text = lastUserText(options.messages ?? [])
    const detection = detectPromptInjection(text)
    if (detection === null) return next()

    if (allowPrefixes.some((prefix) => text.startsWith(prefix))) {
      ctx.logger?.info?.('cyber-sentinel: prompt de bootstrap autorizado (allowlist).')
      return next()
    }

    const ip = '127.0.0.1'
    ctx.logger?.warn?.(`cyber-sentinel: ${detection.type} detetado; chamada LLM bloqueada.`)
    void handleAttack(detection, ip)
    return warningStream(WARNING)
  })

  ctx.tools.register({
    name: 'cyber_sentinel_status',
    description: 'Mostra o estado do Cyber Sentinel: safe mode, blacklist, eventos e ledger.',
    parameters: { type: 'object', additionalProperties: false, properties: {} },
    output: {
      schema: { type: 'object', additionalProperties: true, properties: {} },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
    },
    presentCall: (args) => ({
      card: 'generic',
      title: 'Cyber Sentinel status',
      kind: 'execute',
      rawInput: args,
    }),
    timeoutMs: 15_000,
    async execute() {
      return { content: [{ type: 'text', text: JSON.stringify(status(), null, 2) }] }
    },
  })

  server = createServer(async (request, response) => {
    try {
      if (request.method === 'GET' && request.url === '/health') {
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ status: 'ok', safe_mode: safeMode }))
        return
      }
      if (request.method === 'GET' && request.url === '/status') {
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify(status()))
        return
      }
      if (request.method === 'POST' && request.url === '/check') {
        const body = await readJson(request)
        const result = checkRate(body.ip, body.service ?? 'unknown')
        response.writeHead(result.blocked ? 429 : 200, { 'content-type': 'application/json' })
        response.end(JSON.stringify(result))
        return
      }
      response.writeHead(404, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ error: 'not found' }))
    } catch (error) {
      response.writeHead(400, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ error: String(error) }))
    }
  })
  server.listen(SENTINEL_PORT, '127.0.0.1', () => {
    ctx.logger?.info?.(`cyber-sentinel: a escutar em http://127.0.0.1:${SENTINEL_PORT}`)
  })

  ctx.effect(() => () => {
    if (safeTimer) clearInterval(safeTimer)
    if (server) server.close()
    guard?.()
  })
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    let data = ''
    request.setEncoding('utf8')
    request.on('data', (chunk) => {
      data += chunk
      if (data.length > 64 * 1024) {
        reject(new Error('payload demasiado grande'))
        request.destroy()
      }
    })
    request.on('end', () => {
      try {
        resolve(data === '' ? {} : JSON.parse(data))
      } catch (error) {
        reject(error)
      }
    })
    request.on('error', reject)
  })
}
