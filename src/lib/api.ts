import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { ssoFetch, safeStorage, setPortalSessionHook, askPortal, IN_PORTAL } from './sso'
import type { HistoryEntry, Profile, Project, ProjectInput, Reviewer, Role } from './types'

const URL = import.meta.env.VITE_SUPABASE_URL as string | undefined
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

/** لو مفيش مفاتيح Supabase الموقع بيشتغل «وضع تجريبي» على بيانات الشيت ومحفوظ في المتصفح بس */
export const DEMO = !URL || !KEY

export interface Session {
  userId: string
  email: string
  name: string
  /** null = عنده حساب في المقايسات بس مالوش صلاحية على «موازنات» */
  role: Role | null
  /** الكتايب اللي الحساب يشوفها — null = كل المشاريع */
  battalions: string[] | null
}

/** نفس نظام المقايسات: اسم المستخدم بيتحوّل لإيميل username@mo2ysaat.app */
export const LOGIN_DOMAIN = '@mo2ysaat.app'
export const toEmail = (u: string) => (u.includes('@') ? u.trim() : u.trim().toLowerCase() + LOGIN_DOMAIN)

export interface SignupRequest {
  user_id: string
  username: string
  created_at: string
}

export interface BoqRow { office_id: string; est_no: string | null; company: string | null; project_no: string | null; project_name: string | null; value: number | null; status: string | null; status_date: string | null; updated_at: string | null; battalion: string | null; mz_id: number | null; received_at: string }
export interface BoqSyncInfo { token: string; updated_at: string; last_push_at: string | null; last_push_rows: number | null }
export interface ConsRow { id?: number; seq: number | null; project: string; battalion: string | null; self_st: string | null; budget_st: string | null; drawings_st: string | null; reviewer: string | null; notes: string | null; updated_at?: string; updated_by?: string | null; bat_tokens?: string[] }
export interface ConsMeta { title: string | null; as_of: string | null; updated_at?: string }
export interface Api {
  getSession(): Promise<Session | null>
  signIn(email: string, password: string): Promise<void>
  signUp(email: string, password: string, fullName: string): Promise<void>
  resetPassword(email: string): Promise<void>
  signOut(): Promise<void>
  onAuthChange(cb: (event: string) => void): () => void
  updatePassword(password: string): Promise<void>

  listProjects(): Promise<Project[]>
  saveProject(p: ProjectInput): Promise<Project>
  patchProject(id: number, patch: Partial<Project>): Promise<void>
  deleteProject(id: number): Promise<void>
  onProjectsChange(cb: () => void): () => void

  listReviewers(): Promise<Reviewer[]>
  saveReviewer(r: Partial<Reviewer> & { name: string }): Promise<void>
  deleteReviewer(id: number): Promise<void>

  listProfiles(): Promise<Profile[]>
  setRole(id: string, role: Role | null, battalions?: string[] | null): Promise<void>

  /** طلبات إنشاء الحسابات المعلّقة (للمدير) */
  listSignupRequests(): Promise<SignupRequest[]>
  /** قبول تلقائي: مشاهد لكتيبته بس في المقايسات والموازنات — بيرجّع رقم الكتيبة */
  approveSignup(userId: string): Promise<string>
  rejectSignup(userId: string): Promise<void>

  listHistory(projectId?: number): Promise<HistoryEntry[]>
  /** موقف المقايسات اللي جاي من منظومة المكتب */
  listBoq(): Promise<BoqRow[]>
  boqSyncInfo(): Promise<BoqSyncInfo | null>
  boqRotateToken(): Promise<string>
  /** موقف المشاريع في الاستشاري (التعديل لأدهم بس) */
  listCons(): Promise<{ rows: ConsRow[]; meta: ConsMeta | null; canEdit: boolean }>
  saveCons(r: ConsRow): Promise<void>
  deleteCons(id: number): Promise<void>
  saveConsMeta(m: ConsMeta): Promise<void>
  replaceCons(rows: ConsRow[]): Promise<void>

