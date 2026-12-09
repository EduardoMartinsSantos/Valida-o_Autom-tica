import { query } from './db.js'
import { HttpError } from './http.js'
import { ehAdmin } from './session.js'
import { parseWorkspace } from './workspace.js'

// O PDF vem em base64 dentro do JSON; a Vercel limita o corpo a ~4,5 MB.
const MAX_PDF_BYTES = 3 * 1024 * 1024

function traduzErro(err) {
  if (err.code === '22P02') return new HttpError(404, 'Registro não encontrado.')
  return err
}

// Jornadas do workspace da bateria "b" (o total que a bateria precisa resolver).
const JORNADAS_DA_BATERIA = '(select count(*) from validacao.jornadas j where j.workspace = b.workspace)'

export async function listarBaterias(workspace) {
  const { rows } = await query(`
    select b.id, b.gml, b.criado_por, b.criado_em, b.link_pasta, b.finalizada_em,
      -- Bateria concluída fica congelada: total = validações registradas, não as jornadas atuais.
      (case when b.link_pasta is not null then count(e.id)
            else ${JORNADAS_DA_BATERIA} end)::int as total,
      (count(e.id) filter (where e.status = 'em_validacao'))::int as em_validacao,
      -- "concluidas" = resolvidas (validadas ou sem alteração); sem_alteracao separa as não validadas.
      (count(e.id) filter (where e.status in ('concluida', 'sem_alteracao')))::int as concluidas,
      (count(e.id) filter (where e.status = 'sem_alteracao'))::int as sem_alteracao
    from validacao.baterias b
    left join validacao.execucoes e on e.bateria_id = b.id
    where b.workspace = $1
    group by b.id
    order by b.criado_em desc`, [workspace])
  return rows
}

function parseGml(body) {
  const gml = typeof body?.gml === 'string' ? body.gml.trim() : ''
  if (!gml || gml.length > 50) throw new HttpError(400, 'Informe o número da GML (até 50 caracteres).')
  return gml
}

export async function criarBateria(body, user) {
  const gml = parseGml(body)
  const workspace = parseWorkspace(body?.workspace)
  const { rows } = await query(
    `insert into validacao.baterias (gml, workspace, criado_por) values ($1, $2, $3)
     returning id, gml, workspace, criado_por, criado_em`,
    [gml, workspace, user.name ?? user.email],
  )
  return rows[0]
}

export async function obterBateria(id) {
  try {
    const { rows } = await query(
      `select id, gml, workspace, criado_por, criado_em, link_pasta, finalizada_em, finalizada_por,
              (case when link_pasta is not null
                    then (select count(*) from validacao.execucoes e where e.bateria_id = b.id)
                    else ${JORNADAS_DA_BATERIA} end)::int as total
       from validacao.baterias b where id = $1`,
      [id],
    )
    if (!rows[0]) throw new HttpError(404, 'Bateria não encontrada.')
    const execucoes = await query(
      `select id, jornada_id, jornada_nome, status, responsavel_email, responsavel_nome,
              iniciado_em, concluido_em, progresso
       from validacao.execucoes where bateria_id = $1`,
      [id],
    )
    return { ...rows[0], execucoes: execucoes.rows }
  } catch (err) {
    throw traduzErro(err)
  }
}

export async function iniciarExecucao(body, user) {
  const { bateriaId, jornadaId } = body ?? {}
  try {
    const { rows } = await query(
      `insert into validacao.execucoes
         (bateria_id, jornada_id, jornada_nome, status, responsavel_email, responsavel_nome)
       select b.id, j.id, j.nome, 'em_validacao', $3, $4
       from validacao.baterias b, validacao.jornadas j
       where b.id = $1 and j.id = $2 and j.workspace = b.workspace and b.link_pasta is null
       on conflict (bateria_id, jornada_id) do nothing
       returning id`,
      [bateriaId, jornadaId, user.email, user.name],
    )
    if (rows[0]) return rows[0]

    // Nada inserido: bateria/jornada inexistente ou alguém já pegou essa validação.
    const atual = await query(
      `select responsavel_nome, responsavel_email, status from validacao.execucoes
       where bateria_id = $1 and jornada_id = $2`,
      [bateriaId, jornadaId],
    )
    if (!atual.rows[0]) throw new HttpError(404, 'Bateria ou jornada não encontrada (ou bateria já finalizada).')
    const { status, responsavel_nome, responsavel_email } = atual.rows[0]
    const quem = responsavel_nome ?? responsavel_email
    throw new HttpError(409, status === 'concluida'
      ? `Esta validação já foi concluída por ${quem}.`
      : `Esta validação já está com ${quem}.`)
  } catch (err) {
    throw traduzErro(err)
  }
}

