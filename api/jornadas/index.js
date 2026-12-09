import { route } from '../../server/http.js'
import { requireAdmin, requireUser } from '../../server/session.js'
import { criar, listar, parseJornada } from '../../server/jornadas.js'
import { parseWorkspace } from '../../server/workspace.js'

export default route({
  async GET(req, res) {
    requireUser(req)
    res.json({ jornadas: await listar(parseWorkspace(req.query.workspace)) })
  },
  async POST(req, res) {
    const user = await requireAdmin(req)
    const workspace = parseWorkspace(req.body?.workspace)
    res.status(201).json({ jornada: await criar(parseJornada(req.body), workspace, user) })
  },
})