  /** ربط أسماء المشاريع في شيت المقايسات المتوقفة بمشاريع الموقع (null = تجاهل) */
  listAliases(): Promise<Map<string, number | null>>
  saveAliases(rows: { alias: string; project_id: number | null }[]): Promise<void>

  /** التحديث من شيت «موقف المشاريع» على Google Drive (بيحصل لوحده كل يوم، وده للتحديث الفوري) */
  lastSync(): Promise<SyncEntry | null>
  /** آخر تحديثات من Drive (بالتفاصيل) */
  syncHistory(n: number): Promise<SyncEntry[]>
  driveSync(): Promise<SyncEntry>

  /** شيت الموازنة كملف على الموقع: رفع / لينك فتح / حذف */
  uploadSheet(projectId: number, file: File): Promise<string>
  sheetUrl(path: string, name: string, download?: boolean): Promise<string>
  removeSheet(path: string): Promise<void>
  /** حفظ الشيت بعد التعديل في نفس المكان (والنسخة القديمة بتتحفظ احتياطي) */
  saveSheetFile(path: string, data: Uint8Array): Promise<void>
}

export interface SyncChange { n: string; s: string; f: [string, unknown, unknown][]; col?: string[]; ord?: [number, number] }
export interface SyncStats { updated?: number; inserted?: number; changes?: SyncChange[]; added?: { n: string; s: string; b: string }[]; new?: string[] }
export interface SyncEntry { at: string; ok: boolean; summary: string; stats?: SyncStats | null }
const SYNC_API = 'https://mo2ysaaat.vercel.app/api/sync?site=mz'

