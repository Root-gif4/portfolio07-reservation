import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'

/** 絞り込みの条件を URL に持つ（戻る・リンクの共有で同じ一覧が出る） */
export function useFilters<T extends Record<string, string>>(defaults: T): [T, (patch: Partial<T>) => void] {
  const [params, setParams] = useSearchParams()
  const values = { ...defaults }
  for (const key of Object.keys(defaults) as (keyof T)[]) {
    const v = params.get(key as string)
    if (v !== null) values[key] = v as T[keyof T]
  }
  const update = (patch: Partial<T>) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined || v === '' || v === defaults[k]) next.delete(k)
      else next.set(k, String(v))
    }
    if (!('page' in patch)) next.delete('page')
    setParams(next, { replace: true })
  }
  return [values, update]
}

/** 画面の幅が狭い（スマホ）かどうか */
export function useNarrow(query = '(max-width: 760px)') {
  const get = () => typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia(query).matches
  const [narrow, setNarrow] = useState(get)
  useEffect(() => {
    if (!window.matchMedia) return
    const m = window.matchMedia(query)
    const on = () => setNarrow(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [query])
  return narrow
}
