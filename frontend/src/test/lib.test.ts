import { describe, expect, it } from 'vitest'
import { toQuery } from '../lib/api'
import { addDays, dayLabel, longDay, minutesLabel, range, toMinutes, weekday } from '../lib/format'
import { dropTarget, mondayOf, place } from '../pages/admin/Calendar'
import { hoursSummary } from '../pages/public/Home'

describe('日付と時刻', () => {
  it('日付の計算（月・年またぎ）と曜日', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02')
    expect(weekday('2026-12-04')).toBe(5)
    expect(dayLabel('2026-12-04')).toBe('12/4（金）')
    expect(longDay('2027-01-01')).toBe('2027年1月1日（金）')
  })
  it('日本時間の範囲の表示', () => {
    expect(range('2026-12-10T10:00:00+09:00', '2026-12-10T11:30:00+09:00')).toBe('12/10（木）10:00〜11:30')
    expect(range('2026-12-10T01:00:00Z', '2026-12-10T02:00:00Z')).toBe('12/10（木）10:00〜11:00')   // UTC で届いても日本時間で
  })
  it('所要時間と分', () => {
    expect(minutesLabel(30)).toBe('30分')
    expect(minutesLabel(90)).toBe('1時間30分')
    expect(minutesLabel(120)).toBe('2時間')
    expect(toMinutes('10:30')).toBe(630)
  })
  it('条件を URL にする（空は付けない）', () => {
    expect(toQuery({ q: 'a b', status: ['booked', 'visited'], staff_id: undefined, page: 2 })).toBe('?q=a+b&status=booked&status=visited&page=2')
  })
})

describe('カレンダーの位置', () => {
  it('週は月曜から', () => {
    expect(mondayOf('2026-12-06')).toBe('2026-11-30')   // 日曜
    expect(mondayOf('2026-12-07')).toBe('2026-12-07')   // 月曜
  })
  it('予約の箱：上からの位置と高さ、スタッフの列', () => {
    // 9:00〜19:00 の表に、10:00〜11:00 の予約。3 人のうち 2 人目
    const p = place('2026-12-10T10:00:00+09:00', '2026-12-10T11:00:00+09:00', 540, 1140, 1, 3)
    expect(p.top).toBeCloseTo(10)
    expect(p.height).toBeCloseTo(10)
    expect(p.left).toBeCloseTo(33.33, 1)
    expect(p.width).toBeCloseTo(33.33, 1)
  })
})

describe('カレンダーのドラッグ', () => {
  it('落とした位置を 30 分きざみの時刻と担当の列にする。表の外へははみ出さない', () => {
    // 9:00〜19:00（600 分）を 600px で表示、3 人の列（幅 300px）
    expect(dropTarget(240, 600, 150, 300, 540, 1140, 60, 3)).toEqual({ minutes: 780, lane: 1 })   // 13:00・2 列目
    expect(dropTarget(250, 600, 299, 300, 540, 1140, 60, 3)).toEqual({ minutes: 780, lane: 2 })   // 13:10 は 13:00 に
    expect(dropTarget(-40, 600, -5, 300, 540, 1140, 60, 3)).toEqual({ minutes: 540, lane: 0 })
    expect(dropTarget(590, 600, 10, 300, 540, 1140, 90, 3).minutes).toBe(1050)                   // 17:30（終わりが 19:00 を超えない）
  })
})

describe('営業時間のまとめ', () => {
  it('同じ時間の曜日をまとめ、定休日を分ける', () => {
    const h = ['月', '火', '水', '木', '金', '土', '日'].map((label, i) => ({
      weekday: i, label, closed: i === 1, open: i >= 5 ? '09:00' : '10:00', close: '19:00',
    }))
    expect(hoursSummary(h)).toEqual({ open: ['月・水・木・金 10:00〜19:00', '土・日 09:00〜19:00'], closed: '火' })
  })
})
