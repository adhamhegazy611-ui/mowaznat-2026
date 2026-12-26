import { useEffect, useMemo, useState } from 'react'
import { COLOR_HEX, COLOR_LABEL } from '../lib/columns'
import type { HistoryEntry, Mark, Project, Reviewer } from '../lib/types'
import { fmtDate, fmtNum, copyText } from '../lib/util'
import { isUrl } from '../lib/files'
import { api } from '../lib/api'
import { FilesChip } from './FileList'
import { viewSheet, openSheetEditable } from './SheetViewer'
import HistoryList from './HistoryList'
import ProjectForm from './ProjectForm'

interface Props {
  project: Project
  projects: Project[]
  reviewers: Reviewer[]
  canEdit: boolean
  isAdmin: boolean
  toast: (m: string) => void
  reload: () => void
  onBack: () => void
  onOpen: (id: number) => void
  /** جوه صفحة التابات: من غير أزرار التنقل (القائمة على الجنب) */
  embedded?: boolean
}

const STAGES: { key: keyof Project; label: string; who: keyof Project; whoLabel: string; date: keyof Project }[] = [
  { key: 'st_drawings', label: 'اللوحات', who: 'reviewer', whoLabel: 'المراجع', date: 'date_drawings' },
  { key: 'st_budget', label: 'الموازنة', who: 'pricing_by', whoLabel: 'التسعير', date: 'date_pricing' },
  { key: 'st_self', label: 'الذاتي', who: 'self_reviewer', whoLabel: 'مراجعة الذاتي', date: 'date_self' },
  { key: 'st_contracts', label: 'العقود', who: 'contracts_reviewer', whoLabel: 'مراجعة العقود', date: 'date_contracts' },
]

const markText = (m: Mark) => (m === '✓' ? 'خلصت' : m === '✗' ? 'لسه' : 'مش متحدد')
const dash = (v: unknown) => (v == null || v === '' ? <span className="pp-empty">—</span> : String(v))

