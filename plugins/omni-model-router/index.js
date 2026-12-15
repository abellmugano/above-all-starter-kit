/**
 * Omni Model Router
 * =================
 *
 * Provider-agnostic routing for DSH `llm/stream`:
 *
 *  - PII (CPF/cartão) -> Ollama local, sempre; sem fallback cloud.
 *  - Tarefa simples -> Ollama; se falhar e `fallback_enabled` -> DeepSeek.
 *  - Tarefa complexa -> DeepSeek (ou OpenAI/Anthropic se o primeiro estiver
 *    desativado); tarefas com ferramentas usam o adapter DSH para preservar
 *    o protocolo de tool calls.
 *
 * Configuração: dsh-harness/providers.json.
 * Log: dsh-harness/.cache/omni-model-router.log.
 */

import { createHash } from 'node:crypto'
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const name = 'omni-model-router'
export const inject = ['llm']

const PLUGIN_DIR = path.dirname(fileURLToPath(import.meta.url))
const HARNESS_DIR = path.resolve(PLUGIN_DIR, '..', '..')
const PROVIDERS_FILE = path.join(HARNESS_DIR, 'providers.json')
const ENV_FILE = path.join(HARNESS_DIR, '.env')
const LOG_FILE = path.join(HARNESS_DIR, '.cache', 'omni-model-router.log')
const COST_LOG_FILE = path.join(HARNESS_DIR, '.cache', 'cost-optimizer.log')
const DATA_DIR = path.join(HARNESS_DIR, 'data')
const CACHE_DB_FILE = path.join(DATA_DIR, 'cache.db')
const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000
const CACHE_SIMILARITY = 0.95
const CACHE_HIT_USD = 0.05
const OLLAMA_BASELINE_USD = 0.02
const PII_BASELINE_USD = 0.03
const CLOUD_BASELINE_USD = 0.05
const EMBED_MODEL = 'nomic-embed-text:latest'
const DEFAULT_SIMPLE_MAX = 280
const ROUTER_BYPASS = '__omniRouterBypass'

// Uma única linha de log por processo comprova que a regra de segurança atuou.
let bypassLogged = false

const SIMPLE_PATTERNS = [
  /^(olá|ola|oi|hello|hi|hey|bom dia|boa tarde|boa noite|obrigad[oa]|thanks|thank you)(?:\s|$|[!,.?])/i,
  /^(resume|resumo|summarize|sumariza)\b/i,
]

