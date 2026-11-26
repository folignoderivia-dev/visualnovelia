// Converte erros técnicos em mensagens claras, mantendo sempre a causa real visível.

export class AppError extends Error {
  constructor(message: string, public code = 'app_error') {
    super(message)
  }
}

export function friendlyError(err: unknown, fallback = 'Ocorreu um erro ao processar.'): string {
  console.error('[app-error]', err)
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return 'Você está sem conexão com a internet. Verifique seu Wi-Fi/dados móveis.'
  }
  if (err instanceof AppError) return err.message

  const e = err as { message?: string; status?: number; code?: string; details?: string } | null
  const rawMsg = e?.message || e?.details || (typeof err === 'string' ? err : '')
  const msg = rawMsg.toLowerCase()

  if (msg.includes('invalid login credentials')) return 'E-mail ou senha incorretos.'
  if (msg.includes('user already registered')) return 'Este e-mail já está cadastrado. Tente entrar.'
  if (msg.includes('email not confirmed')) return 'Confirme seu e-mail antes de entrar (verifique sua caixa de entrada).'
  if (msg.includes('password should be at least')) return 'A senha precisa ter pelo menos 6 caracteres.'
  if (msg.includes('jwt') || msg.includes('not authenticated') || e?.status === 401) return 'Sua sessão expirou. Entre novamente.'
  if (msg.includes('failed to fetch') || msg.includes('networkerror')) {
    return `Não foi possível conectar ao servidor (${rawMsg || 'Falha de rede'}). Verifique o Cloudflare Tunnel e sua conexão.`
  }
  if (msg.includes('row-level security')) return 'Permissão negada (RLS): Você não é o proprietário desta história.'
  if (msg.includes('check constraint') || msg.includes('value too long')) return `Texto longo demais: ${rawMsg}`
  if (msg.includes('mime type') || msg.includes('not supported')) return 'Formato de imagem não aceito. Use PNG, JPG ou WebP.'
  if (msg.includes('payload too large') || msg.includes('exceeded the maximum')) return 'A imagem excede o tamanho máximo suportado.'

  // Se houver uma mensagem específica de erro da IA ou do servidor, exibe-a diretamente!
  if (rawMsg) return rawMsg

  return fallback
}
