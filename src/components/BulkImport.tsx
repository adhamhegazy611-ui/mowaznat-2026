// استيراد موازنات كتير مرة واحدة: تختار الملفات، المنظومة تطابق كل ملف بمشروعه
// (من اسم الملف في «تفاصيل المشروع» أو اسم شيت الموازنة الحالي، وإلا اقتراح من الكلام المشترك)، تراجع الجدول، وبعدين ترفع
import { useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { api } from '../lib/api'
import type { Project } from '../lib/types'

// توحيد الكتابة: همزات، تاء مربوطة، ي/ى/ی، ك/ک، أرقام هندي، «Copy of» و«- Copy»
const base = (s: string) => s.normalize('NFC').replace(/[\u064B-\u0652\u0670]/g, '').replace(/^.*[\\/]/, '').replace(/\.(xlsx|xlsm|xls|xlsb|csv)$/i, '').replace(/^\s*copy of\s*/i, '').replace(/\s*-\s*copy\s*$/i, '').toLowerCase()
  .replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/[ىی]/g, 'ي').replace(/ک/g, 'ك').replace(/ـ/g, '')
  .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0))
const norm = (s: string) => base(s).replace(/[^\p{L}\p{N}]/gu, '')
const STOP = new Set(['موازنه', 'الموازنه', 'موازنة', 'مشروع', 'لمشروع', 'اعمال', 'اجماليه', 'اجمالية', 'نهائيه', 'نهائي', 'مختومه', 'copy', 'of', 'بعد', 'تعديل', 'بتاريخ', 'xlsx', 'الطرق', 'طرق', 'العامه', 'ملحق', 'ذاتي', 'منطقه', 'و'])
const words = (s: string) => base(s)
  .split(/[^\p{L}\p{N}]+/u).filter((w) => w && !STOP.has(w) && !/^\d{1,2}$/.test(w) && !/^\d{4}$/.test(w))

type Row = { f: File; ids: number[]; how: 'exact' | 'guess' | 'none'; skip: boolean }

function match(files: File[], ps: Project[]): Row[] {
  const loose = (k: string) => k.replace(/^\d+/, '')
  const byPath = new Map<string, number[]>(), bySheet = new Map<string, number[]>()
  const add = (m: Map<string, number[]>, k: string, id: number) => { if (!k) return; for (const x of new Set([k, loose(k)])) m.set(x, [...(m.get(x) || []), id]) }
  for (const p of ps) { add(byPath, norm(String(p.file_path || '')), p.id); add(bySheet, norm(String(p.sheet_name || '')), p.id) }
  const inSet = new Set(files.flatMap((f) => [norm(f.name), loose(norm(f.name))]))
  const pid = new Map(ps.map((p) => [p.id, p]))
  return files.map((f) => {
    const k = norm(f.name), kl = loose(k)
    const s = [...new Set([...(bySheet.get(k) || []), ...(bySheet.get(kl) || [])])]
    const pth = [...new Set([...(byPath.get(k) || []), ...(byPath.get(kl) || [])])].filter((id) => !s.includes(id))
    // «تفاصيل المشروع» بيشاور على الملف ده، بس المشروع عليه شيت باسم تاني: لو الشيت ده موجود في الملفات يبقى ده مش بتاعه، وإلا اقتراح يتراجع
    const sh = (id: number) => norm(String(pid.get(id)?.sheet_name || ''))
    const pA = pth.filter((id) => !sh(id)), pB = pth.filter((id) => sh(id) && !inSet.has(sh(id)) && !inSet.has(loose(sh(id))))
    let ids = [...s, ...pA, ...pB]
    if (ids.length) return { f, ids, how: pB.length ? 'guess' : 'exact', skip: false }
    // اقتراح: أكتر مشروع فيه كلام مشترك مع اسم الملف
    const w = words(f.name); if (!w.length) return { f, ids: [], how: 'none', skip: false }
    let best: { id: number; sc: number }[] = []
    for (const p of ps) {
      const pw = new Set([...words(String(p.name || '')), ...words(String(p.file_path || ''))])
      const sc = w.filter((x) => pw.has(x)).length / w.length
      if (sc > (best[0]?.sc ?? 0) + 1e-9) best = [{ id: p.id, sc }]; else if (best.length && Math.abs(sc - best[0].sc) < 1e-9) best.push({ id: p.id, sc })
    }
    ids = best.length && best[0].sc >= 0.6 && best.length <= 2 ? best.map((b) => b.id) : []
    return { f, ids, how: ids.length ? 'guess' : 'none', skip: false }
  })
}

