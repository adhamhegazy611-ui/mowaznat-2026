import { useEffect, useMemo, useState } from 'react'
import { api, type ConsMeta, type ConsRow } from '../lib/api'
import { normalize } from '../lib/util'

type Tone = 'ok' | 'run' | 'none' | 'note'
const tone = (v: string | null): Tone => {
  const t = (v ?? '').trim()
  if (!t) return 'none'
  if (/^[√✓✔]+$/.test(t)) return 'ok'
  if (t.includes('جاري')) return 'run'
  return 'note'
}
const STAGES: { k: 'self_st' | 'budget_st' | 'drawings_st'; label: string }[] = [
  { k: 'self_st', label: 'أعمال الذاتي' },
  { k: 'budget_st', label: 'الموازنة' },
  { k: 'drawings_st', label: 'اللوحات' },
]
type CK = 'project' | 'battalion' | 'reviewer'
const day = (s: string | null | undefined) => (s ? s.slice(0, 10).split('-').reverse().join('/') : '')
const batLabel = (t: string) => (t === 'الفوج' ? 'الفوج' : 'ك ' + t)
const reviewers = (r: string | null) => (r ?? '').split(/\n|،|,/).map((x) => x.trim()).filter(Boolean)

function Pill({ v }: { v: string | null }) {
  const t = tone(v)
  return <span className={'cs-pill ' + t}>{t === 'ok' ? '✓ تم' : t === 'none' ? '—' : v}</span>
}

