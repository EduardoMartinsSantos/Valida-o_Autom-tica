import { useEffect, useRef, useState } from 'react'
import { api, apiBlob, useCarregar } from '../api.js'
import { useJornadas } from '../jornadas.js'
import { comprimirImagem, gerarPdfValidacao } from '../pdf.js'
import RichTextEditor from '../components/RichTextEditor.jsx'

const MAX_PRINT_BYTES = 10 * 1024 * 1024
// Limite do servidor (server/baterias.js).
const MAX_PDF_BYTES = 3 * 1024 * 1024

function blobParaBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1])
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

function imageFrom(dataTransfer) {
  return [...(dataTransfer?.files ?? [])].find((f) => f.type.startsWith('image/')) ?? null
}

function LampadaIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 18h6M10 22h4" />
      <path d="M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.3 1 2.1V17h6v-.2c0-.8.4-1.6 1-2.1A7 7 0 0 0 12 2z" />
    </svg>
  )
}

function PrintField({ numero, print, enviando, onFile, onRemove }) {
  const inputRef = useRef(null)
  const [dragging, setDragging] = useState(false)

  function handlePaste(e) {
    if (enviando) return
    const file = imageFrom(e.clipboardData)
    if (!file) return
    e.preventDefault()
    onFile(file)
  }

  function handleDrop(e) {
    e.preventDefault()
    setDragging(false)
    if (enviando) return
    const file = imageFrom(e.dataTransfer)
    if (file) onFile(file)
  }

  if (enviando) return <p className="print-enviando" role="status">Salvando print...</p>

  if (print) {
    return (
      <div className="print-preview">
        <img src={print.url} alt={`Print do passo ${numero}`} />
        <button type="button" className="btn-danger" onClick={onRemove}>Remover print</button>
      </div>
    )
  }

  return (
    <div
      className={`print-dropzone${dragging ? ' dragging' : ''}`}
      tabIndex={0}
      role="group"
      aria-label={`Print do passo ${numero}: clique aqui e cole com Ctrl+V`}
      onPaste={handlePaste}
      onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
    >
      <span>Clique aqui e cole o print (<kbd>Ctrl</kbd>+<kbd>V</kbd>) ou arraste a imagem.</span>
      <button type="button" className="btn-limpar" onClick={() => inputRef.current.click()}>
        Selecionar arquivo
      </button>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          if (e.target.files[0]) onFile(e.target.files[0])
          e.target.value = ''
        }}
      />
    </div>
  )
}

