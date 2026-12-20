import { query } from './db.js'
import { HttpError } from './http.js'

// A imagem chega em base64 dentro do JSON; a Vercel limita o corpo a ~4,5 MB.
const MAX_IMAGEM_BYTES = 3 * 1024 * 1024

// Assinatura dos formatos aceitos (o navegador comprime para JPEG antes de enviar).
const FORMATOS = {
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8,
  'image/png': (b) => b.subarray(0, 4).toString('hex') === '89504e47',
}

function traduzErro(err) {
  if (err.code === '22P02') return new HttpError(404, 'Validação não encontrada.')
  return err
}

// Até 100 blocos (como os passos); o limite real é o PDF de 3 MB.
const MAX_BLOCOS = 100
const MAX_TEXTO = 20_000
const MAX_PRINTS_POR_PASSO = 10

// Só quem está validando mexe nos prints, e só em passos que existem na jornada
// ou em blocos de print salvos no rascunho (registros adicionais / jornada extraordinária).
// Sem passoId (remoção pelo id do print), confere só a validação.
async function exigirResponsavel(execucaoId, passoId, user) {
  const { rows } = await query(
    `select e.status, e.responsavel_email,
            $2::text is null
            or exists (select 1 from jsonb_array_elements(coalesce(e.blocos, '[]')) b
                       where b->>'id' = $2 and b->>'tipo' = 'print')
            or exists (select 1 from jsonb_array_elements(j.passos) p where p->>'id' = $2) as passo_existe
     from validacao.execucoes e left join validacao.jornadas j on j.id = e.jornada_id
     where e.id = $1`,
    [execucaoId, passoId],
  )
  const execucao = rows[0]
  if (!execucao) throw new HttpError(404, 'Validação não encontrada.')
  if (execucao.status !== 'em_validacao' || execucao.responsavel_email !== user.email) {
    throw new HttpError(409, 'Esta validação não está mais em andamento com você.')
  }
  if (!execucao.passo_existe) throw new HttpError(404, 'Passo não encontrado nesta jornada.')
}

// Prints da validação, na ordem de envio: [{ id, passoId }].
export async function listarPrints(execucaoId) {
  try {
    const { rows } = await query(
      `select id, passo_id from validacao.execucao_prints where execucao_id = $1
       order by atualizado_em, id`,
      [execucaoId],
    )
    return rows.map((r) => ({ id: r.id, passoId: r.passo_id }))
  } catch (err) {
    throw traduzErro(err)
  }
}

export async function obterPrint(execucaoId, printId) {
  try {
    const { rows } = await query(
      'select imagem, tipo from validacao.execucao_prints where execucao_id = $1 and id = $2',
      [execucaoId, printId],
    )
    if (!rows[0]) throw new HttpError(404, 'Print não encontrado.')
    return rows[0]
  } catch (err) {
    throw traduzErro(err)
  }
}

// Adiciona um print ao passo (até MAX_PRINTS_POR_PASSO) e devolve o id dele.
export async function adicionarPrint(body, user) {
  const { execucaoId, passoId, tipo } = body ?? {}
  const imagem = Buffer.from(typeof body?.imagemBase64 === 'string' ? body.imagemBase64 : '', 'base64')
  if (!FORMATOS[tipo]?.(imagem)) throw new HttpError(400, 'Imagem inválida (use JPEG ou PNG).')
  if (imagem.length > MAX_IMAGEM_BYTES) throw new HttpError(413, 'A imagem passou de 3 MB.')
  try {
    await exigirResponsavel(execucaoId, String(passoId ?? ''), user)
    const { rows } = await query(
      // clock_timestamp(): hora real do envio, que define a ordem dos prints do passo.
      `insert into validacao.execucao_prints (execucao_id, passo_id, imagem, tipo, atualizado_em)
       select $1::uuid, $2::text, $3::bytea, $4::text, clock_timestamp()
       where (select count(*) from validacao.execucao_prints where execucao_id = $1::uuid and passo_id = $2::text) < $5::int
       returning id`,
      [execucaoId, passoId, imagem, tipo, MAX_PRINTS_POR_PASSO],
    )
    if (!rows[0]) throw new HttpError(409, `Cada passo aceita até ${MAX_PRINTS_POR_PASSO} prints.`)
    return rows[0].id
  } catch (err) {
    throw traduzErro(err)
  }
}

export async function removerPrint(execucaoId, printId, user) {
  try {
    await exigirResponsavel(execucaoId, null, user)
    await query('delete from validacao.execucao_prints where execucao_id = $1 and id = $2', [execucaoId, printId])
  } catch (err) {
    throw traduzErro(err)
  }
}

