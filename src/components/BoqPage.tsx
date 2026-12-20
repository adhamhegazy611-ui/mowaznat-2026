import { useEffect, useMemo, useState } from 'react'
import { api, type BoqRow } from '../lib/api'
import { fmtNum, normalize } from '../lib/util'

const day = (s: string | null) => (s ? s.slice(0, 10).split('-').reverse().join('/') : '')
const when = (s: string) => new Date(s).toLocaleString('ar-EG', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

/** «موقف المقايسات»: اللي منظومة المكتب بتبعته (كل كتيبة بتشوف مشاريعها بس — من قاعدة البيانات) */
export default function BoqPage({ onOpenProject }: { onOpenProject: (id: number) => void }) {
  const [rows, setRows] = useState<BoqRow[] | null>(null)
  const [err, setErr] = useState('')
  const [q, setQ] = useState('')
  const [bat, setBat] = useState('')
  const [st, setSt] = useState('')

  const load = () => { setErr(''); api.listBoq().then(setRows).catch((e) => { setErr((e as Error).message); setRows([]) }) }
  useEffect(load, [])

  const bats = useMemo(() => [...new Set((rows ?? []).map((r) => r.battalion).filter(Boolean) as string[])].sort(), [rows])
  const sts = useMemo(() => {
    const m = new Map<string, number>()
    ;(rows ?? []).forEach((r) => { if (r.status) m.set(r.status, (m.get(r.status) ?? 0) + 1) })
    return [...m.entries()].sort((a, b) => b[1] - a[1])
  }, [rows])

  const shown = useMemo(() => {
    const nq = normalize(q)
    return (rows ?? []).filter((r) =>
      (!bat || r.battalion === bat) && (!st || r.status === st) &&
      (!nq || normalize([r.est_no, r.company, r.project_no, r.project_name, r.status, r.battalion].filter(Boolean).join(' ')).includes(nq)))
  }, [rows, q, bat, st])

  const total = shown.reduce((a, r) => a + (Number(r.value) || 0), 0)
  const last = (rows ?? []).reduce<string | null>((m, r) => (!m || r.received_at > m ? r.received_at : m), null)

  return (
    <div className="boq">
      <div className="ptg-top">
        <div className="pt-row">
          <h1>موقف المقايسات <span>{shown.length.toLocaleString('ar-EG')} مقايسة</span></h1>
          {last && <span className="boq-last">آخر تحديث من منظومة المكتب: {when(last)}</span>}
          <button className="btn" onClick={load}>🔄 تحديث</button>
        </div>
        <input className="pt-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="🔍 دوّر برقم المقايسة أو الشركة أو المشروع…" />
        {bats.length > 1 && (
          <div className="pt-chips">
            <button className={!bat ? 'on' : ''} onClick={() => setBat('')}>كل الكتايب</button>
            {bats.map((b) => <button key={b} className={bat === b ? 'on' : ''} onClick={() => setBat(bat === b ? '' : b)}>{b}</button>)}
          </div>
        )}
        {sts.length > 0 && (
          <div className="pt-chips">
            <button className={!st ? 'on' : ''} onClick={() => setSt('')}>كل المواقف</button>
            {sts.map(([s, n]) => <button key={s} className={st === s ? 'on' : ''} onClick={() => setSt(st === s ? '' : s)}>{s} <i>{n}</i></button>)}
          </div>
        )}
      </div>

      {err && <div className="card" style={{ color: '#b42318' }}>تعذّر التحميل: {err}</div>}
      {rows == null ? <div className="card"><div className="spinner">جاري التحميل…</div></div> : !rows.length ? (
        <div className="card empty">لسه منظومة المكتب ما بعتتش أي مقايسات.</div>
      ) : (
        <div className="sheet-wrap boq-wrap">
          <table className="sheet boq-t">
            <thead>
              <tr>
                <th>رقم المقايسة</th><th>الشركة</th><th>رقم المشروع</th><th>اسم المشروع</th><th>ك</th>
                <th>القيمة</th><th>الموقف</th><th>تاريخ الموقف</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.office_id}>
                  <td className="c-num">{r.est_no}</td>
                  <td className="c-text">{r.company}</td>
                  <td>{r.project_no}</td>
                  <td>{r.mz_id ? <a className="pname" href={'#p/' + r.mz_id} onClick={(e) => { e.preventDefault(); onOpenProject(r.mz_id!) }}>{r.project_name}</a> : r.project_name}</td>
                  <td>{r.battalion ?? <span className="pp-empty">—</span>}</td>
                  <td className="c-num">{r.value != null ? fmtNum(r.value) : ''}</td>
                  <td><span className="boq-st">{r.status}</span></td>
                  <td>{day(r.status_date)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr><td colSpan={5}>الإجمالي ({shown.length.toLocaleString('ar-EG')})</td><td className="c-num">{fmtNum(Math.round(total * 100) / 100)}</td><td colSpan={2} /></tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  )
}