// ------------------------------------------------------------------
// Supabase
// ------------------------------------------------------------------
function supabaseApi(sb: SupabaseClient): Api {
  const must = <T,>(r: { data: T; error: { message: string } | null }): T => {
    if (r.error)
      throw new Error(
        /row-level security/i.test(r.error.message) ? 'مش مسموحلك تحفظ مشروع على الكتيبة دي' : r.error.message,
      )
    return r.data
  }
  return {
    async getSession() {
      if (SSO) {
        const t = SSO
        SSO = null
        try { await sb.auth.setSession(t) } catch { /* يكمّل بالجلسة العادية */ }
      }
      let { data } = await sb.auth.getSession()
      // جوه البوابة: لو مفيش جلسة هنا (أو الجلسة اللي في الرابط اتقفلت) ناخد جلسة البوابة بدل ما نطلب باسورد
      if (!data.session && IN_PORTAL) {
        try {
          const p = (await askPortal()) as { access_token?: string; refresh_token?: string } | null
          if (p && p.access_token && p.refresh_token) { await sb.auth.setSession({ access_token: p.access_token, refresh_token: p.refresh_token }); data = (await sb.auth.getSession()).data }
        } catch { /* */ }
      }
      const u = data.session?.user
      if (!u) return null
      type Me = { username: string; role: Role | null; battalions: string[] | null }
      let r = await sb.rpc('mz_me').maybeSingle<Me>()
      if (r.error) {
        // التوكن ممكن يكون انتهى (الموبايل كان قافل فترة): نجدّده ونجرب تاني
        await sb.auth.refreshSession()
        r = await sb.rpc('mz_me').maybeSingle<Me>()
      }
      // لو لسه فيه مشكلة اتصال منقولش «مالكش صلاحية» — نرمي خطأ والشاشة تعرض «حاول تاني»
      if (r.error) throw new Error('مقدرتش أتأكد من حسابك، اتأكد من النت وحاول تاني')
      const me = r.data
      const username = me?.username ?? (u.email ?? '').split('@')[0]
      return { userId: u.id, email: u.email ?? '', name: username, role: me?.role ?? null, battalions: me?.battalions ?? null }
    },
    async signIn(email, password) {
      const { error } = await sb.auth.signInWithPassword({ email: toEmail(email), password })
      if (error) throw new Error(translateAuthError(error.message))
    },
    async signUp(email, password, fullName) {
      const { error } = await sb.auth.signUp({ email, password, options: { data: { full_name: fullName } } })
      if (error) throw new Error(translateAuthError(error.message))
    },
    async resetPassword(email) {
      const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin })
      if (error) throw new Error(translateAuthError(error.message))
    },
    async signOut() {
      await sb.auth.signOut({ scope: 'local' })
    },
    onAuthChange(cb) {
      const { data } = sb.auth.onAuthStateChange((event) => cb(event))
      return () => data.subscription.unsubscribe()
    },
    async updatePassword(password) {
      const { error } = await sb.auth.updateUser({ password })
      if (error) throw new Error(translateAuthError(error.message))
    },

    async listProjects() {
      return must(await sb.from('mz_projects').select('*').order('sort_order').order('id')) as Project[]
    },
    async saveProject(p) {
      const { id, updated_at, ...rest } = p as Project
      void updated_at
      if (id) return must(await sb.from('mz_projects').update(rest).eq('id', id).select().single()) as Project
      return must(await sb.from('mz_projects').insert(rest).select().single()) as Project
    },
    async patchProject(id, patch) {
      must(await sb.from('mz_projects').update(patch).eq('id', id))
    },
    async deleteProject(id) {
      must(await sb.from('mz_projects').delete().eq('id', id))
    },
    onProjectsChange(cb) {
      const ch = sb
        .channel('mz-projects-live')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'mz_projects' }, () => cb())
        .subscribe()
      return () => {
        sb.removeChannel(ch)
      }
    },

    async listReviewers() {
      return must(await sb.from('mz_reviewers').select('*').order('sort_order').order('id')) as Reviewer[]
    },
    async saveReviewer(r) {
      if (r.id) must(await sb.from('mz_reviewers').update({ name: r.name, active: r.active, sort_order: r.sort_order }).eq('id', r.id))
      else must(await sb.from('mz_reviewers').insert({ name: r.name, sort_order: r.sort_order ?? 99 }))
    },
    async deleteReviewer(id) {
      must(await sb.from('mz_reviewers').delete().eq('id', id))
    },

    async listProfiles() {
      const rows = must(await sb.rpc('mz_list_users')) as { user_id: string; username: string; role: Role | null; battalions: string[] | null }[]
      return rows.map((r) => ({ id: r.user_id, email: r.username, full_name: r.username, role: r.role, battalions: r.battalions }))
    },
    async setRole(id, role, battalions) {
      must(await sb.rpc('mz_set_role', { p_user: id, p_role: role, p_battalions: battalions ?? null }))
    },

    async listSignupRequests() {
      return must(await sb.from('signup_requests').select('user_id,username,created_at').eq('status', 'pending').order('created_at')) as SignupRequest[]
    },
    async approveSignup(userId) {
      return must(await sb.rpc('approve_signup_auto', { p_user: userId })) as string
    },
    async rejectSignup(userId) {
      must(await sb.rpc('reject_signup', { p_user: userId }))
    },

    async listSignupRequests() {
      return []
    },
    async approveSignup() {
      return ''
    },
    async rejectSignup() {},

    async listCons() {
      const rows = must(await sb.from('cons_status').select('*').order('seq', { ascending: true, nullsFirst: false }).order('id')) as ConsRow[]
      const meta = (must(await sb.from('cons_meta').select('title,as_of,updated_at').eq('id', 1)) as ConsMeta[])[0] ?? null
      const ce = await sb.rpc('cons_editor')
      return { rows, meta, canEdit: ce.data === true }
    },
    async saveCons(r) {
      const row = { seq: r.seq, project: r.project, battalion: r.battalion, self_st: r.self_st, budget_st: r.budget_st, drawings_st: r.drawings_st, reviewer: r.reviewer, notes: r.notes }
      if (r.id) must(await sb.from('cons_status').update(row).eq('id', r.id).select('id'))
      else must(await sb.from('cons_status').insert(row).select('id'))
    },
    async deleteCons(id) { must(await sb.from('cons_status').delete().eq('id', id).select('id')) },
    async saveConsMeta(m) { must(await sb.from('cons_meta').upsert({ id: 1, title: m.title, as_of: m.as_of, updated_at: new Date().toISOString() }).select('id')) },
    async replaceCons(rows) {
      must(await sb.from('cons_status').delete().gt('id', 0).select('id'))
      for (let i = 0; i < rows.length; i += 200) {
        must(await sb.from('cons_status').insert(rows.slice(i, i + 200).map((r) => ({ seq: r.seq, project: r.project, battalion: r.battalion, self_st: r.self_st, budget_st: r.budget_st, drawings_st: r.drawings_st, reviewer: r.reviewer, notes: r.notes }))).select('id'))
      }
    },
    async listBoq() {
      const out: BoqRow[] = []
      for (let from = 0; ; from += 1000) {
        const part = must(await sb.from('boq_status').select('*').order('status_date', { ascending: false, nullsFirst: false }).range(from, from + 999)) as BoqRow[]
        out.push(...part)
        if (part.length < 1000) break
      }
      return out
    },
    async boqSyncInfo() {
      const r = must(await sb.rpc('boq_sync_info')) as BoqSyncInfo[]
      return r?.[0] ?? null
    },
    async boqRotateToken() {
      return must(await sb.rpc('boq_rotate_token')) as string
    },
    async listHistory(projectId) {
      let q = sb.from('mz_history').select('*').order('created_at', { ascending: false }).limit(300)
      if (projectId) q = q.eq('project_id', projectId)
      return must(await q) as HistoryEntry[]
    },

    async listAliases() {
      const rows = must(await sb.from('mz_aliases').select('alias, project_id')) as { alias: string; project_id: number | null }[]
      return new Map(rows.map((r) => [r.alias, r.project_id]))
    },
    async saveAliases(rows) {
      if (rows.length) must(await sb.from('mz_aliases').upsert(rows, { onConflict: 'alias' }))
    },
    async lastSync() {
      const rows = must(await sb.from('sync_log').select('at, ok, summary, stats').eq('site', 'mz').order('at', { ascending: false }).limit(1)) as SyncEntry[]
      return rows[0] ?? null
    },
    async syncHistory(n) {
      return must(await sb.from('sync_log').select('at, ok, summary, stats').eq('site', 'mz').eq('ok', true).order('at', { ascending: false }).limit(n)) as SyncEntry[]
    },
    async driveSync() {
      const { data } = await sb.auth.getSession()
      const r = await fetch(SYNC_API, { method: 'POST', headers: { Authorization: 'Bearer ' + (data.session?.access_token ?? '') } })
      const j = await r.json().catch(() => ({}))
      const x = j.mz ?? {}
      if (!r.ok || !x.ok) throw new Error(x.error || j.error || 'HTTP ' + r.status)
      return { at: new Date().toISOString(), ok: true, summary: x.summary as string, stats: (x.stats ?? null) as SyncStats | null }
    },
    async uploadSheet(projectId, file) {
      const ext = (file.name.match(/\.(xlsx|xlsm|xls|xlsb|csv|pdf)$/i)?.[1] ?? 'xlsx').toLowerCase()
      const path = projectId + '/' + Date.now() + '.' + ext
      const { error } = await sb.storage.from('mz').upload(path, file, { contentType: file.type || 'application/octet-stream' })
      if (error) throw new Error(/row-level|policy|unauthorized/i.test(error.message) ? 'مش مسموحلك ترفع شيت للمشروع ده' : error.message)
      return path
    },
    async sheetUrl(path, name, download = true) {
      const { data, error } = await sb.storage.from('mz').createSignedUrl(path, 600, download ? { download: name || true } : undefined)
      if (error || !data) throw new Error('مقدرتش أفتح الشيت: ' + (error?.message ?? ''))
      return data.signedUrl
    },
    async removeSheet(path) {
      await sb.storage.from('mz').remove([path])
    },
    async saveSheetFile(path, data) {
      const dir = path.split('/')[0], base = path.split('/').pop() || 'sheet.xlsx'
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
      // نسخة احتياطية من القديم قبل ما نكتب عليه
      await sb.storage.from('mz').copy(path, dir + '/bak/' + stamp + '-' + base).catch(() => null)
      const type = /\.xlsm$/i.test(path) ? 'application/vnd.ms-excel.sheet.macroEnabled.12' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      const { error } = await sb.storage.from('mz').upload(path, new Blob([data], { type }), { upsert: true, contentType: type, cacheControl: '0' })
      if (error) throw new Error(/row-level|policy|unauthorized/i.test(error.message) ? 'مش مسموحلك تعدّل الشيت ده' : error.message)
    },
  }
}

