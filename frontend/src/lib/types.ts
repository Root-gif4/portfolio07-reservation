// API の型（backend の返事と同じ形）

export type Status = 'booked' | 'visited' | 'no_show' | 'canceled'

export interface Ref {
  id: number
  name: string
}

export interface MenuItem {
  id: number
  name: string
  description: string
  duration_min: number
  price: number
  /** 追加メニュー（ほかと一緒にいくつでも選べる） */
  addon: boolean
}

export interface ShopInfo {
  shop_name: string
  phone: string
  address: string
  intro: string
  days_ahead: number
  lead_minutes: number
  cancel_hours: number
  hours: { weekday: number; label: string; closed: boolean; open: string | null; close: string | null }[]
  closed_days: { date: string; note: string }[]
  menus: MenuItem[]
  staff: { id: number; name: string; profile: string }[]
  today: string
}

export interface DaySlots {
  date: string
  reason: string
  slots: { time: string; staff_ids?: number[] }[]
}

export interface Booking {
  number: string
  status: Status
  status_label: string
  start_at: string
  end_at: string
  menu: { id: number; name: string; price: number; duration_min: number }
  items: { menu_id: number; name: string; price: number; duration_min: number }[]
  staff: Ref
  nominated: boolean
  customer_name: string
  customer_kana: string
  phone: string
  email: string
  request_note: string
}

export interface PublicBooking extends Booking {
  can_modify: boolean
  deadline: string
  token?: string
}

export interface ShopBooking extends Booking {
  id: number
  source: 'web' | 'shop'
  staff_memo: string
  version: number
  created_at: string
  canceled_by: 'customer' | 'shop' | null
  reminder_sent_at: string | null
}

export interface BookingDetail extends ShopBooking {
  events: { at: string; actor: string; summary: string }[]
  mails: { at: string; kind: string; to: string; ok: boolean }[]
}

export interface Me {
  id: number
  name: string
  email: string
  role: 'owner' | 'staff'
  role_label: string
  is_owner: boolean
  bookable: boolean
}

export interface Page<T> {
  items: T[]
  total: number
  page: number
  per_page: number
}

export interface AdminMenu extends MenuItem {
  active: boolean
  sort_order: number
  version: number
}

export interface AdminStaff {
  id: number
  name: string
  profile: string
  bookable: boolean
  sort_order: number
  active: boolean
  email: string
  role: 'owner' | 'staff'
  role_label: string
  can_login: boolean
  version: number
  last_login_at: string | null
}

export interface Settings {
  shop_name: string
  phone: string
  address: string
  intro: string
  days_ahead: number
  lead_minutes: number
  cancel_hours: number
  reminder_hour: number
  version: number
  hours: { weekday: number; label: string; closed: boolean; open_time: string; close_time: string }[]
}

export interface TimeOff {
  id: number
  staff: Ref
  start_at: string
  end_at: string
  note: string
  can_delete?: boolean
}

export interface CalendarData {
  days: { date: string; closed: boolean; reason: string; open: string | null; close: string | null }[]
  bookings: ShopBooking[]
  time_offs: TimeOff[]
  staff: Ref[]
}

export interface TodayData {
  today: string
  hours: string
  items: ShopBooking[]
  counts: { today: number; tomorrow: number; this_week: number }
  mail_failed: number
}
