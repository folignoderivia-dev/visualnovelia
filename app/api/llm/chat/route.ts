import { NextResponse } from 'next/server'

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}))
    const rawUrl =
      body.llmUrl ||
      process.env.LLM_API_URL ||
      process.env.NEXT_PUBLIC_LLM_API_URL ||
      'https://secondary-controversy-stainless-ellen.trycloudflare.com'

    const baseUrl = String(rawUrl).trim().replace(/\/+$/, '')
    const endpoint = `${baseUrl}/v1/chat/completions`

    const payload = {
      model: body.model || 'local-model',
      messages: body.messages || [],
      temperature: body.temperature ?? 0.8,
      max_tokens: body.max_tokens ?? 3072,
      ...(body.response_format ? { response_format: body.response_format } : {}),
    }

    let res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer lm-studio',
      },
      body: JSON.stringify(payload),
    })

    // Se o modelo rejeitar response_format, tenta sem ele
    if (res.status === 400 && payload.response_format) {
      delete payload.response_format
      res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer lm-studio',
        },
        body: JSON.stringify(payload),
      })
    }

    if (!res.ok) {
      const err = await res.text().catch(() => '')
      return NextResponse.json(
        { error: `LM Studio erro ${res.status}: ${err.slice(0, 300)}` },
        { status: res.status }
      )
    }

    const data = await res.json()
    return NextResponse.json(data)
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Falha ao conectar à IA de Texto (LM Studio).' },
      { status: 500 }
    )
  }
}
