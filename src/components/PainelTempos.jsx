// Painel da bateria: indicadores de tempo em cards e gráfico de barras do tempo por jornada.
// Tempo de uma validação = de quando foi iniciada (ou reaberta) até ser finalizada.

export function formatarDuracao(ms) {
  const min = Math.round(ms / 60_000)
  if (min < 1) return 'menos de 1 min'
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  if (h < 24) return min % 60 ? `${h} h ${min % 60} min` : `${h} h`
  const d = Math.floor(h / 24)
  return h % 24 ? `${d} d ${h % 24} h` : `${d} d`
}

function Indicador({ titulo, valor, detalhe }) {
  return (
    <div className="indicador">
      <span className="indicador-titulo">{titulo}</span>
      <strong className="indicador-valor">{valor}</strong>
      {detalhe && <span className="muted">{detalhe}</span>}
    </div>
  )
}

export default function PainelTempos({ bateria, totalJornadas }) {
  const validadas = bateria.execucoes
    .filter((e) => e.status === 'concluida' && e.concluido_em)
    .map((e) => ({ id: e.id, nome: e.jornada_nome, ms: new Date(e.concluido_em) - new Date(e.iniciado_em) }))
    .sort((a, b) => b.ms - a.ms)
  const soma = validadas.reduce((total, v) => total + v.ms, 0)
  const maior = validadas[0]?.ms ?? 0
  // Duração da bateria: da criação até salvar o link da pasta (ou até agora, se ainda aberta).
  const fim = bateria.finalizada_em ? new Date(bateria.finalizada_em) : new Date()
  const duracao = fim - new Date(bateria.criado_em)

  return (
    <section className="card" aria-label="Tempos da bateria">
      <div className="indicadores">
        <Indicador titulo="Tempo geral de validação" valor={validadas.length ? formatarDuracao(soma) : '—'}
          detalhe="Soma das jornadas validadas" />
        <Indicador titulo="Média por jornada" valor={validadas.length ? formatarDuracao(soma / validadas.length) : '—'} />
        <Indicador titulo="Duração da bateria" valor={formatarDuracao(duracao)}
          detalhe={bateria.finalizada_em ? 'Da criação ao link da pasta' : 'Em aberto desde a criação'} />
        <Indicador titulo="Jornadas validadas" valor={`${validadas.length} de ${totalJornadas}`} />
      </div>

      <h2 className="grafico-titulo">Tempo por jornada</h2>
      {validadas.length === 0 ? (
        <p className="muted">Nenhuma jornada validada ainda.</p>
      ) : (
        <ul className="grafico-barras">
          {validadas.map((v) => (
            <li key={v.id} title={`${v.nome}: ${formatarDuracao(v.ms)}`}>
              <span className="barra-nome">{v.nome}</span>
              <span className="barra-trilho">
                <span className="barra" style={{ '--proporcao': maior ? Math.max(v.ms / maior, 0.01) : 0 }} />
                <span className="barra-valor">{formatarDuracao(v.ms)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
