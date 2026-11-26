// Cliente OpenAI-compatível para LM Studio (via Cloudflare Tunnel)
// Remove filtros de segurança e se comunica via POST {LLM_URL}/v1/chat/completions com header Authorization: Bearer lm-studio
import { HttpError, parseJson } from './core.ts'

export { parseJson }

const DEFAULT_LLM_URL = 'https://secondary-controversy-stainless-ellen.trycloudflare.com'
const TIMEOUT_MS = 60_000

function normalizeUrl(url?: string | null): string {
  if (!url) return ''
  return url.trim().replace(/\/+$/, '')
}

export async function callLlm(opts: {
  system: string
  prompt: string
  schema?: Record<string, unknown>
  temperature?: number
  maxOutputTokens?: number
  image?: string // data URL
  llmUrl?: string
}): Promise<string> {
  const rawUrl =
    opts.llmUrl ||
    Deno.env.get('LLM_API_URL') ||
    Deno.env.get('NEXT_PUBLIC_LLM_API_URL') ||
    DEFAULT_LLM_URL

  const baseUrl = normalizeUrl(rawUrl) || DEFAULT_LLM_URL
  const endpoint = `${baseUrl}/v1/chat/completions`

  let userContent: any = opts.prompt
  if (opts.image) {
    userContent = [
      { type: 'text', text: opts.prompt },
      { type: 'image_url', image_url: { url: opts.image } },
    ]
  }

  const systemMsg = opts.schema
    ? `${opts.system}\n\nIMPORTANTE: Sua resposta DEVE ser OBRIGATORIAMENTE um objeto JSON estritamente válido, sem blocos de texto ou explicações fora do JSON, seguindo esta estrutura:\n${JSON.stringify(opts.schema, null, 2)}`
    : opts.system

  const body: Record<string, any> = {
    model: 'local-model',
    messages: [
      { role: 'system', content: systemMsg },
      { role: 'user', content: userContent },
    ],
    temperature: opts.temperature ?? 0.8,
    max_tokens: opts.maxOutputTokens ?? 3072,
    response_format: { type: 'json_object' },
  }

  let res: Response
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer lm-studio',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch (e) {
    console.error(`[llm] falha de rede/timeout:`, e)
    if ((e as Error)?.name === 'TimeoutError') {
      throw new HttpError(504, 'ai_timeout', 'A IA demorou demais para responder. Verifique sua conexão com o LM Studio.')
    }
    throw new HttpError(503, 'ai_unavailable', 'Não foi possível conectar à IA de Texto (LM Studio). Verifique o Cloudflare Tunnel.')
  }

  // Se o modelo rejeitar response_format, tenta sem ele
  if (res.status === 400 && body.response_format) {
    delete body.response_format
    try {
      res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer lm-studio',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
    } catch {
      // Ignora erro no retry
    }
  }

  // Se o modelo falhar por causa da imagem multimodal, tenta novamente apenas com o texto
  if (!res.ok && opts.image) {
    body.messages[1].content = opts.prompt
    try {
      res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer lm-studio',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
    } catch {
      // Ignora erro no retry
    }
  }

  if (!res.ok) {
    const errText = (await res.text().catch(() => '')).slice(0, 500)
    console.error('[llm] erro HTTP', res.status, errText)
    throw new HttpError(503, 'ai_unavailable', `Erro ao comunicar com o LM Studio (${res.status}). Verifique se o modelo está carregado.`)
  }

  const data = await res.json()
  const text = data?.choices?.[0]?.message?.content ?? ''

  if (!text.trim()) {
    console.error('[llm] resposta vazia', JSON.stringify(data).slice(0, 500))
    throw new HttpError(502, 'ai_empty', 'A IA não devolveu resposta. Tente novamente.')
  }

  return text
}

// Alias para compatibilidade retroativa com código existente
export const callGemini = callLlm
export const callGeminiLoose = callLlm
