import { BrowserRouter, Link, Outlet, Route, Routes } from 'react-router'
import { Empty } from './components/ui'
import { AuthProvider } from './lib/auth'
import { AdminLayout } from './pages/admin/AdminLayout'
import { BookingDetail } from './pages/admin/BookingDetail'
import { BookingForm } from './pages/admin/BookingForm'
import { Bookings } from './pages/admin/Bookings'
import { Calendar } from './pages/admin/Calendar'
import { Login } from './pages/admin/Login'
import { Menus, Settings, StaffPage } from './pages/admin/Master'
import { TimeOffs } from './pages/admin/TimeOffs'
import { Today } from './pages/admin/Today'
import { Booking } from './pages/public/Booking'
import { Home } from './pages/public/Home'
import { Manage } from './pages/public/Manage'
import { PublicLayout } from './pages/public/PublicLayout'

function NotFound() {
  return <PublicLayout><Empty title="ページが見つかりません"><Link to="/">お店のページへ</Link></Empty></PublicLayout>
}

export function AppRoutes() {
  return (
    <Routes>
      {/* お客さん（ログインなし）：紹介ページ → 予約 */}
      <Route index element={<Home />} />
      <Route path="reserve" element={<Booking />} />
      <Route path="booking/:token" element={<Manage />} />
      {/* お店（ログインあり）。お客さんの画面とはリンクでつながない */}
      <Route path="admin" element={<AuthProvider><Outlet /></AuthProvider>}>
        <Route path="login" element={<Login />} />
        <Route element={<AdminLayout />}>
          <Route index element={<Today />} />
          <Route path="calendar" element={<Calendar />} />
          <Route path="bookings" element={<Bookings />} />
          <Route path="bookings/new" element={<BookingForm />} />
          <Route path="bookings/:id" element={<BookingDetail />} />
          <Route path="bookings/:id/edit" element={<BookingForm />} />
          <Route path="time-offs" element={<TimeOffs />} />
          <Route path="menus" element={<Menus />} />
          <Route path="staff" element={<StaffPage />} />
          <Route path="settings" element={<Settings />} />
          <Route path="*" element={<Empty title="ページが見つかりません"><Link to="/admin">今日の予約へ</Link></Empty>} />
        </Route>
      </Route>
      <Route path="*" element={<NotFound />} />
    </Routes>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <AppRoutes />
    </BrowserRouter>
  )
}
