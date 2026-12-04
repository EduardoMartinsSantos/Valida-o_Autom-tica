import { route } from '../../server/http.js'
import { requireUser } from '../../server/session.js'
import { obterBlocos, salvarBlocos } from '../../server/prints.js'

// Rascunho dos blocos (textos e prints, em ordem) de uma validação de jornada extraordinária.
//   GET ?execucaoId=X              -> { blocos }
//   PUT { execucaoId, blocos }
export default route({
  async GET(req, res) {
    requireUser(req)
    res.json({ blocos: await obterBlocos(req.query.execucaoId) })
  },
  async PUT(req, res) {
    const user = requireUser(req)
    await salvarBlocos(req.body, user)
    res.json({ ok: true })
  },
})
