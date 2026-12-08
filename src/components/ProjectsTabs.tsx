import { useMemo, useRef, useState } from 'react'
import { COLOR_HEX, emptyProject } from '../lib/columns'
import type { Project, Reviewer } from '../lib/types'
import { fmtNum, normalize } from '../lib/util'
import ProjectPage from './ProjectPage'
import ProjectForm from './ProjectForm'

interface Props {
  projects: Project[]
  reviewers: Reviewer[]
  canEdit: boolean
  isAdmin: boolean
  toast: (m: string) => void
  reload: () => void
  selectedId: number | null
  defaultBattalion: string | null
  onTable: () => void
}

const STG: (keyof Project)[] = ['st_drawings', 'st_budget', 'st_self', 'st_contracts']
const STG_AR = ['لوحات', 'موازنة', 'ذاتي', 'عقود']
const open = (id: number) => { window.location.hash = 'p/' + id }

/** «مشروعات الطرق» تابات: كل مشروع كارت في الصفحة، وتدوس عليه تفتح صفحته */
export default function ProjectsTabs({ projects, reviewers, canEdit, isAdmin, toast, reload, selectedId, defaultBattalion, onTable }: Props) {
  const [q, setQ] = useState('')
  const [bat, setBat] = useState<string>('')
  const [onlyBlocked, setOnlyBlocked] = useState(false)
  const [adding, setAdding] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)

  const bats = useMemo(() => {
    const m = new Map<string, number>()
    projects.forEach((p) => { if (p.battalion) m.set(p.battalion, (m.get(p.battalion) ?? 0) + 1) })
    return [...m.entries()]
  }, [projects])

  const shown = useMemo(() => {
    const nq = normalize(q)
    return projects.filter((p) =>
      (!bat || p.battalion === bat) &&
      (!onlyBlocked || !!p.blocked_on) &&
      (!nq || normalize([p.name, p.sector, p.battalion, p.reviewer, p.pricing_by, p.blocked_on, p.action_taken].filter(Boolean).join(' ')).includes(nq)))
  }, [projects, q, bat, onlyBlocked])

  // مجموعات بالكتيبة بنفس ترتيب الشيت
  const groups = useMemo(() => {
    const out: { b: string; items: Project[] }[] = []
    shown.forEach((p) => {
      const b = p.battalion ?? 'من غير كتيبة'
      const last = out[out.length - 1]
      if (last && last.b === b) last.items.push(p)
      else out.push({ b, items: [p] })
    })
    return out
  }, [shown])

  const sel = projects.find((p) => p.id === selectedId) ?? shown[0] ?? projects[0] ?? null
  const blockedCount = projects.filter((p) => p.blocked_on).length


  const page = selectedId != null && sel ? (
      <ProjectPage
        project={sel}
        projects={shown.length ? shown : projects}
        reviewers={reviewers}
        canEdit={canEdit}
        isAdmin={isAdmin}
        toast={toast}
        reload={reload}
        onBack={() => { window.location.hash = 'projects' }}
        onOpen={open}
      />
  ) : null

  return (
    <>
    {page}
    <div className="ptg" hidden={!!page}>
      <div className="ptg-top">
        <div className="pt-row">
          <h1>مشروعات الطرق <span>{shown.length.toLocaleString('ar-EG')} مشروع</span></h1>
          <button className="btn" onClick={onTable} title="الجدول الكامل زي الشيت">📋 الجدول</button>
          {canEdit && <button className="btn primary" onClick={() => setAdding(true)}>+ مشروع جديد</button>}
        </div>
        <input className="pt-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="🔍 دوّر باسم المشروع أو المراجع أو أي كلمة…" />
        <div className="pt-chips">
          <button className={!bat ? 'on' : ''} onClick={() => setBat('')}>الكل</button>
          {bats.map(([b, n]) => (
            <button key={b} className={bat === b ? 'on' : ''} onClick={() => setBat(bat === b ? '' : b)}>{b} <i>{n}</i></button>
          ))}
          {blockedCount > 0 && <button className={'warn' + (onlyBlocked ? ' on' : '')} onClick={() => setOnlyBlocked(!onlyBlocked)}>⏸ متوقفة <i>{blockedCount}</i></button>}
        </div>
      </div>
      <div ref={listRef}>
        {groups.map((g) => (
          <section key={g.b + g.items[0].id} className="ptg-grp">
            <h2>{g.b} <span>{g.items.length.toLocaleString('ar-EG')} مشروع</span></h2>
            <div className="ptg-grid">
              {g.items.map((p) => {
                const c = p.colors?.name
                const done = STG.filter((k) => p[k] === '✓').length
                return (
                  <a key={p.id} href={'#p/' + p.id} className="ptg-card" style={c ? { borderTopColor: COLOR_HEX[c] } : undefined}>
                    <span className="ptg-name">{p.name || 'من غير اسم'}</span>
                    <span className="ptg-stg">
                      {STG.map((k, i) => <span key={k} className={p[k] === '✓' ? 'ok' : p[k] === '✗' ? 'no' : ''}>{STG_AR[i]}</span>)}
                    </span>
                    {p.blocked_on && <span className="ptg-blk" title={p.blocked_on}>⏸ {p.blocked_on}</span>}
                    <span className="ptg-foot">
                      <span>{done.toLocaleString('ar-EG')} من ٤ مراحل</span>
                      {p.total_incl != null && <b>{fmtNum(p.total_incl)} مليون</b>}
                    </span>
                  </a>
                )
              })}
            </div>
          </section>
        ))}
        {!shown.length && <div className="card empty">مفيش مشاريع بالبحث ده.</div>}
      </div>
      {adding && (
        <ProjectForm
          initial={{ ...emptyProject((projects.at(-1)?.sort_order ?? 0) + 1), battalion: defaultBattalion ?? null }}
          reviewers={reviewers}
          projects={projects}
          canEdit={canEdit}
          isAdmin={isAdmin}
          onClose={() => setAdding(false)}
          onSaved={(msg) => { setAdding(false); toast(msg); reload() }}
        />
      )}
    </div>
    </>
  )
}
