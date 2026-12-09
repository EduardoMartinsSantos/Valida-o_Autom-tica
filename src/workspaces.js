// Workspaces do app: cada um tem suas jornadas e baterias (o servidor valida os mesmos ids).
export const WORKSPACES = [
  { id: 'solar', nome: 'Solar' },
  { id: 'tv', nome: 'TV' },
]

export const nomeWorkspace = (id) => WORKSPACES.find((w) => w.id === id)?.nome ?? id