const COMPLEX_PATTERNS = [
  /```/,
  /\b(code|código|function|class|bug|stack trace|refactor|sql|python|javascript|typescript|rust|go)\b/i,
  /\b(matemática|matematica|álgebra|algebra|integral|derivada|teorema|prova|prove|equação|equation)\b/i,
  /\b(arquitetura|architecture|design pattern|migração|migration)\b/i,
]

const CPF_PATTERN = /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/
const CARD_PATTERN = /\b(?:\d[ -]*?){13,19}\b/g

function readDotEnv() {
  try {
    const values = {}
    for (const rawLine of readFileSync(ENV_FILE, 'utf8').split(/\r?\n/)) {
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

function luhn(digits) {
  if (digits.length < 13 || digits.length > 19) return false
  let sum = 0
  let double = false
  for (let index = digits.length - 1; index >= 0; index--) {
    let digit = Number(digits[index])
    if (Number.isNaN(digit)) return false
    if (double) {
      digit *= 2
      if (digit > 9) digit -= 9
    }
    sum += digit
    double = !double
  }
  return sum % 10 === 0
}

export function detectPii(text) {
  const value = String(text ?? '')
  if (CPF_PATTERN.test(value)) return true
  for (const candidate of value.match(CARD_PATTERN) ?? []) {
    const digits = candidate.replace(/\D/g, '')
    if (luhn(digits)) return true
  }
  return false
}

export function classifyTask(text, simpleMaxChars = DEFAULT_SIMPLE_MAX) {
  const prompt = String(text ?? '').trim()
  if (detectPii(prompt)) return 'pii'
  if (COMPLEX_PATTERNS.some((pattern) => pattern.test(prompt))) return 'complex'
  if (
    prompt.length > 0 &&
    prompt.length <= simpleMaxChars &&
    SIMPLE_PATTERNS.some((pattern) => pattern.test(prompt))
  ) {
    return 'simple'
  }
  return 'complex'
}

function lastUserText(messages) {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (message?.role === 'user') return messageText(message)
  }
  return ''
}

function stripSystemReminder(text) {
  let value = String(text ?? '').trim()
  value = value.replace(/<system-reminder>[\s\S]*$/i, '').trim()
  value = value.replace(/^Background subagent[\s\S]*$/i, '').trim()
  value = value.replace(/\n?Your final answer is delivered automatically[\s\S]*$/i, '').trim()
  return value
}

function isContextText(text) {
  return /^(?:<system-reminder>|Time sampled while preparing|Browser time zone|Current working directory|Current DSH|Current DeepSeek Harness|The following information describes your current session|Background subagent|Its closing message)/i.test(
    String(text ?? '').trim(),
  )
}

function taskText(messages) {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (message?.role !== 'user') continue
    const raw = messageText(message)
    if (raw === '') continue
    if (isContextText(raw)) continue
    const clean = stripSystemReminder(raw)
    if (clean === '') continue
    if (isContextText(clean)) continue
    if (/^Background subagent|Its closing message|tool[_-]?result|function_results/i.test(clean)) {
      continue
    }
    return clean
  }
  return stripSystemReminder(lastUserText(messages))
}

function messageText(message) {
  const content = message?.content
  if (typeof content === 'string') return content.trim()
  if (Array.isArray(content)) {
    return content
      .map((block) => (block?.type === 'text' ? block.text : ''))
      .filter(Boolean)
      .join('\n')
      .trim()
  }
  return ''
}

function loadProviders(ctx) {
  try {
    const parsed = JSON.parse(readFileSync(PROVIDERS_FILE, 'utf8'))
    if (parsed === null || typeof parsed !== 'object' || typeof parsed.providers !== 'object') {
      throw new Error('formato inválido')
    }
    return parsed
  } catch (error) {
    ctx.logger?.warn?.(`omni-model-router: providers.json ilegível (${String(error)}).`)
    return { fallback_enabled: false, routing: {}, providers: {} }
  }
}

function resolveApiKey(provider) {
  if (typeof provider.api_key === 'string' && provider.api_key !== '') return provider.api_key
  const name = provider.api_key_env
  if (typeof name === 'string' && name !== '') {
    return process.env[name] ?? readDotEnv()[name] ?? ''
  }
  return ''
}

function logRoute(ctx, message) {
  const line = `[Model-Router] ${message}`
  ctx.logger?.info?.(line)
  try {
    mkdirSync(path.dirname(LOG_FILE), { recursive: true })
    appendFileSync(LOG_FILE, `${new Date().toISOString()} ${line}\n`, 'utf8')
  } catch (error) {
    ctx.logger?.warn?.(`omni-model-router: log indisponível (${String(error)}).`)
  }
}

function sha256(text) {
  return createHash('sha256').update(String(text)).digest('hex')
}

function logCost(ctx, message) {
  const line = `[Cost-Optimizer] ${message}`
  ctx.logger?.info?.(line)
  try {
    mkdirSync(path.dirname(COST_LOG_FILE), { recursive: true })
    appendFileSync(COST_LOG_FILE, `${new Date().toISOString()} ${line}\n`, 'utf8')
  } catch (error) {
    ctx.logger?.warn?.(`omni-model-router: cost log indisponível (${String(error)}).`)
  }
}

function openCache(ctx) {
  try {
    mkdirSync(DATA_DIR, { recursive: true })
    const db = new DatabaseSync(CACHE_DB_FILE)
    db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS semantic_cache (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        prompt_hash TEXT NOT NULL,
        prompt TEXT NOT NULL,
        embedding TEXT NOT NULL,
        response TEXT NOT NULL,
        provider TEXT,
        model TEXT,
        created_at TEXT NOT NULL,
        last_used TEXT NOT NULL,
        hits INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_semantic_cache_created
        ON semantic_cache (created_at);
      CREATE TABLE IF NOT EXISTS cost_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        created_at TEXT NOT NULL,
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        cache_hit INTEGER NOT NULL DEFAULT 0,
        actual_cost REAL NOT NULL DEFAULT 0,
        baseline_cost REAL NOT NULL DEFAULT 0,
        saved REAL NOT NULL DEFAULT 0,
        prompt_hash TEXT,
        original_chars INTEGER,
        optimized_chars INTEGER,
        summary_used INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_cost_events_created
        ON cost_events (created_at);
    `)
    return db
  } catch (error) {
    ctx.logger?.warn?.(`omni-model-router: cache.db indisponível (${String(error)}).`)
    return null
  }
}

