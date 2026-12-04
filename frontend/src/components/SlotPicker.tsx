import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import { addDays, dayLabel, todayJst } from '../lib/format'
import type { DaySlots } from '../lib/types'
import { Icon } from './Icon'
import { ErrorBox, Loading } from './ui'

export interface Picked {
  date: string
  time: string
}

/** 空いている日時を選ぶ（上に 7 日分の日付、下にその日の時刻）。週は前後に動かせ、「今日へ戻る」で戻れる */
export function SlotPicker({ menuIds, staffId, value, onChange, mode = 'public', excludeBookingId, maxDays }: {
  menuIds: number[]
  staffId: number | null
  value: Picked | null
  onChange: (v: Picked | null) => void
  mode?: 'public' | 'admin'
  excludeBookingId?: number
  maxDays?: number
}) {
  const today = todayJst()
  const [start, setStart] = useState(value ? weekOf(value.date, today) : today)
  const [day, setDay] = useState<string | null>(value?.date ?? null)
  const url = mode === 'public' ? '/api/public/availability' : '/api/admin/availability'
  const { data, isLoading, error, isFetching } = useQuery({
    queryKey: ['availability', mode, menuIds.join(','), staffId, start, excludeBookingId],
    queryFn: () => api.get<{ days: DaySlots[] }>(url, {
      menu_ids: menuIds.map(String), staff_id: staffId ?? undefined, start, days: 7, exclude_booking_id: excludeBookingId,
    }),
    placeholderData: (prev) => prev,
  })

  // 週を動かしたら、選べる最初の日を選んでおく
  useEffect(() => {
    if (!data) return
    if (day && data.days.some((d) => d.date === day)) return
    const first = data.days.find((d) => d.slots.length)
    setDay(first?.date ?? data.days[0]?.date ?? null)
  }, [data, day])

  const current = data?.days.find((d) => d.date === day)
  const lastStart = maxDays ? addDays(today, maxDays - 6) : null
  const canNext = !lastStart || start < lastStart

  return (
    <div className="slot-picker">
      <div className="week-nav">
        <button type="button" className="btn btn-sm" disabled={start <= today} onClick={() => setStart(maxStr(today, addDays(start, -7)))} aria-label="前の週">
          <Icon name="prev" size={16} /> 前の週
        </button>
        <button type="button" className="btn btn-sm" disabled={start === today} onClick={() => { setStart(today); setDay(today) }}>今日へ戻る</button>
        <button type="button" className="btn btn-sm" disabled={!canNext} onClick={() => setStart(addDays(start, 7))} aria-label="次の週">
          次の週 <Icon name="next" size={16} />
        </button>
      </div>
      <ErrorBox error={error} />
      {isLoading ? <Loading label="空き時間を調べています…" /> : data && (
        <>
          <div className="day-tabs" role="tablist" aria-label="日付">
            {data.days.map((d) => (
              <button key={d.date} type="button" role="tab" aria-selected={d.date === day}
                className={`day-tab ${d.date === day ? 'on' : ''} ${d.slots.length ? '' : 'full'}`}
                onClick={() => setDay(d.date)}>
                <span className="day-tab-date">{dayLabel(d.date)}</span>
                <span className="day-tab-note">{d.slots.length ? `空き ${d.slots.length}` : shortReason(d.reason)}</span>
              </button>
            ))}
          </div>
          {current && (
            <div className={`slot-area ${isFetching ? 'is-loading' : ''}`}>
              {current.slots.length ? (
                <>
                  <p className="slot-caption">{dayLabel(current.date)}の空いている時間（開始の時刻）</p>
                  <div className="slots">
                    {current.slots.map((s) => {
                      const on = value?.date === current.date && value.time === s.time
                      return (
                        <button key={s.time} type="button" className={`slot ${on ? 'on' : ''}`} aria-pressed={on}
                          onClick={() => onChange(on ? null : { date: current.date, time: s.time })}>
                          {s.time}
                        </button>
                      )
                    })}
                  </div>
                </>
              ) : <p className="slot-none">{dayLabel(current.date)}は予約できません（{current.reason}）。ほかの日を選んでください。</p>}
            </div>
          )}
        </>
      )}
    </div>
  )
}

function maxStr(a: string, b: string) {
  return a > b ? a : b
}

function weekOf(date: string, today: string) {
  return date < addDays(today, 7) ? today : date
}

function shortReason(r: string) {
  if (r.startsWith('臨時休業')) return '休業'
  if (r === '定休日') return '定休日'
  if (r.includes('先まで')) return '受付前'
  if (r === '受付を締め切りました') return '締切'
  return '満席'
}
