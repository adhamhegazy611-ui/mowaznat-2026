import { useEffect, useState } from 'react'
import { api, type SyncEntry } from '../lib/api'
import { COLUMNS, VALUE_KEYS } from '../lib/columns'

const when = (s: string) => new Date(s).toLocaleString('ar-EG', { weekday: 'long', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
const LABEL: Record<string, string> = Object.fromEntries(COLUMNS.map((c) => [c.key, c.label]))
const COLOR_AR: Record<string, string> = { green: 'أخضر', darkgreen: 'أخضر غامق', orange: 'برتقالي', yellow: 'أصفر', red: 'أحمر' }

function val(v: unknown) {
  if (v == null || v === '') return <i className="sc-empty">فاضي</i>
  const t = String(v)
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t.split('-').reverse().join('/')
  if (typeof v === 'number') return v.toLocaleString('en-US', { maximumFractionDigits: 4 })
  return t
}

/** تفاصيل تحديث واحد: المشاريع الجديدة، وكل مشروع اتغير فيه إيه (قبل ← بعد) */
export function RunDetails({ e }: { e: SyncEntry }) {
  const st = e.stats
  if (!st || (!st.changes && !st.added)) return <p className="sc-note">{e.summary} — التفاصيل مش متسجلة للتحديث ده (بتتسجل من أول التحديث الجاي).</p>
  const added = st.added ?? []
  const real = (st.changes ?? []).filter((c) => c.f.some(([k]) => !VALUE_KEYS.includes(k)) || c.col?.length)
  const onlyOrder = (st.changes ?? []).length - real.length
  if (!added.length && !real.length)
    return <p className="sc-note">✓ مفيش أي تغيير — الموقع مطابق للشيت.{onlyOrder ? ` (${onlyOrder.toLocaleString('ar-EG')} مشروع اتغير ترتيبهم بس)` : ''}</p>
  return (
    <div>
      {added.length > 0 && (
        <div className="sc-block">
          <h4>🆕 مشاريع جديدة اتضافت ({added.length.toLocaleString('ar-EG')})</h4>
          <ul className="sc-new">{added.map((a, i) => <li key={i}><b>{a.n}</b>{a.s ? <span> — {a.s}</span> : null}{a.b ? <span> — ك {a.b}</span> : null}</li>)}</ul>
        </div>
      )}
      {real.length > 0 && (
        <div className="sc-block">
          <h4>✏️ مشاريع اتعدلت ({real.length.toLocaleString('ar-EG')})</h4>
          {real.map((c, i) => (
            <div className="sc-proj" key={i}>
              <div className="sc-name">{c.n}{c.s ? <span> — {c.s}</span> : null}</div>
              <table className="sc-tbl"><tbody>
                {c.f.filter(([k]) => !VALUE_KEYS.includes(k)).map(([k, a, b]) => (
                  <tr key={k}><th>{LABEL[k] ?? k}</th><td className="sc-old">{val(a)}</td><td className="sc-arrow">←</td><td className="sc-newv">{val(b)}</td></tr>
                ))}
                {c.col?.length ? <tr><th>اللون</th><td colSpan={3}>اتغير لون {c.col.map((k) => LABEL[k] ?? k).join('، ')}</td></tr> : null}
              </tbody></table>
            </div>
          ))}
        </div>
      )}
      {onlyOrder > 0 && <p className="sc-note">و{onlyOrder.toLocaleString('ar-EG')} مشروع اتغير ترتيبهم في الشيت بس.</p>}
    </div>
  )
}

function ChangesModal({ runs, title, onClose }: { runs: SyncEntry[]; title: string; onClose: () => void }) {
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true">
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="btn ghost small" onClick={onClose}>✕</button>
        </div>
        <div className="modal-body">
          {!runs.length && <p className="sc-note">مفيش تحديثات متسجلة.</p>}
          {runs.map((e, i) => (
            <div key={i} className="sc-run">
              <div className="sc-when">{when(e.at)}</div>
              <RunDetails e={e} />
            </div>
          ))}
        </div>
        <div className="modal-foot"><button className="btn primary" onClick={onClose}>تمام</button></div>
      </div>
    </div>
  )
}

/** التحديث من شيت «موقف المشاريع» على Google Drive — في صفحة الإدارة */
export default function DriveSync({ toast, reload }: { toast: (m: string) => void; reload: () => void }) {
  const [last, setLast] = useState<SyncEntry | null>(null)
  const [busy, setBusy] = useState(false)
  const [show, setShow] = useState<{ runs: SyncEntry[]; title: string } | null>(null)
  useEffect(() => { void api.lastSync().then(setLast).catch(() => {}) }, [])

  const run = async () => {
    setBusy(true)
    try {
      const r = await api.driveSync()
      setLast(r)
      toast('✓ ' + r.summary)
      setShow({ runs: [r], title: 'نتيجة التحديث من Drive — اللي اتغير' })
      reload()
    } catch (e) {
      toast('التحديث فشل: ' + (e as Error).message)
      void api.lastSync().then(setLast).catch(() => {})
    } finally {
      setBusy(false)
    }
  }

  const history = async () => {
    try {
      const rows = await api.syncHistory(30)
      const withChanges = rows.filter((e) => (e.stats?.added?.length ?? 0) > 0 || (e.stats?.changes ?? []).some((c) => c.f.length || c.col?.length)).slice(0, 5)
      setShow({ runs: withChanges.length ? withChanges : rows.slice(0, 1), title: '🆕 اللي اتغير في آخر التحديثات (آخر ٥ فيهم تغيير)' })
    } catch (e) {
      toast('تعذّر تحميل آخر التحديثات: ' + (e as Error).message)
    }
  }

  return (
    <div className="card">
      <h3>التحديث من Google Drive</h3>
      <p style={{ marginTop: -6, color: 'var(--ink-3)', fontSize: 13 }}>
        الموقع بيتحدث لوحده كل يوم الساعة ١٠ بالليل من شيت «موقف المشاريع» على Drive. الخانة الفاضية في الشيت مش بتمسح حاجة، ومفيش مشروع
        بيتحذف، ولينكات الملفات اللي في الموقع بتفضل زي ما هي.
      </p>
      {last && (
        <p style={{ fontSize: 13, margin: '0 0 10px', color: last.ok ? 'var(--ink-2)' : '#b42318' }}>
          {last.ok ? 'آخر تحديث: ' : '⚠️ آخر محاولة فشلت: '}<b>{when(last.at)}</b> — {last.summary}
        </p>
      )}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button className="btn primary" disabled={busy} onClick={run}>
          {busy ? '⏳ جاري التحديث…' : '🔄 حدّث من Drive دلوقتي'}
        </button>
        <button className="btn" disabled={busy} onClick={history}>🆕 إيه اللي اتغير؟</button>
      </div>
      {show && <ChangesModal runs={show.runs} title={show.title} onClose={() => setShow(null)} />}
    </div>
  )
}
