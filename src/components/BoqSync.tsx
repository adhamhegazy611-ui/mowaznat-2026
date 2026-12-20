import { useEffect, useState } from 'react'
import { api, type BoqSyncInfo } from '../lib/api'
import { copyText } from '../lib/util'

const ENDPOINT = 'https://qadrtqtydtgzachfzpqw.supabase.co/functions/v1/boq-sync'
const when = (s: string) => new Date(s).toLocaleString('ar-EG', { weekday: 'long', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

/** صفحة الإدارة: رابط وتوكن ربط منظومة المكتب (موقف المقايسات) */
export default function BoqSync({ toast }: { toast: (m: string) => void }) {
  const [info, setInfo] = useState<BoqSyncInfo | null>(null)
  const [show, setShow] = useState(false)
  const load = () => { void api.boqSyncInfo().then(setInfo).catch(() => {}) }
  useEffect(load, [])
  const rotate = async () => {
    if (!confirm('توكن جديد؟ القديم هيبطل يشتغل، ولازم تبعت الجديد لمنظومة المكتب.')) return
    try { await api.boqRotateToken(); load(); setShow(true); toast('✓ اتعمل توكن جديد') } catch (e) { toast('تعذّر: ' + (e as Error).message) }
  }
  return (
    <div className="card">
      <h3>ربط منظومة المكتب — موقف المقايسات</h3>
      <p style={{ marginTop: -6, color: 'var(--ink-3)', fontSize: 13 }}>
        منظومة المكتب بتبعت موقف المقايسات على الرابط ده بالتوكن السري، وبيظهر عندك في تاب «موقف المقايسات». المقايسة الجديدة بتتضاف واللي موجودة بتتحدّث (على office_id).
      </p>
      <div className="boq-kv">
        <span>الرابط (POST)</span>
        <code>{ENDPOINT}</code>
        <button className="btn small" onClick={() => { copyText(ENDPOINT); toast('اتنسخ الرابط ✓') }}>نسخ</button>
        <span>الهيدر</span>
        <code>X-Sync-Token</code>
        <span />
        <span>التوكن</span>
        <code>{info ? (show ? info.token : '•'.repeat(24)) : '…'}</code>
        <span style={{ display: 'flex', gap: 6 }}>
          <button className="btn small" disabled={!info} onClick={() => setShow(!show)}>{show ? 'إخفاء' : 'إظهار'}</button>
          <button className="btn small" disabled={!info} onClick={() => { if (info) { copyText(info.token); toast('اتنسخ التوكن ✓') } }}>نسخ</button>
        </span>
      </div>
      <p style={{ fontSize: 13, margin: '10px 0' }}>
        {info?.last_push_at ? <>آخر مرة بعتوا: <b>{when(info.last_push_at)}</b> — {info.last_push_rows?.toLocaleString('ar-EG')} مقايسة</> : 'لسه ما بعتوش أي حاجة.'}
      </p>
      <button className="btn" onClick={rotate}>🔁 توكن جديد</button>
    </div>
  )
}