function recordCost(db, event) {
  if (!db) return
  try {
    db.prepare(
      `INSERT INTO cost_events
        (created_at, provider, model, cache_hit, actual_cost, baseline_cost, saved,
         prompt_hash, original_chars, optimized_chars, summary_used)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      new Date().toISOString(),
      String(event.provider ?? 'unknown'),
      String(event.model ?? ''),
      event.cacheHit ? 1 : 0,
      Number(event.actualCost ?? 0),
      Number(event.baselineCost ?? 0),
      Number(event.saved ?? 0),
      event.promptHash ?? null,
      Number(event.originalChars ?? 0),
      Number(event.optimizedChars ?? 0),
      event.summaryUsed ? 1 : 0,
    )
  } catch (error) {
    // O router continua; o registo de custos é acessório.
    console.warn(`[Cost-Optimizer] cost event não registado: ${String(error)}`)
  }
}

function hashEmbedding(text) {
  const vector = new Array(256).fill(0)
  const tokens = String(text).toLowerCase().match(/[a-z0-9áéíóúãõç]{2,}/g) ?? []
  for (const token of tokens) {
    let hash = 2166136261
    for (let index = 0; index < token.length; index++) {
      hash ^= token.charCodeAt(index)
      hash = Math.imul(hash, 16777619)
    }
    vector[Math.abs(hash) % vector.length] += 1
  }
  const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0)) || 1
  return vector.map((value) => value / norm)
}

async function embedPrompt(text, providers) {
  const provider = providers.ollama
  if (provider?.enabled === true && typeof provider.base_url === 'string') {
    try {
      const baseUrl = provider.base_url.replace(/\/+$/, '')
      const response = await fetch(`${baseUrl}/api/embeddings`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: process.env.OLLAMA_EMBED_MODEL ?? EMBED_MODEL,
          prompt: String(text).slice(0, 8000),
        }),
        signal: AbortSignal.timeout(20000),
      })
      if (response.ok) {
        const data = await response.json()
        if (Array.isArray(data.embedding) && data.embedding.length > 0) {
          return data.embedding.map(Number)
        }
      }
    } catch {
      // Ollama offline: cai para o hash determinístico.
    }
  }
  return hashEmbedding(text)
}

function cosine(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return 0
  let dot = 0
  let normA = 0
  let normB = 0
  for (let index = 0; index < a.length; index++) {
    dot += a[index] * b[index]
    normA += a[index] * a[index]
    normB += b[index] * b[index]
  }
  if (normA === 0 || normB === 0) return 0
  return dot / (Math.sqrt(normA) * Math.sqrt(normB))
}

function findCache(db, embedding) {
  if (!db || !Array.isArray(embedding) || embedding.length === 0) return null
  const cutoff = new Date(Date.now() - CACHE_TTL_MS).toISOString()
  try {
    const rows = db
      .prepare(
        `SELECT id, prompt, embedding, response, provider, model, created_at
         FROM semantic_cache WHERE created_at >= ?
         ORDER BY last_used DESC LIMIT 200`,
      )
      .all(cutoff)
    let best = null
    for (const row of rows) {
      let stored
      try {
        stored = JSON.parse(row.embedding)
      } catch {
        continue
      }
      const similarity = cosine(embedding, stored)
      if (similarity >= CACHE_SIMILARITY && (best === null || similarity > best.similarity)) {
        best = { ...row, similarity }
      }
    }
    if (best === null) return null
    db.prepare('UPDATE semantic_cache SET hits = hits + 1, last_used = ? WHERE id = ?').run(
      new Date().toISOString(),
      best.id,
    )
    return best
  } catch (error) {
    console.warn(`[Cost-Optimizer] cache lookup falhou: ${String(error)}`)
    return null
  }
}

function storeCache(db, prompt, embedding, response, provider, model) {
  if (!db || !Array.isArray(embedding) || embedding.length === 0) return
  if (String(response ?? '').trim() === '') return
  try {
    const now = new Date().toISOString()
    db.prepare(
      `INSERT INTO semantic_cache
        (prompt_hash, prompt, embedding, response, provider, model, created_at, last_used, hits)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`,
    ).run(
      sha256(prompt),
      String(prompt).slice(0, 4000),
      JSON.stringify(embedding),
      String(response).slice(0, 20000),
      String(provider ?? 'unknown'),
      String(model ?? ''),
      now,
      now,
    )
  } catch (error) {
    console.warn(`[Cost-Optimizer] cache store falhou: ${String(error)}`)
  }
}

function minifyJson(text) {
  const value = String(text ?? '').trim()
  if (!value.startsWith('{') && !value.startsWith('[')) return text
  try {
    return JSON.stringify(JSON.parse(value))
  } catch {
    return text
  }
}

function minifyJsonFragments(text) {
  return String(text).replace(/\{[\s\S]{0,4000}?\}/g, (candidate) => {
    try {
      return JSON.stringify(JSON.parse(candidate))
    } catch {
      return candidate
    }
  })
}

function cleanText(text) {
  let value = String(text ?? '')
  value = value.replace(/[ \t]+$/gm, '')
  value = value.replace(/\n{3,}/g, '\n\n')
  value = minifyJson(value)
  value = minifyJsonFragments(value)
  return value.trim()
}

function cleanMessage(message) {
  if (message === null || typeof message !== 'object') return message
  const content = message.content
  if (typeof content === 'string') {
    return { ...message, content: cleanText(content) }
  }
  if (Array.isArray(content)) {
    return {
      ...message,
      content: content.map((block) =>
        block?.type === 'text' && typeof block.text === 'string'
          ? { ...block, text: cleanText(block.text) }
          : block,
      ),
    }
  }
  return message
}

function charsOf(system, messages) {
  let total = String(system ?? '').length
  for (const message of messages ?? []) total += messageText(message).length
  return total
}

async function summarizeOld(messages, providers) {
  const provider = providers.ollama
  if (provider?.enabled !== true || messages.length === 0) return ''
  const context = messages
    .map((message) => `${message.role}: ${messageText(message)}`)
    .filter((line) => line.trim() !== '')
    .join('\n')
    .slice(0, 7000)
  if (context === '') return ''
  try {
    const response = await fetch(`${String(provider.base_url).replace(/\/+$/, '')}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: String(provider.model ?? 'qwen2.5-coder:0.5b'),
        stream: false,
        options: { temperature: 0.1, num_predict: 220 },
        messages: [
          {
            role: 'user',
            content:
              'Resume o histórico abaixo em até 8 linhas, preservando decisões, ' +
              'restrições, nomes de ficheiros e factos necessários. Não inventes. ' +
              'Devolve apenas o resumo.\n\n' +
              context,
          },
        ],
      }),
      signal: AbortSignal.timeout(30000),
    })
    if (!response.ok) return ''
    const data = await response.json()
    return String(data?.message?.content ?? '').trim()
  } catch {
    return ''
  }
}

