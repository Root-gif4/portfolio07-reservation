// 金額・日付・時刻の書き方（日本時間）。日付は「YYYY-MM-DD」の文字のまま計算して、PC の時差の影響を受けないようにする。

import type { Status } from './types'

export const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土']
export const STATUS: Record<Status, string> = { booked: '予約済み', visited: '来店済み', no_show: '無断キャンセル', canceled: '取り消し' }

/** 「5,500」（円は呼ぶ側で小さく付ける） */
export const num = (n: number) => n.toLocaleString('ja-JP')
export const yen = (n: number) => `${num(n)}円`

export function todayJst(): string {
  return new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Tokyo' })
}

export function addDays(s: string, n: number): string {
  const d = new Date(`${s}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

export function weekday(s: string): number {
  return new Date(`${s}T00:00:00Z`).getUTCDay()
}

/** 「12/10（水）」 */
export function dayLabel(s: string): string {
  return `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}（${WEEKDAYS[weekday(s)]}）`
}

/** 「2026年12月10日（水）」 */
export function longDay(s: string): string {
  return `${s.slice(0, 4)}年${Number(s.slice(5, 7))}月${Number(s.slice(8, 10))}日（${WEEKDAYS[weekday(s)]}）`
}

/** ISO の日時（+09:00 付き）から、日本時間の日付と時刻を取り出す */
export function jstParts(iso: string): { date: string; time: string } {
  const d = new Date(iso)
  const date = d.toLocaleDateString('sv-SE', { timeZone: 'Asia/Tokyo' })
  const time = d.toLocaleTimeString('ja-JP', { timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit', hour12: false })
  return { date, time }
}

/** 「12/10（水）10:00〜11:00」 */
export function range(startIso: string, endIso: string): string {
  const s = jstParts(startIso)
  return `${dayLabel(s.date)}${s.time}〜${jstParts(endIso).time}`
}

/** 「12/10（水）10:00」 */
export function dateTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  const s = jstParts(iso)
  return `${dayLabel(s.date)}${s.time}`
}

export function minutesLabel(min: number): string {
  const h = Math.floor(min / 60)
  const m = min % 60
  return h ? `${h}時間${m ? `${m}分` : ''}` : `${m}分`
}

/** 「10:00」を 0 時からの分に */
export function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number)
  return h * 60 + m
}

/** 30 分きざみの時刻の選択肢（営業時間の設定用） */
export function halfHours(from = 6, to = 23): string[] {
  const out: string[] = []
  for (let h = from; h <= to; h++) for (const m of ['00', '30']) out.push(`${String(h).padStart(2, '0')}:${m}`)
  return out
}