/** «موقف المشاريع في الاستشاري»: الكل بيشوف (كل كتيبة مشاريعها)، والتعديل لأدهم بس */
export default function ConsPage({ toast }: { toast: (m: string) => void }) {
  const [rows, setRows] = useState<ConsRow[] | null>(null)
  const [meta, setMeta] = useState<ConsMeta | null>(null)
  const [canEdit, setCanEdit] = useState(false)
  const [cq, setCq] = useState<Record<CK, string>>({ project: '', battalion: '', reviewer: '' })
  const [openQ, setOpenQ] = useState<CK | null>(null)
  const [bat, setBat] = useState('')
  const [rev, setRev] = useState('')
  const [sf, setSf] = useState<Record<string, '' | Tone>>({})
  const [edit, setEdit] = useState<ConsRow | null>(null)
  const [metaEdit, setMetaEdit] = useState(false)

  const load = () => api.listCons().then((r) => { setRows(r.rows); setMeta(r.meta); setCanEdit(r.canEdit) }).catch((e) => { toast('تعذّر التحميل: ' + (e as Error).message); setRows([]) })
  useEffect(() => { void load() }, [])

  const bats = useMemo(() => {
    const m = new Map<string, number>()
    ;(rows ?? []).forEach((r) => (r.bat_tokens ?? []).forEach((t) => { if (t === 'الفوج' || /^[1-9]\d+$/.test(t)) m.set(t, (m.get(t) ?? 0) + 1) }))
    return [...m.entries()].filter(([, n]) => n > 0).sort((a, b) => (a[0] === 'الفوج' ? -1 : b[0] === 'الفوج' ? 1 : +a[0] - +b[0]))
  }, [rows])
  const revs = useMemo(() => {
    const m = new Map<string, number>()
    ;(rows ?? []).forEach((r) => reviewers(r.reviewer).forEach((x) => m.set(x, (m.get(x) ?? 0) + 1)))
    return [...m.entries()].sort((a, b) => b[1] - a[1])
  }, [rows])

  const shown = useMemo(() => {
    const nq = { project: normalize(cq.project), battalion: normalize(cq.battalion), reviewer: normalize(cq.reviewer) }
    const has = (v: string | null, k: CK) => !nq[k] || normalize(v ?? '').includes(nq[k]) || (k === 'battalion' && /^\d+$/.test(cq.battalion.trim()) && (v ?? '').includes(cq.battalion.trim()))
    return (rows ?? []).filter((r) =>
      (!bat || (r.bat_tokens ?? []).includes(bat)) &&
      (!rev || reviewers(r.reviewer).includes(rev)) &&
      STAGES.every((s) => !sf[s.k] || (sf[s.k] === 'run' ? ['run', 'note'].includes(tone(r[s.k])) : tone(r[s.k]) === sf[s.k])) &&
      has(r.project, 'project') && has(r.battalion, 'battalion') && has(r.reviewer, 'reviewer'))
  }, [rows, cq, bat, rev, sf])

  const importXlsx = async (f: File) => {
    try {
      const { readBook, K } = await import('../lib/xl/book')
      const wb = await readBook(await f.arrayBuffer())
      const sh = wb.sheets[0]
      const g = (r: number, c: number) => { const v = sh.cells.get(K(r, c))?.v; return v == null || String(v).trim() === '' ? null : String(v).trim() }
      let hr = -1, cols: Record<string, number> = {}
      for (let r = 0; r < 15 && hr < 0; r++) for (let c = 0; c < 20; c++) if (g(r, c) === 'المشروع') { hr = r; break }
      if (hr < 0) { toast('مش لاقي عمود «المشروع» في الشيت'); return }
      for (let c = 0; c < 30; c++) { const h = g(hr, c); if (h) cols[h] = c }
      const col = (name: string) => Object.entries(cols).find(([h]) => h.includes(name))?.[1]
      const cm = col('م'), cp = col('المشروع')!, cb = col('الكتيبة'), cs = col('الذاتي'), cbu = col('الموازنة'), cd = col('اللوحات'), cr = col('المراجع'), cn = col('ملاحظات')
      const out: ConsRow[] = []
      for (let r = hr + 1; r < hr + 2000; r++) {
        const p = g(r, cp); if (!p) continue
        const at = (c?: number) => (c == null ? null : g(r, c))
        out.push({ seq: Number(at(cm)) || null, project: p, battalion: at(cb), self_st: at(cs), budget_st: at(cbu), drawings_st: at(cd), reviewer: at(cr), notes: at(cn) })
      }
      const title = g(0, 0) ?? ''
      const dm = title.match(/(\d{4})-(\d{2})-(\d{2})/)
      if (!out.length) { toast('الشيت فاضي'); return }
      if (!confirm(`الشيت فيه ${out.length} مشروع. هيتشال الموجود دلوقتي (${rows?.length ?? 0}) ويتحط ده مكانه${dm ? ` بتاريخ ${dm[3]}/${dm[2]}/${dm[1]}` : ''}. تكمّل؟`)) return
      await api.replaceCons(out)
      if (title) await api.saveConsMeta({ title: title.replace(/\s*-\s*\d{4}-\d{2}-\d{2}\s*$/, ''), as_of: dm ? `${dm[1]}-${dm[2]}-${dm[3]}` : meta?.as_of ?? null })
      toast(`✓ اتحدّث الموقف (${out.length} مشروع)`); void load()
    } catch (e) { toast('تعذّر قراءة الشيت: ' + (e as Error).message) }
  }

  // العنوان نفسه هو السيرش: دوس على «المشروع» أو «الكتيبة» أو «المراجع» واكتب
  const qh = (k: CK, label: string) => (
    <th className={'cs-qh' + (cq[k] ? ' on' : '')} onClick={() => openQ !== k && setOpenQ(k)}>
      {openQ === k ? (
        <span className="cs-qin">
          <input autoFocus value={cq[k]} placeholder={'دوّر في ' + label + '…'} onChange={(e) => setCq({ ...cq, [k]: e.target.value })}
            onKeyDown={(e) => { if (e.key === 'Escape' || e.key === 'Enter') setOpenQ(null) }} onBlur={() => setOpenQ(null)} />
          {cq[k] && <button type="button" onMouseDown={(e) => { e.preventDefault(); setCq({ ...cq, [k]: '' }); setOpenQ(null) }}>×</button>}
        </span>
      ) : (
        <>{label} <span className="cs-qi">🔍</span>{cq[k] && <em>«{cq[k]}» <button type="button" onClick={(e) => { e.stopPropagation(); setCq({ ...cq, [k]: '' }) }}>×</button></em>}</>
      )}
    </th>
  )

  return (
    <div className="cs">
      <div className="ptg-top">
        <div className="pt-row">
          <h1>موقف المشاريع في الاستشاري <span>{shown.length.toLocaleString('ar-EG')} مشروع</span></h1>
          {canEdit && (
            <>
              <button className="btn primary" onClick={() => setEdit({ seq: (rows?.reduce((m, r) => Math.max(m, r.seq ?? 0), 0) ?? 0) + 1, project: '', battalion: '', self_st: '', budget_st: '', drawings_st: '', reviewer: '', notes: '' })}>+ مشروع</button>
              <label className="btn" title="شيل الموقف الحالي وحط شيت Excel جديد بنفس الشكل">📥 تحديث من Excel<input type="file" accept=".xlsx,.xlsm" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importXlsx(f) }} /></label>
            </>
          )}
        </div>
        {meta && (
          <div className="cs-meta">
            {meta.title}{meta.as_of && <> — <b>بتاريخ {day(meta.as_of)}</b></>}
            {canEdit && <button className="btn small ghost" onClick={() => setMetaEdit(true)}>✏️</button>}
          </div>
        )}
        <div className="pt-chips">
          <button className={!bat ? 'on' : ''} onClick={() => setBat('')}>كل الكتايب</button>
          {bats.map(([b, n]) => <button key={b} className={bat === b ? 'on' : ''} onClick={() => setBat(bat === b ? '' : b)}>{batLabel(b)} <i>{n}</i></button>)}
        </div>
        <div className="cs-filters">
          {STAGES.map((s) => (
            <label key={s.k}>{s.label}
              <select value={sf[s.k] ?? ''} onChange={(e) => setSf({ ...sf, [s.k]: e.target.value as Tone })}>
                <option value="">الكل</option><option value="ok">تم</option><option value="run">جاري</option><option value="none">فاضي</option>
              </select>
            </label>
          ))}
          <label>المراجع
            <select value={rev} onChange={(e) => setRev(e.target.value)}>
              <option value="">الكل</option>{revs.map(([r, n]) => <option key={r} value={r}>{r} ({n})</option>)}
            </select>
          </label>
        </div>
      </div>

      {rows == null ? <div className="card"><div className="spinner">جاري التحميل…</div></div> : (
        <div className="cs-wrap">
          <table className="cs-t">
            <thead><tr><th>م</th>{qh('project', 'المشروع')}{qh('battalion', 'الكتيبة')}<th className="c-st">أعمال الذاتي</th><th className="c-st">الموازنة</th><th className="c-st">اللوحات</th>{qh('reviewer', 'المراجع')}<th>ملاحظات</th></tr></thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id} className={canEdit ? 'cs-ed' : undefined} onClick={() => canEdit && setEdit(r)}>
                  <td className="c-seq">{r.seq}</td>
                  <td className="c-text">{r.project}</td>
                  <td className="cs-bat">{r.battalion && <span title={r.battalion}>{r.battalion}</span>}</td>
                  <td><Pill v={r.self_st} /></td>
                  <td><Pill v={r.budget_st} /></td>
                  <td><Pill v={r.drawings_st} /></td>
                  <td className="cs-rev">{reviewers(r.reviewer).map((x) => <div key={x}>{x}</div>)}</td>
                  <td className="cs-notes">{r.notes}</td>
                </tr>
              ))}
              {!shown.length && <tr><td colSpan={8} className="empty">مفيش مشاريع بالفلتر ده.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {edit && <ConsForm row={edit} onClose={() => setEdit(null)} onSaved={(m) => { setEdit(null); toast(m); void load() }} />}
      {metaEdit && meta && <MetaForm meta={meta} onClose={() => setMetaEdit(false)} onSaved={() => { setMetaEdit(false); void load() }} />}
    </div>
  )
}

