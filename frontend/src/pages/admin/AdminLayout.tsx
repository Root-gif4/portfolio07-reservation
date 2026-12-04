import { useState } from 'react'
import { Navigate, NavLink, Outlet, useLocation } from 'react-router'
import { Icon } from '../../components/Icon'
import { Loading } from '../../components/ui'
import { useAuth } from '../../lib/auth'

interface NavItem { to: string; label: string; icon: string; ownerOnly?: boolean }

const GROUPS: { title: string; items: NavItem[] }[] = [
  {
    title: '予約',
    items: [
      { to: '/admin', label: '今日の予約', icon: 'clock' },
      { to: '/admin/calendar', label: 'カレンダー', icon: 'calendar' },
      { to: '/admin/bookings', label: '予約の一覧', icon: 'list' },
      { to: '/admin/time-offs', label: 'スタッフの休み', icon: 'off' },
    ],
  },
  {
    title: 'お店の設定（店長）',
    items: [
      { to: '/admin/menus', label: 'メニュー', icon: 'edit', ownerOnly: true },
      { to: '/admin/staff', label: 'スタッフ', icon: 'users', ownerOnly: true },
      { to: '/admin/settings', label: '営業時間・予約の決まり', icon: 'settings', ownerOnly: true },
    ],
  },
]

/** 管理画面の枠：左にメニュー（240px・今いる所を塗る）、右にページ名 → 説明 → 作業。スマホは「メニュー」で開閉 */
export function AdminLayout() {
  const { me, loading, logout } = useAuth()
  const [open, setOpen] = useState(false)
  const location = useLocation()
  if (loading) return <div className="center-page"><Loading /></div>
  if (!me) return <Navigate to="/admin/login" replace />

  return (
    <div className={`shell ${open ? 'nav-open' : ''}`}>
      <aside className="sidebar" aria-label="メニュー">
        <div className="brand">
          <img src="/favicon.svg" alt="" width={28} height={28} />
          <div><strong>予約の管理</strong><span>お店用</span></div>
        </div>
        <nav>
          {GROUPS.map((g) => {
            const items = g.items.filter((i) => !i.ownerOnly || me.is_owner)
            if (!items.length) return null
            return (
              <div key={g.title} className="nav-group">
                <p className="nav-title">{g.title}</p>
                {items.map((i) => (
                  <NavLink key={i.to} to={i.to} end={i.to === '/admin'} onClick={() => setOpen(false)}
                    className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
                    <Icon name={i.icon} /> {i.label}
                  </NavLink>
                ))}
              </div>
            )
          })}
        </nav>
        <div className="sidebar-foot">
          <div className="me">
            <div className="avatar" aria-hidden="true">{me.name.slice(0, 1)}</div>
            <div><strong>{me.name}</strong><span>{me.role_label}</span></div>
          </div>
          <button type="button" className="nav-link" onClick={() => void logout()}><Icon name="logout" /> ログアウト</button>
        </div>
      </aside>
      <div className="main">
        <header className="topbar">
          <button type="button" className="btn btn-sm" onClick={() => setOpen(!open)} aria-expanded={open}>
            <Icon name="menu" size={16} /> メニュー
          </button>
          <span className="topbar-title">予約の管理</span>
        </header>
        <main key={location.pathname} className="content"><Outlet /></main>
      </div>
      {open && <div className="nav-backdrop" onClick={() => setOpen(false)} />}
    </div>
  )
}
