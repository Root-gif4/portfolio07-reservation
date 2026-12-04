import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { Icon } from '../../components/Icon'
import { Card, ConfirmDialog, ErrorBox, Loading, PageHeader, Price, StatusBadge, useToast } from '../../components/ui'
import { api } from '../../lib/api'
import { dateTime, range } from '../../lib/format'
import type { BookingDetail as Detail, ShopBooking, Status } from '../../lib/types'

const REFRESH = ['today', 'calendar', 'bookings', 'booking', 'availability']

function useStatus(onDone?: () => void) {
  const qc = useQueryClient()
  const toast = useToast()
  return useMutation({
    mutationFn: ({ b, status, sendMail }: { b: ShopBooking; status: Status; sendMail?: boolean }) =>
      api.patch<Detail>(`/api/admin/bookings/${b.id}/status`, { status, version: b.version, send_mail: sendMail ?? true }),
    onSuccess: (d) => {
      REFRESH.forEach((k) => void qc.invalidateQueries({ queryKey: [k] }))
      toast('success', `「${d.customer_name} 様」を${d.status_label}にしました`)
      onDone?.()
    },
    onError: (e) => toast('error', e.message),
  })
}

/** 一覧・今日の予約から、来店・無断キャンセルをすぐ記録するボタン */
export function QuickStatus({ booking }: { booking: ShopBooking }) {
  const m = useStatus()
  if (booking.status !== 'booked') return null
  return (
    <span className="quick">
      <button type="button" className="btn btn-sm" disabled={m.isPending} onClick={() => m.mutate({ b: booking, status: 'visited' })}
        aria-label={`${booking.customer_name} 様を来店済みにする`}>来店</button>
      <button type="button" className="btn btn-sm btn-quiet" disabled={m.isPending} onClick={() => m.mutate({ b: booking, status: 'no_show' })}
        aria-label={`${booking.customer_name} 様を無断キャンセルにする`}>無断キャンセル</button>
    </span>
  )
}

export function BookingDetail() {
  const id = Number(useParams().id)
  const navigate = useNavigate()
  const { data: b, isLoading, error } = useQuery({ queryKey: ['booking', id], queryFn: () => api.get<Detail>(`/api/admin/bookings/${id}`) })
  const [canceling, setCanceling] = useState(false)
  const [sendMail, setSendMail] = useState(true)
  const status = useStatus(() => setCanceling(false))

  if (isLoading) return <Loading />
  if (error || !b) return <ErrorBox error={error ?? new Error('予約が見つかりません。')} />
  const latest = b.events.length - 1

  return (
    <>
      <Link to="/admin/bookings" className="back"><Icon name="back" size={16} /> 予約の一覧へ</Link>
      <PageHeader title={`${b.customer_name} 様の予約`} description={`予約番号 ${b.number}・${b.source === 'web' ? 'Web で受付' : 'お店で登録'}`}
        actions={<>
          {b.status === 'booked' && <button type="button" className="btn" onClick={() => navigate(`/admin/bookings/${b.id}/edit`)}><Icon name="edit" /> 変更</button>}
          {b.status === 'booked' && <button type="button" className="btn btn-danger-outline" onClick={() => setCanceling(true)}>取り消す</button>}
        </>} />
      <ErrorBox error={status.error} />
      <div className="grid-2 wide-left">
        <div className="stack">
          <Card title="予約の内容">
            <dl className="dl">
              <dt>状態</dt><dd><StatusBadge status={b.status} /> {b.status === 'canceled' && <span className="muted small">（{b.canceled_by === 'customer' ? 'お客様が取り消し' : 'お店で取り消し'}）</span>}</dd>
              <dt>日時</dt><dd className="big">{range(b.start_at, b.end_at)}</dd>
              <dt>メニュー</dt><dd>{b.menu.name}・<Price value={b.menu.price} /></dd>
              <dt>担当</dt><dd>{b.staff.name}{b.nominated ? '（指名）' : '（指名なし）'}</dd>
              <dt>お名前</dt><dd>{b.customer_name}{b.customer_kana && `（${b.customer_kana}）`}</dd>
              <dt>電話</dt><dd><a href={`tel:${b.phone.replace(/-/g, '')}`}>{b.phone}</a></dd>
              <dt>メール</dt><dd>{b.email || '—'}</dd>
              <dt>ご要望</dt><dd className="pre">{b.request_note || '—'}</dd>
              <dt>お店のメモ</dt><dd className="pre">{b.staff_memo || '—'}</dd>
              <dt>前日のお知らせ</dt><dd>{b.reminder_sent_at ? `${dateTime(b.reminder_sent_at)}に送信` : b.email ? 'まだ（前日の夕方に自動で送ります）' : 'メールがないので送りません'}</dd>
            </dl>
            {(b.status === 'booked' || b.status === 'visited' || b.status === 'no_show') && (
              <div className="status-actions">
                <span className="muted small">状態を記録：</span>
                {(['visited', 'no_show', 'booked'] as Status[]).filter((s) => s !== b.status).map((s) => (
                  <button key={s} type="button" className="btn btn-sm" disabled={status.isPending} onClick={() => status.mutate({ b, status: s })}>
                    {s === 'visited' ? '来店済みにする' : s === 'no_show' ? '無断キャンセルにする' : '予約済みに戻す'}
                  </button>
                ))}
              </div>
            )}
            {b.status === 'canceled' && (
              <div className="status-actions">
                <button type="button" className="btn btn-sm" disabled={status.isPending} onClick={() => status.mutate({ b, status: 'booked' })}>取り消しを元に戻す</button>
                <span className="muted small">（その時間がまだ空いているときだけ戻せます）</span>
              </div>
            )}
          </Card>
        </div>
        <div className="stack">
          <Card title="経過（古い順）">
            <ol className="timeline">
              {b.events.map((e, i) => (
                <li key={i}>
                  <span className="dot" />
                  <div>
                    <p>{i === latest && <span className="badge latest">最新</span>} {e.summary}</p>
                    <p className="muted small">{dateTime(e.at)}・{e.actor}</p>
                  </div>
                </li>
              ))}
            </ol>
          </Card>
          <Card title="送ったメール">
            {b.mails.length ? (
              <ul className="plain-list">
                {b.mails.map((m, i) => (
                  <li key={i}><span className={m.ok ? '' : 'danger'}>{m.ok ? '送信' : '送れませんでした'}</span>・{m.kind}<span className="muted small">　{dateTime(m.at)}</span></li>
                ))}
              </ul>
            ) : <p className="muted small">まだ送っていません。</p>}
          </Card>
        </div>
      </div>
      <ConfirmDialog open={canceling} title="予約を取り消す" danger confirmLabel="取り消す" busy={status.isPending}
        message={<>
          <p>{range(b.start_at, b.end_at)}・{b.customer_name} 様の予約を取り消します。</p>
          {b.email && <label className="check"><input type="checkbox" checked={sendMail} onChange={(e) => setSendMail(e.target.checked)} /> お客様に取り消しのメールを送る</label>}
        </>}
        onConfirm={() => status.mutate({ b, status: 'canceled', sendMail })} onClose={() => setCanceling(false)} />
    </>
  )
}