export default function Validacao({ bateriaId, jornadaId, execucaoId, user, workspace, onNavigate }) {
  const { jornadas, loading, error } = useJornadas(workspace)
  const { data: bateria, loading: carregandoBateria } = useCarregar(
    () => api(`baterias/${bateriaId}`).then((d) => d.bateria),
    [bateriaId],
  )
  const jornada = jornadas.find((j) => j.id === jornadaId)
  // passoId -> { blob, url }
  const [prints, setPrints] = useState({})
  const [status, setStatus] = useState('')
  const [saving, setSaving] = useState(false)
  const [hintsAbertos, setHintsAbertos] = useState({})
  const [carregandoPrints, setCarregandoPrints] = useState(true)
  const [enviando, setEnviando] = useState({}) // passoId -> true enquanto salva/remove
  // Jornada extraordinária: blocos de texto e print, na ordem do documento.
  const [blocos, setBlocos] = useState([])
  const blocosRef = useRef(blocos)
  const timerBlocosRef = useRef(null)
  const filaBlocosRef = useRef(Promise.resolve())
  const blocoNovoRef = useRef(null)

  const printsRef = useRef(prints)
  printsRef.current = prints
  useEffect(() => () => Object.values(printsRef.current).forEach((p) => URL.revokeObjectURL(p.url)), [])

  // Salva o rascunho dos blocos. Os envios vão em fila para chegarem na ordem certa.
  function salvarBlocosAgora() {
    clearTimeout(timerBlocosRef.current)
    timerBlocosRef.current = null
    const lista = blocosRef.current
    filaBlocosRef.current = filaBlocosRef.current
      .catch(() => {})
      .then(() => api('blocos', { method: 'PUT', body: { execucaoId, blocos: lista } }))
    filaBlocosRef.current.catch((err) => setStatus(`Registros não salvos: ${err.message}`))
    return filaBlocosRef.current
  }

  // Espera o rascunho estar salvo (envia já o que estiver aguardando a digitação).
  function esperarBlocos() {
    if (timerBlocosRef.current) salvarBlocosAgora()
    return filaBlocosRef.current
  }

  // Ao sair da tela, não perde o texto que ainda aguardava para ser salvo.
  useEffect(() => () => { if (timerBlocosRef.current) salvarBlocosAgora() }, [])

  // Recupera os prints já salvos desta validação (rascunho no servidor).
  useEffect(() => {
    let ativo = true
    const base = `prints?execucaoId=${encodeURIComponent(execucaoId)}`
    Promise.all([
      api(base).then(({ passos }) => Promise.all(passos.map(async (passoId) => {
        const blob = await apiBlob(`${base}&passoId=${encodeURIComponent(passoId)}`)
        return [passoId, { blob, url: URL.createObjectURL(blob) }]
      }))),
      api(`blocos?execucaoId=${encodeURIComponent(execucaoId)}`).then((d) => d.blocos),
    ])
      .then(([lista, salvos]) => {
        if (!ativo) return lista.forEach(([, p]) => URL.revokeObjectURL(p.url))
        setPrints(Object.fromEntries(lista))
        blocosRef.current = salvos
        setBlocos(salvos)
      })
      .catch((err) => ativo && setStatus(`Não foi possível carregar os prints salvos: ${err.message}`))
      .finally(() => ativo && setCarregandoPrints(false))
    return () => { ativo = false }
  }, [execucaoId])

  if (loading || carregandoBateria || carregandoPrints) return <p className="muted">Carregando validação...</p>

  const voltar = () => onNavigate('bateria', { bateriaId })

  if (!jornada || !bateria) {
    return (
      <section className="card">
        <p className="muted list-empty">{error || 'Jornada ou bateria não encontrada.'}</p>
        <div className="form-actions">
          <button type="button" className="btn-limpar" onClick={voltar}>Voltar</button>
        </div>
      </section>
    )
  }

  const extraordinaria = jornada.extraordinaria
  // Itens a cumprir: os passos da jornada ou, na extraordinária, os blocos montados por quem valida.
  const itens = extraordinaria
    ? blocos.map((b) => (b.tipo === 'texto'
      ? { id: b.id, titulo: b.titulo?.trim() || 'Texto', feito: Boolean(b.titulo?.trim()) }
      : { id: b.id, titulo: 'Print', feito: Boolean(prints[b.id]) }))
    : jornada.passos.map((p) => ({ id: p.id, titulo: p.titulo, feito: Boolean(prints[p.id]) }))
  const total = itens.length
  const concluidos = itens.filter((item) => item.feito).length
  const percentual = total ? Math.round((concluidos / total) * 100) : 0
  const completo = total > 0 && concluidos === total

  const marcarEnvio = (passoId, ativo) => setEnviando((atual) => ({ ...atual, [passoId]: ativo }))

  // Comprime, salva no servidor e só então mostra: o print sobrevive a sair e voltar.
  async function setPrint(passoId, file) {
    if (!file.type.startsWith('image/')) {
      setStatus('O arquivo precisa ser uma imagem.')
      return
    }
    if (file.size > MAX_PRINT_BYTES) {
      setStatus('A imagem passa de 10 MB.')
      return
    }
    setStatus('')
    marcarEnvio(passoId, true)
    try {
      // O servidor só aceita print de bloco que já está no rascunho salvo.
      if (extraordinaria) await esperarBlocos()
      const blob = await comprimirImagem(file)
      await api('prints', {
        method: 'PUT',
        body: { execucaoId, passoId, tipo: blob.type, imagemBase64: await blobParaBase64(blob) },
      })
      setPrints((current) => {
        if (current[passoId]) URL.revokeObjectURL(current[passoId].url)
        return { ...current, [passoId]: { blob, url: URL.createObjectURL(blob) } }
      })
    } catch (err) {
      setStatus(`Print não salvo: ${err.message}`)
    } finally {
      marcarEnvio(passoId, false)
    }
  }

  function toggleHint(passoId) {
    setHintsAbertos((current) => ({ ...current, [passoId]: !current[passoId] }))
  }

  async function removePrint(passoId) {
    setStatus('')
    marcarEnvio(passoId, true)
    try {
      await api(`prints?execucaoId=${encodeURIComponent(execucaoId)}&passoId=${encodeURIComponent(passoId)}`, {
        method: 'DELETE',
      })
      setPrints((current) => {
        const { [passoId]: removed, ...rest } = current
        if (removed) URL.revokeObjectURL(removed.url)
        return rest
      })
    } catch (err) {
      setStatus(`Não foi possível remover o print: ${err.message}`)
    } finally {
      marcarEnvio(passoId, false)
    }
  }

  function mudarBlocos(mudar, { atraso = 0 } = {}) {
    blocosRef.current = mudar(blocosRef.current)
    setBlocos(blocosRef.current)
    if (!atraso) return salvarBlocosAgora()
    clearTimeout(timerBlocosRef.current)
    timerBlocosRef.current = setTimeout(salvarBlocosAgora, atraso)
  }

  // Digitação: salva o rascunho só depois de uma pausa.
  function mudarTexto(id, campo, valor) {
    mudarBlocos((lista) => lista.map((x) => (x.id === id ? { ...x, [campo]: valor } : x)), { atraso: 800 })
  }

  function addBloco(tipo) {
    const bloco = tipo === 'texto'
      ? { id: crypto.randomUUID(), tipo, titulo: '', texto: '' }
      : { id: crypto.randomUUID(), tipo }
    blocoNovoRef.current = bloco.id
    mudarBlocos((lista) => [...lista, bloco])
  }

  function moveBloco(index, delta) {
    mudarBlocos((lista) => {
      const next = [...lista]
      const [item] = next.splice(index, 1)
      next.splice(index + delta, 0, item)
      return next
    })
  }

  // O servidor apaga o print do bloco removido ao salvar o rascunho.
  function removeBloco(bloco, numero) {
    const temConteudo = bloco.tipo === 'texto' ? bloco.titulo?.trim() || bloco.texto.trim() : prints[bloco.id]
    if (temConteudo && !window.confirm(`Remover o registro ${numero}?`)) return
    mudarBlocos((lista) => lista.filter((b) => b.id !== bloco.id))
    setPrints((current) => {
      const { [bloco.id]: removed, ...rest } = current
      if (removed) URL.revokeObjectURL(removed.url)
      return rest
    })
  }

  // Conteúdo do PDF na ordem da tela; itens sem conteúdo ficam de fora (ex.: na visualização parcial).
  function itensDoPdf() {
    if (extraordinaria) {
      return blocos.flatMap((b) => {
        if (b.tipo === 'texto') {
          return b.titulo?.trim() ? [{ tipo: 'texto', titulo: b.titulo.trim(), texto: b.texto.trim() }] : []
        }
        return prints[b.id] ? [{ tipo: 'print', blob: prints[b.id].blob }] : []
      })
    }
    return jornada.passos.flatMap((p, i) =>
      prints[p.id] ? [{ tipo: 'print', titulo: `${i + 1}. ${p.titulo}`, blob: prints[p.id].blob }] : [])
  }

  // Abre o documento como ficará, sem concluir a validação.
  async function handleVisualizar() {
    // A aba abre já no clique; senão o navegador bloqueia como pop-up.
    const aba = window.open('', '_blank')
    setStatus('')
    try {
      const pdf = await gerarPdfValidacao({ jornada, itens: itensDoPdf(), usuario: user, data: new Date(), gml: bateria.gml })
      const url = URL.createObjectURL(pdf)
      if (aba) aba.location.href = url
      else window.open(url, '_blank')
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
    } catch (err) {
      aba?.close()
      console.error(err)
      setStatus('Não foi possível gerar a visualização do documento.')
    }
  }

  async function handleSave() {
    const data = new Date()
    setStatus('')
    setSaving(true)
    try {
      if (extraordinaria) await esperarBlocos()
      const pdf = await gerarPdfValidacao({ jornada, itens: itensDoPdf(), usuario: user, data, gml: bateria.gml })
      if (pdf.size > MAX_PDF_BYTES) {
        setStatus('O PDF passou de 3 MB. Use prints menores ou recortados.')
        return
      }
      await api(`execucoes/${execucaoId}`, {
        method: 'PUT',
        body: {
          pdfBase64: await blobParaBase64(pdf),
          progresso: {
            passos: itens.map((item) => ({ id: item.id, titulo: item.titulo, concluido: item.feito })),
          },
        },
      })
      voltar()
    } catch (err) {
      console.error(err)
      setStatus(err.message || 'Não foi possível gerar ou salvar o PDF.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <header className="hero">
        <button type="button" className="btn-limpar" onClick={voltar}>← Voltar</button>
        <h1>{jornada.nome}</h1>
        <p>{bateria.gml} · em validação por você</p>
      </header>

      <div className="validacao-layout">
        <div className="validacao-main">
          <section className="card">
            <h2>Descrição</h2>
            {jornada.descricao ? (
              <RichTextEditor value={jornada.descricao} readOnly />
            ) : (
              <p className="muted">
                Sem descrição cadastrada.{' '}
                {user.admin && (
                  <button type="button" className="link-btn" onClick={() => onNavigate('configuracoes')}>
                    Cadastrar em Configurações
                  </button>
                )}
              </p>
            )}
          </section>

          <section className="card">
            <h2>{extraordinaria ? 'Registros da validação' : 'Passos de validação'}</h2>
            {extraordinaria ? (
              <>
                <p className="muted">
                  Adicione textos e prints conforme precisar, na ordem em que devem sair no documento.
                </p>
                {blocos.length > 0 && (
                  <ol className="validacao-passos">
                    {blocos.map((b, i) => (
                      <li key={b.id} id={`passo-${b.id}`} className={itens[i].feito ? 'done' : ''}>
                        <div className="validacao-passo-header">
                          <span className="passo-num">{i + 1}</span>
                          {b.tipo === 'texto' ? (
                            <input
                              className="passo-titulo bloco-titulo"
                              value={b.titulo ?? ''}
                              maxLength={300}
                              onChange={(e) => mudarTexto(b.id, 'titulo', e.target.value)}
                              placeholder="Título"
                              aria-label={`Título do registro ${i + 1}`}
                              autoFocus={blocoNovoRef.current === b.id}
                            />
                          ) : (
                            <h3>Print</h3>
                          )}
                          <div className="passo-actions bloco-actions">
                            <button type="button" className="icon-btn" onClick={() => moveBloco(i, -1)}
                              disabled={i === 0} aria-label={`Mover registro ${i + 1} para cima`}>↑</button>
                            <button type="button" className="icon-btn" onClick={() => moveBloco(i, 1)}
                              disabled={i === blocos.length - 1} aria-label={`Mover registro ${i + 1} para baixo`}>↓</button>
                            <button type="button" className="icon-btn" onClick={() => removeBloco(b, i + 1)}
                              disabled={Boolean(enviando[b.id])} aria-label={`Remover registro ${i + 1}`}>×</button>
                          </div>
                        </div>
                        {b.tipo === 'texto' ? (
                          <textarea
                            className="bloco-texto"
                            rows={4}
                            value={b.texto}
                            maxLength={20000}
                            onChange={(e) => mudarTexto(b.id, 'texto', e.target.value)}
                            placeholder="Descrição"
                            aria-label={`Descrição do registro ${i + 1}`}
                          />
                        ) : (
                          <PrintField
                            numero={i + 1}
                            print={prints[b.id]}
                            enviando={Boolean(enviando[b.id])}
                            onFile={(file) => setPrint(b.id, file)}
                            onRemove={() => removePrint(b.id)}
                          />
                        )}
                      </li>
                    ))}
                  </ol>
                )}
                <div className="form-actions">
                  <button type="button" className="btn-limpar" onClick={() => addBloco('texto')}
                    disabled={blocos.length >= 100}>+ Texto</button>
                  <button type="button" className="btn-limpar" onClick={() => addBloco('print')}
                    disabled={blocos.length >= 100}>+ Print</button>
                </div>
              </>
            ) : (
              <ol className="validacao-passos">
                {jornada.passos.map((p, i) => (
                  <li key={p.id} id={`passo-${p.id}`} className={prints[p.id] ? 'done' : ''}>
                    <div className="validacao-passo-header">
                      <span className="passo-num">{i + 1}</span>
                      <h3>{p.titulo}</h3>
                      {p.hint && (
                        <button type="button" className={`hint-btn${hintsAbertos[p.id] ? ' active' : ''}`}
                          onClick={() => toggleHint(p.id)} title="Ver dica"
                          aria-label={`Dica do passo ${i + 1}`} aria-expanded={Boolean(hintsAbertos[p.id])}
                          aria-controls={`hint-${p.id}`}>
                          <LampadaIcon />
                        </button>
                    )}
                  </div>
                  {p.hint && hintsAbertos[p.id] && (
                    <p id={`hint-${p.id}`} className="validacao-hint">{p.hint}</p>
                  )}
                  <PrintField
                    numero={i + 1}
                    print={prints[p.id]}
                    enviando={Boolean(enviando[p.id])}
                    onFile={(file) => setPrint(p.id, file)}
                    onRemove={() => removePrint(p.id)}
                  />
                </li>
              ))}
            </ol>
            )}

            <div className="form-actions">
              <button type="button" className="btn-limpar" onClick={handleVisualizar} disabled={concluidos === 0}>
                Visualizar documento
              </button>
              <button type="button" className="primary-btn" onClick={handleSave}
                disabled={!completo || saving || Object.values(enviando).some(Boolean)}>
                {saving ? 'Salvando...' : 'Finalizar validação'}
              </button>
            </div>
            <p className="muted">
              Os prints ficam salvos: você pode sair e continuar depois.
              {!completo && (extraordinaria
                ? ' Adicione pelo menos um registro e preencha todos (texto precisa de título) para finalizar.'
                : ' Anexe o print de todos os passos para finalizar.')}
            </p>
            {status && <p className="status" role="status">{status}</p>}
          </section>
        </div>

        <aside className="validacao-aside">
          <section className="card">
            <div className="form-header-row">
              <h2>Progresso</h2>
              <strong>{concluidos} de {total} ({percentual}%)</strong>
            </div>
            <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={total}
              aria-valuenow={concluidos} aria-label="Progresso da validação">
              <div className="progress-bar" style={{ width: `${percentual}%` }} />
            </div>
            <ul className="checklist">
              {itens.map((item, i) => (
                <li key={item.id} className={item.feito ? 'done' : ''}>
                  <a href={`#passo-${item.id}`}>
                    <span className="check" aria-hidden="true">{item.feito ? '✓' : i + 1}</span>
                    <span>{item.titulo}</span>
                    <span className="check-status">{item.feito ? 'Concluído' : 'Pendente'}</span>
                  </a>
                </li>
              ))}
            </ul>
          </section>
        </aside>
      </div>
    </>
  )
}
