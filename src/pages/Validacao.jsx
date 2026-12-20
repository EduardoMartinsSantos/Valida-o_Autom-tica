import { useEffect, useRef, useState } from 'react'
import { api, apiBlob, useCarregar } from '../api.js'
import { useJornadas } from '../jornadas.js'
import { comprimirImagem, gerarPdfValidacao } from '../pdf.js'
import RichTextEditor from '../components/RichTextEditor.jsx'

const MAX_PRINT_BYTES = 10 * 1024 * 1024
// Limite do servidor (server/baterias.js).
const MAX_PDF_BYTES = 3 * 1024 * 1024
// Limite do servidor (server/prints.js).
const MAX_PRINTS_POR_PASSO = 10

function blobParaBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1])
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

function imagesFrom(dataTransfer) {
  return [...(dataTransfer?.files ?? [])].filter((f) => f.type.startsWith('image/'))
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

// Área para colar, arrastar ou selecionar prints.
function PrintDropzone({ numero, onFiles, autoFocus, temPrints }) {
  const inputRef = useRef(null)
  const zonaRef = useRef(null)
  const [dragging, setDragging] = useState(false)
  // Aberta pelo "Adicionar print": já recebe o foco, pronta para o Ctrl+V.
  useEffect(() => { if (autoFocus) zonaRef.current.focus() }, [autoFocus])

  function handlePaste(e) {
    const files = imagesFrom(e.clipboardData)
    if (!files.length) return
    e.preventDefault()
    onFiles(files)
  }

  function handleDrop(e) {
    e.preventDefault()
    setDragging(false)
    const files = imagesFrom(e.dataTransfer)
    if (files.length) onFiles(files)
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
      ref={zonaRef}
    >
      <span>
        {temPrints ? 'Cole o próximo print' : 'Clique aqui e cole o print'}
        {' '}(<kbd>Ctrl</kbd>+<kbd>V</kbd>) ou arraste as imagens.
      </span>
      <button type="button" className="btn-limpar" onClick={() => inputRef.current.click()}>
        Selecionar arquivos
      </button>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files.length) onFiles([...e.target.files])
          e.target.value = ''
        }}
      />
    </div>
  )
}