async function optimizeMessages(options, providers) {
  const originalMessages = options.messages ?? []
  const originalSystem = typeof options.system === 'string' ? options.system : ''
  const originalChars = charsOf(originalSystem, originalMessages)
  let system = cleanText(originalSystem)
  let messages = originalMessages.map(cleanMessage)
  let summaryUsed = false

  if (originalMessages.length > 10) {
    const old = messages.slice(0, -4)
    const recent = messages.slice(-4)
    const summary = await summarizeOld(old, providers)
    if (summary !== '') {
      system = `${system}\n\nResumo do contexto anterior (gerado localmente):\n${summary}`.trim()
      messages = recent
      summaryUsed = true
    }
  }

  return {
    system,
    messages,
    originalChars,
    optimizedChars: charsOf(system, messages),
    summaryUsed,
  }
}

function withOptimized(options, optimized) {
  return { ...options, system: optimized.system, messages: optimized.messages }
}

async function* textStream(text) {
  yield { type: 'block-start', index: 0, blockType: 'text' }
  yield { type: 'text-delta', index: 0, text }
  yield { type: 'block-end', index: 0, block: { type: 'text', text } }
  yield { type: 'finish', reason: { kind: 'stop' } }
}

async function* finalize(source, meta) {
  let text = ''
  let toolCall = false
  for await (const chunk of source) {
    if (
      chunk?.type === 'tool-call-delta' ||
      (chunk?.type === 'block-start' && chunk?.blockType === 'tool-call') ||
      (chunk?.type === 'finish' && chunk?.reason?.kind === 'tool-calls')
    ) {
      toolCall = true
    }
    if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') {
      text += chunk.text
    }
    yield chunk
  }

  if (!toolCall && meta.cacheable && meta.embedding && text.trim() !== '') {
    storeCache(meta.db, meta.prompt, meta.embedding, text, meta.cost.provider, meta.cost.model)
  }
  recordCost(meta.db, {
    ...meta.cost,
    promptHash: meta.promptHash,
    originalChars: meta.originalChars,
    optimizedChars: meta.optimizedChars,
    summaryUsed: meta.summaryUsed,
  })
  if (meta.savingsLog) logCost(meta.ctx, meta.savingsLog)
}

