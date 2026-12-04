import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { Navigate } from 'react-router'
import { Icon } from '../../components/Icon'
import { Card, ConfirmDialog, Empty, ErrorBox, Field, fieldErrors, Loading, Modal, PageHeader, Price, useToast } from '../../components/ui'
import { api } from '../../lib/api'
import { useMe } from '../../lib/auth'
import { dateTime, halfHours, longDay, minutesLabel, todayJst } from '../../lib/format'
import type { AdminMenu, AdminStaff, Settings as S } from '../../lib/types'

function OwnerOnly({ children }: { children: React.ReactNode }) {
  const me = useMe()
  return me.is_owner ? <>{children}</> : <Navigate to="/admin" replace />
}

// ------------------------------------------------------------ メニュー

export function Menus() {
  return <OwnerOnly><MenusPage /></OwnerOnly>
}

function MenusPage() {
  const { data, isLoading, error } = useQuery({ queryKey: ['menus'], queryFn: () => api.get<AdminMenu[]>('/api/admin/menus') })
  const [editing, setEditing] = useState<AdminMenu | 'new' | null>(null)
  return (
    <>
      <PageHeader title="メニュー" description="お客さんの予約画面に出すメニューです。時間は 30 分きざみ、料金は税込。「追加メニュー」にすると、ほかのメニューと一緒にいくつでも選べます。出さなくなったメニューは「非公開」にします。"
        actions={<button type="button" className="btn btn-primary" onClick={() => setEditing('new')}><Icon name="plus" /> メニューを追加</button>} />
      <Card>
        <ErrorBox error={error} />
        {isLoading ? <Loading /> : data && (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>並び</th><th>メニュー</th><th>種類</th><th>所要時間</th><th className="num">料金（税込）</th><th>予約画面</th><th /></tr></thead>
              <tbody>
                {data.map((m) => (
                  <tr key={m.id} className={m.active ? '' : 'is-off'}>
                    <td className="num">{m.sort_order}</td>
                    <td><strong>{m.name}</strong>{m.description && <><br /><span className="muted small pre">{m.description}</span></>}</td>
                    <td>{m.addon ? '追加メニュー' : 'メニュー'}</td>
                    <td>{minutesLabel(m.duration_min)}</td>
                    <td className="num"><Price value={m.price} tax={false} /></td>
                    <td>{m.active ? '出す' : <span className="muted">非公開</span>}</td>
                    <td className="row-actions"><button type="button" className="btn btn-sm" onClick={() => setEditing(m)}>変更</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {editing && <MenuForm menu={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  )
}

function MenuForm({ menu, onClose }: { menu: AdminMenu | null; onClose: () => void }) {
  const qc = useQueryClient()
  const toast = useToast()
  const [v, setV] = useState({ name: menu?.name ?? '', description: menu?.description ?? '', duration_min: menu?.duration_min ?? 60,
    price: String(menu?.price ?? ''), active: menu?.active ?? true, sort_order: menu?.sort_order ?? 0, addon: menu?.addon ?? false })
  const save = useMutation({
    mutationFn: () => {
      const body = { ...v, price: Number(v.price.replace(/[,，円\s]/g, '') || 0) }
      return menu ? api.put(`/api/admin/menus/${menu.id}`, { ...body, version: menu.version }) : api.post('/api/admin/menus', body)
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['menus'] }); void qc.invalidateQueries({ queryKey: ['shop'] }); toast('success', '保存しました'); onClose() },
  })
  const errs = fieldErrors(save.error)
  return (
    <Modal open title={menu ? 'メニューを変更' : 'メニューを追加'} onClose={onClose}
      footer={<><button type="button" className="btn" onClick={onClose}>やめる</button><button type="submit" form="menu-form" className="btn btn-primary" disabled={save.isPending}>保存する</button></>}>
      <form id="menu-form" className="form-stack" onSubmit={(e: FormEvent) => { e.preventDefault(); save.mutate() }}>
        {!Object.keys(errs).length && <ErrorBox error={save.error} />}
        <Field label="メニュー名" required error={errs.name}>{(id) => <input id={id} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} required maxLength={50} />}</Field>
        <Field label="説明" error={errs.description} hint="改行すると、予約画面でも改行して出ます（500 文字まで）">{(id) => <textarea id={id} value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} maxLength={500} rows={3} />}</Field>
        <div className="form-grid">
          <Field label="所要時間" required error={errs.duration_min}>{(id) => (
            <select id={id} value={v.duration_min} onChange={(e) => setV({ ...v, duration_min: Number(e.target.value) })}>
              {Array.from({ length: 16 }, (_, i) => (i + 1) * 30).map((m) => <option key={m} value={m}>{minutesLabel(m)}</option>)}
            </select>
          )}</Field>
          <Field label="料金（円・税込）" required error={errs.price}>{(id) => <input id={id} value={v.price} onChange={(e) => setV({ ...v, price: e.target.value })} inputMode="numeric" required placeholder="例：5500" />}</Field>
          <Field label="並び順（小さいほど上）" error={errs.sort_order}>{(id) => <input id={id} type="number" min={0} max={999} value={v.sort_order} onChange={(e) => setV({ ...v, sort_order: Number(e.target.value) })} />}</Field>
        </div>
        <label className="check"><input type="checkbox" checked={v.addon} onChange={(e) => setV({ ...v, addon: e.target.checked })} /> 追加メニューにする（前髪カット・ヘッドスパなど。ほかのメニューと一緒にいくつでも選べる）</label>
        <label className="check"><input type="checkbox" checked={v.active} onChange={(e) => setV({ ...v, active: e.target.checked })} /> お客さんの予約画面に出す</label>
      </form>
    </Modal>
  )
}

// ------------------------------------------------------------ スタッフ

export function StaffPage() {
  return <OwnerOnly><StaffList /></OwnerOnly>
}

function StaffList() {
  const { data, isLoading, error } = useQuery({ queryKey: ['staff'], queryFn: () => api.get<AdminStaff[]>('/api/admin/staff') })
  const [editing, setEditing] = useState<AdminStaff | 'new' | null>(null)
  return (
    <>
      <PageHeader title="スタッフ" description="予約を受ける人と、この管理画面にログインする人です。メールアドレスとパスワードを入れた人だけがログインできます。"
        actions={<button type="button" className="btn btn-primary" onClick={() => setEditing('new')}><Icon name="plus" /> スタッフを追加</button>} />
      <Card>
        <ErrorBox error={error} />
        {isLoading ? <Loading /> : data && (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>名前</th><th>予約</th><th>ログイン</th><th>権限</th><th>最後のログイン</th><th /></tr></thead>
              <tbody>
                {data.map((s) => (
                  <tr key={s.id} className={s.active ? '' : 'is-off'}>
                    <td><strong>{s.name}</strong>{!s.active && <span className="muted small">（使用停止）</span>}{s.profile && <><br /><span className="muted small">{s.profile}</span></>}</td>
                    <td>{s.bookable ? '受ける' : <span className="muted">受けない</span>}</td>
                    <td>{s.can_login ? s.email : <span className="muted">しない</span>}</td>
                    <td>{s.role_label}</td>
                    <td className="small">{dateTime(s.last_login_at)}</td>
                    <td className="row-actions"><button type="button" className="btn btn-sm" onClick={() => setEditing(s)}>変更</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {editing && <StaffForm staff={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  )
}

function StaffForm({ staff, onClose }: { staff: AdminStaff | null; onClose: () => void }) {
  const qc = useQueryClient()
  const toast = useToast()
  const [v, setV] = useState({ name: staff?.name ?? '', profile: staff?.profile ?? '', bookable: staff?.bookable ?? true,
    sort_order: staff?.sort_order ?? 0, active: staff?.active ?? true, email: staff?.email ?? '', role: staff?.role ?? 'staff', password: '' })
  const save = useMutation({
    mutationFn: () => staff ? api.put(`/api/admin/staff/${staff.id}`, { ...v, version: staff.version }) : api.post('/api/admin/staff', v),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['staff'] }); void qc.invalidateQueries({ queryKey: ['shop'] }); toast('success', '保存しました'); onClose() },
  })
  const errs = fieldErrors(save.error)
  return (
    <Modal open wide title={staff ? 'スタッフを変更' : 'スタッフを追加'} onClose={onClose}
      footer={<><button type="button" className="btn" onClick={onClose}>やめる</button><button type="submit" form="staff-form" className="btn btn-primary" disabled={save.isPending}>保存する</button></>}>
      <form id="staff-form" className="form-stack" onSubmit={(e: FormEvent) => { e.preventDefault(); save.mutate() }}>
        {!Object.keys(errs).length && <ErrorBox error={save.error} />}
        <div className="form-grid">
          <Field label="名前" required error={errs.name}>{(id) => <input id={id} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} required maxLength={50} />}</Field>
          <Field label="並び順（小さいほど上）" error={errs.sort_order}>{(id) => <input id={id} type="number" min={0} max={999} value={v.sort_order} onChange={(e) => setV({ ...v, sort_order: Number(e.target.value) })} />}</Field>
        </div>
        <Field label="紹介（予約画面に出ます）" error={errs.profile}>{(id) => <input id={id} value={v.profile} onChange={(e) => setV({ ...v, profile: e.target.value })} maxLength={300} />}</Field>
        <label className="check"><input type="checkbox" checked={v.bookable} onChange={(e) => setV({ ...v, bookable: e.target.checked })} /> 予約を受ける（予約画面の担当に出す）</label>
        <label className="check"><input type="checkbox" checked={v.active} onChange={(e) => setV({ ...v, active: e.target.checked })} /> 使用中（外すと、予約もログインもできなくなります）</label>
        <fieldset className="fieldset">
          <legend>管理画面へのログイン</legend>
          <div className="form-grid">
            <Field label="メールアドレス" error={errs.email} hint="空にするとログインしない人になります">{(id) => <input id={id} type="email" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} maxLength={254} />}</Field>
            <Field label="権限" error={errs.role}>{(id) => (
              <select id={id} value={v.role} onChange={(e) => setV({ ...v, role: e.target.value as 'owner' | 'staff' })}>
                <option value="staff">スタッフ（予約の管理と自分の休み）</option>
                <option value="owner">店長（すべての設定）</option>
              </select>
            )}</Field>
          </div>
          <Field label={staff?.can_login ? '新しいパスワード（変えるときだけ）' : 'パスワード'} error={errs.password} hint="10 文字以上で、英字と数字（または記号）を混ぜます">{(id) => (
            <input id={id} type="password" autoComplete="new-password" value={v.password} onChange={(e) => setV({ ...v, password: e.target.value })} maxLength={128} />
          )}</Field>
        </fieldset>
      </form>
    </Modal>
  )
}

// ------------------------------------------------------------ 営業時間・予約の決まり・臨時休業

export function Settings() {
  return <OwnerOnly><SettingsPage /></OwnerOnly>
}

function SettingsPage() {
  const { data, isLoading, error } = useQuery({ queryKey: ['settings'], queryFn: () => api.get<S>('/api/admin/settings') })
  return (
    <>
      <PageHeader title="営業時間・予約の決まり" description="お店の情報・予約の受け付け方・曜日ごとの営業時間と、臨時休業の日です。" />
      <ErrorBox error={error} />
      {isLoading ? <Loading /> : data && <SettingsForm key={data.version} s={data} />}
      <ClosedDays />
    </>
  )
}

function SettingsForm({ s }: { s: S }) {
  const qc = useQueryClient()
  const toast = useToast()
  const [v, setV] = useState(s)
  const save = useMutation({
    mutationFn: () => api.put<S>('/api/admin/settings', { ...v, hours: v.hours.map(({ label: _l, ...h }) => h) }),
    onSuccess: (n) => { qc.setQueryData(['settings'], n); void qc.invalidateQueries({ queryKey: ['shop'] }); void qc.invalidateQueries({ queryKey: ['availability'] }); toast('success', '設定を保存しました') },
  })
  const errs = fieldErrors(save.error)
  const setHour = (i: number, patch: Partial<S['hours'][number]>) => setV({ ...v, hours: v.hours.map((h, j) => (j === i ? { ...h, ...patch } : h)) })
  return (
    <form onSubmit={(e: FormEvent) => { e.preventDefault(); save.mutate() }}>
      {!Object.keys(errs).length && <ErrorBox error={save.error} />}
      {errs.hours && <div className="alert alert-error" role="alert">{errs.hours}</div>}
      <Card title="お店の情報" actions={<span className="muted small">下の「保存する」で反映</span>}>
        <div className="setting-list">
          <SettingRow name="お店の名前" desc="予約画面とメールに出ます">{<input value={v.shop_name} onChange={(e) => setV({ ...v, shop_name: e.target.value })} maxLength={50} required aria-label="お店の名前" />}</SettingRow>
          <SettingRow name="電話番号" desc="予約画面とメールに出ます。締め切り後の連絡先になります">{<input value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value })} maxLength={20} aria-label="電話番号" />}</SettingRow>
          <SettingRow name="住所" desc="予約画面の下とメールに出ます">{<input value={v.address} onChange={(e) => setV({ ...v, address: e.target.value })} maxLength={200} aria-label="住所" />}</SettingRow>
        </div>
        <Field label="お店の紹介（お店のページに出ます）" hint="1 行目は大きく出ます。改行してよい（2,000 文字まで）">{(id) => (
          <textarea id={id} value={v.intro} onChange={(e) => setV({ ...v, intro: e.target.value })} maxLength={2000} rows={4} />
        )}</Field>
      </Card>
      <Card title="予約の受け付け方">
        <div className="setting-list">
          <SettingRow name="何日先まで受けるか" desc="これより先の日は、予約画面で選べません">
            <span className="unit-input"><input type="number" min={1} max={365} value={v.days_ahead} onChange={(e) => setV({ ...v, days_ahead: Number(e.target.value) })} aria-label="何日先まで" />日先まで</span>
          </SettingRow>
          <SettingRow name="何分前まで受けるか" desc="ご来店のこの時間前で、Web の受付を締め切ります（お店での登録は締め切りなし）">
            <span className="unit-input"><input type="number" min={0} max={10080} step={30} value={v.lead_minutes} onChange={(e) => setV({ ...v, lead_minutes: Number(e.target.value) })} aria-label="何分前まで" />分前まで</span>
          </SettingRow>
          <SettingRow name="変更・取り消しの期限" desc="これを過ぎたら、お客さんはメールのリンクから変更・取り消しができません">
            <span className="unit-input"><input type="number" min={0} max={168} value={v.cancel_hours} onChange={(e) => setV({ ...v, cancel_hours: Number(e.target.value) })} aria-label="変更・取り消しの期限" />時間前まで</span>
          </SettingRow>
          <SettingRow name="前日のお知らせメール" desc="明日の予約のお客さんに、この時刻を過ぎたら送ります">
            <span className="unit-input"><select value={v.reminder_hour} onChange={(e) => setV({ ...v, reminder_hour: Number(e.target.value) })} aria-label="お知らせの時刻">
              {Array.from({ length: 24 }, (_, i) => <option key={i} value={i}>{i}時</option>)}
            </select>に送る</span>
          </SettingRow>
        </div>
      </Card>
      <Card title="曜日ごとの営業時間">
        <div className="hours-edit">
          {v.hours.map((h, i) => (
            <div key={h.weekday} className="hours-row">
              <strong className="hours-day">{h.label}</strong>
              <label className="check"><input type="checkbox" checked={h.closed} onChange={(e) => setHour(i, { closed: e.target.checked })} /> 定休日</label>
              <select value={h.open_time} disabled={h.closed} onChange={(e) => setHour(i, { open_time: e.target.value })} aria-label={`${h.label}曜日の開店`}>{halfHours().map((t) => <option key={t}>{t}</option>)}</select>
              <span>〜</span>
              <select value={h.close_time} disabled={h.closed} onChange={(e) => setHour(i, { close_time: e.target.value })} aria-label={`${h.label}曜日の閉店`}>{halfHours().map((t) => <option key={t}>{t}</option>)}</select>
            </div>
          ))}
        </div>
      </Card>
      <div className="save-bar"><button type="submit" className="btn btn-primary" disabled={save.isPending}>保存する</button></div>
    </form>
  )
}

function SettingRow({ name, desc, children }: { name: string; desc: string; children: React.ReactNode }) {
  return (
    <div className="setting-row">
      <div><p className="setting-name">{name}</p><p className="setting-desc">{desc}</p></div>
      <div className="setting-ctrl">{children}</div>
    </div>
  )
}

function ClosedDays() {
  const qc = useQueryClient()
  const toast = useToast()
  const { data = [] } = useQuery({ queryKey: ['closed-days'], queryFn: () => api.get<{ date: string; note: string }[]>('/api/admin/closed-days') })
  const [v, setV] = useState({ day: todayJst(), note: '' })
  const [removing, setRemoving] = useState<string | null>(null)
  const refresh = () => ['closed-days', 'shop', 'availability', 'calendar'].forEach((k) => void qc.invalidateQueries({ queryKey: [k] }))
  const add = useMutation({ mutationFn: () => api.post('/api/admin/closed-days', v), onSuccess: () => { toast('success', '臨時休業を入れました'); setV({ ...v, note: '' }); refresh() } })
  const del = useMutation({ mutationFn: (d: string) => api.del(`/api/admin/closed-days/${d}`), onSuccess: () => { toast('success', '臨時休業を消しました'); setRemoving(null); refresh() } })
  const errs = fieldErrors(add.error)
  return (
    <Card title="臨時休業の日" actions={<span className="muted small">「入れる」「消す」ですぐ反映</span>}>
      <p className="muted small">年末年始・研修など、いつもと違う休みの日です。その日は予約画面で選べなくなります（すでにある予約は残ります）。</p>
      {data.length ? (
        <ul className="plain-list">
          {data.map((c) => (
            <li key={c.date} className="row-between"><span>{longDay(c.date)}{c.note && <span className="muted">（{c.note}）</span>}</span>
              <button type="button" className="btn btn-sm btn-quiet" onClick={() => setRemoving(c.date)}>消す</button></li>
          ))}
        </ul>
      ) : <Empty title="臨時休業の日はありません" />}
      <form className="inline-form" onSubmit={(e: FormEvent) => { e.preventDefault(); add.mutate() }}>
        <Field label="日付" error={errs.day}>{(id) => <input id={id} type="date" min={todayJst()} value={v.day} onChange={(e) => setV({ ...v, day: e.target.value })} required />}</Field>
        <Field label="メモ（任意）" error={errs.note}>{(id) => <input id={id} value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} maxLength={100} placeholder="例：年末年始" />}</Field>
        <button type="submit" className="btn" disabled={add.isPending}>臨時休業を入れる</button>
      </form>
      {!Object.keys(errs).length && <ErrorBox error={add.error} />}
      <ConfirmDialog open={!!removing} title="臨時休業を消す" confirmLabel="消す" busy={del.isPending}
        message={<p>{removing && longDay(removing)}の臨時休業を消します。その日も予約を受けられるようになります。</p>}
        onConfirm={() => removing && del.mutate(removing)} onClose={() => setRemoving(null)} />
    </Card>
  )
}