/** صفحة المشروع: كل حاجة عن مشروع واحد في مكان واحد (لينكها #p/رقم المشروع) */
export default function ProjectPage({ project: p, projects, reviewers, canEdit, isAdmin, toast, reload, onBack, onOpen, embedded }: Props) {
  const [editing, setEditing] = useState(false)
  const [hist, setHist] = useState<HistoryEntry[] | null>(null)
  const [jump, setJump] = useState('')

  useEffect(() => {
    setHist(null)
    if (canEdit) api.listHistory(p.id).then(setHist).catch(() => setHist([]))
    if (!embedded || window.innerWidth < 900) window.scrollTo(0, 0)
  }, [p.id, canEdit, p.updated_at, embedded])

  const idx = projects.findIndex((x) => x.id === p.id)
  const prev = idx > 0 ? projects[idx - 1] : null
  const next = idx >= 0 && idx < projects.length - 1 ? projects[idx + 1] : null
  const done = STAGES.filter((s) => p[s.key] === '✓').length
  const rowColor = p.colors?.name
  const fl = p.files ?? []
  const of = (k: string) => fl.filter((f) => f.k === k)
  const sameBat = useMemo(() => projects.filter((x) => x.battalion && x.battalion === p.battalion && x.id !== p.id), [projects, p])

  const openSheet = () => {
    if (!p.sheet_path) return
    if (canEdit) openSheetEditable(p.sheet_path, p.sheet_name, p.name)
    else viewSheet(p.sheet_path, p.sheet_name, false, p.name)
  }
  const goJump = (name: string) => {
    const t = projects.find((x) => x.name.trim() === name.trim())
    if (t) { setJump(''); onOpen(t.id) }
  }

  return (
    <div className="pp">
      {embedded ? (
        <div className="pp-nav pp-nav-m"><button className="btn" onClick={onBack}>→ كل المشاريع</button></div>
      ) : (
      <div className="pp-nav">
        <button className="btn" onClick={onBack}>→ كل المشاريع</button>
        <div className="pp-steps">
          <button className="btn small" disabled={!prev} onClick={() => prev && onOpen(prev.id)} title={prev?.name}>→ اللي قبله</button>
          <button className="btn small" disabled={!next} onClick={() => next && onOpen(next.id)} title={next?.name}>اللي بعده ←</button>
        </div>
        <div className="pp-jump">
          <input list="pp-names" value={jump} placeholder="🔍 افتح مشروع تاني بالاسم…" onChange={(e) => { setJump(e.target.value); goJump(e.target.value) }} onKeyDown={(e) => { if (e.key === 'Enter') goJump(jump) }} />
          <datalist id="pp-names">{projects.map((x) => <option key={x.id} value={x.name} />)}</datalist>
        </div>
      </div>
      )}

      <div className="pp-head" style={rowColor ? { borderRightColor: COLOR_HEX[rowColor] } : undefined}>
        <div className="pp-title">
          <span className="pp-seq">م {idx + 1}</span>
          <h1>{p.name}</h1>
          <div className="pp-tags">
            {p.battalion && <span className="pp-tag bat">{p.battalion}</span>}
            {p.sector && p.sector !== p.battalion && <span className="pp-tag">{p.sector}</span>}
            {p.budget_status && <span className="pp-tag ok">الموازنة: {p.budget_status}</span>}
            {rowColor && <span className="pp-tag"><i className="dot" style={{ background: COLOR_HEX[rowColor] }} /> {COLOR_LABEL[rowColor]} في الشيت</span>}
          </div>
        </div>
        <div className="pp-acts">
          {p.sheet_path && <button className="btn primary" onClick={openSheet}>📊 فتح شيت الموازنة</button>}
          {canEdit && <button className="btn" onClick={() => setEditing(true)}>✏️ تعديل بيانات المشروع</button>}
        </div>
      </div>

      {p.blocked_on && (
        <div className="pp-alert">
          <b>⏸ متوقف على:</b> {p.blocked_on}
        </div>
      )}

      <div className="pp-grid">
        <section className="card pp-card pp-stages">
          <h2>مراحل الموازنة <span className="pp-sub">{done.toLocaleString('ar-EG')} من ٤ خلصت</span></h2>
          <div className="pp-bar"><i style={{ width: (done / 4) * 100 + '%' }} /></div>
          <div className="pp-st">
            {STAGES.map((s) => {
              const m = p[s.key] as Mark
              return (
                <div key={s.key} className={'pp-stage ' + (m === '✓' ? 'ok' : m === '✗' ? 'no' : 'na')}>
                  <div className="pp-stage-h"><span className="pp-mk">{m === '✓' ? '✓' : m === '✗' ? '✗' : '–'}</span><b>{s.label}</b><span className="pp-st-t">{markText(m)}</span></div>
                  <dl>
                    <dt>{s.whoLabel}</dt><dd>{dash(p[s.who])}</dd>
                    <dt>التاريخ</dt><dd>{p[s.date] ? fmtDate(p[s.date] as string) : dash(null)}</dd>
                  </dl>
                </div>
              )
            })}
          </div>
        </section>

        <section className="card pp-card pp-nums">
          <h2>الأرقام</h2>
          <div className="pp-n">
            <div><span>شامل (مليون)</span><b>{p.total_incl != null ? fmtNum(p.total_incl) : '—'}</b></div>
            <div><span>غير شامل (مليون)</span><b>{p.total_excl != null ? fmtNum(p.total_excl) : '—'}</b></div>
            <div><span>مقايسات تم تسليمها</span><b>{p.delivered_count ?? '—'}</b></div>
            <div className={p.stopped_count ? 'warn' : ''}><span>مقايسات متوقفة</span><b>{p.stopped_count ?? '—'}</b></div>
          </div>
        </section>

        <section className="card pp-card pp-status">
          <h2>الموقف</h2>
          <dl className="pp-dl">
            <dt>ما تم اجراؤه</dt><dd>{dash(p.action_taken)}</dd>
            <dt>متوقف على</dt><dd>{dash(p.blocked_on)}</dd>
            <dt>موقف الموازنة</dt><dd>{dash(p.budget_status)}</dd>
            <dt>ملاحظات مكتب التصميمات</dt><dd className="pre">{dash(p.notes)}</dd>
          </dl>
        </section>

        <section className="card pp-card pp-files">
          <h2>الملفات</h2>
          <div className="pp-fl">
            {p.sheet_path ? (
              <button className="pp-file" onClick={openSheet}><span className="fi xls">XLS</span><span>{p.sheet_name ?? 'شيت الموازنة'}</span></button>
            ) : <div className="pp-empty">مفيش شيت موازنة مرفوع</div>}
            {fl.length > 0 && (
              <div className="pp-chips">
                <FilesChip kind="sheet" files={of('sheet')} canDl={canEdit} label="شيتات تانية" onErr={toast} />
                <FilesChip kind="pdf" files={of('pdf')} canDl={canEdit} label="PDF" onErr={toast} />
                <FilesChip kind="pa" files={of('pa')} canDl={canEdit} label="تحليل السعر" onErr={toast} />
              </div>
            )}
            {p.file_path && (
              isUrl(p.file_path)
                ? <a className="pp-file" href={p.file_path} target="_blank" rel="noopener noreferrer"><span className="fi">🔗</span><span>تفاصيل المشروع</span></a>
                : <button className="pp-file" onClick={() => { copyText(p.file_path!); toast('اتنسخ مسار الملف ✓') }}><span className="fi">📁</span><span>{p.file_path.split(/[\\/]/).pop()}</span><small>نسخ المسار</small></button>
            )}
          </div>
        </section>

        {sameBat.length > 0 && (
          <section className="card pp-card pp-rel">
            <h2>مشاريع تانية في {p.battalion} <span className="pp-sub">{sameBat.length.toLocaleString('ar-EG')}</span></h2>
            <div className="pp-rl">
              {sameBat.slice(0, 12).map((x) => (
                <button key={x.id} onClick={() => onOpen(x.id)}>
                  <span>{x.name}</span>
                  <i title="لوحات · موازنة · ذاتي · عقود">{['st_drawings', 'st_budget', 'st_self', 'st_contracts'].map((k) => (x[k as keyof Project] === '✓' ? '●' : '○')).join('')}</i>
                </button>
              ))}
            </div>
          </section>
        )}

        {canEdit && (
          <section className="card pp-card pp-hist">
            <h2>سجل التعديلات على المشروع</h2>
            {hist == null ? <div className="spinner">جاري التحميل…</div> : <HistoryList items={hist} showProject={false} />}
          </section>
        )}
      </div>

      {editing && (
        <ProjectForm
          initial={p}
          reviewers={reviewers}
          projects={projects}
          canEdit={canEdit}
          isAdmin={isAdmin}
          onClose={() => setEditing(false)}
          onSaved={(msg) => { setEditing(false); toast(msg); reload() }}
        />
      )}
    </div>
  )
}
