import { HttpError } from './http.js'

// Workspaces do app: cada um tem suas jornadas e baterias.
const WORKSPACES = ['solar', 'tv']

export function parseWorkspace(valor) {
  if (!WORKSPACES.includes(valor)) throw new HttpError(400, 'Workspace inválido.')
  return valor
}