// Prints de um passo, em ordem. Sem print, mostra a área de colar; com prints, "Adicionar print" ao lado
// de "Remover print" (do último) abre a área para o próximo.
function PrintField({ numero, prints, enviando, onFiles, onRemove, children }) {
  const [adicionando, setAdicionando] = useState(false)
  const cheio = prints.length >= MAX_PRINTS_POR_PASSO

  function enviar(files) {
    setAdicionando(false)
    onFiles(files)
  }

  return (
    <>
      {prints.length > 0 && (
        <ul className="print-lista">
          {prints.map((p, i) => (
            <li key={p.id} className="print-preview">
              <img src={p.url} alt={`Print ${i + 1} do passo ${numero}`} />
              <div className="print-acoes">
                <button type="button" className="btn-danger" onClick={() => onRemove(p.id)} disabled={enviando}>
                  Remover print
                </button>
                {i === prints.length - 1 && !cheio && !adicionando && (
                  <button type="button" className="btn-limpar" onClick={() => setAdicionando(true)} disabled={enviando}>
                    Adicionar print
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {enviando ? (
        <p className="print-enviando" role="status">Salvando print...</p>
      ) : prints.length === 0 ? (
        <>
          <PrintDropzone numero={numero} onFiles={enviar} />
          {children}
        </>
      ) : adicionando && (
        <>
          <PrintDropzone numero={numero} onFiles={enviar} autoFocus temPrints />
          <div className="form-actions">
            <button type="button" className="btn-limpar" onClick={() => setAdicionando(false)}>Cancelar</button>
          </div>
        </>
      )}
    </>
  )
}

// Rascunho guardado no servidor. Os envios vão em fila (chegam na ordem certa); a digitação
// só é enviada depois de uma pausa, e o que ainda estiver aguardando vai ao sair da tela.
function useRascunho(inicial, enviar, onErro) {
  const [valor, setValor] = useState(inicial)
  const valorRef = useRef(valor)
  const timerRef = useRef(null)
  const filaRef = useRef(Promise.resolve())

  function salvarAgora() {
    clearTimeout(timerRef.current)
    timerRef.current = null
    const atual = valorRef.current
    filaRef.current = filaRef.current.catch(() => {}).then(() => enviar(atual))
    filaRef.current.catch(onErro)
    return filaRef.current
  }

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (timerRef.current) salvarAgora() }, [])

  return {
    valor,
    // Valor vindo do servidor: só mostra, não reenvia.
    carregar(novo) {
      valorRef.current = novo
      setValor(novo)
    },
    mudar(mudanca, { atraso = 0 } = {}) {
      valorRef.current = mudanca(valorRef.current)
      setValor(valorRef.current)
      if (!atraso) return salvarAgora()
      clearTimeout(timerRef.current)
      timerRef.current = setTimeout(salvarAgora, atraso)
    },
    // Espera estar salvo (envia já o que aguardava a pausa da digitação).
    esperar() {
      if (timerRef.current) salvarAgora()
      return filaRef.current
    },
  }
}

export default function Validacao({ bateriaId, jornadaId, execucaoId, user, workspace, onNavigate }) {
  const { jornadas, loading, error } = useJornadas(workspace)
  const { data: bateria, loading: carregandoBateria } = useCarregar(
    () => api(`baterias/${bateriaId}`).then((d) => d.bateria),
    [bateriaId],
  )
  const jornada = jornadas.find((j) => j.id === jornadaId)
  // passoId -> [{ id, blob, url }], na ordem de envio
  const [prints, setPrints] = useState({})
  const [status, setStatus] = useState('')
  const [saving, setSaving] = useState(false)
  const [hintsAbertos, setHintsAbertos] = useState({})
  const [carregandoPrints, setCarregandoPrints] = useState(true)
  const [enviando, setEnviando] = useState({}) // passoId -> true enquanto salva/remove
  // Jornada extraordinária: blocos de texto e print, na ordem do documento.
  const rascunhoBlocos = useRascunho(
    [],
    (lista) => api('blocos', { method: 'PUT', body: { execucaoId, blocos: lista } }),
    (err) => setStatus(`Registros não salvos: ${err.message}`),
  )
  const blocos = rascunhoBlocos.valor
  const blocoNovoRef = useRef(null)
  // Passos não concluídos: { passoId: motivo }, no lugar do print.
  const rascunhoNaoConcluidos = useRascunho(
    {},
    (mapa) => api('nao-concluidos', { method: 'PUT', body: { execucaoId, naoConcluidos: mapa } }),
    (err) => setStatus(`Comentário não salvo: ${err.message}`),
  )
  const naoConcluidos = rascunhoNaoConcluidos.valor

  const printsRef = useRef(prints)
  printsRef.current = prints
  useEffect(() => () => Object.values(printsRef.current).flat().forEach((p) => URL.revokeObjectURL(p.url)), [])

  // Recupera os prints já salvos desta validação (rascunho no servidor).
  useEffect(() => {
    let ativo = true
    const base = `prints?execucaoId=${encodeURIComponent(execucaoId)}`
    Promise.all([
      api(base).then((d) => Promise.all(d.prints.map(async ({ id, passoId }) => {
        const blob = await apiBlob(`${base}&printId=${encodeURIComponent(id)}`)
        return { id, passoId, blob, url: URL.createObjectURL(blob) }
      }))),
      api(`blocos?execucaoId=${encodeURIComponent(execucaoId)}`).then((d) => d.blocos),
      api(`nao-concluidos?execucaoId=${encodeURIComponent(execucaoId)}`).then((d) => d.naoConcluidos),
    ])
      .then(([lista, salvos, marcados]) => {
        if (!ativo) return lista.forEach((p) => URL.revokeObjectURL(p.url))
        const porPasso = {}
        for (const { passoId, ...p } of lista) (porPasso[passoId] ??= []).push(p)
        setPrints(porPasso)
        rascunhoBlocos.carregar(salvos)
        rascunhoNaoConcluidos.carregar(marcados)
      })
      .catch((err) => ativo && setStatus(`Não foi possível carregar os prints salvos: ${err.message}`))
      .finally(() => ativo && setCarregandoPrints(false))
    return () => { ativo = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
  const printsDe = (passoId) => prints[passoId] ?? []
  const blocoFeito = (b) => (b.tipo === 'texto' ? Boolean(b.titulo?.trim()) : printsDe(b.id).length > 0)
  // Itens a cumprir: os passos da jornada ou, na extraordinária, os blocos montados por quem valida.
  // Nas demais jornadas, os blocos são registros adicionais opcionais, depois dos passos.
  const itens = extraordinaria
    ? blocos.map((b) => ({ id: b.id, titulo: b.tipo === 'texto' ? b.titulo?.trim() || 'Texto' : 'Print', feito: blocoFeito(b) }))
    : jornada.passos.map((p) => {
      // Marcado como não concluído: resolve o passo quando o motivo está preenchido.
      const naoConcluido = p.id in naoConcluidos
      const feito = naoConcluido ? Boolean(naoConcluidos[p.id].trim()) : printsDe(p.id).length > 0
      return { id: p.id, titulo: p.titulo, feito, naoConcluido }
    })
  const total = itens.length
  const concluidos = itens.filter((item) => item.feito).length
  const percentual = total ? Math.round((concluidos / total) * 100) : 0
  const completo = total > 0 && concluidos === total

  const marcarEnvio = (passoId, ativo) => setEnviando((atual) => ({ ...atual, [passoId]: ativo }))

  // Comprime, salva no servidor e só então mostra: o print sobrevive a sair e voltar.
  // Vários arquivos vão um de cada vez, na ordem em que foram escolhidos.
  async function addPrints(passoId, files) {
    const livres = MAX_PRINTS_POR_PASSO - printsDe(passoId).length
    if (files.length > livres) {
      setStatus(`Cada passo aceita até ${MAX_PRINTS_POR_PASSO} prints.`)
      return
    }
    if (files.some((f) => !f.type.startsWith('image/'))) {
      setStatus('Os arquivos precisam ser imagens.')
      return
    }
    if (files.some((f) => f.size > MAX_PRINT_BYTES)) {
      setStatus('Alguma imagem passa de 10 MB.')
      return
    }
    setStatus('')
    marcarEnvio(passoId, true)
    try {
      // O servidor só aceita print de bloco que já está no rascunho salvo.
      await rascunhoBlocos.esperar()
      for (const file of files) {
        const blob = await comprimirImagem(file)
        const { id } = await api('prints', {
          method: 'POST',
          body: { execucaoId, passoId, tipo: blob.type, imagemBase64: await blobParaBase64(blob) },
        })
        const novo = { id, blob, url: URL.createObjectURL(blob) }
        setPrints((current) => ({ ...current, [passoId]: [...(current[passoId] ?? []), novo] }))
      }
    } catch (err) {
      setStatus(`Print não salvo: ${err.message}`)
    } finally {
      marcarEnvio(passoId, false)
    }
  }

  function toggleHint(passoId) {
    setHintsAbertos((current) => ({ ...current, [passoId]: !current[passoId] }))
  }

  async function removePrint(passoId, printId) {
    setStatus('')
    marcarEnvio(passoId, true)
    try {
      await api(`prints?execucaoId=${encodeURIComponent(execucaoId)}&printId=${encodeURIComponent(printId)}`, {
        method: 'DELETE',
      })
      setPrints((current) => {
        const lista = current[passoId] ?? []
        lista.filter((p) => p.id === printId).forEach((p) => URL.revokeObjectURL(p.url))
        return { ...current, [passoId]: lista.filter((p) => p.id !== printId) }
      })
    } catch (err) {
      setStatus(`Não foi possível remover o print: ${err.message}`)
    } finally {
      marcarEnvio(passoId, false)
    }
  }

  const mudarBlocos = rascunhoBlocos.mudar

  function marcarNaoConcluido(passoId) {
    rascunhoNaoConcluidos.mudar((mapa) => ({ ...mapa, [passoId]: '' }))
  }

  function mudarMotivo(passoId, motivo) {
    rascunhoNaoConcluidos.mudar((mapa) => ({ ...mapa, [passoId]: motivo }), { atraso: 800 })
  }

  function desfazerNaoConcluido(passoId) {
    rascunhoNaoConcluidos.mudar(({ [passoId]: removido, ...resto }) => resto)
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
    const temConteudo = bloco.tipo === 'texto' ? bloco.titulo?.trim() || bloco.texto.trim() : printsDe(bloco.id).length
    if (temConteudo && !window.confirm(`Remover o registro ${numero}?`)) return
    mudarBlocos((lista) => lista.filter((b) => b.id !== bloco.id))
    setPrints((current) => {
      const { [bloco.id]: removidos = [], ...rest } = current
      removidos.forEach((p) => URL.revokeObjectURL(p.url))
      return rest
    })
  }

  // Conteúdo do PDF na ordem da tela; itens sem conteúdo ficam de fora (ex.: na visualização parcial).
  function itensDoPdf() {
    const dosBlocos = blocos.flatMap((b) => {
      if (b.tipo === 'texto') {
        return b.titulo?.trim() ? [{ tipo: 'texto', titulo: b.titulo.trim(), texto: b.texto.trim() }] : []
      }
      return printsDe(b.id).map((p) => ({ tipo: 'print', blob: p.blob }))
    })
    if (extraordinaria) return dosBlocos
    // O título do passo vai só acima do primeiro print dele; o passo não concluído leva o motivo.
    // Os registros adicionais vêm depois dos passos.
    const dosPassos = jornada.passos.flatMap((p, i) => {
      const titulo = `${i + 1}. ${p.titulo}`
      if (p.id in naoConcluidos) {
        const motivo = naoConcluidos[p.id].trim()
        return motivo ? [{ tipo: 'texto', titulo, texto: `Passo não concluído. Motivo: ${motivo}` }] : []
      }
      return printsDe(p.id).map((x, k) => ({ tipo: 'print', titulo: k === 0 ? titulo : undefined, blob: x.blob }))
    })
    return [...dosPassos, ...dosBlocos]
  }

  // Blocos de texto e print; a numeração continua a partir de `inicio`.
  function renderBlocos(inicio) {
    return (
      <>
        {blocos.length > 0 && (
          <ol className="validacao-passos">
            {blocos.map((b, i) => {
              const n = inicio + i + 1
              return (
                <li key={b.id} id={`passo-${b.id}`} className={blocoFeito(b) ? 'done' : ''}>
                  <div className="validacao-passo-header">
                    <span className="passo-num">{n}</span>
                    {b.tipo === 'texto' ? (
                      <input
                        className="passo-titulo bloco-titulo"
                        value={b.titulo ?? ''}
                        maxLength={300}
                        onChange={(e) => mudarTexto(b.id, 'titulo', e.target.value)}
                        placeholder="Título"
                        aria-label={`Título do registro ${n}`}
                        autoFocus={blocoNovoRef.current === b.id}
                      />
                    ) : (
                      <h3>Print</h3>
                    )}
                    <div className="passo-actions bloco-actions">
                      <button type="button" className="icon-btn" onClick={() => moveBloco(i, -1)}
                        disabled={i === 0} aria-label={`Mover registro ${n} para cima`}>↑</button>
                      <button type="button" className="icon-btn" onClick={() => moveBloco(i, 1)}
                        disabled={i === blocos.length - 1} aria-label={`Mover registro ${n} para baixo`}>↓</button>
                      <button type="button" className="icon-btn" onClick={() => removeBloco(b, n)}
                        disabled={Boolean(enviando[b.id])} aria-label={`Remover registro ${n}`}>×</button>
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
                      aria-label={`Descrição do registro ${n}`}
                    />
                  ) : (
                    <PrintField
                      numero={n}
                      prints={printsDe(b.id)}
                      enviando={Boolean(enviando[b.id])}
                      onFiles={(files) => addPrints(b.id, files)}
                      onRemove={(printId) => removePrint(b.id, printId)}
                    />
                  )}
                </li>
              )
            })}
          </ol>
        )}
        <div className="form-actions">
          <button type="button" className="btn-limpar" onClick={() => addBloco('texto')}
            disabled={blocos.length >= 100}>+ Texto</button>
          <button type="button" className="btn-limpar" onClick={() => addBloco('print')}
            disabled={blocos.length >= 100}>+ Print</button>
        </div>
      </>
    )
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
      await Promise.all([rascunhoBlocos.esperar(), rascunhoNaoConcluidos.esperar()])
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
            passos: itens.map((item) => ({ id: item.id, titulo: item.titulo, concluido: item.feito && !item.naoConcluido })),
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
                {renderBlocos(0)}
              </>
            ) : (
              <ol className="validacao-passos">
                {jornada.passos.map((p, i) => (
                  <li key={p.id} id={`passo-${p.id}`}
                    className={itens[i].naoConcluido ? (itens[i].feito ? 'nao-feito' : '') : itens[i].feito ? 'done' : ''}>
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
                  {p.id in naoConcluidos ? (
                    <div className="nao-concluido">
                      <label htmlFor={`motivo-${p.id}`}>Passo não concluído: motivo</label>
                      <textarea
                        id={`motivo-${p.id}`}
                        rows={3}
                        value={naoConcluidos[p.id]}
                        maxLength={2000}
                        onChange={(e) => mudarMotivo(p.id, e.target.value)}
                        placeholder="Explique por que este passo não pôde ser validado"
                        autoFocus={!naoConcluidos[p.id]}
                      />
                      <div className="form-actions">
                        <button type="button" className="btn-limpar" onClick={() => desfazerNaoConcluido(p.id)}>
                          Desfazer
                        </button>
                      </div>
                    </div>
                  ) : (
                    <PrintField
                      numero={i + 1}
                      prints={printsDe(p.id)}
                      enviando={Boolean(enviando[p.id])}
                      onFiles={(files) => addPrints(p.id, files)}
                      onRemove={(printId) => removePrint(p.id, printId)}
                    >
                      <div className="form-actions">
                        <button type="button" className="btn-limpar" onClick={() => marcarNaoConcluido(p.id)}>
                          Passo não concluído
                        </button>
                      </div>
                    </PrintField>
                  )}
                </li>
              ))}
            </ol>
            )}

            {!extraordinaria && (
              <div className="registros-adicionais">
                <h3>Registros adicionais</h3>
                <p className="muted">
                  Opcional: textos e prints extras, que saem no documento depois dos passos.
                </p>
                {renderBlocos(jornada.passos.length)}
              </div>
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
                : ' Anexe pelo menos um print em cada passo (ou marque como não concluído, com o motivo) para finalizar.')}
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
                <li key={item.id} className={item.feito ? (item.naoConcluido ? 'nao-feito' : 'done') : ''}>
                  <a href={`#passo-${item.id}`}>
                    <span className="check" aria-hidden="true">
                      {item.feito ? (item.naoConcluido ? '!' : '✓') : i + 1}
                    </span>
                    <span>{item.titulo}</span>
                    <span className="check-status">
                      {item.feito ? (item.naoConcluido ? 'Não concluído' : 'Concluído') : 'Pendente'}
                    </span>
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
