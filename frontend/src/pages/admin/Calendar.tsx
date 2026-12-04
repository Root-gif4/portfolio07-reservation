import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type CSSProperties } from 'react'
import { Link } from 'react-router'
import { Icon } from '../../components/Icon'
import { Card, ConfirmDialog, Empty, ErrorBox, Loading, PageHeader, StatusBadge, useToast } from '../../components/ui'
import { api } from '../../lib/api'
import { addDays, dayLabel, jstParts, range, todayJst, toMinutes, weekday } from '../../lib/format'
import { useFilters, useNarrow } from '../../lib/hooks'
import type { CalendarData, Ref, ShopBooking, TimeOff } from '../../lib/types'

/** 週の始まり（月曜） */
export function mondayOf(date: string): string {
  return addDays(date, -((weekday(date) + 6) % 7))
}

/** 予約の箱の位置：上からの位置と高さ（その日の表示の範囲に対する %）、左の位置と幅（スタッフの列） */
export function place(startIso: string, endIso: string, from: number, to: number, lane: number, lanes: number) {
  const s = Math.max(toMinutes(jstParts(startIso).time), from)
  const e = Math.min(toMinutes(jstParts(endIso).time) || 24 * 60, to)
  return {
    top: ((s - from) / (to - from)) * 100,
    height: (Math.max(e - s, 0) / (to - from)) * 100,
    left: (lane / lanes) * 100,
    width: 100 / lanes,
  }
}

