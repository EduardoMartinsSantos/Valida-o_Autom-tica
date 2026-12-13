import { zipSync } from 'fflate'
import { apiBlob } from './api.js'

// Status da bateria, derivado do link salvo e do total de validações concluídas.
export function statusBateria({ link_pasta, total, concluidas }) {
  if (link_pasta) return { id: 'concluida', label: 'Concluída', className: 'status-concluida' }
  if (total > 0 && concluidas === total) {
    return { id: 'aguardando_upload', label: 'Aguardando Upload', className: 'status-upload' }
  }
  return { id: 'em_andamento', label: 'Em andamento', className: 'status-andamento' }
}

const nomeSeguro = (texto) => texto.replace(/[\\/:*?"<>|]/g, '-').trim()

export const nomePasta = (gml) => nomeSeguro(`Validacao ${gml}`)

// Monta o .zip da bateria: uma pasta com o PDF de cada jornada concluída.
export async function gerarZipBateria(bateria) {
  const pasta = nomePasta(bateria.gml)
  const arquivos = {}
  for (const e of bateria.execucoes.filter((x) => x.status === 'concluida')) {
    const pdf = new Uint8Array(await (await apiBlob(`execucoes/${e.id}`)).arrayBuffer())
    // PDFs já são comprimidos: guardar sem recomprimir (level 0) é mais rápido.
    arquivos[`${pasta}/${nomeSeguro(e.jornada_nome)}.pdf`] = [pdf, { level: 0 }]
  }
  return new Blob([zipSync(arquivos)], { type: 'application/zip' })
}

// Report da bateria: cada jornada (nome em maiúsculas) com seus passos.
// 🟢 concluído · 🔴 não concluído · ⚪ jornada sem alteração.
// Só aparece com todas as jornadas resolvidas; passo ainda sem validação conta como não concluído.
export function montarReport(linhas) {
  return linhas.map(({ jornada, execucao }) => ({
    nome: jornada.nome.toUpperCase(),
    semAlteracao: execucao?.status === 'sem_alteracao',
    passos: execucao?.status === 'concluida' && execucao.progresso
      ? execucao.progresso.passos.map((p) => ({ titulo: p.titulo, concluido: p.concluido }))
      : jornada.passos.map((p) => ({ titulo: p.titulo, concluido: false })),
  }))
}

const SEM_ALTERACAO = '⚪ Sem alteração (não validada)'
const bolinha = (passo) => (passo.concluido ? '🟢' : '🔴')

// Texto com marcação markdown (**negrito**, *itálico*), para onde não aceita HTML.
export function reportTexto(gml, report) {
  const blocos = report.map((j) => [
    `**${j.nome}:**`,
    ...(j.semAlteracao ? [SEM_ALTERACAO] : j.passos.map((p) => `${bolinha(p)} *${p.titulo}*`)),
  ].join('\n'))
  return [`# ${gml}`, ...blocos].join('\n\n')
}

const escapar = (texto) => texto.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])

// HTML para colar formatado (Teams, Outlook).
export function reportHtml(gml, report) {
  const blocos = report.map((j) => `<p><strong>${escapar(j.nome)}:</strong><br>${
    j.semAlteracao
      ? SEM_ALTERACAO
      : j.passos.map((p) => `${bolinha(p)} <em>${escapar(p.titulo)}</em>`).join('<br>')
  }</p>`)
  return [`<p>${escapar(`# ${gml}`)}</p>`, ...blocos].join('')
}
