import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { Icon } from '../../components/Icon'
import { SlotPicker, type Picked } from '../../components/SlotPicker'
import { Card, ErrorBox, Field, fieldErrors, Loading, PageHeader, Price, useToast } from '../../components/ui'
import { api } from '../../lib/api'
import { dayLabel, jstParts, minutesLabel } from '../../lib/format'
import type { AdminMenu, AdminStaff, BookingDetail } from '../../lib/types'

/** 電話などで受けた予約の登録と、予約の変更。左で入力、右で内容を確かめて確定する */
export function BookingForm() {
  const id = useParams().id ? Number(useParams().id) : null
  const { data: b, isLoading } = useQuery({ queryKey: ['booking', id], queryFn: () => api.get<BookingDetail>(`/api/admin/bookings/${id}`), enabled: !!id })
  if (id && (isLoading || !b)) return <Loading />
  return <Form key={id ?? 'new'} booking={b ?? null} />
}

function Form({ booking }: { booking: BookingDetail | null }) {
  const qc = useQueryClient()
  const toast = useToast()
  const navigate = useNavigate()
  const { data: menus = [] } = useQuery({ queryKey: ['menus'], queryFn: () => api.get<AdminMenu[]>('/api/admin/menus') })
  const { data: staff = [] } = useQuery({ queryKey: ['staff'], queryFn: () => api.get<AdminStaff[]>('/api/admin/staff') })
  const start = booking ? jstParts(booking.start_at) : null
  const [v, setV] = useState({
    menuIds: booking ? booking.items.map((i) => i.menu_id) : ([] as number[]), staffId: booking ? booking.staff.id : 0, nominated: booking?.nominated ?? false,
    name: booking?.customer_name ?? '', kana: booking?.customer_kana ?? '', phone: booking?.phone ?? '',
    email: booking?.email ?? '', note: booking?.request_note ?? '', memo: booking?.staff_memo ?? '', sendMail: true,
  })
  const [slot, setSlot] = useState<Picked | null>(start)
  const chosen = menus.filter((m) => v.menuIds.includes(m.id)).sort((a, b) => Number(a.addon) - Number(b.addon))
  const totalMin = chosen.reduce((a, m) => a + m.duration_min, 0)
  const totalPrice = chosen.reduce((a, m) => a + m.price, 0)
  const mainId = chosen.find((m) => !m.addon)?.id ?? 0
  const setMain = (id: number) => { setV({ ...v, menuIds: [...(id ? [id] : []), ...v.menuIds.filter((x) => menus.find((m) => m.id === x)?.addon)] }); setSlot(null) }
  const toggleAddon = (id: number) => { setV({ ...v, menuIds: v.menuIds.includes(id) ? v.menuIds.filter((x) => x !== id) : [...v.menuIds, id] }); setSlot(null) }
  const bookable = staff.filter((s) => s.active && s.bookable)
  const save = useMutation({
    mutationFn: () => {
      const body = {
        menu_ids: chosen.map((m) => m.id), staff_id: v.staffId || null, start_at: `${slot!.date}T${slot!.time}`, name: v.name,
        kana: v.kana, phone: v.phone, email: v.email, note: v.note, staff_memo: v.memo, send_mail: v.sendMail,
      }
      return booking
        ? api.put<BookingDetail>(`/api/admin/bookings/${booking.id}`, { ...body, nominated: !!v.staffId && v.nominated, version: booking.version })
        : api.post<BookingDetail>('/api/admin/bookings', { ...body, nominated: !!v.staffId && v.nominated })
    },
    onSuccess: (d) => {
      ;['today', 'calendar', 'bookings', 'booking', 'availability'].forEach((k) => void qc.invalidateQueries({ queryKey: [k] }))
      toast('success', booking ? '予約を変更しました' : `予約を登録しました（${d.number}）`)
      navigate(`/admin/bookings/${d.id}`)
    },
    onError: (e) => {
      if (fieldErrors(e).start_at) { setSlot(null); void qc.invalidateQueries({ queryKey: ['availability'] }) }
    },
  })
  const errs = fieldErrors(save.error)
  const submit = (e: FormEvent) => { e.preventDefault(); save.mutate() }

  return (
    <>
      <Link to={booking ? `/admin/bookings/${booking.id}` : '/admin/bookings'} className="back"><Icon name="back" size={16} /> 戻る</Link>
      <PageHeader title={booking ? '予約の変更' : '電話の予約を登録'}
        description={booking ? `予約番号 ${booking.number}・${booking.customer_name} 様。電話で変更を受けたときもここで直します（変更・取り消しの期限に関係なく変えられます）。` : '電話や店頭で受けた予約を入れます。お店からは、受付の締め切りに関係なく空いている時間に入れられます。'} />
      <form onSubmit={submit} className="entry-grid">
        <Card>
          <div className="form-stack">
            {!Object.keys(errs).length && <ErrorBox error={save.error} />}
            <div className="form-grid">
              <Field label="メニュー" error={errs.menu_ids}>{(id) => (
                <select id={id} value={mainId} onChange={(e) => setMain(Number(e.target.value))}>
                  <option value={0}>なし（追加メニューだけ）</option>
                  {menus.filter((m) => !m.addon).map((m) => <option key={m.id} value={m.id}>{m.name}（{minutesLabel(m.duration_min)}）{m.active ? '' : '・非公開'}</option>)}
                </select>
              )}</Field>
              <Field label="担当" error={errs.staff_id}>{(id) => (
                <select id={id} value={v.staffId} onChange={(e) => { setV({ ...v, staffId: Number(e.target.value) }); setSlot(null) }}>
                  <option value={0}>指名なし（空いている人）</option>
                  {bookable.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              )}</Field>
            </div>
            {v.staffId !== 0 && (
              <label className="check"><input type="checkbox" checked={v.nominated} onChange={(e) => setV({ ...v, nominated: e.target.checked })} /> お客様の指名</label>
            )}
            {menus.some((m) => m.addon) && (
              <fieldset className="fieldset">
                <legend>追加メニュー（いくつでも）</legend>
                <div className="check-row">
                  {menus.filter((m) => m.addon).map((m) => (
                    <label key={m.id} className="check"><input type="checkbox" checked={v.menuIds.includes(m.id)} onChange={() => toggleAddon(m.id)} /> {m.name}（{minutesLabel(m.duration_min)}）</label>
                  ))}
                </div>
              </fieldset>
            )}
            {chosen.length ? (
              <Field label="日時" required error={errs.start_at}>{() => (
                <SlotPicker mode="admin" menuIds={chosen.map((m) => m.id)} staffId={v.staffId || null} value={slot} onChange={setSlot}
                  excludeBookingId={booking?.id} />
              )}</Field>
            ) : <p className="muted small">メニューを選ぶと、空いている日時が出ます。</p>}
            <div className="form-grid">
              <Field label="お名前" required error={errs.name}>{(id) => <input id={id} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} required maxLength={50} />}</Field>
              <Field label="ふりがな" error={errs.kana}>{(id) => <input id={id} value={v.kana} onChange={(e) => setV({ ...v, kana: e.target.value })} maxLength={50} />}</Field>
              <Field label="電話番号" required error={errs.phone}>{(id) => <input id={id} type="tel" value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value })} required maxLength={20} />}</Field>
              <Field label="メールアドレス" error={errs.email} hint="入れると、確認と前日のお知らせのメールが届きます">{(id) => <input id={id} type="email" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} maxLength={254} />}</Field>
            </div>
            <Field label="ご要望" error={errs.note}>{(id) => <textarea id={id} value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} maxLength={500} rows={2} />}</Field>
            <Field label="お店のメモ（お客様には見えません）" error={errs.staff_memo}>{(id) => <textarea id={id} value={v.memo} onChange={(e) => setV({ ...v, memo: e.target.value })} maxLength={1000} rows={2} />}</Field>
          </div>
        </Card>
        <aside className="entry-side">
          <Card title="この内容で登録">
            <dl className="summary compact">
              <dt>日時</dt><dd>{slot ? `${dayLabel(slot.date)} ${slot.time}〜` : '未選択'}</dd>
              <dt>メニュー</dt><dd>{chosen.length ? <>{chosen.map((m) => m.name).join('＋')}<br /><Price value={totalPrice} />・{minutesLabel(totalMin)}</> : '未選択'}</dd>
              <dt>担当</dt><dd>{v.staffId ? `${staff.find((s) => s.id === v.staffId)?.name ?? ''}${v.nominated ? '（指名）' : ''}` : '指名なし'}</dd>
              <dt>お名前</dt><dd>{v.name || '—'}</dd>
            </dl>
            {v.email && (
              <label className="check"><input type="checkbox" checked={v.sendMail} onChange={(e) => setV({ ...v, sendMail: e.target.checked })} /> お客様に{booking ? '変更' : '確認'}のメールを送る</label>
            )}
            <button type="submit" className="btn btn-primary btn-block" disabled={!chosen.length || !slot || save.isPending}>
              {booking ? '変更を保存する' : '予約を登録する'}
            </button>
          </Card>
        </aside>
      </form>
    </>
  )
}