async function* handleStream(ctx, options, next, deps) {
  // Regra de segurança (topo do roteamento): pedidos que trazem ferramentas
  // nunca são desviados para Ollama/cloud direto. O protocolo de tool calls
  // exige o adapter DSH; reencaminhar estes pedidos provoca INVALID_REQUEST
  // quando o Harness lê ficheiros ou corre comandos.
  if (Array.isArray(options?.tools) && options.tools.length > 0) {
    if (!bypassLogged) {
      bypassLogged = true
      logRoute(ctx, 'Ferramentas presentes -> router em bypass (adapter DSH).')
    }
    yield* next()
    return
  }

  if (options?.[ROUTER_BYPASS] === true) {
    yield* next()
    return
  }

  const { providers, fallbackEnabled, simpleMax, db } = deps
  const prompt = taskText(options.messages ?? [])
  if (prompt === '') {
    yield* next()
    return
  }

  const tier = classifyTask(prompt, simpleMax)
  const promptHash = sha256(prompt)

  if (tier === 'pii') {
    logRoute(ctx, 'Tarefa com PII -> Forçada para Ollama (Local)')
    const optimized = await optimizeMessages(options, providers)
    if (optimized.originalChars !== optimized.optimizedChars) {
      logCost(
        ctx,
        `Token Diet: ${optimized.originalChars} -> ${optimized.optimizedChars} chars` +
          `${optimized.summaryUsed ? ' (resumo Ollama)' : ''}.`,
      )
    }
    yield* finalize(
      streamOllama(withOptimized(options, optimized), {
        ctx,
        provider: providers.ollama,
        pii: true,
        fallbackEnabled,
        next,
      }),
      {
        ctx,
        db,
        prompt,
        embedding: null,
        promptHash,
        cacheable: false,
        originalChars: optimized.originalChars,
        optimizedChars: optimized.optimizedChars,
        summaryUsed: optimized.summaryUsed,
        cost: {
          provider: 'ollama',
          model: providers.ollama?.model ?? '',
          actualCost: 0,
          baselineCost: PII_BASELINE_USD,
          saved: PII_BASELINE_USD,
        },
        savingsLog: `PII local: US$ 0.0000 vs cloud US$ ${PII_BASELINE_USD.toFixed(4)} (economia US$ ${PII_BASELINE_USD.toFixed(4)}).`,
      },
    )
    return
  }

  let embedding = null
  if (db !== null) {
    embedding = await embedPrompt(prompt, providers)
    const hit = findCache(db, embedding)
    if (hit) {
      logCost(ctx, 'Cache Hit. US$ 0.05 economizados.')
      recordCost(db, {
        provider: 'cache',
        model: hit.model ?? 'semantic-cache',
        cacheHit: true,
        actualCost: 0,
        baselineCost: CACHE_HIT_USD,
        saved: CACHE_HIT_USD,
        promptHash,
        originalChars: prompt.length,
        optimizedChars: prompt.length,
        summaryUsed: false,
      })
      logRoute(ctx, `Tarefa ${tier === 'simple' ? 'simples' : 'complexa'} -> Cache semântico (local)`)
      yield* textStream(hit.response)
      return
    }
  }

  const optimized = await optimizeMessages(options, providers)

  if (tier === 'simple') {
    if (optimized.originalChars !== optimized.optimizedChars) {
      logCost(
        ctx,
        `Token Diet: ${optimized.originalChars} -> ${optimized.optimizedChars} chars` +
          `${optimized.summaryUsed ? ' (resumo Ollama)' : ''}.`,
      )
    }
    logRoute(ctx, 'Tarefa simples -> Roteada para Ollama (Local)')
    yield* finalize(
      streamOllama(withOptimized(options, optimized), {
        ctx,
        provider: providers.ollama,
        pii: false,
        fallbackEnabled,
        next,
      }),
      {
        ctx,
        db,
        prompt,
        embedding,
        promptHash,
        cacheable: true,
        originalChars: optimized.originalChars,
        optimizedChars: optimized.optimizedChars,
        summaryUsed: optimized.summaryUsed,
        cost: {
          provider: 'ollama',
          model: providers.ollama?.model ?? '',
          actualCost: 0,
          baselineCost: OLLAMA_BASELINE_USD,
          saved: OLLAMA_BASELINE_USD,
        },
        savingsLog: `Ollama local: US$ 0.0000 vs cloud US$ ${OLLAMA_BASELINE_USD.toFixed(4)} (economia US$ ${OLLAMA_BASELINE_USD.toFixed(4)}).`,
      },
    )
    return
  }

  const cloud = selectCloud(providers)
  if (cloud === null) {
    logRoute(ctx, 'Tarefa complexa -> sem provider cloud ativo; mantém provider DSH')
    yield* finalize(next(), {
      ctx,
      db,
      prompt,
      embedding,
      promptHash,
      cacheable: true,
      originalChars: optimized.originalChars,
      optimizedChars: optimized.originalChars,
      summaryUsed: false,
      cost: {
        provider: 'dsh',
        model: 'default',
        actualCost: CLOUD_BASELINE_USD,
        baselineCost: CLOUD_BASELINE_USD,
        saved: 0,
      },
    })
    return
  }

  const label = providerLabel(cloud.name)
  logRoute(ctx, `Tarefa complexa -> Roteada para ${label} (Cloud)`)

  if (cloud.name === 'deepseek') {
    // Usa o adapter DSH com as mensagens já otimizadas; o marcador evita
    // reentrar no router e preserva o protocolo de tool-calls.
    const ratio =
      optimized.originalChars > 0
        ? Math.max(0.1, optimized.optimizedChars / optimized.originalChars)
        : 1
    const actualCost = CLOUD_BASELINE_USD * ratio
    const saved = CLOUD_BASELINE_USD - actualCost
    if (optimized.originalChars !== optimized.optimizedChars) {
      logCost(
        ctx,
        `Token Diet: ${optimized.originalChars} -> ${optimized.optimizedChars} chars` +
          `${optimized.summaryUsed ? ' (resumo Ollama)' : ''}.`,
      )
    }
    const nestedOptions = withOptimized(options, optimized)
    nestedOptions[ROUTER_BYPASS] = true
    yield* finalize(ctx.llm.stream(nestedOptions), {
      ctx,
      db,
      prompt,
      embedding,
      promptHash,
      cacheable: true,
      originalChars: optimized.originalChars,
      optimizedChars: optimized.optimizedChars,
      summaryUsed: optimized.summaryUsed,
      cost: {
        provider: 'deepseek',
        model: cloud.model ?? 'deepseek-chat',
        actualCost,
        baselineCost: CLOUD_BASELINE_USD,
        saved,
      },
      savingsLog: `DeepSeek com Token Diet: US$ ${actualCost.toFixed(4)} vs US$ ${CLOUD_BASELINE_USD.toFixed(4)} (economia US$ ${saved.toFixed(4)}).`,
    })
    return
  }

  const ratio =
    optimized.originalChars > 0
      ? Math.max(0.1, optimized.optimizedChars / optimized.originalChars)
      : 1
  const actualCost = CLOUD_BASELINE_USD * ratio
  const saved = CLOUD_BASELINE_USD - actualCost
  if (optimized.originalChars !== optimized.optimizedChars) {
    logCost(
      ctx,
      `Token Diet: ${optimized.originalChars} -> ${optimized.optimizedChars} chars` +
        `${optimized.summaryUsed ? ' (resumo Ollama)' : ''}.`,
    )
  }
  yield* finalize(
    streamCloud(withOptimized(options, optimized), {
      ctx,
      provider: cloud,
      providerName: cloud.name,
      fallbackEnabled,
      next,
    }),
    {
      ctx,
      db,
      prompt,
      embedding,
      promptHash,
      cacheable: true,
      originalChars: optimized.originalChars,
      optimizedChars: optimized.optimizedChars,
      summaryUsed: optimized.summaryUsed,
      cost: {
        provider: cloud.name,
        model: cloud.model ?? '',
        actualCost,
        baselineCost: CLOUD_BASELINE_USD,
        saved,
      },
      savingsLog: `${label} com Token Diet: US$ ${actualCost.toFixed(4)} vs US$ ${CLOUD_BASELINE_USD.toFixed(4)} (economia US$ ${saved.toFixed(4)}).`,
    },
  )
}