// Valida os blocos vindos do navegador: [{ id, tipo: 'texto' | 'print', titulo, texto }].
function parseBlocos(lista) {
  if (!Array.isArray(lista) || lista.length > MAX_BLOCOS) {
    throw new HttpError(400, `Use até ${MAX_BLOCOS} blocos.`)
  }
  const ids = new Set()
  return lista.map((b) => {
    const id = typeof b?.id === 'string' ? b.id : ''
    const tipo = b?.tipo
    const titulo = tipo === 'texto' && typeof b?.titulo === 'string' ? b.titulo : ''
    const texto = tipo === 'texto' && typeof b?.texto === 'string' ? b.texto : ''
    if (!id || id.length > 64 || ids.has(id) || !['texto', 'print'].includes(tipo)
      || titulo.length > 300 || texto.length > MAX_TEXTO) {
      throw new HttpError(400, 'Bloco inválido.')
    }
    ids.add(id)
    return tipo === 'texto' ? { id, tipo, titulo, texto } : { id, tipo }
  })
}

export async function obterBlocos(execucaoId) {
  try {
    const { rows } = await query('select blocos from validacao.execucoes where id = $1', [execucaoId])
    if (!rows[0]) throw new HttpError(404, 'Validação não encontrada.')
    return rows[0].blocos ?? []
  } catch (err) {
    throw traduzErro(err)
  }
}

// Salva o rascunho dos blocos e, no mesmo comando, apaga prints de blocos que saíram da lista
// (os prints dos passos da jornada ficam).
export async function salvarBlocos(body, user) {
  const blocos = parseBlocos(body?.blocos)
  const comPrint = blocos.filter((b) => b.tipo === 'print').map((b) => b.id)
  try {
    const { rows } = await query(
      `with salva as (
         update validacao.execucoes e set blocos = $3
         from validacao.jornadas j
         where e.id = $1 and e.status = 'em_validacao' and e.responsavel_email = $2
           and j.id = e.jornada_id
         returning e.id, j.passos
       ),
       orfaos as (
         delete from validacao.execucao_prints p using salva s
         where p.execucao_id = s.id and not (p.passo_id = any($4::text[]))
           and not exists (select 1 from jsonb_array_elements(s.passos) x where x->>'id' = p.passo_id)
       )
       select id from salva`,
      [body?.execucaoId, user.email, JSON.stringify(blocos), comPrint],
    )
    if (!rows[0]) throw new HttpError(409, 'Esta validação não está mais em andamento com você.')
  } catch (err) {
    throw traduzErro(err)
  }
}

const MAX_MOTIVO = 2000

// Valida os passos não concluídos: { passoId: motivo }. Motivo vazio = marcado, ainda sem texto.
function parseNaoConcluidos(valor) {
  if (!valor || typeof valor !== 'object' || Array.isArray(valor) || Object.keys(valor).length > MAX_BLOCOS) {
    throw new HttpError(400, 'Passos não concluídos inválidos.')
  }
  for (const [passoId, motivo] of Object.entries(valor)) {
    if (passoId.length > 64 || typeof motivo !== 'string' || motivo.length > MAX_MOTIVO) {
      throw new HttpError(400, `O motivo precisa ter até ${MAX_MOTIVO} caracteres.`)
    }
  }
  return valor
}

export async function obterNaoConcluidos(execucaoId) {
  try {
    const { rows } = await query('select nao_concluidos from validacao.execucoes where id = $1', [execucaoId])
    if (!rows[0]) throw new HttpError(404, 'Validação não encontrada.')
    return rows[0].nao_concluidos ?? {}
  } catch (err) {
    throw traduzErro(err)
  }
}

// Só quem está validando, só em jornada com passo a passo e só com passos que existem na jornada.
export async function salvarNaoConcluidos(body, user) {
  const naoConcluidos = parseNaoConcluidos(body?.naoConcluidos)
  try {
    const { rowCount } = await query(
      `update validacao.execucoes e set nao_concluidos = $3
       from validacao.jornadas j
       where e.id = $1 and e.status = 'em_validacao' and e.responsavel_email = $2
         and j.id = e.jornada_id and not j.extraordinaria
         and not exists (
           select 1 from jsonb_object_keys($3::jsonb) k
           where k not in (select p->>'id' from jsonb_array_elements(j.passos) p))`,
      [body?.execucaoId, user.email, JSON.stringify(naoConcluidos)],
    )
    if (!rowCount) throw new HttpError(409, 'Esta validação não está mais em andamento com você (ou o passo não existe).')
  } catch (err) {
    throw traduzErro(err)
  }
}
