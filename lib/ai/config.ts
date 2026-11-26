// Gerenciamento e normalização das URLs das APIs locais (Cloudflare Tunnel)

export const DEFAULT_LLM_URL = 'https://secondary-controversy-stainless-ellen.trycloudflare.com'
export const DEFAULT_SD_URL = 'https://comes-intervals-enquiries-springer.trycloudflare.com'

/**
 * Normaliza a URL removendo espaços e qualquer barra final '/' adicionada acidentalmente.
 */
export function normalizeApiUrl(url?: string | null): string {
  if (!url) return ''
  return url.trim().replace(/\/+$/, '')
}

/**
 * Obtém a URL da IA de Texto (LM Studio).
 * Prioridade:
 * 1. Valor salvo no localStorage (configurado no celular/navegador)
 * 2. Variável de ambiente (Render / Next.js)
 * 3. URL padrão do Cloudflare Tunnel
 */
export function getLlmApiUrl(): string {
  if (typeof window !== 'undefined') {
    try {
      const custom = localStorage.getItem('llm_api_url') || localStorage.getItem('LLM_API_URL')
      if (custom && custom.trim()) {
        return normalizeApiUrl(custom)
      }
    } catch {
      // Ignora erro de acesso ao localStorage
    }
  }
  return normalizeApiUrl(process.env.NEXT_PUBLIC_LLM_API_URL || process.env.LLM_API_URL) || DEFAULT_LLM_URL
}

/**
 * Obtém a URL da IA de Imagens (Stable Diffusion).
 * Prioridade:
 * 1. Valor salvo no localStorage (configurado no celular/navegador)
 * 2. Variável de ambiente (Render / Next.js)
 * 3. URL padrão do Cloudflare Tunnel
 */
export function getSdApiUrl(): string {
  if (typeof window !== 'undefined') {
    try {
      const custom = localStorage.getItem('sd_api_url') || localStorage.getItem('SD_API_URL')
      if (custom && custom.trim()) {
        return normalizeApiUrl(custom)
      }
    } catch {
      // Ignora erro de acesso ao localStorage
    }
  }
  return normalizeApiUrl(process.env.NEXT_PUBLIC_SD_API_URL || process.env.SD_API_URL) || DEFAULT_SD_URL
}

/**
 * Salva a URL da IA de Texto no localStorage, removendo barras finais.
 */
export function setLlmApiUrl(url: string): string {
  const clean = normalizeApiUrl(url)
  if (typeof window !== 'undefined') {
    if (clean) {
      localStorage.setItem('llm_api_url', clean)
    } else {
      localStorage.removeItem('llm_api_url')
    }
  }
  return clean
}

/**
 * Salva a URL do Stable Diffusion no localStorage, removendo barras finais.
 */
export function setSdApiUrl(url: string): string {
  const clean = normalizeApiUrl(url)
  if (typeof window !== 'undefined') {
    if (clean) {
      localStorage.setItem('sd_api_url', clean)
    } else {
      localStorage.removeItem('sd_api_url')
    }
  }
  return clean
}
