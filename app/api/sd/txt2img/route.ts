import { NextResponse } from 'next/server'

const DEFAULT_NEGATIVE_PROMPT =
  'censored, mosaic censoring, bar censor, worst quality, low quality, bad anatomy, bad hands'

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}))
    const rawUrl =
      body.sdUrl ||
      process.env.SD_API_URL ||
      process.env.NEXT_PUBLIC_SD_API_URL ||
      'https://comes-intervals-enquiries-springer.trycloudflare.com'

    const baseUrl = String(rawUrl).trim().replace(/\/+$/, '')
    const endpoint = `${baseUrl}/sdapi/v1/txt2img`

    const extraNeg = body.negative_prompt ? String(body.negative_prompt).trim() : ''
    const finalNegative = extraNeg
      ? `${DEFAULT_NEGATIVE_PROMPT}, ${extraNeg}`
      : DEFAULT_NEGATIVE_PROMPT

    const payload = {
      prompt: body.prompt || '',
      negative_prompt: finalNegative,
      steps: body.steps ?? 25,
      cfg_scale: body.cfg_scale ?? 7,
      width: body.width ?? 832,
      height: body.height ?? 1216,
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    })

    if (!res.ok) {
      const err = await res.text().catch(() => '')
      return NextResponse.json(
        { error: `Stable Diffusion erro ${res.status}: ${err.slice(0, 300)}` },
        { status: res.status }
      )
    }

    const data = await res.json()
    const b64 = Array.isArray(data.images) ? data.images[0] : null
    if (!b64) {
      return NextResponse.json(
        { error: 'Nenhuma imagem retornada no array images pelo Stable Diffusion.' },
        { status: 500 }
      )
    }

    return NextResponse.json({
      image: `data:image/png;base64,${b64}`,
      images: data.images,
    })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Falha ao conectar ao servidor do Stable Diffusion.' },
      { status: 500 }
    )
  }
}