export function apply(ctx) {
  const settings = loadProviders(ctx)
  const providers = settings.providers ?? {}
  const fallbackEnabled = settings.fallback_enabled !== false
  const configuredSimpleMax = Number(settings.routing?.simple_max_chars)
  const simpleMax = Number.isFinite(configuredSimpleMax) && configuredSimpleMax > 0
    ? configuredSimpleMax
    : DEFAULT_SIMPLE_MAX
  const db = openCache(ctx)

  const active = Object.entries(providers)
    .filter(([, provider]) => provider?.enabled === true)
    .map(([name]) => name)
  ctx.logger?.info?.(
    `omni-model-router: ativos=[${active.join(', ')}], fallback=${fallbackEnabled}, simpleMax=${simpleMax}, cache=${db ? CACHE_DB_FILE : 'off'}`,
  )

  ctx.on('llm/stream', (options, next) =>
    handleStream(ctx, options, next, { providers, fallbackEnabled, simpleMax, db }),
  )

  if (db !== null) {
    ctx.effect(() => () => {
      try {
        db.close()
      } catch {
        // encerramento best-effort
      }
    })
  }
}

function selectCloud(providers) {
  for (const name of ['deepseek', 'openai', 'anthropic']) {
    if (providers[name]?.enabled === true) return { ...providers[name], name }
  }
  return null
}

