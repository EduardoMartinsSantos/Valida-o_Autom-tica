import { useState } from 'react'
import { api, apiBlob, useCarregar } from '../api.js'
import { gerarZipBateria, montarReport, nomePasta, reportHtml, reportTexto, statusBateria } from '../baterias.js'
import { useJornadas } from '../jornadas.js'
import PainelTempos from '../components/PainelTempos.jsx'
import { nomeArquivoPdf } from '../pdf.js'
import { escolherDestino, gravar, ZIP } from '../salvarArquivo.js'

const dataHora = (valor) => new Date(valor).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })

const STATUS = {
  pendente: { label: 'Pendente', className: 'status-pendente' },
  em_validacao: { label: 'Em validação', className: 'status-andamento' },
  concluida: { label: 'Concluída', className: 'status-concluida' },
  sem_alteracao: { label: 'Sem alteração', className: 'status-sem' },
}

// Validada ou marcada como sem alteração: a jornada está resolvida na bateria.
const resolvida = (execucao) => execucao?.status === 'concluida' || execucao?.status === 'sem_alteracao'

export default function Bateria({ bateriaId, user, workspace, onNavigate }) {
  const { data: bateria, loading, error, recarregar } = useCarregar(
    () => api(`baterias/${bateriaId}`).then((d) => d.bateria),
    [bateriaId],
  )
  const { jornadas, loading: carregandoJornadas, error: erroJornadas } = useJornadas(workspace)
  const [status, setStatus] = useState('')
  const [ocupado, setOcupado] = useState(null) // jornada (ou 'pasta'/'link') com ação em andamento
  const [link, setLink] = useState('')
  const [gmlEditada, setGmlEditada] = useState(null) // texto em edição; null = fora de edição
  const [reportCopiado, setReportCopiado] = useState(false)

  if (loading || carregandoJornadas) return <p className="muted">Carregando bateria...</p>
  if (error || erroJornadas || !bateria) {
    return (
      <section className="card">
        <p className="field-error list-empty" role="alert">{error || erroJornadas}</p>
        <div className="form-actions">
          <button type="button" className="btn-limpar" onClick={() => onNavigate('inicio')}>Voltar</button>
        </div>
      </section>
    )
  }

  // Bateria concluída (link salvo) fica congelada: mostra só as validações registradas,
  // com o nome da jornada da época, sem refletir jornadas criadas/editadas/excluídas depois.
  const linhas = bateria.link_pasta
    ? [...bateria.execucoes]
      .sort((a, b) => a.jornada_nome.localeCompare(b.jornada_nome))
      .map((execucao) => ({
        jornada: { id: execucao.jornada_id ?? execucao.id, nome: execucao.jornada_nome, passos: [] },
        execucao,
      }))
    : jornadas.map((jornada) => ({
      jornada,
      execucao: bateria.execucoes.find((e) => e.jornada_id === jornada.id) ?? null,
    }))
  const concluidas = linhas.filter((l) => resolvida(l.execucao)).length
  const percentual = linhas.length ? Math.round((concluidas / linhas.length) * 100) : 0
  const stBateria = statusBateria({ link_pasta: bateria.link_pasta, total: linhas.length, concluidas })
  const fechada = Boolean(bateria.link_pasta)

  const abrirValidacao = (jornadaId, execucaoId) =>
    onNavigate('validacao', { bateriaId, jornadaId, execucaoId })

  async function acao(jornadaId, fn) {
    setStatus('')
    setOcupado(jornadaId)
    try {
      await fn()
    } catch (err) {
      setStatus(err.message)
      recarregar()
    } finally {
      setOcupado(null)
    }
  }

  const iniciar = (jornada) => acao(jornada.id, async () => {
    const { execucao } = await api('execucoes', {
      method: 'POST',
      body: { bateriaId, jornadaId: jornada.id },
    })
    abrirValidacao(jornada.id, execucao.id)
  })

  const marcarSemAlteracao = (jornada) => acao(jornada.id, async () => {
    await api('execucoes', { method: 'POST', body: { bateriaId, jornadaId: jornada.id, semAlteracao: true } })
    recarregar()
  })

  const desfazerSemAlteracao = (jornada, execucao) => acao(jornada.id, async () => {
    await api(`execucoes/${execucao.id}?semAlteracao=1`, { method: 'DELETE' })
    recarregar()
  })

  function excluirBateria() {
    if (!window.confirm(`Excluir a bateria ${bateria.gml}?\n\n`
      + 'Todas as validações, prints e PDFs dela serão apagados. Não dá para desfazer.')) return
    acao('excluir', async () => {
      await api(`baterias/${bateria.id}`, { method: 'DELETE' })
      onNavigate('inicio')
    })
  }

  async function copiarReport() {
    try {
      // HTML cola formatado (negrito/itálico); o texto fica de reserva para onde não aceita HTML.
      const report = montarReport(linhas)
      await navigator.clipboard.write([new ClipboardItem({
        'text/html': new Blob([reportHtml(bateria.gml, report)], { type: 'text/html' }),
        'text/plain': new Blob([reportTexto(bateria.gml, report)], { type: 'text/plain' }),
      })])
      setReportCopiado(true)
      setTimeout(() => setReportCopiado(false), 2000)
    } catch {
      setStatus('Não foi possível copiar. Selecione o texto do report e copie manualmente.')
    }
  }

  function salvarGml(e) {
    e.preventDefault()
    acao('gml', async () => {
      await api(`baterias/${bateria.id}`, { method: 'PATCH', body: { gml: gmlEditada } })
      setGmlEditada(null)
      recarregar()
    })
  }

  const liberar = (jornada, execucao) => {
    if (!window.confirm(`Liberar a validação de "${jornada.nome}"? Ela volta para Pendente.`)) return
    acao(jornada.id, async () => {
      await api(`execucoes/${execucao.id}`, { method: 'DELETE' })
      recarregar()
    })
  }

  const reabrir = (jornada, execucao) => {
    if (!window.confirm(`Reabrir a validação de "${jornada.nome}"? Ela volta para "Em validação" no seu nome; `
      + 'os prints continuam e o PDF será gerado de novo ao finalizar.')) return
    acao(jornada.id, async () => {
      await api(`execucoes/${execucao.id}`, { method: 'PATCH' })
      abrirValidacao(jornada.id, execucao.id)
    })
  }

  const baixarPdf = (jornada, execucao) => acao(jornada.id, async () => {
    // A janela "Salvar como" abre primeiro: o navegador só a permite logo após o clique.
    const destino = await escolherDestino(nomeArquivoPdf(execucao.jornada_nome, bateria.gml, execucao.concluido_em))
    if (!destino) return
    await gravar(destino, await apiBlob(`execucoes/${execucao.id}`))
  })

  const baixarPasta = () => acao('pasta', async () => {
    const destino = await escolherDestino(`${nomePasta(bateria.gml)}.zip`, ZIP)
    if (!destino) return
    await gravar(destino, await gerarZipBateria(bateria))
  })

  function salvarLink(e) {
    e.preventDefault()
    if (!window.confirm('Salvar o link e APAGAR do sistema os PDFs e prints desta bateria?\n\n'
      + 'Confirme que a pasta já foi enviada ao SharePoint.')) return
    acao('link', async () => {
      await api(`baterias/${bateria.id}`, { method: 'PUT', body: { linkPasta: link } })
      setLink('')
      recarregar()
    })
  }

  return (
    <>
      <header className="hero">
        <div className="hero-acoes">
          <button type="button" className="btn-limpar" onClick={() => onNavigate('inicio')}>← Voltar</button>
          {user.admin && (
            <button type="button" className="btn-danger" onClick={excluirBateria} disabled={ocupado === 'excluir'}>
              {ocupado === 'excluir' ? 'Excluindo...' : 'Excluir bateria'}
            </button>
          )}
        </div>
        {gmlEditada === null ? (
          <div className="titulo-status">
            <h1>{bateria.gml}</h1>
            <span className={`status-badge ${stBateria.className}`}>{stBateria.label}</span>
            {user.admin && (
              <button type="button" className="btn-limpar" onClick={() => setGmlEditada(bateria.gml)}>
                Editar GML
              </button>
            )}
          </div>
        ) : (
          <form className="gml-form" onSubmit={salvarGml}>
            <input value={gmlEditada} onChange={(e) => setGmlEditada(e.target.value)} maxLength={50}
              aria-label="Número da GML" autoFocus />
            <button type="submit" className="primary-btn" disabled={!gmlEditada.trim() || ocupado === 'gml'}>
              {ocupado === 'gml' ? 'Salvando...' : 'Salvar'}
            </button>
            <button type="button" className="btn-limpar" onClick={() => setGmlEditada(null)}>Cancelar</button>
          </form>
        )}
        <p>Criada em {dataHora(bateria.criado_em)} por {bateria.criado_por}</p>
      </header>

      <PainelTempos bateria={bateria} totalJornadas={linhas.length} />

      {stBateria.id === 'aguardando_upload' && (
        <section className="card">
          <div className="form-header-row">
            <h2>Report da bateria</h2>
            <button type="button" className="btn-limpar" onClick={copiarReport}>
              {reportCopiado ? 'Copiado!' : 'Copiar report'}
            </button>
          </div>
          <div className="report">
            <p># {bateria.gml}</p>
            {montarReport(linhas).map((j, i) => (
              <p key={i}>
                <strong>{j.nome}:</strong>
                {j.semAlteracao ? (
                  <><br />⚪ Sem alteração (não validada)</>
                ) : j.passos.map((p, k) => (
                  <span key={k}><br />{p.concluido ? '🟢' : '🔴'} <em>{p.titulo}</em></span>
                ))}
              </p>
            ))}
          </div>
        </section>
      )}

      {stBateria.id === 'aguardando_upload' && (
        <section className="card card-destaque">
          <h2>Pasta da bateria</h2>
          <ol className="passos-upload">
            <li>Baixe a pasta com os PDFs de todas as jornadas.</li>
            <li>Envie a pasta para o SharePoint.</li>
            <li>Cole aqui o link da pasta e salve. Os PDFs e prints serão apagados do sistema.</li>
          </ol>
          <div className="form-actions">
            <button type="button" className="primary-btn" onClick={baixarPasta} disabled={ocupado === 'pasta'}>
              {ocupado === 'pasta' ? 'Gerando pasta...' : 'Baixar pasta (.zip)'}
            </button>
          </div>
          <form className="link-form" onSubmit={salvarLink}>
            <div className="field">
              <label htmlFor="link-pasta">Link da pasta no SharePoint</label>
              <input id="link-pasta" type="url" required placeholder="https://..."
                value={link} onChange={(e) => setLink(e.target.value)} />
            </div>
            <button type="submit" className="primary-btn" disabled={!link.trim() || ocupado === 'link'}>
              {ocupado === 'link' ? 'Salvando...' : 'Salvar link'}
            </button>
          </form>
        </section>
      )}

      {fechada && (
        <section className="card">
          <h2>Pasta da bateria</h2>
          <p>
            <a href={bateria.link_pasta} target="_blank" rel="noopener noreferrer" className="link-pasta">
              Abrir pasta no SharePoint
            </a>
          </p>
          <p className="muted">
            Link salvo em {dataHora(bateria.finalizada_em)} por {bateria.finalizada_por}.
            Os PDFs e prints foram removidos do sistema.
          </p>
        </section>
      )}

      <section className="card">
        <div className="form-header-row">
          <h2>Validações</h2>
          <strong>{concluidas} de {linhas.length} resolvidas ({percentual}%)</strong>
        </div>
        <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={linhas.length}
          aria-valuenow={concluidas} aria-label="Validações concluídas">
          <div className="progress-bar" style={{ width: `${percentual}%` }} />
        </div>

        {linhas.length === 0 ? (
          <p className="muted">Nenhuma jornada cadastrada.{user.admin && ' Cadastre em Configurações.'}</p>
        ) : (
          <ul className="execucao-list">
            {linhas.map(({ jornada, execucao }) => {
              const st = STATUS[execucao?.status ?? 'pendente']
              const minha = execucao?.responsavel_email === user.email
              const quem = execucao && (execucao.responsavel_nome ?? execucao.responsavel_email)
              const desabilitado = ocupado === jornada.id
              // Ação ao clicar na linha, conforme o status.
              const abrir =
                !execucao && !fechada ? { titulo: 'Clique para iniciar a validação', fn: () => iniciar(jornada) }
                : execucao?.status === 'em_validacao' && minha
                  ? { titulo: 'Clique para continuar a validação', fn: () => abrirValidacao(jornada.id, execucao.id) }
                : execucao?.status === 'concluida' && !fechada
                  ? { titulo: 'Clique para reabrir a validação', fn: () => reabrir(jornada, execucao) }
                : null
              return (
                <li key={jornada.id} className="execucao-item">
                  <button type="button" className="execucao-abrir" onClick={abrir?.fn}
                    disabled={!abrir || desabilitado} title={abrir?.titulo}>
                    <span className="execucao-info">
                      <strong>{jornada.nome}</strong>
                      <span className="muted">
                        {!execucao && (jornada.extraordinaria
                          ? 'Extraordinária'
                          : `${jornada.passos.length} ${jornada.passos.length === 1 ? 'passo' : 'passos'}`)}
                        {execucao?.status === 'em_validacao' && `${minha ? 'Você' : quem} · desde ${dataHora(execucao.iniciado_em)}`}
                        {execucao?.status === 'concluida' &&
                          `${quem} · ${dataHora(execucao.concluido_em)} · ${execucao.progresso.concluidos}/${execucao.progresso.total} ${jornada.extraordinaria ? 'registros' : 'passos'}`}
                        {execucao?.status === 'sem_alteracao' &&
                          `${quem} · ${dataHora(execucao.concluido_em)} · não validada`}
                      </span>
                    </span>
                    <span className={`status-badge ${st.className}`}>{st.label}</span>
                  </button>
                  {!fechada && (
                    <div className="row-actions">
                      {!execucao && (
                        <button type="button" className="btn-limpar" disabled={desabilitado}
                          onClick={() => marcarSemAlteracao(jornada)}
                          title="Jornada não afetada pela GML: conta como resolvida, sem validar">
                          Sem alteração
                        </button>
                      )}
                      {execucao?.status === 'em_validacao' && minha && (
                        <button type="button" className="btn-limpar" disabled={desabilitado}
                          onClick={() => liberar(jornada, execucao)}>
                          Liberar
                        </button>
                      )}
                      {execucao?.status === 'concluida' && (
                        <button type="button" className="btn-limpar" disabled={desabilitado}
                          onClick={() => baixarPdf(jornada, execucao)}>
                          Baixar PDF
                        </button>
                      )}
                      {execucao?.status === 'sem_alteracao' && (minha || user.admin) && (
                        <button type="button" className="btn-limpar" disabled={desabilitado}
                          onClick={() => desfazerSemAlteracao(jornada, execucao)}>
                          Desfazer
                        </button>
                      )}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
        {status && <p className="status" role="status">{status}</p>}
      </section>
    </>
  )
}
