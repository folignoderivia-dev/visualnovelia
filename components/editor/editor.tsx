'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft, ArrowRight, BookOpen, Check, ChevronRight, Compass, Play, Plus, Save,
  Sparkles, Trash2, UserRound, UsersRound, WandSparkles, Upload, Download, ImagePlus, X,
} from 'lucide-react'
import type { Character, MasterSettings, PlayerCharacter, Scenario, Story, StoryBundle, World } from '@/lib/types'
import * as svc from '@/lib/story/service'
import { generateCreationAssist } from '@/lib/gemini/client'
import { generateTxt2Img } from '@/lib/sd/client'
import { removeImage, uploadImage } from '@/lib/story/storage'
import { friendlyError } from '@/lib/errors'
import { ChipPicker, Field, ImageUpload, VoiceField } from '@/components/ui/form'
import { useToast } from '@/components/ui/toast'
import { CANON_PRESETS, type CanonPreset } from '@/lib/characters/canon-presets'

export type SaveState = 'idle' | 'pending' | 'saving' | 'saved' | 'error'

export const CHARACTER_POSES = [
  { key: 'neutral', label: 'Neutra (Retrato)', desc: 'Postura padrão / neutra', promptSuffix: 'neutral expression, looking at viewer, masterpiece, best quality, 8k' },
  { key: 'happy', label: 'Feliz / Sorrindo', desc: 'Sorriso radiante e alegre', promptSuffix: 'happy, bright smile, cheerful, blushing lightly, masterpiece, 8k' },
  { key: 'angry', label: 'Brava / Tsundere', desc: 'Bico emburrado, olhar irritado', promptSuffix: 'angry, pouting, annoyed expression, furrowed brows, tsundere glare, masterpiece, 8k' },
  { key: 'ashamed', label: 'Envergonhada / Tímida', desc: 'Corada intensamente, olhar tímido', promptSuffix: 'ashamed, deeply blushing, flustered, shy embarrassed expression, looking away, masterpiece, 8k' },
  { key: 'intimate', label: 'Íntima / Sedutora', desc: 'Olhar de desejo, quarto/banheiro', promptSuffix: 'intimate, romantic atmosphere, passionate gaze, seductive, soft lighting, close up, masterpiece, 8k' },
  { key: 'foto_casual', label: 'Foto Casual (Celular)', desc: 'Selfie informal ou roupa cotidiana', promptSuffix: 'casual outfit, holding smartphone, taking selfie photo, relaxed pose, candid, masterpiece, 8k' },
  { key: 'foto_sensual', label: 'Foto Sensual (Provocante)', desc: 'Lingerie ou pose provocante', promptSuffix: 'sensual suggestive pose, seductive bedroom eyes, revealing outfit or lingerie, masterpiece, 8k' },
  { key: 'foto_pe', label: 'Foto Pés / Pernas', desc: 'Foco nos pés e corpo', promptSuffix: 'bare feet focus, beautiful legs and feet, aesthetic pose, detailed, masterpiece, 8k' },
  { key: 'foto_18', label: 'Foto +18 / Explícita', desc: 'Sensual explícito, erótico, sem censura', promptSuffix: 'nsfw, explicit erotic, sultry sensual, uncensored, sultry pose, erotic atmosphere, masterpiece, 8k' },
] as const

const steps = [
  { number: '01', label: 'História', icon: BookOpen },
  { number: '02', label: 'Mundo', icon: Compass },
  { number: '03', label: 'Mestre', icon: WandSparkles },
  { number: '04', label: 'Personagens', icon: UsersRound },
  { number: '05', label: 'Protagonista', icon: UserRound },
  { number: '06', label: 'Revisão', icon: Check },
]
const genres = ['Fantasia', 'Romance', 'Terror', 'Mistério', 'Aventura', 'Ficção científica', 'Drama', 'Cyberpunk']
const tones = ['Sombrio', 'Leve', 'Épico', 'Dramático', 'Romântico', 'Misterioso', 'Realista', 'Surreal']

type Section = 'story' | 'world' | 'master' | 'scenario' | 'player'

