'use client'

import { useEffect, useState } from 'react'
import { Check, Globe, RefreshCw, RotateCcw, Server, Sparkles, X, Zap } from 'lucide-react'
import {
  DEFAULT_LLM_URL,
  DEFAULT_SD_URL,
  getLlmApiUrl,
  getSdApiUrl,
  normalizeApiUrl,
  setLlmApiUrl,
  setSdApiUrl,
} from '@/lib/ai/config'
import { useToast } from '@/components/ui/toast'

export function SettingsModal({
  isOpen,
  onClose,
}: {
  isOpen: boolean
  onClose: () => void
}) {
  const { notify } = useToast()
  const [llmUrl, setLlmUrlState] = useState('')
  const [sdUrl, setSdUrlState] = useState('')
  const [testing, setTesting] = useState(false)
  const [llmStatus, setLlmStatus] = useState<'idle' | 'ok' | 'error'>('idle')
  const [sdStatus, setSdStatus] = useState<'idle' | 'ok' | 'error'>('idle')
  const [statusMsg, setStatusMsg] = useState('')

  useEffect(() => {
    if (isOpen) {
      setLlmUrlState(getLlmApiUrl())
      setSdUrlState(getSdApiUrl())
      setLlmStatus('idle')
      setSdStatus('idle')
      setStatusMsg('')
    }
  }, [isOpen])

  if (!isOpen) return null

  const handleSave = () => {
    const cleanLlm = normalizeApiUrl(llmUrl) || DEFAULT_LLM_URL
    const cleanSd = normalizeApiUrl(sdUrl) || DEFAULT_SD_URL

    setLlmApiUrl(cleanLlm)
    setSdApiUrl(cleanSd)
    setLlmUrlState(cleanLlm)
    setSdUrlState(cleanSd)

    notify('Configurações de IA salvas no seu navegador!', 'ok')
    onClose()
  }

  const handleResetDefaults = () => {
    setLlmUrlState(DEFAULT_LLM_URL)
    setSdUrlState(DEFAULT_SD_URL)
    notify('URLs restauradas para os padrões do Cloudflare Tunnel.')
  }

  const handleTestConnections = async () => {
    setTesting(true)
    setStatusMsg('Testando conexões com o Cloudflare Tunnel...')
    const cleanLlm = normalizeApiUrl(llmUrl) || DEFAULT_LLM_URL
    const cleanSd = normalizeApiUrl(sdUrl) || DEFAULT_SD_URL

    let llmOk = false
    let sdOk = false
    let errors: string[] = []

    // Teste LM Studio
    try {
      const res = await fetch(`${cleanLlm}/v1/models`, {
        method: 'GET',
        headers: { Authorization: 'Bearer lm-studio' },
        signal: AbortSignal.timeout(8000),
      })
      if (res.ok || res.status === 200 || res.status === 404 || res.status === 405) {
        llmOk = true
      } else {
        errors.push(`LM Studio status ${res.status}`)
      }
    } catch (e: any) {
      // Tenta via proxy local
      try {
        const pr = await fetch('/api/llm/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            llmUrl: cleanLlm,
            messages: [{ role: 'user', content: 'ping' }],
            max_tokens: 5,
          }),
          signal: AbortSignal.timeout(10000),
        })
        if (pr.ok) llmOk = true
        else errors.push(`LM Studio: ${e?.message || 'offline'}`)
      } catch {
        errors.push(`LM Studio: ${e?.message || 'offline'}`)
      }
    }

    // Teste Stable Diffusion
    try {
      const res = await fetch(`${cleanSd}/sdapi/v1/options`, {
        method: 'GET',
        signal: AbortSignal.timeout(8000),
      })
      if (res.ok || res.status === 200) {
        sdOk = true
      } else {
        errors.push(`Stable Diffusion status ${res.status}`)
      }
    } catch (e: any) {
      // Tenta via proxy local
      try {
        const pr = await fetch('/api/sd/txt2img', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sdUrl: cleanSd,
            prompt: 'ping',
            steps: 1,
            width: 64,
            height: 64,
          }),
          signal: AbortSignal.timeout(12000),
        })
        if (pr.ok) sdOk = true
        else errors.push(`SD: ${e?.message || 'offline'}`)
      } catch {
        errors.push(`SD: ${e?.message || 'offline'}`)
      }
    }

    setLlmStatus(llmOk ? 'ok' : 'error')
    setSdStatus(sdOk ? 'ok' : 'error')
    setTesting(false)

    if (llmOk && sdOk) {
      setStatusMsg('Ambas as APIs responderam com sucesso!')
      notify('Conexões com LM Studio e Stable Diffusion confirmadas!', 'ok')
    } else {
      setStatusMsg(
        `Resultados: LM Studio (${llmOk ? 'Online' : 'Falha'}) | Stable Diffusion (${sdOk ? 'Online' : 'Falha'}). ${errors.join('; ')}`
      )
    }
  }

  return (
    <div className="vn-rpg-modal-backdrop" onClick={onClose}>
      <div className="vn-rpg-modal" style={{ maxWidth: '620px' }} onClick={(e) => e.stopPropagation()}>
        <div className="vn-rpg-modal-header">
          <div className="vn-rpg-modal-title">
            <Server size={18} style={{ color: '#e5b869' }} />
            <span>CONFIGURAÇÕES DE IA (CLOUDFLARE TUNNEL)</span>
          </div>
          <button className="icon-button light" onClick={onClose} aria-label="Fechar">
            <X size={16} />
          </button>
        </div>

        <p className="vn-rpg-modal-subtitle">
          Configure as URLs das suas APIs locais abaixo. As alterações ficam salvas no seu celular / navegador,
          permitindo trocar os links do Cloudflare Tunnel a qualquer momento <strong>sem precisar fazer redeploy no Render</strong>.
        </p>

        <div className="vn-rpg-modal-body" style={{ gap: '16px' }}>
          {/* Campo 1: IA de Texto (LM Studio) */}
          <div className="field" style={{ margin: 0 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#ffd98a' }}>
                <Zap size={14} /> URL da IA de Texto (LM Studio - porta 1234)
              </span>
              {llmStatus === 'ok' && (
                <span style={{ fontSize: '10px', color: '#52c41a', fontWeight: 'bold' }}>● ONLINE</span>
              )}
              {llmStatus === 'error' && (
                <span style={{ fontSize: '10px', color: '#ff4d4f', fontWeight: 'bold' }}>● OFFLINE / ERRO</span>
              )}
            </div>
            <input
              type="text"
              value={llmUrl}
              onChange={(e) => {
                setLlmUrlState(e.target.value)
                setLlmStatus('idle')
              }}
              placeholder={DEFAULT_LLM_URL}
              style={{
                fontFamily: 'monospace',
                fontSize: '12px',
                padding: '10px 12px',
                background: 'rgba(0, 0, 0, 0.4)',
                border: '1px solid rgba(229, 184, 105, 0.3)',
                borderRadius: '6px',
                color: '#fff',
                width: '100%',
              }}
            />
            <small style={{ color: '#888', fontSize: '10px', marginTop: '2px', display: 'block' }}>
              Endpoint compatível com OpenAI: <code>/v1/chat/completions</code> com header <code>Authorization: Bearer lm-studio</code>. Sem filtros de segurança.
            </small>
          </div>

          {/* Campo 2: IA de Imagens (Stable Diffusion) */}
          <div className="field" style={{ margin: 0 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#ffd98a' }}>
                <Sparkles size={14} /> URL do Stable Diffusion (Hassaku XL - porta 7860)
              </span>
              {sdStatus === 'ok' && (
                <span style={{ fontSize: '10px', color: '#52c41a', fontWeight: 'bold' }}>● ONLINE</span>
              )}
              {sdStatus === 'error' && (
                <span style={{ fontSize: '10px', color: '#ff4d4f', fontWeight: 'bold' }}>● OFFLINE / ERRO</span>
              )}
            </div>
            <input
              type="text"
              value={sdUrl}
              onChange={(e) => {
                setSdUrlState(e.target.value)
                setSdStatus('idle')
              }}
              placeholder={DEFAULT_SD_URL}
              style={{
                fontFamily: 'monospace',
                fontSize: '12px',
                padding: '10px 12px',
                background: 'rgba(0, 0, 0, 0.4)',
                border: '1px solid rgba(229, 184, 105, 0.3)',
                borderRadius: '6px',
                color: '#fff',
                width: '100%',
              }}
            />
            <small style={{ color: '#888', fontSize: '10px', marginTop: '2px', display: 'block' }}>
              Endpoint WebUI: <code>/sdapi/v1/txt2img</code> (Resolução 832x1216, 25 steps, CFG 7). Barras finais "/" são removidas automaticamente.
            </small>
          </div>

          {/* Feedback do teste */}
          {statusMsg && (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: '6px',
                fontSize: '11px',
                background:
                  llmStatus === 'ok' && sdStatus === 'ok'
                    ? 'rgba(82, 196, 26, 0.15)'
                    : 'rgba(255, 77, 79, 0.12)',
                border: `1px solid ${
                  llmStatus === 'ok' && sdStatus === 'ok' ? 'rgba(82, 196, 26, 0.4)' : 'rgba(255, 77, 79, 0.3)'
                }`,
                color: llmStatus === 'ok' && sdStatus === 'ok' ? '#a0d911' : '#ff7875',
              }}
            >
              {statusMsg}
            </div>
          )}

          {/* Botões de Ação */}
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '8px' }}>
            <button
              type="button"
              className="outline-button light"
              style={{ flex: 1, minWidth: '150px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
              onClick={handleTestConnections}
              disabled={testing}
            >
              <RefreshCw size={14} className={testing ? 'pulse' : ''} />
              <span>{testing ? 'Testando...' : 'Testar Conexões'}</span>
            </button>

            <button
              type="button"
              className="outline-button light"
              style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
              onClick={handleResetDefaults}
              title="Restaurar URLs padrão"
            >
              <RotateCcw size={14} />
              <span>Padrões</span>
            </button>

            <button
              type="button"
              className="primary-button vn-gold-button"
              style={{ flex: 1.5, minWidth: '170px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
              onClick={handleSave}
            >
              <Check size={16} />
              <span>Salvar Configurações</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
