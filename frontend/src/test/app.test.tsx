import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppRoutes } from '../App'
import { ToastProvider } from '../components/ui'
import { addDays, todayJst } from '../lib/format'

const today = todayJst()
const shop = {
  shop_name: 'テスト美容室', phone: '03-0000-0000', address: '見本区 1-2-3', intro: '見本の美容室です。\nお一人ずつ仕上げます。', days_ahead: 60, lead_minutes: 60, cancel_hours: 24,
  hours: ['月', '火', '水', '木', '金', '土', '日'].map((label, i) => ({ weekday: i, label, closed: i === 1, open: '10:00', close: '19:00' })),
  closed_days: [], today,
  menus: [
    { id: 1, name: 'カット', description: 'シャンプー込み\n長さは当日ご相談', duration_min: 60, price: 5500, addon: false },
    { id: 2, name: 'カラー', description: '', duration_min: 120, price: 11000, addon: false },
    { id: 3, name: 'ヘッドスパ', description: '', duration_min: 30, price: 3300, addon: true },
    { id: 4, name: '眉カット', description: '', duration_min: 30, price: 1100, addon: true },
  ],
  staff: [{ id: 7, name: '山本 さくら', profile: 'カットが得意' }],
}
const days = Array.from({ length: 7 }, (_, i) => ({
  date: addDays(today, i), reason: i === 1 ? '定休日' : '', slots: i === 1 ? [] : [{ time: '10:00' }, { time: '10:30' }],
}))
const booking = {
  number: 'R123456', status: 'booked', status_label: '予約済み', start_at: `${addDays(today, 2)}T10:00:00+09:00`,
  end_at: `${addDays(today, 2)}T11:00:00+09:00`, menu: { id: 1, name: 'カット', price: 5500, duration_min: 60 },
  items: [{ menu_id: 1, name: 'カット', price: 5500, duration_min: 60 }],
  staff: { id: 7, name: '山本 さくら' }, nominated: false, customer_name: '見本 花子', customer_kana: '', phone: '090-1234-5678',
  email: 'hanako@example.com', request_note: '', can_modify: true, deadline: `${addDays(today, 1)}T10:00:00+09:00`, token: 'R123456.abc',
}

function json(body: unknown, status = 200) {
  return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }))
}

type Handler = (url: string, init?: RequestInit) => Promise<Response>
function mockApi(routes: Record<string, Handler>) {
  const fn = vi.fn((url: string, init?: RequestInit) => {
    const path = url.split('?')[0]
    const key = `${init?.method ?? 'GET'} ${path}`
    const h = routes[key] ?? routes[path]
    return h ? h(url, init) : json({ message: 'ログインしてください。' }, path === '/api/auth/me' ? 401 : 404)
  })
  vi.stubGlobal('fetch', fn)
  return fn
}

function renderApp(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <MemoryRouter initialEntries={[path]}>
          <AppRoutes />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  )
}

afterEach(() => vi.unstubAllGlobals())

async function goToConfirm() {
  await userEvent.click(await screen.findByRole('checkbox', { name: /^カット/ }))
  await userEvent.click(screen.getByRole('checkbox', { name: /ヘッドスパ/ }))
  await userEvent.click(screen.getByRole('button', { name: '次へ' }))
  await userEvent.click(screen.getByRole('radio', { name: /指名なし/ }))
  await userEvent.click(screen.getByRole('button', { name: '次へ' }))
  await userEvent.click((await screen.findAllByRole('button', { name: '10:30' }))[0])
  await userEvent.click(screen.getByRole('button', { name: '次へ' }))
  await userEvent.type(screen.getByLabelText(/お名前/), '見本 花子')
  await userEvent.type(screen.getByLabelText(/電話番号/), '090-1234-5678')
  await userEvent.type(screen.getByLabelText(/メールアドレス/), 'hanako@example.com')
  await userEvent.click(screen.getByRole('button', { name: '確認へ' }))
}

