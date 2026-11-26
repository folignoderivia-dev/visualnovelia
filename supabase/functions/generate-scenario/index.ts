// Geração de imagens para cenários via Stable Diffusion (Hassaku XL Illustrious)
import { authenticate, assertStoryOwner, corsHeaders, errorResponse, HttpError, json } from '../_shared/common.ts'

const DEFAULT_SD_URL = 'https://comes-intervals-enquiries-springer.trycloudflare.com'
const DEFAULT_NEGATIVE_PROMPT =
  'censored, mosaic censoring, bar censor, worst quality, low quality, bad anatomy, bad hands'

function normalizeUrl(url?: string | null): string {
  if (!url) return ''
  return url.trim().replace(/\/+$/, '')
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  try {
    const ctx = await authenticate(req)
    const body = await req.json().catch(() => ({}))
    await assertStoryOwner(ctx, body.story_id)

    const prompt = String(body.prompt || '').trim()
    if (!prompt) {
      throw new HttpError(400, 'empty_prompt', 'Forneça um prompt para gerar a imagem.')
    }

    const rawUrl =
      body.sd_url ||
      Deno.env.get('SD_API_URL') ||
      Deno.env.get('NEXT_PUBLIC_SD_API_URL') ||
      DEFAULT_SD_URL

    const baseUrl = normalizeUrl(rawUrl) || DEFAULT_SD_URL
    const endpoint = `${baseUrl}/sdapi/v1/txt2img`

    const extraNeg = body.negative_prompt ? String(body.negative_prompt).trim() : ''
    const finalNegative = extraNeg
      ? `${DEFAULT_NEGATIVE_PROMPT}, ${extraNeg}`
      : DEFAULT_NEGATIVE_PROMPT

    const payload = {
      prompt,
      negative_prompt: finalNegative,
      steps: Number(body.steps) || 25,
      cfg_scale: Number(body.cfg_scale) || 7,
      width: Number(body.width) || 832,
      height: Number(body.height) || 1216,
    }

    let res: Response
    try {
      res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(90_000),
      })
    } catch (e) {
      console.error('[generate-scenario] erro de conexão com SD:', e)
      throw new HttpError(
        503,
        'sd_unavailable',
        'Não foi possível conectar ao Stable Diffusion. Verifique se o Cloudflare Tunnel está ativo.'
      )
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => '')
      throw new HttpError(
        503,
        'sd_error',
        `Erro retornado pelo Stable Diffusion (${res.status}): ${errText.slice(0, 300)}`
      )
    }

    const data = await res.json()
    const b64 = Array.isArray(data.images) ? data.images[0] : null
    if (!b64) {
      throw new HttpError(502, 'sd_empty', 'O Stable Diffusion não retornou nenhuma imagem.')
    }

    const fullImageUrl = `data:image/png;base64,${b64}`

    return json({
      image: fullImageUrl,
      image_url: fullImageUrl,
    })
  } catch (err) {
    return errorResponse(err)
  }
})
