// Cliente de Geração de Imagens via Stable Diffusion (Hassaku XL Illustrious)
import { getSdApiUrl, normalizeApiUrl, DEFAULT_SD_URL } from '@/lib/ai/config'

export interface GenerateImageOptions {
  prompt: string
  negative_prompt?: string
  steps?: number
  cfg_scale?: number
  width?: number
  height?: number
  sdUrl?: string
}

export const DEFAULT_NEGATIVE_PROMPT =
  'censored, mosaic censoring, bar censor, worst quality, low quality, bad anatomy, bad hands'

/**
 * Gera uma imagem usando o endpoint /sdapi/v1/txt2img do Stable Diffusion (Hassaku XL Illustrious).
 * Retorna a imagem formatada como data URL em base64 (data:image/png;base64,...).
 */
export async function generateTxt2Img(opts: GenerateImageOptions): Promise<string> {
  const baseUrl = normalizeApiUrl(opts.sdUrl || getSdApiUrl()) || DEFAULT_SD_URL
  const endpoint = `${baseUrl}/sdapi/v1/txt2img`

  const extraNeg = opts.negative_prompt ? opts.negative_prompt.trim() : ''
  const finalNegative = extraNeg
    ? `${DEFAULT_NEGATIVE_PROMPT}, ${extraNeg}`
    : DEFAULT_NEGATIVE_PROMPT

  const payload = {
    prompt: opts.prompt,
    negative_prompt: finalNegative,
    steps: opts.steps ?? 25,
    cfg_scale: opts.cfg_scale ?? 7,
    width: opts.width ?? 832,
    height: opts.height ?? 1216,
  }

  // Tenta primeiro via rota de API proxy do Next.js para blindar contra bloqueios de CORS no celular
  try {
    const res = await fetch('/api/sd/txt2img', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, sdUrl: baseUrl }),
    })

    if (res.ok) {
      const data = await res.json()
      if (data.image) return data.image
      if (Array.isArray(data.images) && data.images[0]) {
        return `data:image/png;base64,${data.images[0]}`
      }
    }
  } catch {
    // Se a rota local não estiver acessível, tenta requisição direta
  }

  // Requisição direta ao Cloudflare Tunnel
  const directRes = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  })

  if (!directRes.ok) {
    const errText = await directRes.text().catch(() => '')
    throw new Error(
      `Falha na geração de imagem pelo Stable Diffusion (${directRes.status}): ${errText.slice(0, 200)}`
    )
  }

  const data = await directRes.json()
  const b64 = Array.isArray(data.images) ? data.images[0] : null
  if (!b64) {
    throw new Error('O Stable Diffusion não retornou nenhuma imagem no array images.')
  }

  return `data:image/png;base64,${b64}`
}
