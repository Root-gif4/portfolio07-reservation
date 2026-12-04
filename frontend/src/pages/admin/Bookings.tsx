import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router'
import { Icon } from '../../components/Icon'
import { Card, Empty, ErrorBox, Loading, PageHeader, Pagination, StatusBadge } from '../../components/ui'
import { api } from '../../lib/api'
import { range, STATUS } from '../../lib/format'
import { useFilters } from '../../lib/hooks'
import type { AdminStaff, Page, ShopBooking, Status } from '../../lib/types'

const PER_PAGE = 30

/** 予約の一覧：名前・ふりがな・電話・予約番号で探し、状態・日付で絞り込む（条件は URL に残る） */
export function Bookings() {
  const [f, setF] = useFilters({ q: '', status: '', staff_id: '', date_from: '', date_to: '', page: '1' })
  const { data: staff = [] } = useQuery({ queryKey: ['staff'], queryFn: () => api.get<AdminStaff[]>('/api/admin/staff') })
  const navigate = useNavigate()
  const { data, isLoading, error } = useQuery({
    queryKey: ['bookings', f],
    queryFn: () => api.get<Page<ShopBooking>>('/api/admin/bookings', {
      q: f.q, status: f.status ? [f.status] : [], staff_id: f.staff_id, date_from: f.date_from, date_to: f.date_to, page: Number(f.page), per_page: PER_PAGE,
    }),
    placeholderData: (prev) => prev,
  })
  return (
    <>
      <PageHeader title="予約の一覧" description="新しい日時から順に並びます。電話で変更を受けたときは、お名前か電話番号で探して「変更」を押します。"
        actions={<Link to="/admin/bookings/new" className="btn btn-primary"><Icon name="plus" /> 電話の予約を登録</Link>} />
      <Card>
        <div className="filters">
          <label className="search">
            <Icon name="search" />
            <input type="search" placeholder="お名前・ふりがな・電話・予約番号" value={f.q} onChange={(e) => setF({ q: e.target.value })} aria-label="検索" />
          </label>
          <select value={f.status} onChange={(e) => setF({ status: e.target.value })} aria-label="状態">
            <option value="">状態：すべて</option>
            {(Object.keys(STATUS) as Status[]).map((s) => <option key={s} value={s}>{STATUS[s]}</option>)}
          </select>
          <select value={f.staff_id} onChange={(e) => setF({ staff_id: e.target.value })} aria-label="担当">
            <option value="">担当：全員</option>
            {staff.filter((s) => s.bookable).map((s) => <option key={s.id} value={s.id}>{s.name}{s.active ? '' : '（使用停止）'}</option>)}
          </select>
          <label className="date-filter">いつから<input type="date" value={f.date_from} onChange={(e) => setF({ date_from: e.target.value })} /></label>
          <label className="date-filter">いつまで<input type="date" value={f.date_to} onChange={(e) => setF({ date_to: e.target.value })} /></label>
        </div>
        <ErrorBox error={error} />
        {isLoading ? <Loading /> : data && (data.items.length === 0 ? <Empty title="予約が見つかりません">条件を変えてください。</Empty> : (
          <>
            <div className="table-wrap">
              <table className="table clickable">
                <thead><tr><th>日時</th><th>お名前</th><th>メニュー</th><th>担当</th><th>状態</th><th>受付</th><th aria-label="操作" /></tr></thead>
                <tbody>
                  {data.items.map((b) => (
                    <tr key={b.id} onClick={() => navigate(`/admin/bookings/${b.id}`)}>
                      <td className="nowrap">{range(b.start_at, b.end_at)}</td>
                      <td><Link to={`/admin/bookings/${b.id}`} onClick={(e) => e.stopPropagation()}>{b.customer_name}</Link><br /><span className="muted small">{b.number}・{b.phone}</span></td>
                      <td>{b.menu.name}</td>
                      <td>{b.staff.name}{b.nominated ? '（指名）' : ''}</td>
                      <td><StatusBadge status={b.status} /></td>
                      <td className="muted small">{b.source === 'web' ? 'Web' : 'お店'}</td>
                      <td className="row-actions">
                        {b.status === 'booked' && (
                          <Link to={`/admin/bookings/${b.id}/edit`} className="btn btn-sm" onClick={(e) => e.stopPropagation()}
                            aria-label={`${b.customer_name} 様の予約を変更`}>変更</Link>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={Number(f.page)} perPage={PER_PAGE} total={data.total} onChange={(p) => setF({ page: String(p) })} />
          </>
        ))}
      </Card>
    </>
  )
}