function providerLabel(name) {
  if (name === 'deepseek') return 'DeepSeek'
  if (name === 'openai') return 'OpenAI'
  if (name === 'anthropic') return 'Anthropic'
  return name
}

function signalWithTimeout(signal, timeoutMs) {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return signal
  const timeout = AbortSignal.timeout(timeoutMs)
  return signal ? AbortSignal.any([signal, timeout]) : timeout
}

async function* warningStream(text) {
  yield { type: 'block-start', index: 0, blockType: 'text' }
  yield { type: 'text-delta', index: 0, text }
  yield { type: 'block-end', index: 0, block: { type: 'text', text } }
  yield { type: 'finish', reason: { kind: 'stop' } }
}

function toChatMessages(options) {
  const messages = []
  if (typeof options.system === 'string' && options.system !== '') {
    messages.push({ role: 'system', content: options.system })
  }
  for (const message of options.messages ?? []) {
    const content = messageText(message)
    if (content === '') continue
    const role = message.role === 'developer' ? 'system' : message.role
    if (role === 'system' || role === 'user' || role === 'assistant') {
      messages.push({ role, content })
    }
  }
  return messages
}

async function* streamOllama(options, { ctx, provider, pii, fallbackEnabled, next }) {
  if (!provider || provider.enabled !== true) {
    if (pii) {
      logRoute(ctx, 'PII -> Ollama não configurado; pedido bloqueado')
      yield* warningStream(
        'Aviso de Segurança: o pedido contém PII e o Ollama local não está configurado; não foi enviado para a cloud.',
      )
      return
    }
    logRoute(ctx, 'Ollama não configurado')
    if (fallbackEnabled) {
      logRoute(ctx, 'Tarefa simples -> Ollama indisponível; fallback para DeepSeek (Cloud)')
      yield* next()
      return
    }
    yield* warningStream('Omni-Router: Ollama local não está configurado.')
    return
  }

  const baseUrl = String(provider.base_url ?? 'http://127.0.0.1:11434').replace(/\/+$/, '')
  const model = String(provider.model ?? 'llama3.1:latest')
  const signal = signalWithTimeout(options.signal, Number(provider.timeout_ms))

  let response
  try {
    response = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model, stream: true, messages: toChatMessages(options) }),
      signal,
    })
  } catch (error) {
    logRoute(ctx, `Ollama indisponível (${String(error).slice(0, 160)})`)
    if (pii) {
      yield* warningStream(
        'Aviso de Segurança: pedido com PII e Ollama local offline; bloqueado para não enviar dados à cloud.',
      )
      return
    }
    if (fallbackEnabled) {
      logRoute(ctx, 'Tarefa simples -> Ollama indisponível; fallback para DeepSeek (Cloud)')
      yield* next()
      return
    }
    yield* warningStream('Omni-Router: Ollama indisponível e fallback desativado.')
    return
  }

  if (!response.ok || response.body === null) {
    logRoute(ctx, `Ollama HTTP ${response.status}`)
    if (pii) {
      yield* warningStream('Aviso de Segurança: pedido com PII e Ollama indisponível; bloqueado.')
      return
    }
    if (fallbackEnabled) {
      logRoute(ctx, 'Tarefa simples -> Ollama indisponível; fallback para DeepSeek (Cloud)')
      yield* next()
      return
    }
    yield* warningStream('Omni-Router: Ollama indisponível e fallback desativado.')
    return
  }

  yield { type: 'block-start', index: 0, blockType: 'text' }
  let text = ''
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let newline = buffer.indexOf('\n')
    while (newline >= 0) {
      const line = buffer.slice(0, newline).trim()
      buffer = buffer.slice(newline + 1)
      if (line !== '') {
        try {
          const data = JSON.parse(line)
          const delta = data?.message?.content
          if (typeof delta === 'string' && delta !== '') {
            text += delta
            yield { type: 'text-delta', index: 0, text: delta }
          }
        } catch {
          // NDJSON incompleto/inválido.
        }
      }
      newline = buffer.indexOf('\n')
    }
  }

  yield { type: 'block-end', index: 0, block: { type: 'text', text } }
  yield { type: 'finish', reason: { kind: 'stop' } }
}