describe('お客さんの予約', () => {
  it('メニュー → 担当 → 日時 → 情報 → 確認 の順に進み、送った内容で予約される', async () => {
    const sent: unknown[] = []
    mockApi({
      '/api/public/shop': () => json(shop),
      '/api/public/availability': () => json({ days }),
      'POST /api/public/bookings': (_u, init) => { sent.push(JSON.parse(String(init?.body))); return json(booking, 201) },
    })
    renderApp('/reserve')
    await goToConfirm()
    expect(screen.getByRole('heading', { name: 'この内容で予約します' })).toBeInTheDocument()
    expect(screen.getByText('8,800')).toBeInTheDocument()   // 5,500＋3,300
    await userEvent.click(screen.getByRole('button', { name: '予約する' }))
    expect(await screen.findByRole('heading', { name: 'ご予約を受け付けました' })).toBeInTheDocument()
    expect(screen.getByText('R123456')).toBeInTheDocument()
    expect(sent[0]).toMatchObject({ menu_ids: [1, 3], staff_id: null, start_at: `${today}T10:30`, name: '見本 花子', website: '' })
  })

  it('戻っても入力は残る。定休日は時間が出ない', async () => {
    mockApi({ '/api/public/shop': () => json(shop), '/api/public/availability': () => json({ days }) })
    renderApp('/reserve')
    await userEvent.click(await screen.findByRole('checkbox', { name: /^カット/ }))
    await userEvent.click(screen.getByRole('button', { name: '次へ' }))
    await userEvent.click(screen.getByRole('button', { name: '戻る' }))
    expect(screen.getByRole('checkbox', { name: /^カット/ })).toBeChecked()
    await userEvent.click(screen.getByRole('button', { name: '次へ' }))
    await userEvent.click(screen.getByRole('radio', { name: /山本 さくら/ }))
    await userEvent.click(screen.getByRole('button', { name: '次へ' }))
    const closedTab = await screen.findByRole('tab', { name: /定休日/ })
    await userEvent.click(closedTab)
    expect(screen.getByText(/予約できません（定休日）/)).toBeInTheDocument()
  })

  it('先に予約が入った（409）ときは、日時の段階に戻して選び直してもらう', async () => {
    mockApi({
      '/api/public/shop': () => json(shop),
      '/api/public/availability': () => json({ days }),
      'POST /api/public/bookings': () => json({ message: 'その時間は、ほんの少し前にほかの予約が入りました。', field: 'start_at' }, 409),
    })
    renderApp('/reserve')
    await goToConfirm()
    await userEvent.click(screen.getByRole('button', { name: '予約する' }))
    expect(await screen.findByRole('heading', { name: '日時を選んでください' })).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('ほかの予約が入りました')
    expect(screen.getByRole('button', { name: '次へ' })).toBeDisabled()
  })
})

describe('メニューの選び方', () => {
  it('メニューは 1 つ（選び直すと入れかわる）、追加メニューはいくつでも。合計が出て、追加メニューだけでも進める', async () => {
    mockApi({ '/api/public/shop': () => json(shop) })
    renderApp('/reserve')
    const cut = await screen.findByRole('checkbox', { name: /^カット/ })
    expect(screen.getByText(/長さは当日ご相談/)).toBeInTheDocument()     // 説明の 2 行目
    await userEvent.click(cut)
    await userEvent.click(screen.getByRole('checkbox', { name: /^カラー/ }))
    expect(cut).not.toBeChecked()
    await userEvent.click(screen.getByRole('checkbox', { name: /ヘッドスパ/ }))
    await userEvent.click(screen.getByRole('checkbox', { name: /眉カット/ }))
    expect(screen.getByRole('status')).toHaveTextContent('カラー＋ヘッドスパ＋眉カット')
    expect(screen.getByRole('status')).toHaveTextContent('合計 3時間')
    expect(screen.getByRole('status')).toHaveTextContent('15,400')
    await userEvent.click(screen.getByRole('checkbox', { name: /^カラー/ }))   // もう一度押すと外れる
    expect(screen.getByRole('status')).toHaveTextContent('ヘッドスパ＋眉カット')
    expect(screen.getByRole('button', { name: '次へ' })).toBeEnabled()
  })
})

describe('予約の確認（メールのリンク）', () => {
  it('期限の前は、取り消しの確認を出してから取り消す', async () => {
    let canceled = false
    mockApi({
      '/api/public/shop': () => json(shop),
      [`/api/public/bookings/R123456.abc`]: () => json(canceled ? { ...booking, status: 'canceled', can_modify: false } : booking),
      'POST /api/public/bookings/R123456.abc/cancel': () => { canceled = true; return json({ ...booking, status: 'canceled', status_label: '取り消し', can_modify: false }) },
    })
    renderApp('/booking/R123456.abc')
    await userEvent.click(await screen.findByRole('button', { name: '予約を取り消す' }))
    const dialog = screen.getByRole('dialog', { name: '予約を取り消す' })
    await userEvent.click(within(dialog).getByRole('button', { name: '取り消す' }))
    expect(await screen.findByText(/この予約は取り消しました/)).toBeInTheDocument()
    expect(canceled).toBe(true)
  })

  it('期限を過ぎたら、ボタンを出さず電話を案内する', async () => {
    mockApi({
      '/api/public/shop': () => json(shop),
      '/api/public/bookings/R123456.abc': () => json({ ...booking, can_modify: false }),
    })
    renderApp('/booking/R123456.abc')
    expect(await screen.findByText(/24時間前を過ぎたため/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '予約を取り消す' })).not.toBeInTheDocument()
    const note = screen.getByText(/24時間前を過ぎたため/).closest('div')!
    expect(within(note).getByRole('link', { name: '03-0000-0000' })).toHaveAttribute('href', 'tel:0300000000')
  })
})

