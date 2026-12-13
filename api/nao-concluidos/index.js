import { route } from '../../server/http.js'
import { requireUser } from '../../server/session.js'
import { obterNaoConcluidos, salvarNaoConcluidos } from '../../server/prints.js'

// Passos marcados como "não concluídos" (com o motivo) numa validação em andamento.
//   GET ?execucaoId=X                       -> { naoConcluidos: { passoId: motivo } }
//   PUT { execucaoId, naoConcluidos }
export default route({
  async GET(req, res) {
    requireUser(req)
    res.json({ naoConcluidos: await obterNaoConcluidos(req.query.execucaoId) })
  },
  async PUT(req, res) {
    const user = requireUser(req)
    await salvarNaoConcluidos(req.body, user)
    res.json({ ok: true })
  },
})