// Só quem iniciou pode finalizar ou liberar, e só enquanto estiver em validação.
const DA_PESSOA = "id = $1 and status = 'em_validacao' and responsavel_email = $2"
const NAO_E_SUA = 'Esta validação não está mais em andamento com você.'

export async function finalizarExecucao(id, body, user) {
  const pdf = Buffer.from(typeof body?.pdfBase64 === 'string' ? body.pdfBase64 : '', 'base64')
  if (pdf.subarray(0, 4).toString() !== '%PDF') throw new HttpError(400, 'PDF inválido.')
  if (pdf.length > MAX_PDF_BYTES) throw new HttpError(413, 'O PDF passou de 3 MB. Use prints menores.')

  const passos = Array.isArray(body?.progresso?.passos) ? body.progresso.passos : []
  const progresso = {
    total: passos.length,
    concluidos: passos.filter((p) => p?.concluido === true).length,
    passos: passos.map((p) => ({
      id: String(p?.id ?? ''),
      titulo: String(p?.titulo ?? ''),
      concluido: p?.concluido === true,
    })),
  }
  try {
    const { rowCount } = await query(
      `update validacao.execucoes
       set status = 'concluida', concluido_em = now(), progresso = $3, pdf = $4
       where ${DA_PESSOA}`,
      [id, user.email, JSON.stringify(progresso), pdf],
    )
    if (!rowCount) throw new HttpError(409, NAO_E_SUA)
  } catch (err) {
    throw traduzErro(err)
  }
}

export async function liberarExecucao(id, user) {
  try {
    const { rowCount } = await query(`delete from validacao.execucoes where ${DA_PESSOA}`, [id, user.email])
    if (!rowCount) throw new HttpError(409, NAO_E_SUA)
  } catch (err) {
    throw traduzErro(err)
  }
}

export async function obterPdf(id) {
  try {
    const { rows } = await query(
      "select pdf from validacao.execucoes where id = $1 and status = 'concluida'",
      [id],
    )
    if (!rows[0]?.pdf) throw new HttpError(404, 'PDF não encontrado.')
    return rows[0].pdf
  } catch (err) {
    throw traduzErro(err)
  }
}

// Corrige o número da GML. Só admin (checado na rota).
// PDFs já gerados mantêm a GML antiga no conteúdo; os novos e os nomes de arquivo usam a nova.
export async function editarGml(id, body) {
  const gml = parseGml(body)
  try {
    const { rowCount } = await query('update validacao.baterias set gml = $2 where id = $1', [id, gml])
    if (!rowCount) throw new HttpError(404, 'Bateria não encontrada.')
  } catch (err) {
    throw traduzErro(err)
  }
}

