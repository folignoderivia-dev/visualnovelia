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
    if (ctx && typeof ctx.json === 'function') {
      try {
        const payload = await ctx.json()
        if (payload?.error?.message) throw new AppError(payload.error.message, payload.error.code)
      } catch (e) {
        if (e instanceof AppError) throw e
      }
    }
    if (error.name === 'FunctionsFetchError') {
      throw new AppError(
        'Não foi possível conectar ao servidor de IA. Verifique sua conexão e se a função foi publicada.',
        'network'
      )
    }
    throw new AppError('Não foi possível falar com a IA. Tente novamente.')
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

export const generateCreationAssist = (storyId: string, step: number, theme: string, existingTitle?: string) =>
  invoke<{ step: number; result: any }>('generate-story-response', {
    story_id: storyId,
    mode: 'creation_assist',
    step,
    theme,
    existing_title: existingTitle,
    llm_url: getLlmApiUrl(),
    sd_url: getSdApiUrl(),
  })

export const generateImage = (prompt: string, negative_prompt?: string) =>
  generateTxt2Img({ prompt, negative_prompt })
