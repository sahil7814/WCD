import { useState } from 'react'
import { NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { BarChart3, FileUp, PieChart, ClipboardPlus, Database, FileText, History, KeyRound, LogOut, Menu, ShieldCheck, Users } from 'lucide-react'
import { AppProvider, ROLE_LABEL, useApp } from './auth.jsx'
import Login from './pages/Login.jsx'
import Dashboard from './pages/Dashboard.jsx'
import SurveyForm from './pages/SurveyForm.jsx'
import Submissions from './pages/Submissions.jsx'
import Masters from './pages/Masters.jsx'
import UsersPage from './pages/Users.jsx'
import Reports from './pages/Reports.jsx'
import Import from './pages/Import.jsx'
import Audit from './pages/Audit.jsx'
import Account from './pages/Account.jsx'

const NAV = [
  { to: '/dashboard', label: 'Dashboard', icon: BarChart3, roles: ['SUPERADMIN', 'ADMIN', 'COLLECTOR'] },
  { to: '/survey/new', label: 'New Survey Entry', icon: ClipboardPlus, roles: ['SUPERADMIN', 'COLLECTOR'] },
  { to: '/reports', label: 'Reports', icon: PieChart, roles: ['SUPERADMIN', 'ADMIN', 'COLLECTOR'] },
  { to: '/submissions', label: 'Survey Records', icon: FileText, roles: ['SUPERADMIN', 'ADMIN', 'COLLECTOR'] },
  { group: 'Administration', roles: ['SUPERADMIN'] },
  { to: '/users', label: 'Users & Roles', icon: Users, roles: ['SUPERADMIN'] },
  { to: '/masters', label: 'Master Data', icon: Database, roles: ['SUPERADMIN'] },
  { to: '/import', label: 'Import from Excel', icon: FileUp, roles: ['SUPERADMIN'] },
  { to: '/audit', label: 'Audit Log', icon: History, roles: ['SUPERADMIN'] },
  { group: 'Account', roles: ['SUPERADMIN', 'ADMIN', 'COLLECTOR'] },
  { to: '/account', label: 'Change Password', icon: KeyRound, roles: ['SUPERADMIN', 'ADMIN', 'COLLECTOR'] }
]

function Shell({ children }) {
  const { user, logout } = useApp()
  const [open, setOpen] = useState(false)
  const loc = useLocation()
  return (
    <div className="shell">
      <aside className={`side ${open ? 'open' : ''}`} onClick={() => setOpen(false)}>
        <div className="brand">
          <img src="/hplogo.jpg" alt="Himachal Pradesh" />
          <div><b>Women &amp; Child Development</b><span>Himachal Pradesh · Survey Portal</span></div>
        </div>
        <nav className="nav">
          {NAV.filter((n) => n.roles.includes(user.role)).map((n) => n.group
            ? <div key={n.group} className="nav-label">{n.group}</div>
            : <NavLink key={n.to} to={n.to}><n.icon size={18} />{n.label}</NavLink>)}
        </nav>
        <div className="me">
          <b style={{ color: '#fff' }}>{user.full_name}</b><br />
          <span style={{ opacity: .8 }}>{ROLE_LABEL[user.role]}{user.district ? ` · ${user.district}` : ''}</span>
          <button className="btn sm" style={{ marginTop: 10, width: '100%', justifyContent: 'center' }} onClick={logout}><LogOut size={14} />Sign out</button>
        </div>
      </aside>
      <div className="main">
        <header className="top">
          <button className="btn ghost menu-btn" onClick={() => setOpen(true)} aria-label="Menu"><Menu /></button>
          <div className="row"><ShieldCheck size={18} color="#157f5b" /><span className="muted">Directorate of Women &amp; Child Development, Himachal Pradesh</span></div>
          <span className="chip blue">{ROLE_LABEL[user.role]}{user.district ? ` – ${user.district}` : ''}</span>
        </header>
        <main className="content" key={loc.pathname}>{children}</main>
      </div>
    </div>
  )
}

function Guard({ roles, children }) {
  const { user } = useApp()
  return roles.includes(user.role) ? children : <Navigate to="/dashboard" replace />
}

function Routed() {
  const { user, ready, toast } = useApp()
  if (!ready) return <div className="empty">Loading…</div>
  if (!user) return <Login />
  if (user.must_change_password) return <Shell><Account /></Shell>
  const SA = ['SUPERADMIN'], ENTRY = ['SUPERADMIN', 'COLLECTOR']
  return (
    <>
      <Shell>
        <Routes>
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/survey/new" element={<Guard roles={ENTRY}><SurveyForm /></Guard>} />
          <Route path="/survey/:id/edit" element={<Guard roles={ENTRY}><SurveyForm /></Guard>} />
          <Route path="/reports" element={<Reports />} />
          <Route path="/submissions" element={<Submissions />} />
          <Route path="/users" element={<Guard roles={SA}><UsersPage /></Guard>} />
          <Route path="/masters" element={<Guard roles={SA}><Masters /></Guard>} />
          <Route path="/import" element={<Guard roles={SA}><Import /></Guard>} />
          <Route path="/audit" element={<Guard roles={SA}><Audit /></Guard>} />
          <Route path="/account" element={<Account />} />
          <Route path="*" element={<Navigate to="/dashboard" replace />} />
        </Routes>
      </Shell>
      {toast && <div className={`toast ${toast.kind === 'err' ? 'err' : ''}`}>{toast.msg}</div>}
    </>
  )
}

export default function App() { return <AppProvider><Routed /></AppProvider> }
