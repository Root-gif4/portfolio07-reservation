import { useState, type FormEvent } from 'react'
import { Navigate } from 'react-router'
import { ErrorBox } from '../../components/ui'
import { useAuth } from '../../lib/auth'

export function Login() {
  const { me, login } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  if (me) return <Navigate to="/admin" replace />

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await login(email, password)
    } catch (err) {
      setError(err)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="login-page">
      <form className="login-card" onSubmit={submit}>
        <div>
          <h1>予約の管理</h1>
          <p className="muted small">お店のスタッフ用のページです。メールアドレスとパスワードでログインしてください。</p>
        </div>
        <ErrorBox error={error} />
        <div className="field">
          <label htmlFor="email">メールアドレス</label>
          <input id="email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required maxLength={254} />
        </div>
        <div className="field">
          <label htmlFor="password">パスワード</label>
          <input id="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required maxLength={128} />
        </div>
        <button type="submit" className="btn btn-primary btn-block" disabled={busy}>{busy ? 'ログインしています…' : 'ログイン'}</button>
        <p className="hint">続けて 5 回間違えると、15 分ほどログインできなくなります。</p>
      </form>
    </div>
  )
}
