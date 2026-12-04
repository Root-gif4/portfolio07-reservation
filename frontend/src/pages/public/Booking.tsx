import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import { MenuPicker, menuTotals } from '../../components/MenuPicker'
import { SlotPicker, type Picked } from '../../components/SlotPicker'
import { ErrorBox, Field, fieldErrors, Loading, Price } from '../../components/ui'
import { api, ApiError } from '../../lib/api'
import { dayLabel, longDay, minutesLabel, range } from '../../lib/format'
import type { PublicBooking } from '../../lib/types'
import { PublicLayout, useShop } from './PublicLayout'

const STEPS = ['メニュー', '担当', '日時', 'お客様情報', '確認'] as const
const ANY = 0   // 指名なし

interface Form {
  menuIds: number[]
  staffId: number | null   // ANY＝指名なし
  slot: Picked | null
  name: string
  kana: string
  phone: string
  email: string
  note: string
  website: string          // ロボット対策（人には見えない）
}

const EMPTY: Form = { menuIds: [], staffId: null, slot: null, name: '', kana: '', phone: '', email: '', note: '', website: '' }

/** お客さんの予約：段階を上に出し、今の段階の入力だけを見せる。戻っても入力は残る */
export function Booking() {
  const { data: shop, isLoading, error } = useShop()
  const qc = useQueryClient()
  const [params] = useSearchParams()
  const [step, setStep] = useState(0)
  const [f, setF] = useState<Form>(() => ({
    ...EMPTY,
    menuIds: Number(params.get('menu')) > 0 ? [Number(params.get('menu'))] : [],
    staffId: Number(params.get('staff')) > 0 ? Number(params.get('staff')) : null,
  }))
  const [done, setDone] = useState<PublicBooking | null>(null)
  const submit = useMutation({
    mutationFn: () => api.post<PublicBooking>('/api/public/bookings', {
      menu_ids: total.chosen.map((m) => m.id), staff_id: f.staffId === ANY ? null : f.staffId,
      start_at: `${f.slot!.date}T${f.slot!.time}`, name: f.name, kana: f.kana, phone: f.phone, email: f.email,
      note: f.note, website: f.website,
    }),
    onSuccess: (b) => { setDone(b); window.scrollTo(0, 0) },
    onError: (e) => {
      // 選んだ時間に先に予約が入ったときは、日時を選び直してもらう
      if (e instanceof ApiError && e.status === 409) {
        void qc.invalidateQueries({ queryKey: ['availability'] })
        setF((v) => ({ ...v, slot: null }))
        setStep(2)
      }
    },
  })

  if (isLoading) return <PublicLayout><Loading /></PublicLayout>
  if (error || !shop) return <PublicLayout><ErrorBox error={error ?? new Error('お店の情報を読み込めませんでした。')} /></PublicLayout>
  if (done) return <PublicLayout><Done booking={done} /></PublicLayout>

  const total = menuTotals(shop.menus, f.menuIds.filter((id) => shop.menus.some((m) => m.id === id)))
  const menuName = total.chosen.map((m) => m.name).join('＋')
  const staff = shop.staff.find((s) => s.id === f.staffId)
  const errs = fieldErrors(submit.error)
  const go = (n: number) => { setStep(n); window.scrollTo(0, 0) }
  const canNext = [f.menuIds.length > 0, f.staffId !== null, !!f.slot, true, true][step]

  return (
    <PublicLayout>
      <div className="pub-intro">
        <Link to="/" className="back-link">← お店のページへ</Link>
        <h1>Web予約</h1>
        <p className="muted">メニュー・担当・日時を選び、お名前と連絡先を入れてください。予約の確認メールが届きます。</p>
      </div>
      <ol className="steps" aria-label="予約の段階">
        {STEPS.map((s, i) => (
          <li key={s} className={i === step ? 'current' : i < step ? 'done' : ''} aria-current={i === step ? 'step' : undefined}>
            <span className="step-no">{i + 1}</span><span className="step-name">{s}</span>
          </li>
        ))}
      </ol>
      {submit.error && !(submit.error instanceof ApiError && submit.error.status === 422) && <ErrorBox error={submit.error} />}

      {step === 0 && (
        <section aria-labelledby="h-menu">
          <h2 id="h-menu" className="step-title">メニューを選んでください</h2>
          <MenuPicker menus={shop.menus} value={f.menuIds} onChange={(menuIds) => setF({ ...f, menuIds, slot: null })} />
        </section>
      )}

      {step === 1 && (
        <section aria-labelledby="h-staff">
          <h2 id="h-staff" className="step-title">担当を選んでください</h2>
          <ul className="choice-list">
            <li>
              <label className={`choice ${f.staffId === ANY ? 'on' : ''}`}>
                <input type="radio" name="staff" checked={f.staffId === ANY} onChange={() => setF({ ...f, staffId: ANY, slot: null })} />
                <span className="choice-main"><strong>指名なし</strong><span className="muted small">空いているスタッフが担当します。選べる時間がいちばん多くなります。</span></span>
              </label>
            </li>
            {shop.staff.map((s) => (
              <li key={s.id}>
                <label className={`choice ${f.staffId === s.id ? 'on' : ''}`}>
                  <input type="radio" name="staff" checked={f.staffId === s.id} onChange={() => setF({ ...f, staffId: s.id, slot: null })} />
                  <span className="choice-main"><strong>{s.name}</strong>{s.profile && <span className="muted small">{s.profile}</span>}</span>
                </label>
              </li>
            ))}
          </ul>
        </section>
      )}

      {step === 2 && total.chosen.length > 0 && (
        <section aria-labelledby="h-slot">
          <h2 id="h-slot" className="step-title">日時を選んでください</h2>
          <p className="muted small">{menuName}（{minutesLabel(total.minutes)}）・{staff ? `${staff.name}` : '指名なし'}。{shop.days_ahead}日先まで、ご来店の{shop.lead_minutes >= 60 ? `${shop.lead_minutes / 60}時間` : `${shop.lead_minutes}分`}前まで受け付けています。</p>
          <SlotPicker menuIds={total.chosen.map((m) => m.id)} staffId={f.staffId === ANY ? null : f.staffId} value={f.slot}
            onChange={(slot) => setF({ ...f, slot })} maxDays={shop.days_ahead} />
        </section>
      )}

      {step === 3 && (
        <form id="customer-form" className="form-stack" aria-labelledby="h-customer"
          onSubmit={(e: FormEvent) => { e.preventDefault(); go(4) }}>
          <h2 id="h-customer" className="step-title">お客様の情報を入れてください</h2>
          <Field label="お名前" required error={errs.name}>{(id) => <input id={id} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required maxLength={50} autoComplete="name" />}</Field>
          <Field label="ふりがな" error={errs.kana}>{(id) => <input id={id} value={f.kana} onChange={(e) => setF({ ...f, kana: e.target.value })} maxLength={50} placeholder="例：みほん はなこ" />}</Field>
          <Field label="電話番号" required error={errs.phone} hint="当日の連絡に使います">{(id) => <input id={id} type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} required maxLength={20} autoComplete="tel" placeholder="例：090-1234-5678" />}</Field>
          <Field label="メールアドレス" required error={errs.email} hint="予約の確認メールと、前日のお知らせが届きます">{(id) => <input id={id} type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required maxLength={254} autoComplete="email" />}</Field>
          <Field label="ご要望（任意）" error={errs.note}>{(id) => <textarea id={id} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} maxLength={500} rows={3} placeholder="例：前回と同じ長さで" />}</Field>
          <div className="hp" aria-hidden="true">
            <label>ウェブサイト<input tabIndex={-1} autoComplete="off" value={f.website} onChange={(e) => setF({ ...f, website: e.target.value })} /></label>
          </div>
        </form>
      )}

      {step === 4 && total.chosen.length > 0 && f.slot && (
        <section aria-labelledby="h-confirm">
          <h2 id="h-confirm" className="step-title">この内容で予約します</h2>
          {Object.keys(errs).length > 0 && <div className="alert alert-error" role="alert">お客様の情報に直すところがあります。「戻る」で直してください。</div>}
          <dl className="summary">
            <dt>日時</dt><dd>{longDay(f.slot.date)} {f.slot.time}〜</dd>
            <dt>メニュー</dt>
            <dd>
              {total.chosen.length > 1 ? (
                <ul className="item-list">
                  {total.chosen.map((m) => <li key={m.id}><span>{m.name}（{minutesLabel(m.duration_min)}）</span><span>{m.price.toLocaleString('ja-JP')}円</span></li>)}
                </ul>
              ) : `${menuName}（${minutesLabel(total.minutes)}）`}
            </dd>
            <dt>担当</dt><dd>{staff?.name ?? '指名なし'}</dd>
            <dt>料金</dt><dd><Price value={total.price} />{total.chosen.length > 1 && <span className="muted small">　合計 {minutesLabel(total.minutes)}</span>}</dd>
            <dt>お名前</dt><dd>{f.name}{f.kana && `（${f.kana}）`}</dd>
            <dt>電話番号</dt><dd>{f.phone}</dd>
            <dt>メール</dt><dd>{f.email}</dd>
            {f.note && <><dt>ご要望</dt><dd className="pre">{f.note}</dd></>}
          </dl>
          <p className="muted small">変更・取り消しは、ご予約の{shop.cancel_hours}時間前まで、確認メールのリンクからできます。</p>
        </section>
      )}

      <div className="step-actions">
        {step > 0 ? <button type="button" className="btn" onClick={() => go(step - 1)}>戻る</button> : <span />}
        {step < 3 && <button type="button" className="btn btn-primary" disabled={!canNext} onClick={() => go(step + 1)}>次へ</button>}
        {step === 3 && <button type="submit" form="customer-form" className="btn btn-primary">確認へ</button>}
        {step === 4 && <button type="button" className="btn btn-primary btn-lg" disabled={submit.isPending} onClick={() => submit.mutate()}>{submit.isPending ? '予約しています…' : '予約する'}</button>}
      </div>
      {step === 2 && f.slot && <p className="picked" role="status">選んだ日時：{dayLabel(f.slot.date)} {f.slot.time}〜</p>}
    </PublicLayout>
  )
}

function Done({ booking }: { booking: PublicBooking }) {
  return (
    <section className="done" aria-labelledby="h-done">
      <h1 id="h-done">ご予約を受け付けました</h1>
      <p className="done-number">予約番号 <strong>{booking.number}</strong></p>
      <dl className="summary">
        <dt>日時</dt><dd>{range(booking.start_at, booking.end_at)}</dd>
        <dt>メニュー</dt><dd>{booking.menu.name}</dd>
        <dt>担当</dt><dd>{booking.staff.name}{booking.nominated ? '' : '（指名なし）'}</dd>
        <dt>料金</dt><dd><Price value={booking.menu.price} /></dd>
      </dl>
      <p>{booking.email} に確認メールを送りました。メールのリンクから、予約の確認・変更・取り消しができます。</p>
      <p className="muted small">メールが届かないときは、迷惑メールのフォルダも確かめてください。</p>
      {booking.token && <p><Link to={`/booking/${booking.token}`} className="btn">予約の確認・変更のページを開く</Link></p>}
    </section>
  )
}
