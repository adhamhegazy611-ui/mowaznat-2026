/* جوه البوابة: النظام ما بيجددش الجلسة بنفسه — بياخد التوكن الجديد من البوابة.
   (كل نظام كان بيجدد نفس الجلسة لوحده، فالتوكن يتحرق والجلسة تبوظ وتطلع شاشة الدخول) */
export const PORTAL_ORIGIN = 'https://tasmemat.vercel.app'
/** جوه البوابة: «رجوع» بيرجع للتابة اللي قبلها في البوابة */
export function portalBack() { try { window.parent.postMessage({ type: 'sso-back' }, PORTAL_ORIGIN) } catch { history.back() } }

export const IN_PORTAL = (() => {
  try {
    if (window.parent === window) return false
    if (/^https:\/\/tasmemat\.vercel\.app(\/|$)/.test(document.referrer)) { sessionStorage.setItem('in-portal', '1'); return true }
    return sessionStorage.getItem('in-portal') === '1'
  } catch { return false }
})()

export function askPortal(): Promise<unknown> {
  return new Promise((res, rej) => {
    const id = Math.random().toString(36).slice(2)
    const h = (e: MessageEvent) => {
      if (e.origin !== PORTAL_ORIGIN) return
      const d = e.data as { type?: string; id?: string; session?: unknown }
      if (!d || d.type !== 'sso' || d.id !== id) return
      clearTimeout(t); removeEventListener('message', h); res(d.session)
    }
    const t = setTimeout(() => { removeEventListener('message', h); rej(new Error('portal-timeout')) }, 8000)
    addEventListener('message', h)
    parent.postMessage({ type: 'sso-get', id }, PORTAL_ORIGIN)
  })
}

/** لما الجلسة تضيع جوه البوابة (بيحصل على الآيفون)، بناخد جلسة البوابة ونرجّعها للعميل */
let onPortalSession: ((s: { access_token: string; refresh_token: string }) => void) | null = null
export const setPortalSessionHook = (f: typeof onPortalSession) => { onPortalSession = f }

/** تخزين الجلسة: localStorage ولو مش متاح (iframe على الآيفون) بنحفظها في الذاكرة عشان ماتضيعش */
const MEM: Record<string, string> = {}
export const safeStorage = {
  getItem: (k: string) => { try { const v = localStorage.getItem(k); if (v != null) return v } catch { /* */ } return MEM[k] ?? null },
  setItem: (k: string, v: string) => { MEM[k] = v; try { localStorage.setItem(k, v) } catch { /* */ } },
  removeItem: (k: string) => { delete MEM[k]; try { localStorage.removeItem(k) } catch { /* */ } },
}

export const ssoFetch: typeof fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  // طلب رايح للبيانات أو الملفات من غير جلسة (بمفتاح الموقع بس): ناخد الجلسة من البوابة ونبعته بيها
  if (IN_PORTAL && /\/(rest|storage)\/v1\//.test(url)) {
    const hd = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
    const az = hd.get('Authorization') || ''
    if (!/^Bearer eyJ/.test(az)) {
      try {
        const s = (await askPortal()) as { access_token?: string; refresh_token?: string } | null
        if (s?.access_token && s.refresh_token) {
          hd.set('Authorization', 'Bearer ' + s.access_token)
          try { onPortalSession?.({ access_token: s.access_token, refresh_token: s.refresh_token }) } catch { /* */ }
          return fetch(input, { ...init, headers: hd })
        }
      } catch { /* البوابة ما ردتش */ }
    }
  }
  if (IN_PORTAL && /\/auth\/v1\/token\?grant_type=refresh_token/.test(url)) {
    try {
      const s = await askPortal()
      if (s) return new Response(JSON.stringify(s), { status: 200, headers: { 'content-type': 'application/json' } })
    } catch { /* البوابة ما ردتش: نجدد عادي */ }
  }
  if (IN_PORTAL && /\/auth\/v1\/logout/.test(url)) {
    try { parent.postMessage({ type: 'sso-logout' }, PORTAL_ORIGIN) } catch { /* */ }
    return new Response(null, { status: 204 })
  }
  return fetch(input, init)
}