async function* streamCloud(options, { ctx, provider, providerName, fallbackEnabled, next }) {
  const label = providerLabel(providerName)
  const apiKey = resolveApiKey(provider)
  if (apiKey === '') {
    logRoute(ctx, `${label} sem API key configurada`)
    if (fallbackEnabled) {
      logRoute(ctx, `Tarefa complexa -> ${label} indisponível; fallback para provider DSH`)
      yield* next()
      return
    }
    yield* warningStream(`Omni-Router: ${label} sem API key e fallback desativado.`)
    return
  }

  try {
    if (providerName === 'anthropic') {
      yield* streamAnthropic(options, provider, apiKey, ctx)
    } else {
      yield* streamOpenAiCompatible(options, provider, apiKey, ctx)
    }
  } catch (error) {
    logRoute(ctx, `${label} indisponível (${String(error).slice(0, 160)})`)
    if (fallbackEnabled) {
      logRoute(ctx, `Tarefa complexa -> ${label} indisponível; fallback para provider DSH`)
      yield* next()
      return
    }
    yield* warningStream(`Omni-Router: ${label} indisponível e fallback desativado.`)
  }
}

async function* streamOpenAiCompatible(options, provider, apiKey, ctx) {
  const baseUrl = String(provider.base_url ?? '').replace(/\/+$/, '')
  const model = String(provider.model ?? '')
  const signal = signalWithTimeout(options.signal, Number(provider.timeout_ms))
  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: toChatMessages(options),
      stream: true,
      max_tokens: options.maxTokens ?? 2048,
    }),
    signal,
  })
  if (!response.ok || response.body === null) {
    throw new Error(`HTTP ${response.status}`)
  }

  yield { type: 'block-start', index: 0, blockType: 'text' }
  let text = ''
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let newline = buffer.indexOf('\n')
    while (newline >= 0) {
      const line = buffer.slice(0, newline).trim()
      buffer = buffer.slice(newline + 1)
      if (line.startsWith('data:')) {
        const payload = line.slice(5).trim()
        if (payload !== '' && payload !== '[DONE]') {
          try {
            const data = JSON.parse(payload)
            const delta = data?.choices?.[0]?.delta?.content
            if (typeof delta === 'string' && delta !== '') {
              text += delta
              yield { type: 'text-delta', index: 0, text: delta }
            }
          } catch {
            // SSE inválido.
          }
        }
      }
      newline = buffer.indexOf('\n')
    }
  }

  yield { type: 'block-end', index: 0, block: { type: 'text', text } }
  yield { type: 'finish', reason: { kind: 'stop' } }
}

async function* streamAnthropic(options, provider, apiKey, ctx) {
  const baseUrl = String(provider.base_url ?? 'https://api.anthropic.com').replace(/\/+$/, '')
  const model = String(provider.model ?? '')
  const signal = signalWithTimeout(options.signal, Number(provider.timeout_ms))
  const response = await fetch(`${baseUrl}/v1/messages`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model,
      max_tokens: options.maxTokens ?? 2048,
      system: options.system,
      messages: toChatMessages(options).filter((message) => message.role !== 'system'),
      stream: true,
    }),
    signal,
  })
  if (!response.ok || response.body === null) {
    throw new Error(`HTTP ${response.status}`)
  }

  yield { type: 'block-start', index: 0, blockType: 'text' }
  let text = ''
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let newline = buffer.indexOf('\n')
    while (newline >= 0) {
      const line = buffer.slice(0, newline).trim()
      buffer = buffer.slice(newline + 1)
      if (line.startsWith('data:')) {
        const payload = line.slice(5).trim()
        if (payload !== '') {
          try {
            const data = JSON.parse(payload)
            const delta = data?.delta?.text
            if (data?.type === 'content_block_delta' && typeof delta === 'string') {
              text += delta
              yield { type: 'text-delta', index: 0, text: delta }
            }
          } catch {
            // SSE inválido.
          }
        }
      }
      newline = buffer.indexOf('\n')
    }
  }

  yield { type: 'block-end', index: 0, block: { type: 'text', text } }
  yield { type: 'finish', reason: { kind: 'stop' } }
}
