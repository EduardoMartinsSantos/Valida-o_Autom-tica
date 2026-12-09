import { WORKSPACES } from '../workspaces.js'

function GearIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  )
}

function HomeIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 9.5 12 3l9 6.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z" />
    </svg>
  )
}

const ITEMS = [
  { id: 'inicio', label: 'Início', Icon: HomeIcon },
  { id: 'configuracoes', label: 'Configurações', Icon: GearIcon, adminOnly: true },
]

function LogoutIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" />
    </svg>
  )
}

export default function Sidebar({ active, onNavigate, user, onLogout, workspace, onWorkspace }) {
  return (
    <nav className="sidebar" aria-label="Menu principal">
      <div className="sidebar-brand">MOps</div>
      {ITEMS.filter((item) => !item.adminOnly || user.admin).map(({ id, label, Icon }) => (
        <button
          key={id}
          type="button"
          className={`sidebar-item${active === id ? ' active' : ''}`}
          onClick={() => onNavigate(id)}
          title={label}
          aria-label={label}
          aria-current={active === id ? 'page' : undefined}
        >
          <Icon />
        </button>
      ))}
      <div className="sidebar-workspaces" role="group" aria-label="Workspace">
        {WORKSPACES.map((w) => (
          <button
            key={w.id}
            type="button"
            className={`sidebar-workspace${workspace === w.id ? ' active' : ''}`}
            onClick={() => onWorkspace(w.id)}
            aria-pressed={workspace === w.id}
            title={`Workspace ${w.nome}`}
          >
            {w.nome}
          </button>
        ))}
      </div>
      <button
        type="button"
        className="sidebar-item sidebar-logout"
        onClick={onLogout}
        title={`Sair (${user.name ?? user.email})`}
        aria-label="Sair"
      >
        <LogoutIcon />
      </button>
    </nav>
  )
}
