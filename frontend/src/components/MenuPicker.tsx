import { minutesLabel } from '../lib/format'
import type { MenuItem } from '../lib/types'
import { Price } from './ui'

/** メインのメニュー（追加でないもの）は 1 つまで。選び直すと入れかわり、もう一度押すと外れる。追加メニューはいくつでも */
export function toggleMenu(menus: MenuItem[], selected: number[], id: number): number[] {
  const m = menus.find((x) => x.id === id)
  if (!m) return selected
  if (selected.includes(id)) return selected.filter((x) => x !== id)
  if (m.addon) return [...selected, id]
  const mainIds = new Set(menus.filter((x) => !x.addon).map((x) => x.id))
  return [id, ...selected.filter((x) => !mainIds.has(x))]
}

export function menuTotals(menus: MenuItem[], selected: number[]) {
  const chosen = menus.filter((m) => selected.includes(m.id))
  return {
    chosen: [...chosen].sort((a, b) => Number(a.addon) - Number(b.addon)),
    minutes: chosen.reduce((a, m) => a + m.duration_min, 0),
    price: chosen.reduce((a, m) => a + m.price, 0),
  }
}

/** お客さんのメニュー選び：上に「メニュー（1 つ）」、下に「追加メニュー（いくつでも）」、いちばん下に合計 */
export function MenuPicker({ menus, value, onChange }: { menus: MenuItem[]; value: number[]; onChange: (ids: number[]) => void }) {
  const mains = menus.filter((m) => !m.addon)
  const addons = menus.filter((m) => m.addon)
  const total = menuTotals(menus, value)
  const row = (m: MenuItem) => {
    const on = value.includes(m.id)
    return (
      <li key={m.id}>
        <label className={`choice ${on ? 'on' : ''}`}>
          <input type="checkbox" checked={on} onChange={() => onChange(toggleMenu(menus, value, m.id))} />
          <span className="choice-main">
            <strong>{m.name}</strong>
            {m.description && <span className="muted small pre">{m.description}</span>}
            <span className="muted small">所要 {minutesLabel(m.duration_min)}</span>
          </span>
          <Price value={m.price} />
        </label>
      </li>
    )
  }
  return (
    <div className="menu-picker">
      {mains.length > 0 && (
        <fieldset className="menu-group">
          <legend>メニュー<span className="muted small">（1 つ選べます）</span></legend>
          <ul className="choice-list">{mains.map(row)}</ul>
        </fieldset>
      )}
      {addons.length > 0 && (
        <fieldset className="menu-group">
          <legend>追加メニュー<span className="muted small">（いくつでも。追加メニューだけでも予約できます）</span></legend>
          <ul className="choice-list">{addons.map(row)}</ul>
        </fieldset>
      )}
      <div className="menu-total" role="status">
        {total.chosen.length ? (
          <>
            <span>{total.chosen.map((m) => m.name).join('＋')}</span>
            <span className="menu-total-num">合計 {minutesLabel(total.minutes)}・<Price value={total.price} /></span>
          </>
        ) : <span className="muted">メニューを選んでください</span>}
      </div>
    </div>
  )
}