function Importer({ projects, onDone, onClose }: { projects: Project[]; onDone: () => void; onClose: () => void }) {
  const [rows, setRows] = useState<Row[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [log, setLog] = useState<string[]>([])
  const [err, setErr] = useState('')
  const byId = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects])
  const sorted = useMemo(() => projects.slice().sort((a, b) => String(a.name).localeCompare(String(b.name), 'ar')), [projects])
  const set = (i: number, r: Partial<Row>) => setRows((R) => R && R.map((x, k) => (k === i ? { ...x, ...r } : x)))
  const ready = rows ? rows.filter((r) => !r.skip && r.ids.length) : []
  const nUp = ready.reduce((a, r) => a + r.ids.length, 0)

  const go = async () => {
    if (!ready.length) return
    setBusy(true); setErr('')
    const out: string[] = []
    for (const r of ready) {
      for (const id of r.ids) {
        const p = byId.get(id); if (!p) continue
        try {
          const path = await api.uploadSheet(id, r.f)
          await api.patchProject(id, { sheet_path: path, sheet_name: r.f.name })
          if (p.sheet_path && p.sheet_path !== path) await api.removeSheet(p.sheet_path).catch(() => {})
          out.push('✅ ' + p.name + ' ← ' + r.f.name)
        } catch (e) { out.push('⛔ ' + p.name + ' ← ' + r.f.name + ': ' + (e as Error).message) }
        setLog([...out])
      }
    }
    setBusy(false); onDone()
  }

  return (
    <div className="sv-back">
      <div className="sv" style={{ width: 'min(1250px,100%)' }}>
        <div className="sv-hd">
          <b style={{ fontSize: 16 }}>📥 استيراد موازنات</b>
          <span style={{ color: 'var(--ink-3)', fontSize: 13 }}>اختار ملفات الموازنات كلها مرة واحدة — كل ملف هيتحط «شيت الموازنة» لمشروعه مكان القديم</span>
          <div style={{ marginInlineStart: 'auto', display: 'flex', gap: 6 }}>
            {!busy && <button className="btn small" onClick={onClose}>إغلاق ✕</button>}
          </div>
        </div>
        <div style={{ padding: 14, overflow: 'auto', flex: 1 }}>
          {!rows && (
            <label className="btn primary" style={{ cursor: 'pointer' }}>
              اختار ملفات الموازنات (Excel)
              <input type="file" hidden multiple accept=".xlsx,.xlsm,.xls,.xlsb,.csv" onChange={(e) => { const fs = [...(e.target.files || [])]; if (fs.length) setRows(match(fs, projects)) }} />
            </label>
          )}
          {rows && !log.length && (
            <>
              <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', marginBottom: 10, fontSize: 14 }}>
                <span>✅ متطابق: <b>{rows.filter((r) => r.how === 'exact').length}</b></span>
                <span>🔶 اقتراح (راجعه): <b>{rows.filter((r) => r.how === 'guess').length}</b></span>
                <span>❓ مش لاقيله مشروع: <b>{rows.filter((r) => !r.ids.length).length}</b></span>
                <span style={{ marginInlineStart: 'auto' }}>هيترفع <b>{nUp}</b> شيت</span>
              </div>
              <table className="tbl" style={{ width: '100%', fontSize: 13.5 }}>
                <thead><tr><th style={{ width: 36 }}>رفع</th><th>الملف</th><th>المشروع</th></tr></thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={i} style={{ opacity: r.skip ? 0.45 : 1, background: r.how === 'guess' ? '#fff8e6' : !r.ids.length ? '#fdecec' : undefined }}>
                      <td style={{ textAlign: 'center' }}><input type="checkbox" checked={!r.skip && !!r.ids.length} disabled={!r.ids.length} onChange={(e) => set(i, { skip: !e.target.checked })} /></td>
                      <td>{r.how === 'exact' ? '✅' : r.how === 'guess' ? '🔶' : '❓'} {r.f.name}</td>
                      <td>
                        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
                          {r.ids.map((id) => (
                            <span key={id} className="chip" style={{ display: 'inline-flex', gap: 4, alignItems: 'center', border: '1px solid var(--line)', borderRadius: 999, padding: '2px 8px', background: '#fff' }}>
                              {byId.get(id)?.name ?? id}{byId.get(id)?.sheet_path ? ' (هيتبدل)' : ''}
                              <button type="button" title="شيل" style={{ border: 0, background: 'none', cursor: 'pointer' }} onClick={() => set(i, { ids: r.ids.filter((x) => x !== id) })}>✕</button>
                            </span>
                          ))}
                          <select value="" onChange={(e) => { const id = +e.target.value; if (id && !r.ids.includes(id)) set(i, { ids: [...r.ids, id], skip: false }) }} style={{ maxWidth: 260 }}>
                            <option value="">{r.ids.length ? '+ مشروع كمان' : 'اختار المشروع…'}</option>
                            {sorted.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                          </select>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {err && <div className="sv-msg err">{err}</div>}
              <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                <button className="btn primary" disabled={busy || !nUp} onClick={() => void go()}>رفع {nUp} شيت</button>
                <button className="btn" onClick={() => setRows(null)}>اختار ملفات تانية</button>
              </div>
            </>
          )}
          {!!log.length && (
            <div>
              <div style={{ marginBottom: 8, fontWeight: 600 }}>{busy ? '⏳ بيرفع… ' : '✔ خلص — '}{log.length} من {nUp}</div>
              <div style={{ fontSize: 13, lineHeight: 1.9 }}>{log.map((l, i) => <div key={i}>{l}</div>)}</div>
              {!busy && <button className="btn primary" style={{ marginTop: 10 }} onClick={onClose}>تمام</button>}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export function bulkImport(projects: Project[], onDone: () => void) {
  const host = document.createElement('div'); document.body.appendChild(host)
  const root = createRoot(host)
  root.render(<Importer projects={projects} onDone={onDone} onClose={() => { root.unmount(); host.remove() }} />)
}