/** カレンダー：パソコンは週（上に曜日、左に時刻、スタッフごとに横に並べる）、スマホは 1 日ずつの一覧 */
export function Calendar() {
  const today = todayJst()
  const narrow = useNarrow()
  const [f, setF] = useFilters({ start: '', day: '', staff_id: '' })
  const start = f.start || mondayOf(today)
  const day = f.day || today
  const queryStart = narrow ? day : start
  const days = narrow ? 1 : 7
  const { data, isLoading, error, isFetching } = useQuery({
    queryKey: ['calendar', queryStart, days, f.staff_id],
    queryFn: () => api.get<CalendarData>('/api/admin/calendar', { start: queryStart, days, staff_id: f.staff_id }),
    placeholderData: (prev) => prev,
  })
  const move = (n: number) => (narrow ? setF({ day: addDays(day, n) }) : setF({ start: addDays(start, n * 7) }))
  const back = () => (narrow ? setF({ day: '' }) : setF({ start: '' }))
  const label = narrow ? dayLabel(day) : `${dayLabel(start)}〜${dayLabel(addDays(start, 6))}`
  const atToday = narrow ? day === today : start === mondayOf(today)

  return (
    <>
      <PageHeader title="カレンダー" description="予約とスタッフの休みを、時間の表で見ます。予約を押すと内容が開きます。"
        actions={<Link to="/admin/bookings/new" className="btn btn-primary"><Icon name="plus" /> 電話の予約を登録</Link>} />
      <Card>
        <div className="filters cal-filters">
          <div className="segmented" role="group" aria-label={narrow ? '日の移動' : '週の移動'}>
            <button type="button" onClick={() => move(-1)} aria-label={narrow ? '前の日' : '前の週'}><Icon name="prev" size={16} /></button>
            <button type="button" onClick={back} disabled={atToday}>今日へ戻る</button>
            <button type="button" onClick={() => move(1)} aria-label={narrow ? '次の日' : '次の週'}><Icon name="next" size={16} /></button>
          </div>
          <strong className="range-label">{label}</strong>
          <select value={f.staff_id} onChange={(e) => setF({ staff_id: e.target.value })} aria-label="担当">
            <option value="">担当：全員</option>
            {data?.staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
        <ErrorBox error={error} />
        {isLoading ? <Loading /> : data && (narrow
          ? <DayList data={data} />
          : <Week data={data} today={today} loading={isFetching} staffId={f.staff_id ? Number(f.staff_id) : null} />)}
      </Card>
    </>
  )
}

/** ドラッグで動かしたときの行き先：上からの位置（px）を 30 分きざみの時刻に、左からの位置を担当の列に */
export function dropTarget(y: number, height: number, x: number, width: number, from: number, to: number,
  duration: number, lanes: number): { minutes: number; lane: number } {
  const raw = from + (y / height) * (to - from)
  const snapped = Math.round(raw / 30) * 30
  const minutes = Math.min(Math.max(snapped, from), to - duration)
  const lane = Math.min(Math.max(Math.floor((x / width) * lanes), 0), lanes - 1)
  return { minutes, lane }
}

function hhmm(min: number) {
  return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`
}

interface Move { b: ShopBooking; date: string; minutes: number; staff: Ref }

function Week({ data, today, loading, staffId }: { data: CalendarData; today: string; loading: boolean; staffId: number | null }) {
  const lanes = staffId ? data.staff.filter((s) => s.id === staffId) : data.staff
  const open = data.days.filter((d) => !d.closed)
  const from = open.length ? Math.min(...open.map((d) => toMinutes(d.open!))) : 9 * 60
  const to = open.length ? Math.max(...open.map((d) => toMinutes(d.close!))) : 19 * 60
  const hours: number[] = []
  for (let m = Math.ceil(from / 60) * 60; m < to; m += 60) hours.push(m)
  const laneOf = (id: number) => Math.max(0, lanes.findIndex((s) => s.id === id))
  const style = { '--rows': (to - from) / 30 } as CSSProperties
  const [drag, setDrag] = useState<{ b: ShopBooking; grabY: number } | null>(null)
  const [preview, setPreview] = useState<{ date: string; minutes: number; lane: number } | null>(null)
  const [move, setMove] = useState<Move | null>(null)

  const target = (e: React.DragEvent<HTMLDivElement>) => {
    if (!drag) return null
    const rect = e.currentTarget.getBoundingClientRect()
    return dropTarget(e.clientY - rect.top - drag.grabY, rect.height, e.clientX - rect.left, rect.width, from, to,
      drag.b.menu.duration_min, lanes.length)
  }

  return (
    <>
      <div className="cal-legend" aria-label="スタッフの色">
        {lanes.map((s, i) => <span key={s.id} className={`lane-chip lane-${i % 4}`}>{s.name}</span>)}
        <span className="lane-chip off-chip">休み</span>
        <span className="muted small cal-hint">予約はマウスでつかんで、ほかの時間・日・担当の列へ動かせます（離すと確認が出ます）</span>
      </div>
      <div className={`cal-scroll ${loading ? 'is-loading' : ''}`}>
        <div className="cal" style={style}>
          <div className="cal-corner" />
          {data.days.map((d) => (
            <div key={d.date} className={`cal-dayhead ${d.date === today ? 'is-today' : ''} ${weekday(d.date) === 0 ? 'sun' : weekday(d.date) === 6 ? 'sat' : ''}`}>
              {dayLabel(d.date)}{d.closed && <span className="small">　{d.reason}</span>}
            </div>
          ))}
          <div className="cal-times">
            {hours.map((m) => <span key={m} style={{ top: `${((m - from) / (to - from)) * 100}%` }}>{`${m / 60}:00`}</span>)}
          </div>
          {data.days.map((d) => {
            const items = data.bookings.filter((b) => jstParts(b.start_at).date === d.date)
            const offs = data.time_offs.filter((o) => jstParts(o.start_at).date <= d.date && jstParts(o.end_at).date >= d.date)
            const canDrop = !!drag && !d.closed && d.date >= today
            return (
              <div key={d.date} className={`cal-day ${d.closed ? 'closed' : ''}`}
                style={{ backgroundSize: `100% ${(60 / (to - from)) * 100}%` }}
                onDragOver={(e) => {
                  if (!canDrop) return
                  e.preventDefault()
                  e.dataTransfer.dropEffect = 'move'
                  const t = target(e)
                  if (t) setPreview({ date: d.date, ...t })
                }}
                onDragLeave={() => setPreview((p) => (p?.date === d.date ? null : p))}
                onDrop={(e) => {
                  e.preventDefault()
                  const t = target(e)
                  if (drag && t && canDrop) setMove({ b: drag.b, date: d.date, minutes: t.minutes, staff: lanes[t.lane] })
                  setDrag(null); setPreview(null)
                }}>
                {!d.closed && d.open && (
                  <>
                    <div className="cal-off-hours" style={{ top: 0, height: `${((toMinutes(d.open) - from) / (to - from)) * 100}%` }} />
                    <div className="cal-off-hours" style={{ top: `${((toMinutes(d.close!) - from) / (to - from)) * 100}%`, bottom: 0 }} />
                  </>
                )}
                {offs.map((o) => <OffBlock key={o.id} o={o} date={d.date} from={from} to={to} lane={laneOf(o.staff.id)} lanes={lanes.length} />)}
                {items.map((b) => (
                  <BookingBlock key={b.id} b={b} from={from} to={to} lane={laneOf(b.staff.id)} lanes={lanes.length}
                    dragging={drag?.b.id === b.id}
                    onDragStart={(grabY) => setDrag({ b, grabY })} onDragEnd={() => { setDrag(null); setPreview(null) }} />
                ))}
                {preview?.date === d.date && drag && (
                  <div className="cal-drop" style={{
                    top: `${((preview.minutes - from) / (to - from)) * 100}%`,
                    height: `${(drag.b.menu.duration_min / (to - from)) * 100}%`,
                    left: `${(preview.lane / lanes.length) * 100}%`, width: `${100 / lanes.length}%`,
                  }}><span>{hhmm(preview.minutes)}〜</span></div>
                )}
              </div>
            )
          })}
        </div>
      </div>
      {move && <MoveDialog move={move} onClose={() => setMove(null)} />}
    </>
  )
}

/** 動かした先を確かめてから保存する（お客様へのメールも選べる） */
function MoveDialog({ move, onClose }: { move: Move; onClose: () => void }) {
  const qc = useQueryClient()
  const toast = useToast()
  const { b } = move
  const staffChanged = move.staff.id !== b.staff.id
  const [sendMail, setSendMail] = useState(true)
  const [keepNominated, setKeepNominated] = useState(b.nominated && !staffChanged)
  const startIso = `${move.date}T${hhmm(move.minutes)}`
  const end = hhmm(move.minutes + b.menu.duration_min)
  const save = useMutation({
    mutationFn: () => api.put(`/api/admin/bookings/${b.id}`, {
      menu_ids: b.items.map((i) => i.menu_id), staff_id: move.staff.id, nominated: keepNominated, start_at: startIso,
      name: b.customer_name, kana: b.customer_kana, phone: b.phone, email: b.email, note: b.request_note,
      staff_memo: b.staff_memo, send_mail: sendMail, version: b.version,
    }),
    onSuccess: () => {
      ;['calendar', 'today', 'bookings', 'booking', 'availability'].forEach((k) => void qc.invalidateQueries({ queryKey: [k] }))
      toast('success', `${b.customer_name} 様の予約を移しました`)
      onClose()
    },
    onError: (e) => { toast('error', e.message); onClose() },
  })
  return (
    <ConfirmDialog open title="予約を移す" confirmLabel="移す" busy={save.isPending} onClose={onClose} onConfirm={() => save.mutate()}
      message={<>
        <p>{b.customer_name} 様（{b.menu.name}）の予約を移します。</p>
        <dl className="summary compact">
          <dt>今</dt><dd>{range(b.start_at, b.end_at)}・{b.staff.name}</dd>
          <dt>移す先</dt><dd><strong>{dayLabel(move.date)}{hhmm(move.minutes)}〜{end}・{move.staff.name}</strong></dd>
        </dl>
        {b.nominated && staffChanged && <p className="small">指名の予約です。担当を変えるので、指名はなくなります（下で指名にもできます）。</p>}
        {staffChanged && <label className="check"><input type="checkbox" checked={keepNominated} onChange={(e) => setKeepNominated(e.target.checked)} /> {move.staff.name}を指名にする</label>}
        {b.email && <label className="check"><input type="checkbox" checked={sendMail} onChange={(e) => setSendMail(e.target.checked)} /> お客様に変更のメールを送る</label>}
      </>} />
  )
}

function BookingBlock({ b, from, to, lane, lanes, dragging, onDragStart, onDragEnd }: {
  b: ShopBooking; from: number; to: number; lane: number; lanes: number; dragging: boolean
  onDragStart: (grabY: number) => void; onDragEnd: () => void
}) {
  const p = place(b.start_at, b.end_at, from, to, lane, lanes)
  const movable = b.status === 'booked'
  return (
    <Link to={`/admin/bookings/${b.id}`} className={`cal-block lane-${lane % 4} st-block-${b.status} ${movable ? 'movable' : ''} ${dragging ? 'is-dragging' : ''}`}
      style={{ top: `${p.top}%`, height: `${p.height}%`, left: `${p.left}%`, width: `${p.width}%` }}
      draggable={movable}
      onDragStart={(e) => {
        e.dataTransfer.setData('text/plain', String(b.id))
        e.dataTransfer.effectAllowed = 'move'
        onDragStart(e.clientY - e.currentTarget.getBoundingClientRect().top)
      }}
      onDragEnd={onDragEnd}
      title={`${jstParts(b.start_at).time}〜${jstParts(b.end_at).time} ${b.customer_name} 様・${b.menu.name}・担当 ${b.staff.name}${movable ? '（つかんで動かせます）' : ''}`}>
      <span className="cal-block-time">{jstParts(b.start_at).time}</span>
      <span className="cal-block-name">{b.customer_name}</span>
      <span className="cal-block-menu">{b.menu.name}</span>
    </Link>
  )
}

function OffBlock({ o, date, from, to, lane, lanes }: { o: TimeOff; date: string; from: number; to: number; lane: number; lanes: number }) {
  // 日をまたぐ休みは、その日の範囲だけを塗る
  const s = jstParts(o.start_at).date < date ? `${date}T00:00:00+09:00` : o.start_at
  const e = jstParts(o.end_at).date > date ? `${date}T23:59:00+09:00` : o.end_at
  const p = place(s, e, from, to, lane, lanes)
  return <div className="cal-off" style={{ top: `${p.top}%`, height: `${p.height}%`, left: `${p.left}%`, width: `${p.width}%` }}
    title={`${o.staff.name}の休み${o.note ? `（${o.note}）` : ''}`}><span>休み</span></div>
}

function DayList({ data }: { data: CalendarData }) {
  const d = data.days[0]
  if (d.closed) return <Empty title={`${dayLabel(d.date)}は${d.reason}です`} />
  const items = [...data.bookings].sort((a, b) => a.start_at.localeCompare(b.start_at))
  return (
    <>
      <p className="muted small">営業 {d.open}〜{d.close}</p>
      {data.time_offs.length > 0 && (
        <p className="small">休み：{data.time_offs.map((o) => `${o.staff.name}（${jstParts(o.start_at).time}〜${jstParts(o.end_at).time}）`).join('、')}</p>
      )}
      {items.length ? (
        <ul className="today-list">
          {items.map((b) => (
            <li key={b.id}>
              <span className="today-time">{jstParts(b.start_at).time}<small>〜{jstParts(b.end_at).time}</small></span>
              <Link to={`/admin/bookings/${b.id}`} className="today-main">
                <strong>{b.customer_name} 様</strong>
                <span className="muted small">{b.menu.name}・担当 {b.staff.name}</span>
              </Link>
              <StatusBadge status={b.status} />
            </li>
          ))}
        </ul>
      ) : <Empty title="予約はありません" />}
    </>
  )
}
