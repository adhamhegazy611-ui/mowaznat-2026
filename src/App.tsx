import { useCallback, useEffect, useRef, useState } from 'react'
import { api, DEMO, type Session } from './lib/api'
import { IN_PORTAL, portalBack } from './lib/sso'
import type { Project, Reviewer } from './lib/types'
import Login from './components/Login'
import ProjectsPage from './components/ProjectsPage'
import ProjectPage from './components/ProjectPage'
import ProjectsTabs from './components/ProjectsTabs'
import BoqPage from './components/BoqPage'
import ConsPage from './components/ConsPage'
import SummaryPage from './components/SummaryPage'
import AdminPage from './components/AdminPage'
import HistoryList from './components/HistoryList'
import { viewSheet, openSheetEditable } from './components/SheetViewer'
import { bulkImport } from './components/BulkImport'
import type { HistoryEntry } from './lib/types'
import type { FieldKey } from './lib/columns'
import type { QuickKey } from './lib/util'

type Page = 'projects' | 'summary' | 'boq' | 'cons' | 'history' | 'admin'
const ROLE_AR = { admin: 'مدير', editor: 'محرر', viewer: 'مشاهد' } as const

const STANDALONE = new URLSearchParams(window.location.search).get('view')
const pageFromHash = (): Page => {
  const h = window.location.hash.replace('#', '') as Page
  return ['projects', 'summary', 'boq', 'cons', 'history', 'admin'].includes(h) ? h : 'projects'
}
/** صفحة مشروع: #p/رقم المشروع */
const pidFromHash = (): number | null => {
  const m = window.location.hash.match(/^#p\/(\d+)/)
  return m ? +m[1] : null
}

export default function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  const [page, setPage] = useState<Page>(pageFromHash)
  const [pid, setPid] = useState<number | null>(pidFromHash)
  const listScroll = useRef(0)
  // شكل صفحة المشاريع: تابات (كل مشروع تاب) أو الجدول الكامل — بيتفتكر على الجهاز
  const [pv, setPvState] = useState<'tabs' | 'table'>(() => { try { return localStorage.getItem('mz-pv') === 'table' ? 'table' : 'tabs' } catch { return 'tabs' } })
  const setPv = (v: 'tabs' | 'table') => { setPvState(v); try { localStorage.setItem('mz-pv', v) } catch { /* */ } }
  const [projects, setProjects] = useState<Project[] | null>(null)
  const [reviewers, setReviewers] = useState<Reviewer[]>([])
  const [history, setHistory] = useState<HistoryEntry[] | null>(null)
  const [toastMsg, setToastMsg] = useState('')
  const [preset, setPreset] = useState<{ filters: Partial<Record<FieldKey, string[]>>; quick?: QuickKey | null; n: number }>({ filters: {}, n: 0 })

  const toast = useCallback((m: string) => {
    setToastMsg(m)
    window.setTimeout(() => setToastMsg((x) => (x === m ? '' : x)), 2600)
  }, [])

  const [sessionErr, setSessionErr] = useState('')
  const seq = useRef(0)
  const loadSession = useCallback(() => {
    // أكتر من طلب ممكن يشتغلوا مع بعض (فتح الصفحة + تجديد التوكن): ناخد نتيجة آخر واحد بس
    const n = ++seq.current
    api
      .getSession()
      .then((s) => {
        if (n !== seq.current) return
        setSessionErr('')
        setSession(s)
      })
      .catch((e) => {
        if (n !== seq.current) return
        setSessionErr((e as Error).message)
      })
  }, [])

  useEffect(() => {
    loadSession()
    return api.onAuthChange(async (event) => {
      if (event === 'PASSWORD_RECOVERY') {
        const p = prompt('اكتب كلمة المرور الجديدة (٦ حروف على الأقل)')
        if (p) {
          try {
            await api.updatePassword(p)
            alert('اتغيّرت كلمة المرور ✓')
          } catch (e) {
            alert((e as Error).message)
          }
        }
      }
      // مينفعش نكلّم Supabase جوه onAuthStateChange نفسها (بيعلّق) — نأجّلها لحظة
      setTimeout(loadSession, 0)
    })
  }, [loadSession])

  const loadProjects = useCallback(() => {
    api.listProjects().then(setProjects).catch((e) => toast('مقدرتش أحمّل المشاريع: ' + e.message))
  }, [toast])
  const loadReviewers = useCallback(() => {
    api.listReviewers().then(setReviewers).catch(() => {})
  }, [])

  useEffect(() => {
    if (!session) return
    loadProjects()
    loadReviewers()
    return api.onProjectsChange(loadProjects)
  }, [session, loadProjects, loadReviewers])

  // فتح موازنة مشروع معيّن على طول (من تاب المشاريع في البوابة): ?open=<id>
  const openId = useRef<string | null>(new URLSearchParams(window.location.search).get('open'))
  useEffect(() => {
    if (!session || !projects || !openId.current) return
    const id = openId.current; openId.current = null
    try { history.replaceState(history.state, '', window.location.pathname + window.location.hash) } catch { /* */ }
    const p = projects.find((x) => String(x.id) === id)
    if (!p) return toast('المشروع ده مش موجود في الموازنات')
    if (!p.sheet_path) return toast('«' + p.name + '» ملوش شيت موازنة مرفوع')
    const ed = session.role === 'admin' || session.role === 'editor'
    if (ed) openSheetEditable(p.sheet_path, p.sheet_name, p.name); else viewSheet(p.sheet_path, p.sheet_name, false, p.name)
  }, [session, projects, toast])

  useEffect(() => {
    const h = () => {
      const id = pidFromHash()
      setPid((old) => {
        if (old == null && id != null) listScroll.current = window.scrollY
        if (old != null && id == null) setTimeout(() => window.scrollTo(0, listScroll.current), 0)
        return id
      })
      setPage(pageFromHash())
    }
    window.addEventListener('hashchange', h)
    return () => window.removeEventListener('hashchange', h)
  }, [])

  useEffect(() => {
    if (page === 'history' && session && (session.role === 'admin' || session.role === 'editor')) api.listHistory().then(setHistory).catch(() => setHistory([]))
  }, [page, session, projects])

  const go = (p: Page) => {
    window.location.hash = p
    setPage(p)
  }

  if (sessionErr && !session)
    return (
      <div className="login-wrap">
        <div className="login">
          <h1>موازنات</h1>
          <p>{sessionErr}</p>
          <button className="btn primary" onClick={loadSession}>حاول تاني</button>
        </div>
      </div>
    )
  if (session === undefined) return <div className="spinner">جاري التحميل…</div>
  if (!session) return <Login onDone={loadSession} />

  if (!session.role)
    return (
      <div className="login-wrap">
        <div className="login">
          <h1>موازنات</h1>
          <p>
            أهلاً {session.name}. حسابك شغّال، بس لسه ماخدش صلاحية على «موازنات». اطلب من المدير يفعّلهولك من صفحة الإدارة.
          </p>
          <button className="btn" onClick={() => api.signOut().then(loadSession)}>خروج</button>
        </div>
      </div>
    )

  const canEdit = session.role === 'admin' || session.role === 'editor'
  const isAdmin = session.role === 'admin'

  // «موقف المشاريع في الاستشاري» بيتفتح لوحده (تاب منفصل في البوابة): ?view=cons
  if (STANDALONE === 'cons')
    return (
      <>
        <header className="topbar">
          <a className="portal-back" href="https://tasmemat.vercel.app/" title="رجوع لبوابة الأنظمة">→ البوابة</a>
          <div className="brand"><span className="logo">س</span>موقف المشاريع في الاستشاري</div>
          {IN_PORTAL ? (
            <div className="user"><button className="backbtn" onClick={portalBack}>↩ رجوع</button></div>
          ) : (
          <div className="user">
            <span className="who">{session.name}</span>
            <button onClick={() => api.signOut().then(loadSession)}>خروج</button>
          </div>
          )}
        </header>
        <main><ConsPage toast={toast} /></main>
        {toastMsg && <div className="toast">{toastMsg}</div>}
      </>
    )

  return (
    <>
      <header className="topbar">
        <a className="portal-back" href="https://tasmemat.vercel.app/" title="رجوع لبوابة الأنظمة">
          <span aria-hidden>→</span> البوابة
        </a>
        <div className="brand">
          <span className="logo">م</span>
          موازنات
        </div>
        <nav className="nav">
          <button className={page === 'projects' ? 'active' : ''} onClick={() => go('projects')}>مشروعات الطرق</button>
          <button className={page === 'summary' ? 'active' : ''} onClick={() => go('summary')}>الملخص</button>
          <button className={page === 'boq' ? 'active' : ''} onClick={() => go('boq')}>موقف المقايسات</button>
          {canEdit && <button className={page === 'history' ? 'active' : ''} onClick={() => go('history')}>سجل التعديلات</button>}
          {isAdmin && (
            <button className={page === 'admin' ? 'active' : ''} onClick={() => go('admin')}>الإدارة</button>
          )}
          {isAdmin && projects && !DEMO && (
            <button onClick={() => bulkImport(projects, () => void loadProjects())} title="رفع ملفات موازنات كتير مرة واحدة وربط كل ملف بمشروعه">📥 استيراد موازنات</button>
          )}
        </nav>
        {IN_PORTAL ? (
          <div className="user"><button className="backbtn" onClick={portalBack}>↩ رجوع</button></div>
        ) : (
        <div className="user">
          <span className="who">{session.name}</span>
          <span className="role">{ROLE_AR[session.role]}</span>
          {session.battalions?.length ? (
            <span className="scope-chip" title="الحساب ده بيشوف مشاريع الكتايب دي بس">
              {session.battalions.map((b) => (isNaN(+b) ? b : 'ك' + b)).join('، ')}
            </span>
          ) : null}
          <button onClick={() => api.signOut().then(DEMO ? loadProjects : loadSession)}>{DEMO ? 'ترجيع البيانات' : 'خروج'}</button>
        </div>
        )}
      </header>
      <div className="road-strip" aria-hidden />
      {DEMO && (
        <div className="demo-banner">
          وضع تجريبي: البيانات من الشيت ومتسجّلة في المتصفح ده بس. بعد ربط Supabase (ملف .env) البيانات هتبقى مشتركة بين الكل وبتسجيل دخول.
        </div>
      )}
      <main>
        {projects == null ? (
          <div className="spinner">جاري تحميل المشاريع…</div>
        ) : page === 'summary' ? (
          <SummaryPage
            projects={projects}
            reviewers={reviewers}
            canEdit={canEdit}
            onPick={({ key, values }) => {
              setPreset({ filters: { [key]: values }, n: preset.n + 1 })
              go('projects')
            }}
            onQuick={(quick) => {
              setPreset({ filters: {}, quick, n: preset.n + 1 })
              go('projects')
            }}
          />
        ) : page === 'cons' ? (
          <ConsPage toast={toast} />
        ) : page === 'boq' ? (
          <BoqPage onOpenProject={(id) => { setPv('tabs'); window.location.hash = 'p/' + id }} />
        ) : page === 'history' && canEdit ? (
          <>
            <div className="page-head"><h1>سجل التعديلات</h1><span className="sub">آخر ٣٠٠ تعديل — مين عدّل إيه وإمتى</span></div>
            <div className="card">{history == null ? <div className="spinner">جاري التحميل…</div> : <HistoryList items={history} />}</div>
          </>
        ) : page === 'admin' && isAdmin ? (
          <AdminPage reviewers={reviewers} projects={projects} reloadReviewers={loadReviewers} reloadProjects={loadProjects} toast={toast} me={session.userId} owner={session.name === 'adham_hegazy33'} />
        ) : pv === 'tabs' ? (
          <ProjectsTabs
            projects={projects}
            reviewers={reviewers}
            canEdit={canEdit}
            isAdmin={isAdmin}
            toast={toast}
            reload={loadProjects}
            selectedId={pid}
            defaultBattalion={session.battalions?.[0] ?? null}
            onTable={() => { setPv('table'); window.location.hash = 'projects' }}
          />
        ) : (
          <>
          {pid != null && (() => {
            const pr = projects.find((x) => x.id === pid)
            return pr ? (
              <ProjectPage
                project={pr}
                projects={projects}
                reviewers={reviewers}
                canEdit={canEdit}
                isAdmin={isAdmin}
                toast={toast}
                reload={loadProjects}
                onBack={() => { window.location.hash = 'projects' }}
                onOpen={(id) => { window.location.hash = 'p/' + id }}
              />
            ) : <div className="card empty">المشروع ده مش موجود (أو مالكش صلاحية تشوفه). <button className="btn" onClick={() => { window.location.hash = 'projects' }}>رجوع للمشاريع</button></div>
          })()}
          <div hidden={pid != null}>
          <ProjectsPage
            key={preset.n}
            initialFilters={preset.filters}
            initialQuick={preset.quick}
            projects={projects}
            reviewers={reviewers}
            canEdit={canEdit}
            isAdmin={isAdmin}
            toast={toast}
            reload={loadProjects}
            defaultBattalion={session.battalions?.[0] ?? null}
            onTabs={() => setPv('tabs')}
          />
          </div>
          </>
        )}
      </main>
      {toastMsg && <div className="toast">{toastMsg}</div>}
    </>
  )
}