function translateAuthError(m: string): string {
  if (/invalid login/i.test(m)) return 'اسم المستخدم أو كلمة المرور غلط'
  if (/email not confirmed/i.test(m)) return 'لازم تأكد البريد الأول من الرسالة اللي وصلتك'
  if (/already registered/i.test(m)) return 'البريد ده مسجّل قبل كده'
  if (/at least 6/i.test(m)) return 'كلمة المرور لازم تكون ٦ حروف على الأقل'
  return m
}

// ------------------------------------------------------------------
// وضع تجريبي (من غير Supabase) — البيانات في localStorage
// ------------------------------------------------------------------
type SeedFile = { reviewers: string[]; projects: (Omit<Project, 'id'> & { source_row?: number })[] }

function demoApi(): Api {
  const KEY_DB = 'mowazanat-demo-v1'
  type DB = { projects: Project[]; reviewers: Reviewer[]; history: HistoryEntry[]; seq: number }
  const fresh = (): DB => {
    // بيانات المشاريع الحقيقية في Supabase بس، مش جوه الكود (عشان الريبو والموقع عامّين)
    const s: SeedFile = { reviewers: [], projects: [] }
    const projects = s.projects.map((p, i) => {
      const { source_row, ...rest } = p
      void source_row
      return { ...rest, id: i + 1 } as Project
    })
    return {
      projects,
      reviewers: s.reviewers.map((name, i) => ({ id: i + 1, name, sort_order: i + 1, active: true })),
      history: [],
      seq: 1000,
    }
  }
  let mem: DB | null = null
  const load = (): DB => {
    if (mem) return mem
    try {
      const raw = localStorage.getItem(KEY_DB)
      if (raw) mem = JSON.parse(raw) as DB
    } catch {
      /* ignore */
    }
    if (!mem) mem = fresh()
    return mem
  }
  const save = () => {
    try {
      localStorage.setItem(KEY_DB, JSON.stringify(mem))
    } catch {
      /* ignore */
    }
    listeners.forEach((l) => l())
  }
  const listeners = new Set<() => void>()
  const log = (p: Project, action: HistoryEntry['action'], changes: HistoryEntry['changes'] = null) => {
    const db = load()
    db.history.unshift({
      id: ++db.seq,
      project_id: p.id,
      project_name: p.name,
      action,
      changes,
      user_email: 'demo@mowazanat',
      created_at: new Date().toISOString(),
    })
  }
  const diff = (a: Project, b: Project) => {
    const d: Record<string, [unknown, unknown]> = {}
    for (const k of Object.keys(b) as (keyof Project)[]) {
      if (k === 'updated_at') continue
      if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) d[k] = [a[k], b[k]]
    }
    return d
  }
  const session: Session = { userId: 'demo', email: 'demo@mowazanat', name: 'وضع تجريبي', role: 'admin', battalions: null }

  return {
    async getSession() {
      return session
    },
    async signIn() {},
    async signUp() {},
    async resetPassword() {},
    async signOut() {
      if (confirm('ترجيع البيانات التجريبية لأصلها (زي الشيت)؟')) {
        mem = fresh()
        save()
      }
    },
    onAuthChange() {
      return () => {}
    },
    async updatePassword() {},
    async listProjects() {
      return [...load().projects].sort((a, b) => a.sort_order - b.sort_order || a.id - b.id)
    },
    async saveProject(p) {
      const db = load()
      const now = new Date().toISOString()
      if (p.id) {
        const i = db.projects.findIndex((x) => x.id === p.id)
        const next = { ...db.projects[i], ...p, updated_at: now } as Project
        const d = diff(db.projects[i], next)
        db.projects[i] = next
        if (Object.keys(d).length) log(next, 'update', d)
        save()
        return next
      }
      const created = { ...p, id: ++db.seq, updated_at: now } as Project
      db.projects.push(created)
      log(created, 'insert')
      save()
      return created
    },
    async patchProject(id, patch) {
      const db = load()
      const i = db.projects.findIndex((x) => x.id === id)
      const next = { ...db.projects[i], ...patch, updated_at: new Date().toISOString() }
      const d = diff(db.projects[i], next)
      db.projects[i] = next
      if (Object.keys(d).length) log(next, 'update', d)
      save()
    },
    async deleteProject(id) {
      const db = load()
      const p = db.projects.find((x) => x.id === id)
      db.projects = db.projects.filter((x) => x.id !== id)
      if (p) log(p, 'delete')
      save()
    },
    onProjectsChange(cb) {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    async listReviewers() {
      return [...load().reviewers].sort((a, b) => a.sort_order - b.sort_order)
    },
    async saveReviewer(r) {
      const db = load()
      if (r.id) db.reviewers = db.reviewers.map((x) => (x.id === r.id ? { ...x, ...r } : x))
      else db.reviewers.push({ id: ++db.seq, name: r.name, sort_order: r.sort_order ?? 99, active: true })
      save()
    },
    async deleteReviewer(id) {
      const db = load()
      db.reviewers = db.reviewers.filter((x) => x.id !== id)
      save()
    },
    async listProfiles() {
      return [{ id: 'demo', email: 'demo@mowazanat', full_name: 'وضع تجريبي', role: 'admin', battalions: null }]
    },
    async setRole() {},
    async listCons() { return { rows: [], meta: null, canEdit: false } },
    async saveCons() {},
    async deleteCons() {},
    async saveConsMeta() {},
    async replaceCons() {},
    async listBoq() { return [] },
    async boqSyncInfo() { return null },
    async boqRotateToken() { return '' },
    async listHistory(projectId) {
      const h = load().history
      return projectId ? h.filter((x) => x.project_id === projectId) : h
    },
    async listAliases() {
      const db = load() as DB & { aliases?: Record<string, number | null> }
      return new Map(Object.entries(db.aliases ?? {}))
    },
    async saveAliases(rows) {
      const db = load() as DB & { aliases?: Record<string, number | null> }
      db.aliases = { ...(db.aliases ?? {}), ...Object.fromEntries(rows.map((r) => [r.alias, r.project_id])) }
      save()
    },
    async lastSync() { return null },
    async syncHistory() { return [] },
    async driveSync() { return { at: new Date().toISOString(), ok: true, summary: 'تجربة' } },
    async uploadSheet() { throw new Error('رفع الشيتات مش متاح في الوضع التجريبي') },
    async sheetUrl() { throw new Error('مش متاح في الوضع التجريبي') },
    async removeSheet() {},
    async saveSheetFile() { throw new Error('الحفظ مش متاح في الوضع التجريبي') },
  }
}

// دخول مباشر من البوابة: الجلسة جاية في الرابط، بناخدها ونمسحها من شريط العنوان
let SSO: { access_token: string; refresh_token: string } | null = (() => {
  try {
    const h = new URLSearchParams(window.location.hash.slice(1))
    const a = h.get('access_token'), r = h.get('refresh_token')
    if (a && r) {
      history.replaceState(null, '', window.location.pathname + window.location.search)
      // الدخول الموحّد بيتقبل من البوابة بس (عشان محدش يبعت لينك يدخّل حد على حساب غير حسابه)
      if (/^https:\/\/tasmemat\.vercel\.app(\/|$)/.test(document.referrer)) return { access_token: a, refresh_token: r }
    }
  } catch { /* ignore */ }
  return null
})()

const SB_CLIENT = DEMO ? null : createClient(URL!, KEY!, { auth: { detectSessionInUrl: false, storage: safeStorage }, global: { fetch: ssoFetch } })
if (SB_CLIENT) setPortalSessionHook((s) => { void SB_CLIENT.auth.setSession(s).catch(() => { /* */ }) })
export const api: Api = DEMO ? demoApi() : supabaseApi(SB_CLIENT!)
