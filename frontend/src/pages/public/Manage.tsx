import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useParams } from 'react-router'
import { SlotPicker, type Picked } from '../../components/SlotPicker'
import { ConfirmDialog, ErrorBox, Loading, Price, StatusBadge, useToast } from '../../components/ui'
import { api } from '../../lib/api'
import { dateTime, dayLabel, range } from '../../lib/format'
import type { PublicBooking } from '../../lib/types'
import { PublicLayout, useShop } from './PublicLayout'

/** メールのリンクから開く：予約の確認・日時の変更・取り消し */
export function Manage() {
  const token = useParams().token ?? ''
  const qc = useQueryClient()
  const toast = useToast()
  const { data: shop } = useShop()
  const key = ['my-booking', token]
  const { data: b, isLoading, error } = useQuery({ queryKey: key, queryFn: () => api.get<PublicBooking>(`/api/public/bookings/${token}`) })
  const [changing, setChanging] = useState(false)
  const [keepStaff, setKeepStaff] = useState(true)
  const [slot, setSlot] = useState<Picked | null>(null)
  const [canceling, setCanceling] = useState(false)

  const change = useMutation({
    mutationFn: () => api.put<PublicBooking>(`/api/public/bookings/${token}`, {
      staff_id: keepStaff && b?.nominated ? b.staff.id : null, start_at: `${slot!.date}T${slot!.time}`,
    }),
    onSuccess: (nb) => {
      qc.setQueryData(key, nb)
      void qc.invalidateQueries({ queryKey: ['availability'] })
      setChanging(false); setSlot(null)
      toast('success', '予約を変更しました。確認のメールを送りました。')
    },
  })
  const cancel = useMutation({
    mutationFn: () => api.post<PublicBooking>(`/api/public/bookings/${token}/cancel`),
    onSuccess: (nb) => { qc.setQueryData(key, nb); setCanceling(false); toast('success', '予約を取り消しました。') },
    onError: () => setCanceling(false),
  })

  if (isLoading) return <PublicLayout><Loading /></PublicLayout>
  if (error || !b) return <PublicLayout><h1>予約の確認</h1><ErrorBox error={error ?? new Error('予約が見つかりません。')} /></PublicLayout>

  return (
    <PublicLayout>
      <div className="pub-intro">
        <h1>予約の確認</h1>
        <p className="muted">予約番号 {b.number}</p>
      </div>
      <ErrorBox error={change.error ?? cancel.error} />
      <dl className="summary">
        <dt>状態</dt><dd><StatusBadge status={b.status} /></dd>
        <dt>日時</dt><dd>{range(b.start_at, b.end_at)}</dd>
        <dt>メニュー</dt><dd>{b.menu.name}</dd>
        <dt>担当</dt><dd>{b.staff.name}{b.nominated ? '（ご指名）' : '（指名なし）'}</dd>
        <dt>料金</dt><dd><Price value={b.menu.price} /></dd>
        <dt>お名前</dt><dd>{b.customer_name} 様</dd>
      </dl>

      {b.status === 'booked' && (b.can_modify ? (
        <>
          <p className="muted small">{dateTime(b.deadline)}まで、このページから変更・取り消しができます。</p>
          {!changing ? (
            <div className="row-actions-left">
              <button type="button" className="btn btn-primary" onClick={() => setChanging(true)}>日時を変える</button>
              <button type="button" className="btn btn-danger-outline" onClick={() => setCanceling(true)}>予約を取り消す</button>
            </div>
          ) : (
            <section className="change-box" aria-labelledby="h-change">
              <h2 id="h-change" className="step-title">新しい日時を選んでください</h2>
              {b.nominated && (
                <label className="check"><input type="checkbox" checked={keepStaff} onChange={(e) => { setKeepStaff(e.target.checked); setSlot(null) }} /> 担当は {b.staff.name} のまま（外すと、空いているスタッフから選べます）</label>
              )}
              <SlotPicker menuIds={b.items.map((i) => i.menu_id)} staffId={keepStaff && b.nominated ? b.staff.id : null} value={slot} onChange={setSlot}
                maxDays={shop?.days_ahead} />
              <div className="step-actions">
                <button type="button" className="btn" onClick={() => { setChanging(false); setSlot(null) }}>やめる</button>
                <button type="button" className="btn btn-primary" disabled={!slot || change.isPending} onClick={() => change.mutate()}>
                  {slot ? `${dayLabel(slot.date)} ${slot.time}〜に変更する` : '日時を選んでください'}
                </button>
              </div>
            </section>
          )}
        </>
      ) : (
        <div className="alert alert-info">
          予約の{shop?.cancel_hours ?? 24}時間前を過ぎたため、ここからは変更・取り消しができません。
          {shop?.phone && <> お手数ですが、お電話（<a href={`tel:${shop.phone.replace(/-/g, '')}`}>{shop.phone}</a>）でご連絡ください。</>}
        </div>
      ))}
      {b.status === 'canceled' && <p>この予約は取り消しました。またのご予約をお待ちしております。</p>}

      <ConfirmDialog open={canceling} title="予約を取り消す" danger confirmLabel="取り消す" busy={cancel.isPending}
        message={<p>{range(b.start_at, b.end_at)}の予約を取り消します。取り消したあとは元に戻せません。</p>}
        onConfirm={() => cancel.mutate()} onClose={() => setCanceling(false)} />
    </PublicLayout>
  )
}
