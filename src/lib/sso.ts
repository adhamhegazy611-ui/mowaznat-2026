/* جوه البوابة: النظام ما بيجددش الجلسة بنفسه — بياخد التوكن الجديد من البوابة.
   (كل نظام كان بيجدد نفس الجلسة لوحده، فالتوكن يتحرق والجلسة تبوظ وتطلع شاشة الدخول) */
const PORTAL_ORIGIN = 'https://tasmemat.vercel.app'

export const IN_PORTAL = (() => {
  try {
    if (window.parent === window) return false
    if (/^https:\/\/tasmemat\.vercel\.app(\/|$)/.test(document.referrer)) { sessionStorage.setItem('in-portal', '1'); return true }
    return sessionStorage.getItem('in-portal') === '1'
  } catch { return false }
})()

function askPortal(): Promise<unknown> {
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

export const ssoFetch: typeof fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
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
