/**
 * Standalone Cyber-Sentinel para Docker.
 *
 * O plugin DSH `cyber-sentinel` faz a defesa de prompt injection/safe mode no
 * Host. Este processo expõe o mesmo rate limiting HTTP em :8092 para o
 * middleware de serviços integrantes, com blacklist em memória, registo
 * append-only e alertas para integração HITL opcional.
 */

import { createServer } from 'node:http'
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

const PORT = Number(process.env.CYBER_SENTINEL_PORT ?? 8092)
const BIND = process.env.CYBER_SENTINEL_BIND ?? '0.0.0.0'
const HITL_URL = (process.env.HITL_URL ?? 'http://hitl:8090').replace(/\/+$/, '')
const LEDGER_FILE = process.env.LEDGER_FILE ?? path.join(process.cwd(), 'cyber-sentinel-ledger.jsonl')
const RATE_LIMIT = 50
const RATE_WINDOW_MS = 60_000
const BLOCK_MS = 5 * 60_000

const rate = new Map()
const events = []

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

const HITL_TOKEN = envOrFile('HITL_INTERNAL_TOKEN')
const DISCORD_WEBHOOK_URL = envOrFile('DISCORD_WEBHOOK_URL')

mkdirSync(path.dirname(LEDGER_FILE), { recursive: true })

function record(event) {
  const entry = { timestamp: new Date().toISOString(), ...event }
  events.push(entry)
  if (events.length > 200) events.shift()
  try {
    appendFileSync(LEDGER_FILE, `${JSON.stringify(entry)}\n`, 'utf8')
  } catch (error) {
    console.error(`[cyber-sentinel] ledger indisponível: ${String(error)}`)
  }
}

function alertMessage(type, ip) {
  return (
    `🚨 ALERTA DE SEGURANÇA: ${type} detetado. IP: ${ip}. ` +
    'Bloqueio automático ativado. Deseja rodar os segredos?'
  )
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
      body: JSON.stringify({ kind: 'security', tool: 'cyber-sentinel', message }),
    })
    if (!response.ok) {
      console.error(`[cyber-sentinel] HITL HTTP ${response.status}`)
      return null
    }
    return await response.json()
  } catch (error) {
    console.error(`[cyber-sentinel] HITL indisponível: ${String(error)}`)
    return null
  }
}

function discordAlertPayload(type, ip, safe) {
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
        fields: [
          { name: 'Tipo', value: String(type || 'Alerta').slice(0, 1024), inline: true },
          { name: 'IP', value: String(ip || 'unknown').slice(0, 1024), inline: true },
          { name: 'Safe Mode', value: safe ? 'ativo' : 'inativo', inline: true },
        ],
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
      console.error(`[cyber-sentinel] Discord HTTP ${response.status}`)
      record({
        type: 'Discord alert failed',
        ip: 'local',
        service: 'discord',
        http_status: response.status,
      })
      return false
    }
    return true
  } catch (error) {
    const name = error instanceof Error ? error.name : 'Error'
    console.error(`[cyber-sentinel] Discord indisponível (${name})`)
    record({ type: 'Discord alert failed', ip: 'local', service: 'discord', error: name })
    return false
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
    record({ type: 'Força Bruta', ip: key, service, count: entry.count })
    void notifyHitl(alertMessage('Força Bruta', key))
    void notifyDiscord(discordAlertPayload('Força Bruta', key, false))
    return { blocked: true, reason: 'rate-limit' }
  }
  rate.set(key, entry)
  return { blocked: false, reason: null }
}

function status() {
  return {
    server: `http://${BIND}:${PORT}`,
    discord_alerts: DISCORD_WEBHOOK_URL !== '',
    ledger: LEDGER_FILE,
    rules: { limit: RATE_LIMIT, window_ms: RATE_WINDOW_MS, block_ms: BLOCK_MS },
    blocked: [...rate.entries()]
      .filter(([, entry]) => entry.blockedUntil > Date.now())
      .map(([ip, entry]) => ({ ip, blocked_until: new Date(entry.blockedUntil).toISOString() })),
    events: events.slice(-20),
  }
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

const server = createServer(async (request, response) => {
  try {
    if (request.method === 'GET' && request.url === '/health') {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ status: 'ok' }))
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

server.listen(PORT, BIND, () => {
  console.log(`[cyber-sentinel] a escutar em http://${BIND}:${PORT}`)
})