// Fecha a bateria: guarda o link da pasta e apaga PDFs e prints (já estão no SharePoint).
// Tudo num único comando, só se todas as jornadas estiverem concluídas e o link ainda não existir.
export async function salvarLinkPasta(id, body, user) {
  const link = typeof body?.linkPasta === 'string' ? body.linkPasta.trim() : ''
  let url
  try {
    url = new URL(link)
  } catch {
    url = null
  }
  if (url?.protocol !== 'https:' || link.length > 2000) {
    throw new HttpError(400, 'Cole o link completo da pasta (começando com https://).')
  }
  try {
    const { rows } = await query(
      `with fechada as (
         update validacao.baterias b
         set link_pasta = $2, finalizada_em = now(), finalizada_por = $3
         where b.id = $1 and b.link_pasta is null
           and ${JORNADAS_DA_BATERIA} > 0
           and (select count(*) from validacao.execucoes e
                where e.bateria_id = b.id and e.status in ('concluida', 'sem_alteracao'))
             = ${JORNADAS_DA_BATERIA}
         returning b.id
       ),
       prints as (
         delete from validacao.execucao_prints p
         using validacao.execucoes e, fechada f
         where p.execucao_id = e.id and e.bateria_id = f.id
       ),
       pdfs as (
         update validacao.execucoes e set pdf = null from fechada f where e.bateria_id = f.id
       )
       select id from fechada`,
      [id, link, user.name ?? user.email],
    )
    if (!rows[0]) {
      throw new HttpError(409, 'A bateria precisa ter todas as validações concluídas e ainda não ter link salvo.')
    }
  } catch (err) {
    throw traduzErro(err)
  }
}

// Volta uma validação concluída para "em validação", no nome de quem reabriu.
// Os prints continuam salvos; o PDF antigo é descartado e será gerado de novo ao finalizar.
// Só antes de a bateria ter o link da pasta (depois disso os prints já foram apagados).
export async function reabrirExecucao(id, user) {
  try {
    const { rows } = await query(
      `update validacao.execucoes e
       set status = 'em_validacao', responsavel_email = $2, responsavel_nome = $3,
           iniciado_em = now(), concluido_em = null, progresso = null, pdf = null
       from validacao.baterias b
       where e.id = $1 and e.bateria_id = b.id and e.status = 'concluida' and b.link_pasta is null
       returning e.id, e.jornada_id`,
      [id, user.email, user.name],
    )
    if (!rows[0]) {
      throw new HttpError(409, 'Só é possível reabrir validações concluídas de baterias sem link salvo.')
    }
    return rows[0]
  } catch (err) {
    throw traduzErro(err)
  }
}

// Marca a jornada como "sem alteração" na bateria: resolvida sem validar (sem prints nem PDF).
export async function marcarSemAlteracao(body, user) {
  const { bateriaId, jornadaId } = body ?? {}
  try {
    const { rows } = await query(
      `insert into validacao.execucoes
         (bateria_id, jornada_id, jornada_nome, status, responsavel_email, responsavel_nome, concluido_em)
       select b.id, j.id, j.nome, 'sem_alteracao', $3, $4, now()
       from validacao.baterias b, validacao.jornadas j
       where b.id = $1 and j.id = $2 and j.workspace = b.workspace and b.link_pasta is null
       on conflict (bateria_id, jornada_id) do nothing
       returning id`,
      [bateriaId, jornadaId, user.email, user.name],
    )
    if (!rows[0]) {
      throw new HttpError(409, 'Esta jornada já foi iniciada ou marcada nesta bateria (ou a bateria já foi finalizada).')
    }
    return rows[0]
  } catch (err) {
    throw traduzErro(err)
  }
}

// Desfaz o "sem alteração" (volta a pendente). Quem marcou ou um admin; só com a bateria aberta.
export async function desfazerSemAlteracao(id, user) {
  const admin = await ehAdmin(user)
  try {
    const { rowCount } = await query(
      `delete from validacao.execucoes e using validacao.baterias b
       where e.id = $1 and e.bateria_id = b.id and e.status = 'sem_alteracao' and b.link_pasta is null
         and (e.responsavel_email = $2 or $3)`,
      [id, user.email, admin],
    )
    if (!rowCount) throw new HttpError(409, 'Só quem marcou (ou um admin) pode desfazer, e só com a bateria aberta.')
  } catch (err) {
    throw traduzErro(err)
  }
}

// Exclui a bateria inteira (validações, prints e PDFs vão junto por cascade). Só admin (checado na rota).
export async function excluirBateria(id) {
  try {
    const { rowCount } = await query('delete from validacao.baterias where id = $1', [id])
    if (!rowCount) throw new HttpError(404, 'Bateria não encontrada.')
  } catch (err) {
    throw traduzErro(err)
  }
}
