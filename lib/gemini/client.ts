// Chamadas às APIs de IA (LM Studio e Stable Diffusion via Cloudflare Tunnel)
import { supabase } from '@/lib/supabase/client'
import { AppError } from '@/lib/errors'
import type { GeminiResponse } from '@/lib/types'
import { getLlmApiUrl, getSdApiUrl } from '@/lib/ai/config'
import { generateTxt2Img } from '@/lib/sd/client'

const CLIENT_TIMEOUT_MS = 120_000

async function invoke<T>(name: string, body: Record<string, unknown>): Promise<T> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new AppError('Você está sem conexão. Tente novamente quando a internet voltar.', 'offline')
  }

  // Anexa automaticamente as URLs do Cloudflare Tunnel (salvas no localStorage do celular ou env)
  const fullBody = {
    llm_url: getLlmApiUrl(),
    sd_url: getSdApiUrl(),
    ...body,
  }

  const call = supabase.functions.invoke(name, { body: fullBody })
  const timeout = new Promise<never>((_, reject) =>
    setTimeout(
      () => reject(new AppError('A IA demorou demais para responder. Verifique seu Cloudflare Tunnel.', 'timeout')),
      CLIENT_TIMEOUT_MS
    )
  )
  const { data, error } = await Promise.race([call, timeout])

  if (error) {
    const ctx = (error as { context?: Response }).context
    if (ctx) {
      if (typeof ctx.json === 'function') {
        try {
          const payload = await ctx.json()
          if (payload?.error?.message) {
            throw new AppError(payload.error.message, payload.error.code)
          }
        } catch (e) {
          if (e instanceof AppError) throw e
        }
      }
      if (typeof ctx.text === 'function') {
        try {
          const rawText = await ctx.text()
          if (rawText) {
            throw new AppError(`Erro do servidor (${ctx.status || ''}): ${rawText.slice(0, 300)}`, 'http_error')
          }
        } catch (e) {
          if (e instanceof AppError) throw e
        }
      }
    }
    if (error.name === 'FunctionsFetchError') {
      throw new AppError(
        `Não foi possível conectar ao servidor de IA (FunctionsFetchError). Verifique o Cloudflare Tunnel e se a Edge Function está disponível.`,
        'network'
      )
    }
    throw new AppError(`Falha na IA: ${error.message || String(error)}`)
  }
  if (data?.error) throw new AppError(data.error.message, data.error.code)
  return data as T
}

export const startStory = (storyId: string) =>
  invoke<GeminiResponse>('generate-story-response', {
    story_id: storyId,
    mode: 'start',
    llm_url: getLlmApiUrl(),
    sd_url: getSdApiUrl(),
  })

export const sendPlayerAction = (
  storyId: string,
  action: string,
  image?: string,
  channel?: { channel: 'tinder' | 'whatsapp'; characterId: string },
) =>
  invoke<GeminiResponse>('generate-story-response', {
    story_id: storyId,
    mode: 'turn',
    action,
    image,
    llm_url: getLlmApiUrl(),
    sd_url: getSdApiUrl(),
    ...(channel ? { channel: channel.channel, character_id: channel.characterId } : {}),
  })

export const requestSummary = (storyId: string) =>
  invoke<{ summary: unknown }>('create-story-summary', {
    story_id: storyId,
    force: true,
    llm_url: getLlmApiUrl(),
    sd_url: getSdApiUrl(),
  })

export const speakLine = (text: string, voice: string) =>
  invoke<{ audio: string; mime: string }>('speak-line', { text, voice })

