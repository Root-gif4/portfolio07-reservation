import { Link } from 'react-router'
import { Icon } from '../../components/Icon'
import { ErrorBox, Loading, Price } from '../../components/ui'
import { longDay, minutesLabel } from '../../lib/format'
import type { MenuItem, ShopInfo } from '../../lib/types'
import { PublicLayout, useShop } from './PublicLayout'

/** 営業時間をまとめて書く：「月・水〜金 10:00〜19:00／土・日 9:00〜19:00」 */
export function hoursSummary(hours: ShopInfo['hours']): { open: string[]; closed: string } {
  const groups: { time: string; days: string[] }[] = []
  for (const h of hours) {
    if (h.closed) continue
    const time = `${h.open}〜${h.close}`
    const g = groups.find((x) => x.time === time)
    if (g) g.days.push(h.label)
    else groups.push({ time, days: [h.label] })
  }
  return {
    open: groups.map((g) => `${g.days.join('・')} ${g.time}`),
    closed: hours.filter((h) => h.closed).map((h) => h.label).join('・'),
  }
}

/** 写真（見本の画像は AI で作ったイメージ。本物の写真に差し替えるときは public/images の同じ名前で置きかえる） */
const PHOTOS = {
  entrance: { src: '/images/salon-entrance.jpg', alt: 'お店の入口。白い壁に木の扉、入口の横に素焼きの鉢の観葉植物' },
  interior: { src: '/images/salon-interior.jpg', alt: '店内のセット面。鏡と椅子が並ぶ明るい席' },
  hands: { src: '/images/salon-hands.jpg', alt: 'ハサミとコームで髪をカットしている手元' },
}

function Photo({ photo, className = '' }: { photo: { src: string; alt: string }; className?: string }) {
  return (
    <figure className={`site-photo ${className}`}>
      <img src={photo.src} alt={photo.alt} width={1200} height={800} loading="lazy" decoding="async" />
    </figure>
  )
}

/** お店の紹介ページ（ホームページ）。どのお店か → 何ができるか → 予約する、を最初に見せる。下にメニューと料金・スタッフ・営業時間とアクセス */
export function Home() {
  const { data: shop, isLoading, error } = useShop()
  if (isLoading) return <PublicLayout><Loading /></PublicLayout>
  if (error || !shop) return <PublicLayout><ErrorBox error={error ?? new Error('お店の情報を読み込めませんでした。')} /></PublicLayout>

  const hours = hoursSummary(shop.hours)
  const lead = shop.intro.split('\n')[0]
  const rest = shop.intro.split('\n').slice(1).join('\n')
  const mains = shop.menus.filter((m) => !m.addon)
  const addons = shop.menus.filter((m) => m.addon)
  const tel = shop.phone.replace(/-/g, '')

  return (
    <PublicLayout wide>
      <section className="site-hero" aria-labelledby="h-shop">
        <div className="site-hero-text">
        <p className="site-kind">美容室</p>
        <h1 id="h-shop">{shop.shop_name}</h1>
        {lead && <p className="site-lead">{lead}</p>}
        <dl className="site-facts">
          <dt>営業時間</dt><dd>{hours.open.map((t) => <span key={t}>{t}</span>)}</dd>
          {hours.closed && <><dt>定休日</dt><dd>{hours.closed}曜日</dd></>}
          {shop.address && <><dt>場所</dt><dd>{shop.address}</dd></>}
        </dl>
        <div className="site-actions">
          <Link to="/reserve" className="btn btn-primary btn-lg">Web で予約する</Link>
          {shop.phone && <a href={`tel:${tel}`} className="btn btn-lg"><Icon name="phone" size={18} /> 電話で予約する</a>}
        </div>
        <p className="muted small">Web 予約は {shop.days_ahead} 日先まで、いつでも受け付けています。空いている時間を見て、そのまま予約できます。</p>
        </div>
        <figure className="site-photo site-hero-photo">
          <img src={PHOTOS.entrance.src} alt={PHOTOS.entrance.alt} width={1200} height={800} fetchPriority="high" />
        </figure>
      </section>

      {rest && (
        <section className="site-section site-split" aria-labelledby="h-about">
          <div>
            <h2 id="h-about">お店について</h2>
            <p className="pre">{rest}</p>
          </div>
          <Photo photo={PHOTOS.interior} />
        </section>
      )}

      <section className="site-section" aria-labelledby="h-menu" id="menu">
        <h2 id="h-menu">メニューと料金</h2>
        <p className="muted small">料金はすべて税込です。時間はおおよその目安です。</p>
        <MenuTable title="メニュー" menus={mains} />
        {addons.length > 0 && (
          <MenuTable title="追加メニュー" note="ほかのメニューと一緒にも、これだけでもご予約いただけます" menus={addons} />
        )}
      </section>

      {shop.staff.length > 0 && (
        <section className="site-section" aria-labelledby="h-staff" id="staff">
          <h2 id="h-staff">スタッフ</h2>
          <Photo photo={PHOTOS.hands} className="site-photo-wide" />
          <ul className="site-staff">
            {shop.staff.map((s) => (
              <li key={s.id}>
                <div>
                  <strong>{s.name}</strong>
                  {s.profile && <p className="muted small">{s.profile}</p>}
                </div>
                <Link to={`/reserve?staff=${s.id}`} className="btn btn-sm">指名して予約</Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="site-section" aria-labelledby="h-access" id="access">
        <h2 id="h-access">営業時間・場所</h2>
        <div className="site-access">
          <table className="hours-table big">
            <tbody>
              {shop.hours.map((h) => <tr key={h.weekday}><th>{h.label}</th><td>{h.closed ? '定休日' : `${h.open}〜${h.close}`}</td></tr>)}
            </tbody>
          </table>
          <div>
            {shop.address && <p>{shop.address}</p>}
            {shop.phone && <p>電話 <a href={`tel:${tel}`}>{shop.phone}</a></p>}
            {shop.closed_days.length > 0 && (
              <p className="small">臨時休業：{shop.closed_days.map((c) => `${longDay(c.date)}${c.note ? `（${c.note}）` : ''}`).join('、')}</p>
            )}
          </div>
        </div>
      </section>

      <p className="muted small photo-note">掲載している写真はイメージです。</p>
      <section className="site-section site-howto" aria-labelledby="h-howto">
        <h2 id="h-howto">予約の変更・取り消し</h2>
        <p>Web で予約すると、確認のメールが届きます。メールのリンクから、ご予約の {shop.cancel_hours} 時間前まで、日時の変更・取り消しができます。それより後は、お電話でご連絡ください。</p>
        <p><Link to="/reserve" className="btn btn-primary">Web で予約する</Link></p>
      </section>
    </PublicLayout>
  )
}

function MenuTable({ title, note, menus }: { title: string; note?: string; menus: MenuItem[] }) {
  return (
    <div className="menu-table">
      <h3>{title}{note && <span className="muted small">（{note}）</span>}</h3>
      <ul>
        {menus.map((m) => (
          <li key={m.id}>
            <div className="menu-table-main">
              <strong>{m.name}</strong>
              {m.description && <span className="muted small pre">{m.description}</span>}
            </div>
            <span className="menu-table-time muted small">{minutesLabel(m.duration_min)}</span>
            <Price value={m.price} tax={false} />
            <Link to={`/reserve?menu=${m.id}`} className="menu-table-link" aria-label={`${m.name}で予約する`}>予約</Link>
          </li>
        ))}
      </ul>
    </div>
  )
}