export function Editor({ storyId, onExit, onPlay, onSaveState }: {
  storyId: string; onExit: () => void; onPlay: (storyId: string) => void; onSaveState: (s: SaveState) => void
}) {
  const { notify } = useToast()
  const [bundle, setBundle] = useState<StoryBundle | null>(null)
  const [loadError, setLoadError] = useState('')
  const [step, setStep] = useState(0)
  const [editing, setEditing] = useState<Character | null>(null)
  const [savingChar, setSavingChar] = useState(false)
  const [aiTheme, setAiTheme] = useState('')
  const [aiLoading, setAiLoading] = useState(false)
  const [sdLoading, setSdLoading] = useState(false)
  const [canonModalOpen, setCanonModalOpen] = useState(false)
  const [canonWorkFilter, setCanonWorkFilter] = useState('Todas')
  const [generatingPoseKey, setGeneratingPoseKey] = useState<string | null>(null)

  const ref = useRef<StoryBundle | null>(null)
  const dirty = useRef(new Set<Section>())
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const flushing = useRef<Promise<void>>(Promise.resolve())
  const unmounted = useRef(false)

  // -------- carregar --------
  useEffect(() => {
    let alive = true
    svc.loadBundle(storyId).then((b) => {
      if (!alive) return
      ref.current = b; setBundle(b); setStep(Math.min(5, b.story.editor_step ?? 0))
    }).catch((e) => alive && setLoadError(friendlyError(e, 'Não foi possível abrir esta história.')))
    return () => { alive = false }
  }, [storyId])

  // -------- salvar (autosave com debounce) --------
  const flush = useCallback((): Promise<void> => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null }
    flushing.current = flushing.current.then(async () => {
      const b = ref.current
      const sections = Array.from(dirty.current)
      if (!b || sections.length === 0) return
      dirty.current.clear()
      onSaveState('saving')
      try {
        await Promise.all(sections.map((s) => {
          if (s === 'story') return svc.saveStory(b.story)
          if (s === 'world') return svc.saveWorld(b.world)
          if (s === 'master') return svc.saveMaster(b.master)
          if (s === 'player') return svc.savePlayer(b.player)
          const sc = b.scenarios.find((x) => x.is_starting_scenario) ?? b.scenarios[0]
          return sc ? svc.saveScenario(sc) : Promise.resolve()
        }))
        onSaveState('saved')
      } catch (e) {
        sections.forEach((s) => dirty.current.add(s))
        onSaveState('error')
        notify(friendlyError(e, 'Não foi possível salvar agora. Vamos tentar de novo.'), 'error')
        if (!timer.current && !unmounted.current) timer.current = setTimeout(() => { flush() }, 6000)
      }
    })
    return flushing.current
  }, [notify, onSaveState])

  const update = useCallback((fn: (b: StoryBundle) => StoryBundle, section: Section) => {
    if (!ref.current) return
    ref.current = fn(ref.current)
    setBundle(ref.current)
    dirty.current.add(section)
    onSaveState('pending')
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => { flush() }, 1200)
  }, [flush, onSaveState])

  // Salva ao sair da aba / fechar
  useEffect(() => {
    unmounted.current = false
    const onHide = () => { if (document.visibilityState === 'hidden') flush() }
    document.addEventListener('visibilitychange', onHide)
    return () => { document.removeEventListener('visibilitychange', onHide); flush(); unmounted.current = true }
  }, [flush])

  const goStep = (n: number) => {
    setStep(n); setEditing(null)
    update((b) => ({ ...b, story: { ...b.story, editor_step: n } }), 'story')
  }

  const progress = useMemo(() => Math.round(((step + 1) / steps.length) * 100), [step])

  if (loadError) return <section className="editor-page"><div className="empty-state"><h2>{loadError}</h2><button className="outline-button" onClick={onExit}>Voltar às histórias</button></div></section>
  if (!bundle) return <section className="editor-page"><div className="loading-line">Abrindo sua história…</div></section>

  const { story, world, master, player, characters } = bundle
  const startScenario = bundle.scenarios.find((x) => x.is_starting_scenario) ?? bundle.scenarios[0]
  const storyTitle = story.title || 'Nova história sem título'

  const setStory = (p: Partial<Story>) => update((b) => ({ ...b, story: { ...b.story, ...p } }), 'story')
  const setWorld = (p: Partial<World>) => update((b) => ({ ...b, world: { ...b.world, ...p } }), 'world')
  const setMaster = (p: Partial<MasterSettings>) => update((b) => ({ ...b, master: { ...b.master, ...p } }), 'master')
  const setPlayer = (p: Partial<PlayerCharacter>) => update((b) => ({ ...b, player: { ...b.player, ...p } }), 'player')
  const setScenario = (p: Partial<Scenario>) => update((b) => ({ ...b, scenarios: b.scenarios.map((x) => x.id === startScenario?.id ? { ...x, ...p } : x) }), 'scenario')

  async function uploadScenario(file: File) {
    const userId = story.user_id
    const old = startScenario?.image_path ?? null
    const { url, path } = await uploadImage({ bucket: 'scenario-assets', userId, storyId, file, maxSide: 1920 })
    setScenario({ image_url: url, image_path: path })
    await flush()
    removeImage('scenario-assets', old).catch(() => {})
  }
  async function uploadPlayer(file: File) {
    const old = player.image_path
    const { url, path } = await uploadImage({ bucket: 'player-assets', userId: story.user_id, storyId, file, maxSide: 1200 })
    setPlayer({ image_url: url, image_path: path })
    await flush()
    removeImage('player-assets', old).catch(() => {})
  }
  async function uploadPlayerExpr(expr: string, file: File) {
    try {
      const { url, path } = await uploadImage({ bucket: 'player-assets', userId: story.user_id, storyId, file, maxSide: 1200 })
      const nextExpressions = { ...(player.expressions || {}), [expr]: url }
      const up = {
        ...player,
        expressions: nextExpressions,
        ...(expr === 'neutral' || !player.image_url ? { image_url: url, image_path: path } : {}),
      }
      setPlayer(up)
      await flush()
      notify(`Expressão "${expr}" do protagonista atualizada!`, 'ok')
    } catch (err) {
      notify(friendlyError(err, 'Erro ao enviar foto de expressão do protagonista.'), 'error')
    }
  }
  async function generatePlayerExprSd(exprKey: string, exprLabel: string, promptSuffix: string) {
    const pName = player.name || 'protagonista'
    const pAppearance = player.appearance || 'anime style, handsome'
    const defaultPrompt = `${pName}, ${pAppearance}, ${promptSuffix}`
    const promptText = window.prompt(
      `Prompt para gerar pose "${exprLabel}" do seu protagonista no Stable Diffusion:`,
      defaultPrompt
    )
    if (!promptText || !promptText.trim()) return

    setSdLoading(true)
    setGeneratingPoseKey(`player:${exprKey}`)
    notify(`Gerando pose "${exprLabel}" do protagonista...`, 'ok')
    try {
      const b64 = await generateTxt2Img({ prompt: promptText.trim() })
      const nextExpressions = { ...(player.expressions || {}), [exprKey]: b64 }
      const up = {
        ...player,
        expressions: nextExpressions,
        ...(exprKey === 'neutral' || !player.image_url ? { image_url: b64 } : {}),
      }
      setPlayer(up)
      await flush()
      notify(`Pose "${exprLabel}" do protagonista gerada com sucesso!`, 'ok')
    } catch (err: any) {
      notify(friendlyError(err, 'Erro ao gerar imagem no Stable Diffusion.'), 'error')
    } finally {
      setSdLoading(false)
      setGeneratingPoseKey(null)
    }
  }

  async function newCharacter() {
    try { const c = await svc.createCharacter(storyId); update((b) => ({ ...b, characters: [...b.characters, c] }), 'story'); setEditing(c) }
    catch (e) { notify(friendlyError(e, 'Não foi possível criar o personagem.'), 'error') }
  }
  async function saveChar() {
    if (!editing) return
    setSavingChar(true)
    try {
      await svc.saveCharacter(editing)
      if (editing.expressions) {
        for (const [exprType, imgUrl] of Object.entries(editing.expressions)) {
          if (imgUrl) {
            await svc.saveExpression(editing.id, exprType, imgUrl, '')
          }
        }
      }
      update((b) => ({ ...b, characters: b.characters.map((c) => c.id === editing.id ? editing : c) }), 'story')
      setEditing(null); notify('Personagem salvo.')
    } catch (e) { notify(friendlyError(e, 'Não foi possível salvar o personagem.'), 'error') } finally { setSavingChar(false) }
  }
  async function removeChar(c: Character) {
    if (!confirm(`Excluir ${c.name || 'este personagem'}?`)) return
    try {
      await svc.deleteCharacter(c.id); removeImage('character-assets', c.image_path).catch(() => {})
      update((b) => ({ ...b, characters: b.characters.filter((x) => x.id !== c.id) }), 'story'); setEditing(null)
    } catch (e) { notify(friendlyError(e, 'Não foi possível excluir.'), 'error') }
  }
  async function uploadChar(file: File) {
    if (!editing) return
    const { url, path } = await uploadImage({ bucket: 'character-assets', userId: story.user_id, storyId, file, maxSide: 1200 })
    removeImage('character-assets', editing.image_path).catch(() => {})
    setEditing({ ...editing, image_url: url, image_path: path })
  }
  async function uploadCharExpr(expr: string, file: File) {
    if (!editing) return
    try {
      const { url, path } = await uploadImage({ bucket: 'character-assets', userId: story.user_id, storyId, file, maxSide: 1200 })
      await svc.saveExpression(editing.id, expr, url, path)
      const nextExpressions = { ...(editing.expressions || {}), [expr]: url }
      const up = {
        ...editing,
        expressions: nextExpressions,
        ...(expr === 'neutral' || !editing.image_url ? { image_url: url, image_path: path } : {}),
      }
      setEditing(up)
      update((b) => ({ ...b, characters: b.characters.map((c) => (c.id === editing.id ? up : c)) }), 'story')
      notify(`Expressão "${expr}" atualizada com sucesso!`, 'ok')
    } catch (err) {
      notify(friendlyError(err, 'Erro ao enviar imagem de expressão.'), 'error')
    }
  }
  async function generateCharExprSd(exprKey: string, exprLabel: string, promptSuffix: string) {
    if (!editing) return
    const charName = editing.name || 'personagem'
    const charAppearance = editing.appearance || 'anime style, beautiful'
    const defaultPrompt = `${charName}, ${charAppearance}, ${promptSuffix}`
    const promptText = window.prompt(
      `Prompt para gerar a pose "${exprLabel}" de ${charName} no Stable Diffusion (Hassaku XL):`,
      defaultPrompt
    )
    if (!promptText || !promptText.trim()) return

    setSdLoading(true)
    setGeneratingPoseKey(exprKey)
    notify(`Gerando pose "${exprLabel}" no Stable Diffusion... Aguarde.`, 'ok')
    try {
      const b64 = await generateTxt2Img({ prompt: promptText.trim() })
      await svc.saveExpression(editing.id, exprKey, b64, '')
      const nextExpressions = { ...(editing.expressions || {}), [exprKey]: b64 }
      const up = {
        ...editing,
        expressions: nextExpressions,
        ...(exprKey === 'neutral' || !editing.image_url ? { image_url: b64 } : {}),
      }
      setEditing(up)
      update((b) => ({ ...b, characters: b.characters.map((c) => (c.id === editing.id ? up : c)) }), 'story')
      notify(`Pose "${exprLabel}" gerada com sucesso!`, 'ok')
    } catch (err: any) {
      notify(friendlyError(err, 'Erro ao gerar pose no Stable Diffusion.'), 'error')
    } finally {
      setSdLoading(false)
      setGeneratingPoseKey(null)
    }
  }
  async function addCanonCharacter(preset: CanonPreset) {
    try {
      const c = await svc.createCharacter(storyId)
      const populated: Character = {
        ...c,
        name: preset.name,
        nickname: preset.nickname,
        age: preset.age,
        appearance: preset.appearance,
        personality: preset.personality,
        history: preset.history,
        goals: preset.goals,
        fears: preset.fears,
        secrets: preset.secrets,
        speech_style: preset.speech_style,
        relationship_to_protagonist: preset.relationship_to_protagonist,
        likes: preset.likes,
        dislikes: preset.dislikes,
        irritates: preset.irritates,
        hurts: preset.hurts,
        extra_information: preset.extra_information,
      }
      await svc.saveCharacter(populated)
      update((b) => ({ ...b, characters: [...b.characters, populated] }), 'story')
      setEditing(populated)
      setCanonModalOpen(false)
      notify(`Personagem canônica "${preset.name}" adicionada ao elenco!`, 'ok')
    } catch (err) {
      notify(friendlyError(err, 'Erro ao adicionar personagem canônica.'), 'error')
    }
  }

  const missing: string[] = []
  if (!player.name.trim()) missing.push('Dê um nome ao seu protagonista (etapa 05).')
  if (!story.title.trim()) missing.push('Dê um nome à sua história (etapa 01).')
  const canStart = !!player.name.trim()

  async function start() {
    await flush()
    if (dirty.current.size > 0) { notify('Não conseguimos salvar suas alterações. Verifique a conexão e tente de novo.', 'error'); return }
    try { await svc.markReady(storyId) } catch { /* não bloqueia */ }
    onPlay(storyId)
  }

  async function exitEditor() {
    await flush()
    if (dirty.current.size > 0 && !confirm('Algumas alterações ainda não foram salvas (problema de conexão?). Sair mesmo assim e perdê-las?')) return
    onExit()
  }

  async function handleAiAssist(targetStep: number) {
    const query = aiTheme.trim() || story.title.trim() || 'Fantasia Medieval'
    setAiLoading(true)
    notify(`Consultando IA (LM Studio) para criar conteúdo sobre "${query}"...`)
    try {
      const { result } = await generateCreationAssist(storyId, targetStep, query, story.title)
      if (!result) throw new Error('Não foi possível obter resposta da IA.')

      if (targetStep === 0) {
        setStory({
          title: result.title || story.title,
          description: result.description || story.description,
          genre: result.genre || story.genre,
          tone: result.tone || story.tone,
        })
        notify('Etapa 01 (História) preenchida com IA!', 'ok')
      } else if (targetStep === 1) {
        setWorld({
          world_name: result.world_name || world.world_name,
          description: result.description || world.description,
          era: result.era || world.era,
          starting_location: result.starting_location || world.starting_location,
          world_rules: result.world_rules || world.world_rules,
          atmosphere: result.atmosphere || world.atmosphere,
          important_information: result.important_information || world.important_information,
        })
        if (result.starting_scenario_name) {
          setScenario({
            name: result.starting_scenario_name,
            description: result.starting_scenario_description || startScenario?.description || '',
          })
        }
        notify('Etapa 02 (Mundo & Cenário) preenchida com IA!', 'ok')
      } else if (targetStep === 2) {
        setMaster({
          master_prompt: result.master_prompt || master.master_prompt,
          narrative_style: result.narrative_style || master.narrative_style,
          narrator_personality: result.narrator_personality || master.narrator_personality,
          continuity_rules: result.continuity_rules || master.continuity_rules,
          additional_rules: result.additional_rules || master.additional_rules,
        })
        notify('Etapa 03 (Instruções do Mestre) preenchida com IA!', 'ok')
      } else if (targetStep === 3) {
        if (Array.isArray(result.characters) && result.characters.length > 0) {
          const created: Character[] = []
          for (const item of result.characters) {
            const { supabase } = await import('@/lib/supabase/client')
            const { data: nc } = await supabase.from('characters').insert({
              story_id: storyId,
              name: item.name || 'Personagem',
              nickname: item.nickname || '',
              age: item.age || '',
              appearance: item.appearance || '',
              personality: item.personality || '',
              history: item.history || '',
              goals: item.goals || '',
              fears: item.fears || '',
              secrets: item.secrets || '',
              speech_style: item.speech_style || '',
              relationship_to_protagonist: item.relationship_to_protagonist || '',
              extra_information: item.extra_information || '',
            }).select().single()
            if (nc) created.push(nc)
          }
          if (created.length > 0) {
            update((b) => ({ ...b, characters: [...b.characters, ...created] }), 'story')
            notify(`${created.length} personagens do universo "${query}" adicionados ao elenco!`, 'ok')
          }
        }
      } else if (targetStep === 4) {
        setPlayer({
          name: result.name || player.name,
          nickname: result.nickname || player.nickname,
          age: result.age || player.age,
          appearance: result.appearance || player.appearance,
          personality: result.personality || player.personality,
          history: result.history || player.history,
          goals: result.goals || player.goals,
          fears: result.fears || player.fears,
        })
        notify('Etapa 05 (Protagonista) preenchida com IA!', 'ok')
      }
    } catch (err: any) {
      notify(friendlyError(err, 'Erro ao gerar conteúdo com IA. Tente novamente.'), 'error')
    } finally {
      setAiLoading(false)
    }
  }

  async function importBatchFromText(rawText: string) {
    const lines = rawText
      .split('\n')
      .map((l) => l.trim().replace(/^[-*•\d.)\s]+/, '').trim())
      .filter((l) => l.length > 2 && !l.toLowerCase().startsWith('personalidade') && !l.toLowerCase().startsWith('bem nessa parte'))

    if (lines.length === 0) {
      notify('Nenhum nome de personagem detectado no texto.', 'error')
      return
    }

    setAiLoading(true)
    notify(`Importando ${lines.length} personagem(ns) em lote com fichas autênticas...`, 'ok')
    try {
      const createdChars: Character[] = []
      for (const line of lines) {
        const parts = line.split(/[-–—:]/)
        const rawName = parts[0].trim()
        const rawWork = parts[1]?.trim() || ''

        const lower = rawName.toLowerCase()
        const foundPreset = CANON_PRESETS.find(
          (p) =>
            p.name.toLowerCase() === lower ||
            lower.includes(p.name.toLowerCase()) ||
            p.name.toLowerCase().includes(lower) ||
            (p.nickname && p.nickname.toLowerCase() === lower)
        )

        const c = await svc.createCharacter(storyId)
        let populated: Character
        if (foundPreset) {
          populated = {
            ...c,
            name: foundPreset.name,
            nickname: foundPreset.nickname,
            age: foundPreset.age,
            appearance: foundPreset.appearance,
            personality: foundPreset.personality,
            history: foundPreset.history,
            goals: foundPreset.goals,
            fears: foundPreset.fears,
            secrets: foundPreset.secrets,
            speech_style: foundPreset.speech_style,
            relationship_to_protagonist: foundPreset.relationship_to_protagonist,
            likes: foundPreset.likes,
            dislikes: foundPreset.dislikes,
            irritates: foundPreset.irritates,
            hurts: foundPreset.hurts,
            extra_information: foundPreset.extra_information,
          }
        } else {
          populated = {
            ...c,
            name: rawName,
            personality: `Personagem autêntica da obra ${rawWork || 'ficção'}, com traços canônicos e facetas ecchi/+18 condizentes.`,
            appearance: `Anime girl, highly detailed, beautiful, ${rawWork ? `from ${rawWork}` : ''}`,
            relationship_to_protagonist: 'Curiosa e atraída pelo protagonista, mantendo segredos íntimos.',
          }
        }
        await svc.saveCharacter(populated)
        createdChars.push(populated)
      }

      update((b) => ({ ...b, characters: [...b.characters, ...createdChars] }), 'story')
      setAiTheme('')
      notify(`${createdChars.length} personagens importados com sucesso com fichas completas (+18)!`, 'ok')
    } catch (err) {
      notify(friendlyError(err, 'Erro ao importar personagens em lote.'), 'error')
    } finally {
      setAiLoading(false)
    }
  }

  const renderAiAssist = (targetStep: number, labelName: string) => {
    const isCharStep = targetStep === 3
    const detectedLines = aiTheme
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 2 && !l.toLowerCase().startsWith('personalidade') && !l.toLowerCase().startsWith('bem nessa parte'))

    return (
      <div className="vn-ai-assist-box">
        <div className="vn-ai-assist-header">
          <div className="vn-ai-assist-title">
            <Sparkles size={16} className="pulse" color="#e5b869" />
            <span>Preencher {labelName} com IA (LM Studio)</span>
          </div>
          <span className="vn-ai-assist-badge">ETAPA {steps[targetStep].number}</span>
        </div>
        <div className="vn-ai-assist-inputs" style={{ flexDirection: 'column', alignItems: 'stretch', gap: '8px' }}>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'flex-start' }}>
            <textarea
              className="vn-ai-assist-input"
              style={{ minHeight: isCharStep ? '70px' : '44px', resize: 'vertical', fontFamily: 'inherit', fontSize: '13px', lineHeight: 1.4 }}
              value={aiTheme}
              onChange={(e) => setAiTheme(e.target.value)}
              placeholder={
                isCharStep
                  ? "Peça 1 personagem por vez (ex.: Alice Lendrott - O Duque da Morte, ou ZeroTwo - Darling in the franxx...)"
                  : "Digite o tema (ex.: Hogwarts, Cyberpunk 2077, Castelobruxo, Vampiro...)"
              }
            />
            <button
              type="button"
              className="primary-button vn-gold-button vn-ai-generate-btn"
              style={{ height: 'auto', alignSelf: 'stretch', minWidth: '130px' }}
              disabled={aiLoading}
              onClick={() => handleAiAssist(targetStep)}
            >
              <Sparkles size={14} />
              <span>{aiLoading ? 'Criando com IA...' : 'Gerar com IA'}</span>
            </button>
          </div>

          {/* Instrução de limite de caracteres e 1 personagem por vez */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '11px', flexWrap: 'wrap', gap: '6px' }}>
            <span style={{ color: '#e5b869', display: 'flex', alignItems: 'center', gap: '5px' }}>
              ⚡ <strong>Instrução da IA:</strong> {isCharStep ? 'Peça 1 personagem por vez para gerar ficha profunda sem truncar.' : 'Dica: temas objetivos geram melhores resultados.'} Limite recomendado: até 400 caracteres.
            </span>
            <span style={{ color: aiTheme.length > 400 ? '#ff6b6b' : '#888', fontWeight: 'bold' }}>
              {aiTheme.length} / 400
            </span>
          </div>

          {/* Banner inteligente quando detecta múltiplos nomes ou lista */}
          {isCharStep && detectedLines.length >= 2 && (
            <div style={{ padding: '10px 12px', background: 'rgba(229, 184, 105, 0.12)', border: '1px solid #e5b869', borderRadius: '6px', fontSize: '11px', color: '#eee', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
              <div>
                <strong style={{ color: '#e5b869' }}>📋 Lista de {detectedLines.length} personagens detectada!</strong>
                <div style={{ color: '#bbb', fontSize: '10px' }}>Para não travar a IA gerando muitas de uma vez, importe todas em lote com fichas canônicas instantâneas (+18):</div>
              </div>
              <button
                type="button"
                className="primary-button gold"
                style={{ fontSize: '11px', padding: '6px 14px', background: '#e5b869', color: '#000', fontWeight: 'bold' }}
                onClick={() => importBatchFromText(aiTheme)}
              >
                Importar Todas as {detectedLines.length} em Lote (+18)
              </button>
            </div>
          )}
        </div>
      </div>
    )
  }

  const ch = (k: keyof Character) => (v: string) => editing && setEditing({ ...editing, [k]: v })

  return (
    <section className="editor-page">
      <div className="editor-heading"><div><span className="eyebrow">ESTÚDIO DE CRIAÇÃO</span><h1>Construindo sua história</h1></div><button className="ghost-button" onClick={exitEditor}><ArrowLeft /> Sair do editor</button></div>
      <div className="stepper" aria-label="Etapas de criação">{steps.map((item, index) => <button key={item.label} className={`step ${index === step ? 'current' : ''} ${index < step ? 'done' : ''}`} onClick={() => goStep(index)}><span className="step-number">{index < step ? <Check /> : item.number}</span><span className="step-label">{item.label}</span><span className="step-line" /></button>)}</div>
      <div className="progress-mobile"><span>ETAPA {steps[step].number} / 06</span><span>{progress}% concluído</span><div><i style={{ width: `${progress}%` }} /></div></div>
      <div className="editor-layout"><div className="editor-main">

        {step === 0 && <>
          <div className="section-intro"><span className="section-number">01</span><div><h2>Comece pela ideia</h2><p>Que história você quer criar?</p></div></div>
          {renderAiAssist(0, 'História')}
          <div className="form-card">
            <Field label="Nome da história" placeholder="Digite o nome da sua história..." value={story.title} onChange={(v) => setStory({ title: v })} />
            <Field label="Descrição" placeholder="Conte brevemente qual é a ideia desta história." multiline value={story.description} onChange={(v) => setStory({ description: v })} />
            <ChipPicker label="Gênero" hint="Você pode escolher mais de um" options={genres} value={story.genre} onChange={(v) => setStory({ genre: v })} />
            <ChipPicker label="Tom da narrativa" options={tones} value={story.tone} onChange={(v) => setStory({ tone: v })} />
          </div></>}

        {step === 1 && <>
          <div className="section-intro"><span className="section-number">02</span><div><h2>Construa o seu mundo</h2><p>Aqui você define onde sua história existe.</p></div></div>
          {renderAiAssist(1, 'Mundo & Cenário')}
          <div className="form-card">
            <Field label="Nome do mundo" placeholder="Como este mundo é chamado?" value={world.world_name} onChange={(v) => setWorld({ world_name: v })} />
            <Field label="Descrição do mundo" placeholder="Descreva o que torna este lugar único..." multiline value={world.description} onChange={(v) => setWorld({ description: v })} />
            <div className="two-col"><Field label="Época" placeholder="Ex.: um futuro distante" value={world.era} onChange={(v) => setWorld({ era: v })} /><Field label="Local inicial" placeholder="Onde tudo começa?" value={world.starting_location} onChange={(v) => setWorld({ starting_location: v })} /></div>
            <Field label="Regras do mundo" placeholder="O que é possível — e o que não é — neste mundo?" multiline value={world.world_rules} onChange={(v) => setWorld({ world_rules: v })} />
            <Field label="Atmosfera" placeholder="Que sensação este lugar transmite?" value={world.atmosphere} onChange={(v) => setWorld({ atmosphere: v })} />
            <Field label="Informações importantes" placeholder="Fatos, história, lugares, facções… tudo que o narrador deve saber." multiline value={world.important_information} onChange={(v) => setWorld({ important_information: v })} />
          </div>
          <div className="form-card scene-card"><div className="card-heading"><div><h3>Cenário inicial</h3><p>O palco onde sua primeira cena acontece.</p></div><span className="optional">OPCIONAL</span></div>
            <Field label="Nome do cenário" placeholder="Ex.: Biblioteca antiga" value={startScenario?.name ?? ''} onChange={(v) => setScenario({ name: v })} />
            <Field label="Descrição do cenário" placeholder="Como é este lugar? (ajuda o narrador)" multiline rows={3} value={startScenario?.description ?? ''} onChange={(v) => setScenario({ description: v })} />
            <ImageUpload url={startScenario?.image_url ?? null} large onFile={uploadScenario} />
            <div className="upload-actions" style={{ display: 'flex', gap: '8px', marginTop: '10px' }}>
              <button
                type="button"
                className="outline-button light"
                disabled={sdLoading}
                onClick={async () => {
                  const defaultPrompt = startScenario?.description || startScenario?.name || world.starting_location || 'fantasy visual novel scenario background, high resolution'
                  const promptText = window.prompt('Prompt para gerar o cenário no Stable Diffusion (Hassaku XL):', defaultPrompt)
                  if (!promptText || !promptText.trim()) return
                  setSdLoading(true)
                  notify('Gerando imagem no Stable Diffusion (Hassaku XL)... Aguarde alguns instantes.', 'ok')
                  try {
                    const b64 = await generateTxt2Img({ prompt: promptText.trim() })
                    setScenario({ image_url: b64, image_prompt: promptText.trim() })
                    notify('Cenário gerado com sucesso pelo Stable Diffusion!', 'ok')
                  } catch (err: any) {
                    notify(friendlyError(err, 'Erro ao gerar imagem no Stable Diffusion. Verifique o Cloudflare Tunnel.'), 'error')
                  } finally {
                    setSdLoading(false)
                  }
                }}
              >
                <Sparkles size={14} className={sdLoading ? 'pulse' : ''} />
                <span>{sdLoading ? 'Gerando com SD...' : 'Gerar Imagem com Stable Diffusion (Hassaku XL)'}</span>
              </button>
            </div>
          </div></>}

        {step === 2 && <>
          <div className="section-intro"><span className="section-number">03</span><div><h2>Defina como a IA deve narrar</h2><p>Você cria as regras. O narrador dá vida ao mundo.</p></div></div>
          {renderAiAssist(2, 'Instruções do Mestre')}
          <div className="form-card">
            <Field label="Instruções do mestre" placeholder="Você é o narrador da minha história..." multiline rows={6} value={master.master_prompt} onChange={(v) => setMaster({ master_prompt: v })} />
            <div className="two-col"><Field label="Estilo de narrativa" placeholder="Ex.: cinematográfico" value={master.narrative_style} onChange={(v) => setMaster({ narrative_style: v })} /><Field label="Personalidade" placeholder="Ex.: observador e sutil" value={master.narrator_personality} onChange={(v) => setMaster({ narrator_personality: v })} /></div>
            <Field label="Regras de continuidade" placeholder="O que nunca pode ser esquecido?" multiline value={master.continuity_rules} onChange={(v) => setMaster({ continuity_rules: v })} />
            <Field label="Regras adicionais" placeholder="Ritmo, romance, humor, violência, mistério… escreva como quiser." multiline value={master.additional_rules} onChange={(v) => setMaster({ additional_rules: v })} />
            <div className="rule-note"><WandSparkles /><div><strong>Um espaço para sua voz</strong><p>Estas instruções guiam o narrador, não são parte da história. Escreva livremente.</p></div></div>
          </div></>}

        {step === 3 && <>
          <div className="section-intro"><span className="section-number">04</span><div><h2>Crie o elenco da sua história</h2><p>Cada personagem possui sua própria identidade.</p></div></div>
          {!editing && renderAiAssist(3, 'Elenco de Personagens')}
          {editing ? (
            <div className="form-card character-editor">
              <div className="protagonist-grid">
                <div>
                  <ImageUpload url={editing.image_url} placeholder="Retrato do personagem" onFile={uploadChar} />
                  <button
                    type="button"
                    className="outline-button light"
                    style={{ marginTop: '8px', width: '100%', fontSize: '11px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
                    disabled={sdLoading}
                    onClick={async () => {
                      const defaultPrompt = `${editing.name || 'character'}, ${editing.appearance || 'portrait, anime style, highly detailed'}`
                      const promptText = window.prompt(`Prompt para gerar imagem de ${editing.name || 'personagem'} no Stable Diffusion:`, defaultPrompt)
                      if (!promptText || !promptText.trim()) return
                      setSdLoading(true)
                      notify(`Gerando imagem de ${editing.name || 'personagem'} no Stable Diffusion...`, 'ok')
                      try {
                        const b64 = await generateTxt2Img({ prompt: promptText.trim() })
                        setEditing({ ...editing, image_url: b64 })
                        notify('Retrato gerado com sucesso!', 'ok')
                      } catch (err: any) {
                        notify(friendlyError(err, 'Erro ao gerar imagem no Stable Diffusion.'), 'error')
                      } finally {
                        setSdLoading(false)
                      }
                    }}
                  >
                    <Sparkles size={13} className={sdLoading ? 'pulse' : ''} />
                    <span>{sdLoading ? 'Gerando...' : 'Gerar com Stable Diffusion'}</span>
                  </button>
                </div>
                <div className="form-stack">
                  <Field label="Nome" placeholder="Como este personagem se chama?" value={editing.name} onChange={ch('name')} />
                  <Field label="Apelido" placeholder="Como é chamado?" value={editing.nickname} onChange={ch('nickname')} />
                  <Field label="Idade" placeholder="Ex.: 24" value={editing.age} onChange={ch('age')} />
                </div>
              </div>
              <Field label="Aparência" placeholder="Como ele/ela é fisicamente?" multiline rows={3} value={editing.appearance} onChange={ch('appearance')} />
              <Field label="Personalidade" placeholder="Como pensa e age?" multiline rows={3} value={editing.personality} onChange={ch('personality')} />
              <Field label="Passado" placeholder="De onde veio? O que já viveu?" multiline rows={3} value={editing.history} onChange={ch('history')} />
              <Field label="Estilo de fala" placeholder="Como fala? Gírias, tom, tiques de linguagem." multiline rows={3} value={editing.speech_style} onChange={ch('speech_style')} />
              <VoiceField value={editing.voice ?? ''} onChange={ch('voice')} />
              <div style={{ border: '1.5px solid #e5b869', borderRadius: '8px', padding: '14px', background: 'rgba(229, 184, 105, 0.08)', margin: '10px 0' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#e5b869', fontWeight: 'bold', fontSize: '12px', marginBottom: '4px' }}>
                  <Sparkles size={14} /> ⭐ O QUE PENSA ATUALMENTE SOBRE VOCÊ (REGRA DE OURO DA IA)
                </div>
                <p style={{ fontSize: '11px', color: '#888', margin: '0 0 8px 0', lineHeight: 1.4 }}>
                  Regra absoluta: A IA seguirá à risca este campo como os sentimentos e segredos inegociáveis deste personagem em relação ao protagonista.
                </p>
                <Field label="" placeholder="Ex.: Ela finge amizade mas secretamente desconfia de você, querendo descobrir seu passado..." multiline rows={3} value={editing.relationship_to_protagonist} onChange={ch('relationship_to_protagonist')} />
              </div>
              <div className="two-col"><Field label="Objetivos" placeholder="O que quer?" multiline rows={3} value={editing.goals} onChange={ch('goals')} /><Field label="Medos" placeholder="Do que tem medo?" multiline rows={3} value={editing.fears} onChange={ch('fears')} /></div>
              <Field label="Segredos" placeholder="O que o narrador sabe mas não deve revelar sem motivo." multiline rows={3} value={editing.secrets} onChange={ch('secrets')} />
              <div className="two-col"><Field label="Gosta de" placeholder="O que essa pessoa gosta." multiline rows={2} value={editing.likes || ''} onChange={ch('likes')} /><Field label="Não gosta de" placeholder="O que essa pessoa não gosta." multiline rows={2} value={editing.dislikes || ''} onChange={ch('dislikes')} /></div>
              <div className="two-col"><Field label="Se irrita ao máximo com" placeholder="O que tira essa pessoa do sério." multiline rows={2} value={editing.irritates || ''} onChange={ch('irritates')} /><Field label="Se magoa com" placeholder="O que machuca essa pessoa." multiline rows={2} value={editing.hurts || ''} onChange={ch('hurts')} /></div>
              <Field label="Informações extras" placeholder="Qualquer outra coisa importante." multiline rows={3} value={editing.extra_information} onChange={ch('extra_information')} />

              {/* Studio de Poses e Expressões com Stable Diffusion */}
              <div style={{ margin: '16px 0', padding: '16px', background: 'rgba(255,255,255,0.03)', borderRadius: '10px', border: '1px solid rgba(255,255,255,0.1)' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
                  <div>
                    <h4 style={{ margin: 0, fontSize: '14px', display: 'flex', alignItems: 'center', gap: '6px', color: '#e5b869' }}>
                      <Sparkles size={16} /> Poses e Expressões para Diferentes Situações
                    </h4>
                    <p style={{ margin: '4px 0 0 0', fontSize: '11px', color: '#aaa', lineHeight: 1.4 }}>
                      Gere imagens personalizadas com o modelo local (Hassaku XL) ou faça upload de fotos para cada situação da visual novel (+18, íntima, casual, etc.).
                    </p>
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(130px, 1fr))', gap: '12px' }}>
                  {CHARACTER_POSES.map((pose) => {
                    const img = editing.expressions?.[pose.key] || (pose.key === 'neutral' ? editing.image_url : null)
                    const isGenerating = sdLoading && generatingPoseKey === pose.key
                    return (
                      <div
                        key={pose.key}
                        style={{
                          background: 'rgba(0,0,0,0.3)',
                          border: img ? '1px solid rgba(229, 184, 105, 0.4)' : '1px solid rgba(255,255,255,0.08)',
                          borderRadius: '8px',
                          padding: '10px',
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          gap: '6px',
                          textAlign: 'center',
                        }}
                      >
                        <div
                          style={{
                            width: '90px',
                            height: '90px',
                            borderRadius: '6px',
                            overflow: 'hidden',
                            background: '#151515',
                            position: 'relative',
                            border: '1px solid rgba(255,255,255,0.12)',
                          }}
                        >
                          {img ? (
                            /* eslint-disable-next-line @next/next/no-img-element */
                            <img src={img} alt={pose.label} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                          ) : (
                            <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', color: '#666', fontSize: '10px' }}>
                              <UsersRound size={22} style={{ opacity: 0.35, marginBottom: '4px' }} />
                              <span>Sem foto</span>
                            </div>
                          )}
                        </div>
                        <div style={{ fontSize: '11px', fontWeight: 'bold', color: '#eee', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '100%' }}>
                          {pose.label}
                        </div>
                        <div style={{ fontSize: '9px', color: '#888', height: '24px', overflow: 'hidden', lineHeight: 1.2 }}>
                          {pose.desc}
                        </div>
                        <div style={{ display: 'flex', gap: '4px', width: '100%', marginTop: '4px' }}>
                          <button
                            type="button"
                            className="outline-button light"
                            style={{ flex: 1, padding: '4px 6px', fontSize: '10px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '4px' }}
                            disabled={sdLoading}
                            title={`Gerar pose "${pose.label}" no Stable Diffusion`}
                            onClick={() => generateCharExprSd(pose.key, pose.label, pose.promptSuffix)}
                          >
                            <Sparkles size={11} className={isGenerating ? 'pulse' : ''} />
                            <span>{isGenerating ? 'Gerando...' : 'Gerar'}</span>
                          </button>
                          <label
                            className="outline-button light"
                            style={{ cursor: 'pointer', padding: '4px 8px', fontSize: '10px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                            title="Upload de foto para esta pose"
                          >
                            <Upload size={11} />
                            <input
                              type="file"
                              accept="image/*"
                              style={{ display: 'none' }}
                              onChange={async (e) => {
                                const file = e.target.files?.[0]
                                e.target.value = ''
                                if (file) await uploadCharExpr(pose.key, file)
                              }}
                            />
                          </label>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>

              <div className="editor-footer char-footer"><button className="ghost-button" onClick={() => setEditing(null)}><ArrowLeft /> Cancelar</button><button className="ghost-button danger" onClick={() => removeChar(editing)}><Trash2 /> Excluir</button><button className="primary-button" disabled={savingChar} onClick={saveChar}><Save /> {savingChar ? 'Salvando…' : 'Salvar personagem'}</button></div>
            </div>
          ) : (
            <div className="form-card characters-card">
              {characters.length === 0 && <div className="empty-character"><div className="character-icon"><UsersRound /></div><h3>Seu elenco começa aqui</h3><p>Crie os personagens que vão habitar o seu mundo, um por um.</p></div>}
              {characters.length > 0 && <div className="character-list">{characters.map((c) => (
                <button key={c.id} className="character-preview" onClick={() => setEditing(c)}>
                  <div className="mini-portrait">{c.image_url ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={c.image_url} alt="" loading="lazy" /> : <UserRound />}</div>
                  <div><strong>{c.name || 'Personagem sem nome'}</strong><span>Clique para editar</span></div><ChevronRight />
                </button>))}</div>}
              <div className="empty-character" style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', justifyContent: 'center' }}>
                <button className="primary-button" onClick={newCharacter}><Plus /> Novo personagem</button>
                <button
                  type="button"
                  className="outline-button light"
                  style={{ borderColor: '#e5b869', color: '#e5b869', display: 'flex', alignItems: 'center', gap: '6px' }}
                  onClick={() => setCanonModalOpen(true)}
                  title="Adicionar personagem canônica de anime com personalidade autêntica e faceta +18"
                >
                  <Sparkles size={14} /> + Personagem Canônica (+18)
                </button>
                <button
                  className="soft-button"
                  onClick={() => {
                    const i = document.createElement('input')
                    i.type = 'file'
                    i.accept = '.json'
                    i.onchange = async (e) => {
                      const f = (e.target as any)?.files?.[0]
                      if (!f) return
                      try {
                        const t = await f.text()
                        const d = JSON.parse(t)
                        const list = Array.isArray(d) ? d : [d]
                        const { supabase } = await import('@/lib/supabase/client')
                        const created: Character[] = []
                        for (const item of list) {
                          const { data: nc } = await supabase.from('characters').insert({
                            story_id: storyId,
                            name: item.name || 'Personagem Importado',
                            nickname: item.nickname || '',
                            age: item.age || '',
                            appearance: item.appearance || '',
                            personality: item.personality || '',
                            history: item.history || '',
                            goals: item.goals || '',
                            fears: item.fears || '',
                            secrets: item.secrets || '',
                            speech_style: item.speech_style || '',
                            relationship_to_protagonist: item.relationship_to_protagonist || '',
                            extra_information: item.extra_information || '',
                            ...(item.voice ? { voice: item.voice } : {}),
                            image_url: item.image_url || null,
                            expressions: item.expressions || {}
                          }).select().single()
                          if (nc) created.push(nc)
                        }
                        if (created.length > 0) {
                          update((b) => ({ ...b, characters: [...b.characters, ...created] }), 'story')
                          notify(`${created.length} personagem(ns) importado(s) com sucesso!`)
                        }
                      } catch (err) {
                        notify(friendlyError(err, 'Erro ao importar JSON.'), 'error')
                      }
                    }
                    i.click()
                  }}
                  title="Importar elenco completo ou personagem de outra história via JSON"
                >
                  <Upload size={14} /> Importar Elenco (JSON)
                </button>
                {characters.length > 0 && (
                  <button
                    className="soft-button"
                    onClick={() => {
                      const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(characters, null, 2))
                      const el = document.createElement('a')
                      el.setAttribute('href', dataStr)
                      el.setAttribute('download', `elenco_${storyTitle ? storyTitle.replace(/\s+/g, '_').toLowerCase() : 'historia'}.json`)
                      document.body.appendChild(el)
                      el.click()
                      el.remove()
                      notify(`Elenco (${characters.length} personagens) exportado com sucesso!`)
                    }}
                    title="Exportar todos os personagens para usar em qualquer aventura"
                  >
                    <Download size={14} /> Exportar Elenco ({characters.length})
                  </button>
                )}
              </div>
            </div>
          )}</>}

        {step === 4 && <>
          <div className="section-intro"><span className="section-number">05</span><div><h2>Crie seu protagonista</h2><p>Este é o personagem que você controla.</p></div></div>
          {renderAiAssist(4, 'Protagonista')}
          <div className="form-card protagonist-card"><div className="control-badge"><UserRound /> VOCÊ CONTROLA ESTE PERSONAGEM</div>
            <div className="protagonist-grid">
              <div>
                <ImageUpload url={player.image_url} placeholder="Seu protagonista" onFile={uploadPlayer} />
                <button
                  type="button"
                  className="outline-button light"
                  style={{ marginTop: '8px', width: '100%', fontSize: '11px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
                  disabled={sdLoading}
                  onClick={async () => {
                    const defaultPrompt = `${player.name || 'protagonist'}, ${player.appearance || 'portrait, anime style, highly detailed'}`
                    const promptText = window.prompt('Prompt para gerar imagem do seu protagonista no Stable Diffusion:', defaultPrompt)
                    if (!promptText || !promptText.trim()) return
                    setSdLoading(true)
                    notify('Gerando imagem do protagonista no Stable Diffusion...', 'ok')
                    try {
                      const b64 = await generateTxt2Img({ prompt: promptText.trim() })
                      setPlayer({ image_url: b64 })
                      notify('Retrato do protagonista gerado com sucesso!', 'ok')
                    } catch (err: any) {
                      notify(friendlyError(err, 'Erro ao gerar imagem no Stable Diffusion.'), 'error')
                    } finally {
                      setSdLoading(false)
                    }
                  }}
                >
                  <Sparkles size={13} className={sdLoading ? 'pulse' : ''} />
                  <span>{sdLoading ? 'Gerando...' : 'Gerar com Stable Diffusion'}</span>
                </button>
              </div>
              <div className="form-stack"><Field label="Nome" placeholder="Como seu protagonista se chama?" value={player.name} onChange={(v) => setPlayer({ name: v })} /><Field label="Apelido" placeholder="Como é chamado?" value={player.nickname} onChange={(v) => setPlayer({ nickname: v })} />
                <div className="two-col"><Field label="Idade" placeholder="Ex.: 24" value={player.age} onChange={(v) => setPlayer({ age: v })} /><Field label="Objetivo" placeholder="O que busca?" value={player.goals} onChange={(v) => setPlayer({ goals: v })} /></div></div></div>
            <Field label="Aparência" placeholder="Como você é fisicamente?" multiline rows={3} value={player.appearance} onChange={(v) => setPlayer({ appearance: v })} />
            <Field label="Personalidade" placeholder="Descreva quem você é neste mundo..." multiline rows={3} value={player.personality} onChange={(v) => setPlayer({ personality: v })} />
            <Field label="Passado" placeholder="De onde você veio?" multiline rows={3} value={player.history} onChange={(v) => setPlayer({ history: v })} />
            <Field label="Estilo de fala" placeholder="Gírias, tom, tiques" multiline rows={2} value={player.speech_style || ''} onChange={(v) => setPlayer({ speech_style: v })} />
            <Field label="Medos" placeholder="Do que você tem medo?" multiline rows={2} value={player.fears} onChange={(v) => setPlayer({ fears: v })} />
            <Field label="Segredos" placeholder="O narrador sabe, mas não revela sem motivo." multiline rows={2} value={player.secrets || ''} onChange={(v) => setPlayer({ secrets: v })} />
            <Field label="Gosta de" placeholder="Do que você gosta?" multiline rows={2} value={player.likes || ''} onChange={(v) => setPlayer({ likes: v })} />
            <Field label="Não gosta de" placeholder="Do que você não gosta?" multiline rows={2} value={player.dislikes || ''} onChange={(v) => setPlayer({ dislikes: v })} />
            <Field label="Se irrita ao máximo com" placeholder="O que te tira do sério?" multiline rows={2} value={player.irritates || ''} onChange={(v) => setPlayer({ irritates: v })} />
            <Field label="Se magoa com" placeholder="O que te machuca?" multiline rows={2} value={player.hurts || ''} onChange={(v) => setPlayer({ hurts: v })} />
            <Field label="Informações extras" placeholder="Mais alguma coisa sobre você?" multiline rows={2} value={player.extra_information} onChange={(v) => setPlayer({ extra_information: v })} />

            {/* Studio de Poses e Expressões do Protagonista */}
            <div style={{ margin: '16px 0', padding: '16px', background: 'rgba(255,255,255,0.03)', borderRadius: '10px', border: '1px solid rgba(255,255,255,0.1)' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
                <div>
                  <h4 style={{ margin: 0, fontSize: '14px', display: 'flex', alignItems: 'center', gap: '6px', color: '#e5b869' }}>
                    <Sparkles size={16} /> Suas Poses e Fotos para Situações da Campanha
                  </h4>
                  <p style={{ margin: '4px 0 0 0', fontSize: '11px', color: '#aaa', lineHeight: 1.4 }}>
                    Gere fotos suas para diferentes situações da história (casual, íntima, sensual, +18) com o Stable Diffusion ou envie fotos suas.
                  </p>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(130px, 1fr))', gap: '12px' }}>
                {CHARACTER_POSES.map((pose) => {
                  const img = player.expressions?.[pose.key] || (pose.key === 'neutral' ? player.image_url : null)
                  const isGenerating = sdLoading && generatingPoseKey === `player:${pose.key}`
                  return (
                    <div
                      key={pose.key}
                      style={{
                        background: 'rgba(0,0,0,0.3)',
                        border: img ? '1px solid rgba(229, 184, 105, 0.4)' : '1px solid rgba(255,255,255,0.08)',
                        borderRadius: '8px',
                        padding: '10px',
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        gap: '6px',
                        textAlign: 'center',
                      }}
                    >
                      <div
                        style={{
                          width: '90px',
                          height: '90px',
                          borderRadius: '6px',
                          overflow: 'hidden',
                          background: '#151515',
                          position: 'relative',
                          border: '1px solid rgba(255,255,255,0.12)',
                        }}
                      >
                        {img ? (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img src={img} alt={pose.label} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                        ) : (
                          <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', color: '#666', fontSize: '10px' }}>
                            <UserRound size={22} style={{ opacity: 0.35, marginBottom: '4px' }} />
                            <span>Sem foto</span>
                          </div>
                        )}
                      </div>
                      <div style={{ fontSize: '11px', fontWeight: 'bold', color: '#eee', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '100%' }}>
                        {pose.label}
                      </div>
                      <div style={{ fontSize: '9px', color: '#888', height: '24px', overflow: 'hidden', lineHeight: 1.2 }}>
                        {pose.desc}
                      </div>
                      <div style={{ display: 'flex', gap: '4px', width: '100%', marginTop: '4px' }}>
                        <button
                          type="button"
                          className="outline-button light"
                          style={{ flex: 1, padding: '4px 6px', fontSize: '10px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '4px' }}
                          disabled={sdLoading}
                          title={`Gerar pose "${pose.label}" no Stable Diffusion`}
                          onClick={() => generatePlayerExprSd(pose.key, pose.label, pose.promptSuffix)}
                        >
                          <Sparkles size={11} className={isGenerating ? 'pulse' : ''} />
                          <span>{isGenerating ? 'Gerando...' : 'Gerar'}</span>
                        </button>
                        <label
                          className="outline-button light"
                          style={{ cursor: 'pointer', padding: '4px 8px', fontSize: '10px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                          title="Upload de foto para esta pose"
                        >
                          <Upload size={11} />
                          <input
                            type="file"
                            accept="image/*"
                            style={{ display: 'none' }}
                            onChange={async (e) => {
                              const file = e.target.files?.[0]
                              e.target.value = ''
                              if (file) await uploadPlayerExpr(pose.key, file)
                            }}
                          />
                        </label>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          </div></>}

        {step === 5 && <>
          <div className="section-intro"><span className="section-number">06</span><div><h2>Tudo pronto?</h2><p>Revise sua criação antes de abrir o primeiro capítulo.</p></div></div>
          <div className="review-grid">
            <div className="review-card"><span>HISTÓRIA</span><h3>{storyTitle}</h3><p>{story.description || 'Adicione uma descrição para apresentar sua história.'}</p><button onClick={() => goStep(0)}>Editar <ChevronRight /></button></div>
            <div className="review-card"><span>MUNDO</span><h3>{world.world_name || 'Seu mundo'}</h3><p>{world.description || 'O cenário ainda está esperando para ser descoberto.'}</p><button onClick={() => goStep(1)}>Editar <ChevronRight /></button></div>
            <div className="review-card"><span>CENÁRIO</span><h3>{startScenario?.name || 'Cenário inicial'}</h3><p>{startScenario?.image_url ? 'Imagem carregada.' : 'Sem imagem — o palco usará um fundo neutro.'}</p><button onClick={() => goStep(1)}>Editar <ChevronRight /></button></div>
            <div className="review-card"><span>MESTRE</span><h3>{master.narrative_style || 'Narrador padrão'}</h3><p>{master.master_prompt ? master.master_prompt.slice(0, 120) : 'Sem instruções personalizadas.'}</p><button onClick={() => goStep(2)}>Editar <ChevronRight /></button></div>
            <div className="review-card"><span>ELENCO</span><h3>{characters.length ? `${characters.length} personagem${characters.length > 1 ? 's' : ''}` : 'Nenhum personagem'}</h3><p>{characters.map((c) => c.name).filter(Boolean).join(', ') || 'Você pode criar quantos quiser.'}</p><button onClick={() => goStep(3)}>Editar <ChevronRight /></button></div>
            <div className="review-card"><span>PROTAGONISTA</span><h3>{player.name || 'Seu protagonista'}</h3><p>O personagem que você controla.</p><button onClick={() => goStep(4)}>Editar <ChevronRight /></button></div>
          </div>
          {missing.length > 0 && <div className="rule-note review-missing"><Sparkles /><div><strong>Falta pouco</strong>{missing.map((m) => <p key={m}>{m}</p>)}</div></div>}
          <div className="ready-card">
            <Sparkles />
            <div>
              <span className="eyebrow">PRÓXIMO CAPÍTULO</span>
              <h3>Seu mundo está pronto para ser jogado ou compartilhado.</h3>
              <p>Você pode iniciar a história agora ou exportar esta campanha completa em JSON para enviar a um amigo.</p>
            </div>
            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
              <button
                type="button"
                className="outline-button light"
                onClick={async () => {
                  try {
                    notify('Exportando campanha completa...')
                    await svc.exportFullCampaign(storyId)
                    notify('Campanha baixada com sucesso!')
                  } catch(e: any) {
                    notify(String(e), 'error')
                  }
                }}
                title="Exportar arquivo JSON para seu amigo carregar e jogar do zero"
              >
                <Download size={16} /> Exportar Campanha Completa (JSON)
              </button>
              <button className="primary-button" disabled={!canStart} onClick={start}>
                <Play /> {story.status === 'playing' ? 'Continuar história' : 'Iniciar história'}
              </button>
            </div>
          </div></>}

        <div className="editor-footer"><button className="ghost-button" disabled={step === 0} onClick={() => goStep(Math.max(0, step - 1))}><ArrowLeft /> Anterior</button>{step < 5 && <button className="primary-button" onClick={() => goStep(Math.min(5, step + 1))}>Próxima etapa <ArrowRight /></button>}</div>
      </div><aside className="editor-aside"><div className="aside-card"><span className="eyebrow">SUA CRIAÇÃO</span><div className="aside-title"><div className="tiny-mark">A</div><div><strong>{storyTitle}</strong><span>Rascunho</span></div></div><div className="aside-progress"><div><span>Progresso</span><strong>{progress}%</strong></div><div className="progress-track"><i style={{ width: `${progress}%` }} /></div></div><div className="aside-list">{steps.map((item, index) => <button key={item.label} onClick={() => goStep(index)} className={index === step ? 'active' : ''}><span>{index < step ? <Check /> : item.number}</span>{item.label}<ChevronRight /></button>)}</div></div><div className="aside-tip"><Sparkles /><div><strong>Construa sem limites</strong><p>Não existe uma forma certa de contar uma história. Comece onde sua imaginação levar.</p></div></div></aside></div>

      {canonModalOpen && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.85)',
            zIndex: 9999,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '20px',
            backdropFilter: 'blur(4px)',
          }}
          onClick={() => setCanonModalOpen(false)}
        >
          <div
            style={{
              background: '#18181b',
              border: '1px solid rgba(229, 184, 105, 0.4)',
              borderRadius: '12px',
              maxWidth: '850px',
              width: '100%',
              maxHeight: '90vh',
              overflow: 'hidden',
              display: 'flex',
              flexDirection: 'column',
              boxShadow: '0 20px 40px rgba(0,0,0,0.8)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ padding: '16px 20px', borderBottom: '1px solid rgba(255,255,255,0.1)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '18px', color: '#e5b869', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Sparkles size={18} /> Catálogo de Personagens Canônicas (+18 / NSFW)
                </h3>
                <p style={{ margin: '4px 0 0 0', fontSize: '12px', color: '#aaa' }}>
                  Personalidades 100% autênticas com fetiches e ecchi condizentes, prontas para gerar poses no Stable Diffusion.
                </p>
              </div>
              <button
                type="button"
                className="ghost-button"
                onClick={() => setCanonModalOpen(false)}
                style={{ padding: '4px 8px' }}
              >
                <X size={18} />
              </button>
            </div>

            {/* Filtro por Obra */}
            <div style={{ padding: '10px 20px', borderBottom: '1px solid rgba(255,255,255,0.06)', display: 'flex', gap: '8px', overflowX: 'auto', background: 'rgba(0,0,0,0.2)' }}>
              {['Todas', ...Array.from(new Set(CANON_PRESETS.map((p) => p.work)))].map((work) => (
                <button
                  key={work}
                  type="button"
                  className={canonWorkFilter === work ? 'primary-button' : 'outline-button light'}
                  style={{ fontSize: '11px', padding: '4px 10px', whiteSpace: 'nowrap', borderRadius: '16px' }}
                  onClick={() => setCanonWorkFilter(work)}
                >
                  {work}
                </button>
              ))}
            </div>

            {/* Lista de personagens */}
            <div style={{ padding: '16px 20px', overflowY: 'auto', flex: 1, display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: '12px' }}>
              {CANON_PRESETS.filter((p) => canonWorkFilter === 'Todas' || p.work === canonWorkFilter).map((preset) => (
                <div
                  key={preset.name}
                  style={{
                    background: 'rgba(255,255,255,0.03)',
                    border: '1px solid rgba(255,255,255,0.1)',
                    borderRadius: '8px',
                    padding: '12px',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    gap: '8px',
                    transition: 'all 0.2s',
                  }}
                >
                  <div>
                    <div style={{ fontSize: '13px', fontWeight: 'bold', color: '#fff' }}>{preset.name}</div>
                    <div style={{ fontSize: '10px', color: '#e5b869', marginBottom: '6px' }}>{preset.work}</div>
                    <div style={{ fontSize: '11px', color: '#bbb', lineHeight: 1.3, marginBottom: '6px', maxHeight: '48px', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {preset.personality}
                    </div>
                    <div style={{ fontSize: '10px', color: '#ff8a8a', fontStyle: 'italic', background: 'rgba(255,100,100,0.08)', padding: '4px 6px', borderRadius: '4px' }}>
                      🔞 {preset.secrets.slice(0, 90)}...
                    </div>
                  </div>
                  <button
                    type="button"
                    className="primary-button"
                    style={{ fontSize: '11px', padding: '6px 12px', width: '100%', marginTop: '6px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
                    onClick={() => addCanonCharacter(preset)}
                  >
                    <Plus size={13} /> Adicionar ao Elenco
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