export const generateCreationAssist = async (
  storyId: string,
  step: number,
  theme: string,
  existingTitle?: string
): Promise<{ step: number; result: any }> => {
  const systemPrompt =
    'Você é um diretor criativo e roteirista mestre de RPGs e Visual Novels adultas (+18 / NSFW sem censura). ' +
    'Responda em Português do Brasil com fidelidade canônica absoluta às obras e personagens citadas, ' +
    'incorporando traços ecchi e fetichistas condizentes de forma psicológica e sensorial autêntica. ' +
    'Responda ESTRITAMENTE em formato JSON.'

  let userPrompt = ''
  let schemaDesc = ''

  if (step === 0) {
    userPrompt = `Gere os dados iniciais de uma história interativa no universo ou tema: "${theme}". Crie um título imersivo, uma sinopse empolgante, o gênero e o tom. Responda em JSON com chaves: title, description, genre, tone.`
    schemaDesc = '{"title": "...", "description": "...", "genre": "...", "tone": "..."}'
  } else if (step === 1) {
    userPrompt = `Gere a ambientação detalhada de mundo para uma história sobre "${theme}" ${existingTitle ? `(História: ${existingTitle})` : ''}. Responda em JSON com chaves: world_name, description, era, starting_location, world_rules, atmosphere, important_information, starting_scenario_name, starting_scenario_description.`
    schemaDesc = '{"world_name": "...", "description": "...", "era": "...", "starting_location": "...", "world_rules": "...", "atmosphere": "...", "important_information": "...", "starting_scenario_name": "...", "starting_scenario_description": "..."}'
  } else if (step === 2) {
    userPrompt = `Gere as instruções do mestre/narrador de IA para uma história sobre "${theme}". Responda em JSON com chaves: master_prompt, narrative_style, narrator_personality, continuity_rules, additional_rules.`
    schemaDesc = '{"master_prompt": "...", "narrative_style": "...", "narrator_personality": "...", "continuity_rules": "...", "additional_rules": "..."}'
  } else if (step === 3) {
    userPrompt = `Crie a ficha completa do personagem solicitado no tema: "${theme}".
Importante: Se o tema especificar uma personagem conhecida (anime, mangá, novel), mantenha 100% de autenticidade canônica em aparência, personalidade, fala e adicione suas facetas fetichistas, segredos íntimos e traços ecchi condizentes (+18 sem censura).
Responda em JSON com a chave "characters": um array contendo o personagem com as chaves:
- name: nome completo canônico
- nickname: apelido
- age: idade
- appearance: aparência física rica com roupas, corpo e detalhes para geração de imagem
- personality: personalidade autêntica profunda e fetiches
- history: passado e contexto
- goals: objetivos
- fears: medos
- secrets: segredos íntimos e fetiches inconfessáveis
- speech_style: estilo de fala característico
- relationship_to_protagonist: o que pensa atualmente sobre o protagonista (regra de ouro)
- extra_information: informações extras com bloco de gostos ([[GOSTOS]] Gosta: ... Nao gosta: ... Irrita: ... Magoa: ...)`
    schemaDesc = '{"characters": [{"name": "...", "nickname": "...", "age": "...", "appearance": "...", "personality": "...", "history": "...", "goals": "...", "fears": "...", "secrets": "...", "speech_style": "...", "relationship_to_protagonist": "...", "extra_information": "..."}]}'
  } else if (step === 4) {
    userPrompt = `Crie o protagonista controlado pelo jogador no universo de "${theme}". Responda em JSON com chaves: name, nickname, age, appearance, personality, history, goals, fears.`
    schemaDesc = '{"name": "...", "nickname": "...", "age": "...", "appearance": "...", "personality": "...", "history": "...", "goals": "...", "fears": "..."}'
  }

  // Tenta chamar a rota interna do Next.js diretamente (sem passar por Edge Functions remotas)
  try {
    const res = await fetch('/api/llm/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        llmUrl: getLlmApiUrl(),
        messages: [
          { role: 'system', content: `${systemPrompt}\n\nEstrutura JSON obrigatória:\n${schemaDesc}` },
          { role: 'user', content: userPrompt },
        ],
        temperature: 0.85,
        max_tokens: 3072,
        response_format: { type: 'json_object' },
      }),
    })

    if (res.ok) {
      const data = await res.json()
      const text = data?.choices?.[0]?.message?.content || ''
      if (text.trim()) {
        const cleaned = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim()
        const start = cleaned.indexOf('{')
        const end = cleaned.lastIndexOf('}')
        if (start >= 0 && end > start) {
          const jsonText = cleaned.slice(start, end + 1)
          const parsed = JSON.parse(jsonText)
          return { step, result: parsed }
        }
      }
    } else {
      const errPayload = await res.json().catch(() => ({}))
      if (errPayload?.error) {
        throw new AppError(`[LM Studio] ${errPayload.error}`)
      }
    }
  } catch (directErr) {
    if (directErr instanceof AppError) throw directErr
    console.warn('[direct-ai] falha ao usar /api/llm/chat, tentando edge function:', directErr)
  }

  // Fallback: invoca a Edge Function
  return invoke<{ step: number; result: any }>('generate-story-response', {
    story_id: storyId,
    mode: 'creation_assist',
    step,
    theme,
    existing_title: existingTitle,
    llm_url: getLlmApiUrl(),
    sd_url: getSdApiUrl(),
  })
}

export const generateImage = (prompt: string, negative_prompt?: string) =>
  generateTxt2Img({ prompt, negative_prompt })
