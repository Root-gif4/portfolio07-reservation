import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { Icon } from '../../components/Icon'
import { Card, Empty, ErrorBox, Loading, PageHeader, StatusBadge } from '../../components/ui'
import { api } from '../../lib/api'
import { jstParts, longDay } from '../../lib/format'
import type { TodayData } from '../../lib/types'
import { QuickStatus } from './BookingDetail'

/** 今日の予約：上に件数、下に今日の予約を時間順。来店・無断キャンセルをその場で記録できる */
export function Today() {
  const { data, isLoading, error } = useQuery({ queryKey: ['today'], queryFn: () => api.get<TodayData>('/api/admin/today') })
  return (
    <>
      <PageHeader title="今日の予約" description={data ? `${longDay(data.today)}・営業 ${data.hours}` : undefined}
        actions={<Link to="/admin/bookings/new" className="btn btn-primary"><Icon name="plus" /> 電話の予約を登録</Link>} />
      {isLoading && <Loading />}
      <ErrorBox error={error} />
      {data && (
        <>
          {data.mail_failed > 0 && (
            <div className="alert alert-error" role="alert">
              <Icon name="mail" /> この 7 日間に、送れなかったメールが {data.mail_failed} 件あります。お客様の連絡先を確かめ、必要ならお電話してください。
            </div>
          )}
          <div className="count-strip">
            <div><p className="count-label">今日</p><p className="count-value">{data.counts.today}<small>件</small></p></div>
            <div><p className="count-label">明日</p><p className="count-value">{data.counts.tomorrow}<small>件</small></p></div>
            <div><p className="count-label">今週（月〜日）</p><p className="count-value">{data.counts.this_week}<small>件</small></p></div>
          </div>
          <Card title="今日の予約（時間順）" actions={<Link to="/admin/calendar" className="link">カレンダーで見る</Link>}>
            {data.items.length ? (
              <ul className="today-list">
                {data.items.map((b) => (
                  <li key={b.id} className={`st-row-${b.status}`}>
                    <span className="today-time">{jstParts(b.start_at).time}<small>〜{jstParts(b.end_at).time}</small></span>
                    <Link to={`/admin/bookings/${b.id}`} className="today-main">
                      <strong>{b.customer_name} 様</strong>
                      <span className="muted small">{b.menu.name}・担当 {b.staff.name}{b.nominated ? '（指名）' : ''}</span>
                      {b.request_note && <span className="small">ご要望：{b.request_note}</span>}
                    </Link>
                    <span className="today-side">
                      <StatusBadge status={b.status} />
                      <QuickStatus booking={b} />
                      {b.status === 'booked' && <Link to={`/admin/bookings/${b.id}/edit`} className="btn btn-sm" aria-label={`${b.customer_name} 様の予約を変更`}>変更</Link>}
                    </span>
                  </li>
                ))}
              </ul>
            ) : <Empty title="今日の予約はありません" />}
          </Card>
        </>
      )}
    </>
  )
}
