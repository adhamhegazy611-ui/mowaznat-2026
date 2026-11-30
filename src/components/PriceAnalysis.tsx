// عرض تحليل السعر بشكل نضيف: البنود على اليمين (كل شيت = بند)، تدوس على البند يظهر تحليله كمستند مرتب
// للقراءة بس — محدش يقدر يعدّل
import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { createRoot } from 'react-dom/client'
import { api } from '../lib/api'
import { openSheet } from '../lib/files'
import { loadSheets, type Sheet, type Cell } from './SheetViewer'

type Kpi = { label: string; v: number; unit: string }
type Item = { name: string; title: string; desc: string; kpis: Kpi[]; price: Kpi | null; sheet: Sheet; cols: number[] }

const num = (t: string) => { const v = Number(t.replace(/,/g, '').replace(/%$/, '')); return Number.isFinite(v) ? v : null }
const fmt = (v: number) => v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const clean = (s: string) => s.replace(/\(\d+\)\s*$/, '').replace(/\s+/g, ' ').trim()
// الوحدة: من كلام صريح بس (ج/م2، /م3، «بالمتر المكعب»…) — لو مش واضحة مبنكتبش وحدة أحسن ما نكتب غلط
const TOK: [RegExp, string][] = [[/\/\s*م\s*2|\/\s*م²/g, 'ج/م²'], [/\/\s*م\s*3|\/\s*م³/g, 'ج/م³'], [/\/\s*م\.\s*ط|\/\s*م\s*ط\b/g, 'ج/م.ط'], [/ج\s*\/\s*طن/g, 'ج/طن']]
const unitTok = (s: string) => { let best = '', n = 0; for (const [re, u] of TOK) { const k = (s.match(re) || []).length; if (k > n) { n = k; best = u } } return best }
const unitWord = (s: string) => (/(بال)?متر\s*(ال)?مكعب/.test(s) ? 'ج/م³' : /(بال)?متر\s*(ال)?(مسطح|مربع)/.test(s) ? 'ج/م²' : /(بال)?متر\s*(ال)?طولي/.test(s) ? 'ج/م.ط' : '')

// البند: عنوانه ووصفه، والأسعار النهائية (الصفوف اللي فيها «سعر البند»)
export function toItem(sh: Sheet): Item {
  const texts: string[] = []
  sh.rows.forEach((r) => r.cells.forEach((c) => { if (c && c.t && !c.num) texts.push(c.t) }))
  const desc = texts.find((t) => t.length > 45 && !/سعر البند|إجمال|اجمال/.test(t)) || ''
  const title = texts.find((t) => /تحليل سعر/.test(t)) || clean(sh.name)
  const unit = unitWord(desc) || unitWord(title) || (/^\s*يومية/.test(sh.name) ? 'ج/يوم' : '')
  const kpis: Kpi[] = []
  sh.rows.forEach((r, ri) => {
    const lab = r.cells.find((c) => c && !c.num && /سعر البند/.test(c.t))
    if (!lab) return
    // السعر = أول رقم حقيقي في الصف (من غير المعاملات زي 1.46 ومن غير أرقام الملاحظات الصغيرة)
    const pick = (cs: (Cell | null)[]) => { const v = cs.filter((c): c is Cell => !!c && c.num).map((c) => num(c.t)).filter((x): x is number => x != null && x > 3); if (!v.length) return null; const mx = Math.max(...v); return v.find((x) => x >= mx * 0.25) ?? null }
    let v = pick(r.cells)
    if (v == null) { const nx = sh.rows[ri + 1]; if (nx) v = pick(nx.cells) }
    if (v == null) return
    const rowU = r.cells.map((c) => (c ? c.t : '')).join(' ')
    kpis.push({ label: lab.t.replace(/\s+/g, ' ').trim(), v, unit: unitTok(rowU) || unit })
  })
  // السعر الرئيسي: شامل الضريبة لو موجود، وإلا آخر سعر
  const price = kpis.find((k) => /شامل ضريبة|وضريبة|شامل الضريبة/.test(k.label) && !/غير شامل/.test(k.label)) || kpis[kpis.length - 1] || null
  // الأعمدة اللي فيها حاجة بس
  const nc = Math.max(0, ...sh.rows.map((r) => r.cells.length)), used = new Set<number>()
  sh.rows.forEach((r) => r.cells.forEach((c, i) => { if (c && c.t) for (let k = 0; k < c.cs; k++) used.add(i + k) }))
  const cols = Array.from({ length: nc }, (_, i) => i).filter((i) => used.has(i))
  return { name: clean(sh.name), title, desc, kpis, price, sheet: sh, cols }
}

const shortLab = (s: string) => {
  const inc = /غير شامل/.test(s) ? 'غير شامل الضريبة' : /ضريبة/.test(s) ? 'شامل الضريبة' : /الاستقطاعات/.test(s) ? 'شامل الاستقطاعات' : /الأرباح|الارباح/.test(s) ? 'شامل الأرباح' : /الادارية|الإدارية/.test(s) ? 'شامل المصاريف الإدارية' : 'سعر البند'
  return /علاوة/.test(s) ? inc + ' + علاوة المنطقة' : inc
}

