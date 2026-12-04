import { useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { Icon } from '../../components/Icon'
import { api } from '../../lib/api'
import type { ShopInfo } from '../../lib/types'

export function useShop() {
  return useQuery({ queryKey: ['shop'], queryFn: () => api.get<ShopInfo>('/api/public/shop'), staleTime: 60_000 })
}

/** お客さんの画面の枠。上にお店の名前と電話、下に営業時間と連絡先（ページの最後に残る用事＝相談したいとき） */
export function PublicLayout({ children, wide }: { children: ReactNode; wide?: boolean }) {
  const { data: shop } = useShop()
  return (
    <div className="public">
      <header className="pub-header">
        <div className={`pub-inner pub-header-row ${wide ? 'wide' : ''}`}>
          <Link to="/" className="pub-brand">{shop?.shop_name ?? ''}</Link>
          <nav className="pub-nav" aria-label="お店のページの案内">
            {wide && <><a href="#menu">メニュー</a><a href="#staff">スタッフ</a><a href="#access">営業時間・場所</a></>}
            {shop?.phone && (
              <a className="pub-phone" href={`tel:${shop.phone.replace(/-/g, '')}`}>
                <Icon name="phone" size={16} /> <span>{shop.phone}</span>
              </a>
            )}
            {wide && <Link to="/reserve" className="btn btn-primary btn-sm">Web 予約</Link>}
          </nav>
        </div>
      </header>
      <main className={`pub-inner pub-main ${wide ? 'wide' : ''}`}>{children}</main>
      {shop && (
        <footer className="pub-footer">
          <div className={`pub-inner pub-footer-grid ${wide ? 'wide' : ''}`}>
            <div>
              <p className="pub-footer-name">{shop.shop_name}</p>
              {shop.address && <p>{shop.address}</p>}
              {shop.phone && <p>電話 <a href={`tel:${shop.phone.replace(/-/g, '')}`}>{shop.phone}</a>（お電話でもご予約いただけます）</p>}
            </div>
            <div>
              <p className="pub-footer-title">営業時間</p>
              <table className="hours-table">
                <tbody>
                  {shop.hours.map((h) => (
                    <tr key={h.weekday}><th>{h.label}</th><td>{h.closed ? '定休日' : `${h.open}〜${h.close}`}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </footer>
      )}
    </div>
  )
}