describe('お店の管理画面', () => {
  const staffMe = { id: 2, name: 'スタッフA', email: 'a@example.com', role: 'staff', role_label: 'スタッフ', is_owner: false, bookable: true }

  it('ログインしていなければログイン画面へ。ログイン画面からお客さんの画面へのリンクはない', async () => {
    mockApi({})
    renderApp('/admin/calendar')
    expect(await screen.findByRole('button', { name: 'ログイン' })).toBeInTheDocument()
    expect(screen.queryAllByRole('link')).toHaveLength(0)
  })

  it('お客さんの画面には、お店のログインへのリンクを出さず、ログインの問い合わせもしない', async () => {
    const fetchMock = mockApi({ '/api/public/shop': () => json(shop) })
    renderApp('/reserve')
    await screen.findByRole('checkbox', { name: /^カット/ })
    const hrefs = screen.queryAllByRole('link').map((a) => a.getAttribute('href') ?? '')
    expect(hrefs.some((h) => h.startsWith('/admin'))).toBe(false)
    expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith('/api/auth'))).toBe(false)
  })

  it('スタッフには店長だけの設定をメニューに出さず、URL で開いても戻す', async () => {
    mockApi({
      '/api/auth/me': () => json(staffMe),
      '/api/admin/today': () => json({ today, hours: '10:00〜19:00', items: [], counts: { today: 0, tomorrow: 0, this_week: 0 }, mail_failed: 0 }),
    })
    renderApp('/admin/settings')
    expect(await screen.findByRole('heading', { name: '今日の予約' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /営業時間・予約の決まり/ })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: /スタッフの休み/ })).toBeInTheDocument()
  })

  it('今日の予約から「来店」を記録する（版つき）', async () => {
    const item = { ...booking, id: 5, source: 'web', staff_memo: '', version: 3, created_at: '', canceled_by: null, reminder_sent_at: null, start_at: `${today}T10:00:00+09:00`, end_at: `${today}T11:00:00+09:00` }
    const sent: unknown[] = []
    mockApi({
      '/api/auth/me': () => json(staffMe),
      '/api/admin/today': () => json({ today, hours: '10:00〜19:00', items: [item], counts: { today: 1, tomorrow: 0, this_week: 1 }, mail_failed: 1 }),
      'PATCH /api/admin/bookings/5/status': (_u, init) => { sent.push(JSON.parse(String(init?.body))); return json({ ...item, status: 'visited', status_label: '来店済み', events: [], mails: [] }) },
    })
    renderApp('/admin')
    expect(await screen.findByText(/送れなかったメールが 1 件/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '見本 花子 様を来店済みにする' }))
    await waitFor(() => expect(sent[0]).toEqual({ status: 'visited', version: 3, send_mail: true }))
  })
})

describe('お店の紹介ページ', () => {
  it('どのお店か・営業時間・予約するボタンを最初に出し、メニューやスタッフから予約へ進める', async () => {
    mockApi({ '/api/public/shop': () => json(shop) })
    renderApp('/')
    expect(await screen.findByRole('heading', { level: 1, name: 'テスト美容室' })).toBeInTheDocument()
    expect(screen.getByText('見本の美容室です。')).toBeInTheDocument()
    expect(screen.getByText(/月・水・木・金・土・日 10:00〜19:00/)).toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: 'Web で予約する' })[0]).toHaveAttribute('href', '/reserve')
    expect(screen.getByRole('link', { name: 'カットで予約する' })).toHaveAttribute('href', '/reserve?menu=1')
    expect(screen.getByRole('link', { name: '指名して予約' })).toHaveAttribute('href', '/reserve?staff=7')
    const hrefs = screen.getAllByRole('link').map((a) => a.getAttribute('href') ?? '')
    expect(hrefs.some((h) => h.startsWith('/admin'))).toBe(false)
  })

  it('紹介ページから来たメニュー・担当は、予約の画面で選んである', async () => {
    mockApi({ '/api/public/shop': () => json(shop), '/api/public/availability': () => json({ days }) })
    renderApp('/reserve?menu=3&staff=7')
    expect(await screen.findByRole('checkbox', { name: /ヘッドスパ/ })).toBeChecked()
    await userEvent.click(screen.getByRole('button', { name: '次へ' }))
    expect(screen.getByRole('radio', { name: /山本 さくら/ })).toBeChecked()
  })
})

describe('予約の一覧（お店）', () => {
  it('担当で絞り込め、予約済みの行には「変更」がある', async () => {
    const item = { ...booking, id: 5, source: 'shop', staff_memo: '', version: 1, created_at: '', canceled_by: null, reminder_sent_at: null }
    const urls: string[] = []
    mockApi({
      '/api/auth/me': () => json({ id: 1, name: '店長', email: 'o@example.com', role: 'owner', role_label: '店長', is_owner: true, bookable: true }),
      '/api/admin/staff': () => json([{ id: 7, name: '山本 さくら', profile: '', bookable: true, sort_order: 0, active: true, email: '', role: 'staff', role_label: 'スタッフ', can_login: false, version: 1, last_login_at: null }]),
      '/api/admin/bookings': (url) => { urls.push(url); return json({ items: [item], total: 1, page: 1, per_page: 30 }) },
    })
    renderApp('/admin/bookings')
    expect(await screen.findByRole('link', { name: '見本 花子 様の予約を変更' })).toHaveAttribute('href', '/admin/bookings/5/edit')
    await userEvent.selectOptions(screen.getByRole('combobox', { name: '担当' }), '7')
    await waitFor(() => expect(urls.at(-1)).toContain('staff_id=7'))
  })
})
