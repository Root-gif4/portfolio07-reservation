import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { Card, ConfirmDialog, Empty, ErrorBox, Field, fieldErrors, Loading, PageHeader, useToast } from '../../components/ui'
import { api } from '../../lib/api'
import { useMe } from '../../lib/auth'
import { dateTime, halfHours, todayJst } from '../../lib/format'
import type { AdminStaff, TimeOff } from '../../lib/types'

/** スタッフの休み：入れた時間は予約の空きに出なくなる。スタッフは自分の分、店長は全員の分を入れられる */
export function TimeOffs() {
  const me = useMe()
  const qc = useQueryClient()
  const toast = useToast()
  const { data, isLoading, error } = useQuery({ queryKey: ['time-offs'], queryFn: () => api.get<TimeOff[]>('/api/admin/time-offs') })
  const { data: staff = [] } = useQuery({ queryKey: ['staff'], queryFn: () => api.get<AdminStaff[]>('/api/admin/staff') })
  const choices = staff.filter((s) => s.active && s.bookable && (me.is_owner || s.id === me.id))
  const [v, setV] = useState({ staffId: me.bookable ? me.id : 0, date: todayJst(), from: '10:00', to: '19:00', note: '' })
  const [removing, setRemoving] = useState<TimeOff | null>(null)
  const refresh = () => ['time-offs', 'calendar', 'availability'].forEach((k) => void qc.invalidateQueries({ queryKey: [k] }))
  const add = useMutation({
    mutationFn: () => api.post('/api/admin/time-offs', { staff_id: v.staffId, start_at: `${v.date}T${v.from}`, end_at: `${v.date}T${v.to}`, note: v.note }),
    onSuccess: () => { toast('success', '休みを入れました'); setV({ ...v, note: '' }); refresh() },
  })
  const del = useMutation({
    mutationFn: (o: TimeOff) => api.del(`/api/admin/time-offs/${o.id}`),
    onSuccess: () => { toast('success', '休みを消しました'); setRemoving(null); refresh() },
    onError: (e) => { toast('error', e.message); setRemoving(null) },
  })
  const errs = fieldErrors(add.error)
  const submit = (e: FormEvent) => { e.preventDefault(); add.mutate() }

  return (
    <>
      <PageHeader title="スタッフの休み" description="休みを入れた時間は、お客さんの予約の空きに出なくなります。予約が入っている時間は休みにできません。" />
      <div className="grid-2 wide-left">
        <Card title="これからの休み">
          <ErrorBox error={error} />
          {isLoading ? <Loading /> : data && (data.length ? (
            <ul className="plain-list">
              {data.map((o) => (
                <li key={o.id} className="row-between">
                  <span><strong>{o.staff.name}</strong>　{dateTime(o.start_at)}〜{dateTime(o.end_at).slice(-5)}{o.note && <span className="muted">（{o.note}）</span>}</span>
                  {o.can_delete && <button type="button" className="btn btn-sm btn-quiet" onClick={() => setRemoving(o)}>消す</button>}
                </li>
              ))}
            </ul>
          ) : <Empty title="休みは入っていません" />)}
        </Card>
        <Card title="休みを入れる" actions={<span className="muted small">「入れる」ですぐ反映</span>}>
          <form onSubmit={submit} className="form-stack">
            {!Object.keys(errs).length && <ErrorBox error={add.error} />}
            <Field label="スタッフ" required error={errs.staff_id}>{(id) => (
              <select id={id} value={v.staffId} onChange={(e) => setV({ ...v, staffId: Number(e.target.value) })} required>
                <option value={0} disabled>選んでください</option>
                {choices.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            )}</Field>
            <Field label="日付" required>{(id) => <input id={id} type="date" value={v.date} min={todayJst()} onChange={(e) => setV({ ...v, date: e.target.value })} required />}</Field>
            <div className="form-grid">
              <Field label="から" error={errs.start_at}>{(id) => <select id={id} value={v.from} onChange={(e) => setV({ ...v, from: e.target.value })}>{halfHours().map((t) => <option key={t}>{t}</option>)}</select>}</Field>
              <Field label="まで" error={errs.end_at}>{(id) => <select id={id} value={v.to} onChange={(e) => setV({ ...v, to: e.target.value })}>{halfHours().map((t) => <option key={t}>{t}</option>)}</select>}</Field>
            </div>
            <Field label="メモ（任意）">{(id) => <input id={id} value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} maxLength={100} placeholder="例：研修" />}</Field>
            <div><button type="submit" className="btn btn-primary" disabled={!v.staffId || add.isPending}>休みを入れる</button></div>
          </form>
        </Card>
      </div>
      <ConfirmDialog open={!!removing} title="休みを消す" confirmLabel="消す" busy={del.isPending}
        message={<p>{removing?.staff.name}の休み（{removing && dateTime(removing.start_at)}〜）を消します。その時間は予約を受けられるようになります。</p>}
        onConfirm={() => removing && del.mutate(removing)} onClose={() => setRemoving(null)} />
    </>
  )
}
