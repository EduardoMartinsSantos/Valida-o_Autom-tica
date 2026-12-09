import { useState } from 'react'
import { api, useCarregar } from '../api.js'
import { statusBateria } from '../baterias.js'
import { nomeWorkspace } from '../workspaces.js'

const dataHora = (valor) => new Date(valor).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })

// Data local (AAAA-MM-DD), no mesmo formato do <input type="date">.
const diaLocal = (valor) => new Date(valor).toLocaleDateString('sv-SE')

export default function Inicio({ workspace, onNavigate }) {
  const { data: baterias, loading, error } = useCarregar(
    () => api(`baterias?workspace=${workspace}`).then((d) => d.baterias),
    [workspace],
  )
  const [filtro, setFiltro] = useState({ nome: '', de: '', ate: '' })
  const [form, setForm] = useState(null) // { gml, abertoEm } quando o formulário está aberto
  const [erro, setErro] = useState('')
  const [salvando, setSalvando] = useState(false)

  async function handleCriar(e) {
    e.preventDefault()
    if (!form.gml.trim()) {
      setErro('Informe o número da GML.')
      return
    }
    setErro('')
    setSalvando(true)
    try {
      const { bateria } = await api('baterias', { method: 'POST', body: { gml: form.gml, workspace } })
      onNavigate('bateria', { bateriaId: bateria.id })
    } catch (err) {
      setErro(err.message)
      setSalvando(false)
    }
  }

  // Filtro no navegador: nome contém o texto; data de criação dentro do intervalo (dias inclusivos).
  const busca = filtro.nome.trim().toLowerCase()
  const filtradas = (baterias ?? []).filter((b) => {
    const dia = diaLocal(b.criado_em)
    return (!busca || b.gml.toLowerCase().includes(busca))
      && (!filtro.de || dia >= filtro.de)
      && (!filtro.ate || dia <= filtro.ate)
  })

  return (
    <>
      <header className="hero form-header-row">
        <div>
          <h1>Baterias de validação · {nomeWorkspace(workspace)}</h1>
          <p>Cada bateria agrupa as validações de uma GML.</p>
        </div>
        {!form && (
          <button type="button" className="primary-btn" onClick={() => setForm({ gml: '', abertoEm: new Date() })}>
            + Adicionar Bateria de Validação
          </button>
        )}
      </header>

      {form && (
        <form className="card" onSubmit={handleCriar} noValidate>
          <h2>Nova bateria de validação</h2>
          <div className="bateria-form">
            <div className="field">
              <label htmlFor="bateria-gml">Número da GML</label>
              <input id="bateria-gml" value={form.gml} autoFocus placeholder="Ex: 123456"
                onChange={(e) => setForm((f) => ({ ...f, gml: e.target.value }))}
                aria-invalid={Boolean(erro)} />
            </div>
            <div className="field">
              <span className="field-label">Data da bateria</span>
              <span className="muted">{dataHora(form.abertoEm)} (registrada ao criar)</span>
            </div>
          </div>
          {erro && <p className="field-error" role="alert">{erro}</p>}
          <div className="form-actions">
            <button type="submit" className="primary-btn" disabled={salvando}>
              {salvando ? 'Criando...' : 'Criar bateria'}
            </button>
            <button type="button" className="btn-limpar" onClick={() => { setForm(null); setErro('') }}>
              Cancelar
            </button>
          </div>
        </form>
      )}

      {!loading && !error && baterias.length > 0 && (
        <section className="card filtros" aria-label="Filtrar baterias">
          <div className="field">
            <label htmlFor="filtro-nome">Nome</label>
            <input id="filtro-nome" type="search" value={filtro.nome} placeholder="Buscar pela GML"
              onChange={(e) => setFiltro((f) => ({ ...f, nome: e.target.value }))} />
          </div>
          <div className="field">
            <label htmlFor="filtro-de">De</label>
            <input id="filtro-de" type="date" value={filtro.de} max={filtro.ate || undefined}
              onChange={(e) => setFiltro((f) => ({ ...f, de: e.target.value }))} />
          </div>
          <div className="field">
            <label htmlFor="filtro-ate">Até</label>
            <input id="filtro-ate" type="date" value={filtro.ate} min={filtro.de || undefined}
              onChange={(e) => setFiltro((f) => ({ ...f, ate: e.target.value }))} />
          </div>
          {(filtro.nome || filtro.de || filtro.ate) && (
            <button type="button" className="btn-limpar" onClick={() => setFiltro({ nome: '', de: '', ate: '' })}>
              Limpar filtros
            </button>
          )}
        </section>
      )}

      {loading ? (
        <p className="muted">Carregando baterias...</p>
      ) : error ? (
        <p className="field-error" role="alert">{error}</p>
      ) : baterias.length === 0 ? (
        <section className="card">
          <p className="muted list-empty">Nenhuma bateria de validação criada.</p>
        </section>
      ) : filtradas.length === 0 ? (
        <section className="card">
          <p className="muted list-empty">Nenhuma bateria encontrada com esses filtros.</p>
        </section>
      ) : (
        <ul className="jornada-grid">
          {filtradas.map((b) => {
            const percentual = b.total ? Math.round((b.concluidas / b.total) * 100) : 0
            const st = statusBateria(b)
            return (
              <li key={b.id}>
                <button type="button" className="jornada-card"
                  onClick={() => onNavigate('bateria', { bateriaId: b.id })}>
                  <span className="titulo-status">
                    <span className="jornada-card-title">{b.gml}</span>
                    <span className={`status-badge ${st.className}`}>{st.label}</span>
                  </span>
                  <span className="muted">{dataHora(b.criado_em)} · {b.criado_por}</span>
                  <span className="jornada-card-resumo">
                    {b.concluidas} de {b.total} resolvidas
                    {b.sem_alteracao > 0 && ` (${b.sem_alteracao} sem alteração)`}
                    {b.em_validacao > 0 && ` · ${b.em_validacao} em validação`}
                  </span>
                  <span className="progress progress-sm" aria-hidden="true">
                    <span className="progress-bar" style={{ width: `${percentual}%` }} />
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </>
  )
}