function Doc({ it }: { it: Item }) {
  const sh = it.sheet
  const keep = new Set(it.cols)
  // الصفوف الفاضية بنشيلها
  const rows = sh.rows.filter((r) => r.cells.some((c) => c && c.t))
  return (
    <div className="pa-doc">
      <div className="pa-head">
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="pa-title">{it.name}</div>
          {it.title !== it.name && <div className="pa-sub">{it.title}</div>}
          {it.desc && <div className="pa-desc">{it.desc}</div>}
        </div>
        {it.price && (
          <div className="pa-price">
            <div className="pa-price-v">{fmt(it.price.v)}<small> {it.price.unit || 'ج'}</small></div>
            <div className="pa-price-l">{shortLab(it.price.label)}</div>
          </div>
        )}
      </div>
      {it.kpis.length > 1 && (
        <div className="pa-kpis">
          {it.kpis.map((k, i) => (
            <div key={i} className={'pa-kpi' + (k === it.price ? ' on' : '')} title={k.label}>
              <b>{fmt(k.v)}</b><span>{shortLab(k.label)}</span>
            </div>
          ))}
        </div>
      )}
      <div className="pa-tblw">
        <table className="pa-tbl">
          <tbody>
            {rows.map((r, ri) => {
              const isTot = r.cells.some((c) => c && !c.num && /إجمال|اجمال|سعر البند/.test(c.t))
              return (
                <tr key={ri} className={isTot ? 'tot' : ''}>
                  {r.cells.map((c, ci) => {
                    const start = ci
                    if (!c) return null
                    if (!keep.has(start)) { let any = false; for (let k = 0; k < c.cs; k++) if (keep.has(start + k)) any = true; if (!any) return null }
                    let span = 0; for (let k = 0; k < c.cs; k++) if (keep.has(start + k)) span++
                    const s: CSSProperties = {}
                    if (c.s.fontWeight) s.fontWeight = 600
                    if (c.s.textAlign && !c.num) s.textAlign = c.s.textAlign as CSSProperties['textAlign']
                    const hdr = !!c.s.background && !c.num
                    const v = c.num ? num(c.t) : null
                    return (
                      <td key={ci} colSpan={span || 1} rowSpan={c.rs} style={s} className={(c.num ? 'n' : '') + (hdr ? ' h' : '') + (c.t ? '' : ' e')}>
                        {c.num && v != null && Math.abs(v) >= 1000 ? fmt(v) : c.t}
                      </td>
                    )
                  })}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function Viewer({ path, name, dl, onClose }: { path: string; name: string; dl: boolean; onClose: () => void }) {
  const [items, setItems] = useState<Item[] | null>(null)
  const [err, setErr] = useState('')
  const [i, setI] = useState(0)
  const [q, setQ] = useState('')
  useEffect(() => {
    let dead = false
    ;(async () => {
      try {
        const r = await fetch(await api.sheetUrl(path, name, false)); if (!r.ok) throw new Error('مقدرتش أفتح الملف')
        const sh = await loadSheets(await r.arrayBuffer(), name)
        if (!dead) setItems(sh.map(toItem))
      } catch (e) { if (!dead) setErr((e as Error).message) }
    })()
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', k)
    return () => { dead = true; document.removeEventListener('keydown', k) }
  }, [path, name, onClose])
  const list = useMemo(() => (items || []).map((it, k) => ({ it, k })).filter(({ it }) => !q.trim() || it.name.includes(q.trim()) || it.title.includes(q.trim())), [items, q])
  const cur = items && items[i]
  return (
    <div className="sv-back" onClick={onClose}>
      <div className="sv pa" onClick={(e) => e.stopPropagation()} onContextMenu={(e) => e.preventDefault()}>
        <div className="sv-hd">
          <b style={{ fontSize: 16 }}>تحليل السعر</b>
          <span style={{ color: 'var(--ink-3)', fontSize: 13 }}>{name}</span>
          <span className="sv-ro">👁 عرض بس</span>
          <div style={{ display: 'flex', gap: 6, marginInlineStart: 'auto' }}>
            {dl && <button className="btn small" onClick={() => openSheet(path, name).catch((x) => setErr((x as Error).message))}>⬇ تنزيل الإكسيل</button>}
            <button className="btn small" onClick={onClose}>إغلاق ✕</button>
          </div>
        </div>
        <div className="pa-body">
          <aside className="pa-side">
            <input className="pa-q" placeholder={'🔎 دوّر على بند' + (items ? ' (' + items.length + ')' : '')} value={q} onChange={(e) => setQ(e.target.value)} />
            <div className="pa-list">
              {!items && !err && <div className="sv-msg">جاري فتح التحليل…</div>}
              {list.map(({ it, k }) => (
                <button key={k} className={'pa-li' + (k === i ? ' on' : '')} onClick={() => setI(k)}>
                  <span>{it.name}</span>
                  {it.price && <small>{fmt(it.price.v)}</small>}
                </button>
              ))}
              {items && !list.length && <div className="sv-msg">مفيش بند بالاسم ده</div>}
            </div>
          </aside>
          <main className="pa-main">
            {err ? <div className="sv-msg err">{err}</div> : cur ? <Doc it={cur} /> : null}
          </main>
        </div>
      </div>
    </div>
  )
}

/** يفتح ملف تحليل السعر (Excel) بالشكل المرتب */
export function viewPriceAnalysis(path: string, name?: string | null, dl = false) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const close = () => { root.unmount(); host.remove() }
  root.render(<Viewer path={path} name={name || 'تحليل السعر.xlsx'} dl={dl} onClose={close} />)
}
