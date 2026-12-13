import { route } from '../../server/http.js'
import { requireUser } from '../../server/session.js'
import { adicionarPrint, listarPrints, obterPrint, removerPrint } from '../../server/prints.js'

// Prints de uma validação em andamento (vários por passo).
//   GET    ?execucaoId=X              -> { prints: [{ id, passoId }] } na ordem de envio
//   GET    ?execucaoId=X&printId=Y    -> imagem
//   POST   { execucaoId, passoId, tipo, imagemBase64 } -> { id }
//   DELETE ?execucaoId=X&printId=Y
export default route({
  async GET(req, res) {
    requireUser(req)
    const { execucaoId, printId } = req.query
    if (!printId) return res.json({ prints: await listarPrints(execucaoId) })
    const { imagem, tipo } = await obterPrint(execucaoId, printId)
    res.setHeader('Content-Type', tipo)
    res.setHeader('Cache-Control', 'no-store')
    res.status(200).send(imagem)
  },
  async POST(req, res) {
    const user = requireUser(req)
    res.status(201).json({ id: await adicionarPrint(req.body, user) })
  },
  async DELETE(req, res) {
    const user = requireUser(req)
    await removerPrint(req.query.execucaoId, req.query.printId, user)
    res.json({ ok: true })
  },
})
