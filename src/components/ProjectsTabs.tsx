import { useEffect, useMemo, useRef, useState } from 'react'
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

/** «مشروعات الطرق» كتابات: كل مشروع تاب على الجنب، وتدوس عليه تفتح صفحته جنبه */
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

  useEffect(() => {
    const el = listRef.current?.querySelector('.pt-item.on') as HTMLElement | null
    if (el) el.scrollIntoView({ block: 'nearest' })
  }, [sel?.id])

  return (
    <div className={'pt' + (selectedId != null ? ' has-sel' : '')}>
      <aside className="pt-side">
        <div className="pt-top">
          <div className="pt-row">
            <b>المشاريع <span>{shown.length.toLocaleString('ar-EG')}</span></b>
            <button className="btn small" onClick={onTable} title="الجدول الكامل زي الشيت">📋 الجدول</button>
            {canEdit && <button className="btn small primary" onClick={() => setAdding(true)}>+ مشروع</button>}
          </div>
          <input className="pt-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="🔍 دوّر باسم المشروع أو المراجع…" />
          <div className="pt-chips">
            <button className={!bat ? 'on' : ''} onClick={() => setBat('')}>الكل</button>
            {bats.map(([b, n]) => (
              <button key={b} className={bat === b ? 'on' : ''} onClick={() => setBat(bat === b ? '' : b)}>{b} <i>{n}</i></button>
            ))}
            {blockedCount > 0 && <button className={'warn' + (onlyBlocked ? ' on' : '')} onClick={() => setOnlyBlocked(!onlyBlocked)}>⏸ متوقفة <i>{blockedCount}</i></button>}
          </div>
        </div>
        <div className="pt-list" ref={listRef}>
          {groups.map((g) => (
            <div key={g.b + g.items[0].id} className="pt-grp">
              {!bat && <div className="pt-gh">{g.b} <span>{g.items.length.toLocaleString('ar-EG')}</span></div>}
              {g.items.map((p) => {
                const c = p.colors?.name
                return (
                  <a key={p.id} href={'#p/' + p.id} className={'pt-item' + (sel?.id === p.id ? ' on' : '')} style={c ? { borderRightColor: COLOR_HEX[c] } : undefined}>
                    <span className="pt-name">{p.name || 'من غير اسم'}</span>
                    <span className="pt-meta">
                      <span className="pt-dots" title={STG.map((k, i) => STG_AR[i] + ': ' + (p[k] === '✓' ? 'خلصت' : 'لسه')).join(' · ')}>
                        {STG.map((k) => <i key={k} className={p[k] === '✓' ? 'ok' : p[k] === '✗' ? 'no' : ''} />)}
                      </span>
                      {p.blocked_on && <span className="pt-blk" title={p.blocked_on}>⏸ متوقف</span>}
                      {p.total_incl != null && <span className="pt-amt">{fmtNum(p.total_incl)} م</span>}
                    </span>
                  </a>
                )
              })}
            </div>
          ))}
          {!shown.length && <div className="pt-empty">مفيش مشاريع بالبحث ده.</div>}
        </div>
      </aside>
      <section className="pt-main">
        {sel ? (
          <ProjectPage
            embedded
            project={sel}
            projects={projects}
            reviewers={reviewers}
            canEdit={canEdit}
            isAdmin={isAdmin}
            toast={toast}
            reload={reload}
            onBack={() => { window.location.hash = 'projects' }}
            onOpen={open}
          />
        ) : <div className="card empty">لسه مفيش مشاريع.</div>}
      </section>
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
  )
}