function ConsForm({ row, onClose, onSaved }: { row: ConsRow; onClose: () => void; onSaved: (m: string) => void }) {
  const [r, setR] = useState<ConsRow>({ ...row })
  const [busy, setBusy] = useState(false)
  const set = (k: keyof ConsRow, v: string) => setR({ ...r, [k]: k === 'seq' ? (v ? +v : null) : v })
  const save = async () => {
    if (!r.project.trim()) { alert('اكتب اسم المشروع'); return }
    setBusy(true)
    try { await api.saveCons({ ...r, project: r.project.trim() }); onSaved(r.id ? '✓ اتعدّل' : '✓ اتضاف') } catch (e) { alert('تعذّر الحفظ: ' + (e as Error).message); setBusy(false) }
  }
  const del = async () => {
    if (!r.id || !confirm('تمسح المشروع ده من الموقف؟')) return
    setBusy(true)
    try { await api.deleteCons(r.id); onSaved('✓ اتمسح') } catch (e) { alert('تعذّر: ' + (e as Error).message); setBusy(false) }
  }
  const st = (k: 'self_st' | 'budget_st' | 'drawings_st', label: string) => (
    <label>{label}
      <div className="cs-quick">
        {['√', 'جاري', 'جاري المراجعة', ''].map((v) => <button key={v || 'x'} type="button" className={(r[k] ?? '') === v ? 'on' : ''} onClick={() => set(k, v)}>{v === '√' ? '✓ تم' : v || 'فاضي'}</button>)}
      </div>
      <input value={r[k] ?? ''} onChange={(e) => set(k, e.target.value)} placeholder="أو اكتب الموقف" />
    </label>
  )
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true">
        <div className="modal-head"><h2>{r.id ? 'تعديل مشروع' : 'مشروع جديد'}</h2><button className="btn ghost small" onClick={onClose}>✕</button></div>
        <div className="modal-body cs-form">
          <label className="w1">م<input value={r.seq ?? ''} inputMode="numeric" onChange={(e) => set('seq', e.target.value.replace(/\D/g, ''))} /></label>
          <label className="w3">المشروع<textarea rows={2} value={r.project} onChange={(e) => set('project', e.target.value)} /></label>
          <label className="w2">الكتيبة<input value={r.battalion ?? ''} onChange={(e) => set('battalion', e.target.value)} placeholder="مثلاً: ك 71 أو الفوج الأول" /></label>
          <label className="w2">المراجع<textarea rows={2} value={r.reviewer ?? ''} onChange={(e) => set('reviewer', e.target.value)} placeholder="كل مراجع في سطر" /></label>
          {st('self_st', 'أعمال الذاتي')}
          {st('budget_st', 'الموازنة')}
          {st('drawings_st', 'اللوحات')}
          <label className="w4">ملاحظات<textarea rows={3} value={r.notes ?? ''} onChange={(e) => set('notes', e.target.value)} /></label>
        </div>
        <div className="modal-foot">
          {r.id && <button className="btn danger" disabled={busy} onClick={del} style={{ marginInlineEnd: 'auto' }}>🗑 مسح</button>}
          <button className="btn" onClick={onClose}>إلغاء</button>
          <button className="btn primary" disabled={busy} onClick={save}>{busy ? '⏳' : 'حفظ'}</button>
        </div>
      </div>
    </div>
  )
}

function MetaForm({ meta, onClose, onSaved }: { meta: ConsMeta; onClose: () => void; onSaved: () => void }) {
  const [m, setM] = useState<ConsMeta>({ ...meta })
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" style={{ maxWidth: 560 }}>
        <div className="modal-head"><h2>العنوان والتاريخ</h2><button className="btn ghost small" onClick={onClose}>✕</button></div>
        <div className="modal-body cs-form">
          <label className="w4">العنوان<input value={m.title ?? ''} onChange={(e) => setM({ ...m, title: e.target.value })} /></label>
          <label className="w2">بتاريخ<input type="date" value={m.as_of ?? ''} onChange={(e) => setM({ ...m, as_of: e.target.value })} /></label>
        </div>
        <div className="modal-foot"><button className="btn" onClick={onClose}>إلغاء</button><button className="btn primary" onClick={async () => { try { await api.saveConsMeta(m); onSaved() } catch (e) { alert((e as Error).message) } }}>حفظ</button></div>
      </div>
    </div>
  )
}
