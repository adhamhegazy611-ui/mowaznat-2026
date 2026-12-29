/** طباعة PDF الموازنة على A3: كل صفحة بتتكبّر على قد ورقة A3، والاتجاه (طولي/عرضي) من شكل الصفحة نفسها */
import { api } from './api'

/* eslint-disable @typescript-eslint/no-explicit-any */
const BASE = import.meta.env.BASE_URL || '/'
const LONG_PX = 3500 // الضلع الطويل للورقة: حوالي 220 نقطة في البوصة
const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

let lib: Promise<any> | null = null
function pdfjs() {
  if (!lib) {
    lib = import(/* @vite-ignore */ BASE + 'vendor/pdf.min.mjs').then((m: any) => { m.GlobalWorkerOptions.workerSrc = BASE + 'vendor/pdf.worker.min.mjs'; return m })
    lib.catch(() => { lib = null })
  }
  return lib
}

/** بيرسم صفحات الملف: صورة لكل صفحة + اتجاهها */
export async function renderPages(bytes: ArrayBuffer, onStep?: (k: number, n: number) => void) {
  const abs = (p: string) => new URL(BASE + p, location.href).href
  const task = (await pdfjs()).getDocument({ data: bytes, wasmUrl: abs('vendor/pdfjs/wasm/'), iccUrl: abs('vendor/pdfjs/iccs/'), cMapUrl: abs('vendor/pdfjs/cmaps/'), cMapPacked: true, standardFontDataUrl: abs('vendor/pdfjs/standard_fonts/') })
  const doc = await task.promise
  const out: { url: string; land: boolean }[] = []
  try {
    for (let i = 1; i <= doc.numPages; i++) {
      onStep?.(i, doc.numPages)
      const p = await doc.getPage(i), v1 = p.getViewport({ scale: 1 }), land = v1.width > v1.height
      const [pw, ph] = land ? [LONG_PX, LONG_PX / Math.SQRT2] : [LONG_PX / Math.SQRT2, LONG_PX]
      const vp = p.getViewport({ scale: Math.min(pw / v1.width, ph / v1.height) })
      const turn = IOS && land // الآيفون بيطبع طولي بس: نلف الصفحة العرضي عشان تملا الورقة
      const c = document.createElement('canvas'); c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height)
      const cx = c.getContext('2d')!; cx.fillStyle = '#fff'; cx.fillRect(0, 0, c.width, c.height)
      await p.render({ canvas: c, canvasContext: cx, viewport: vp, intent: 'print' }).promise
      let o = c
      if (turn) {
        o = document.createElement('canvas'); o.width = c.height; o.height = c.width
        const ox = o.getContext('2d')!; ox.translate(o.width, 0); ox.rotate(Math.PI / 2); ox.drawImage(c, 0, 0)
      }
      const blob = await new Promise<Blob | null>((r) => o.toBlob(r, 'image/jpeg', 0.93))
      c.width = o.width = 0
      if (!blob) throw new Error('الملف كبير على الجهاز ده')
      out.push({ url: URL.createObjectURL(blob), land: land && !turn })
      p.cleanup()
    }
  } finally { void task.destroy() }
  return out
}

export function pagesHtml(pages: { url: string; land: boolean }[], title: string) {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))
  const first = pages[0]?.land ? 'landscape' : 'portrait'
  return `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>
@page{size:A3 ${first};margin:0}@page l{size:A3 landscape;margin:0}@page p{size:A3 portrait;margin:0}
*{box-sizing:border-box}html,body{margin:0;padding:0;background:#fff}
div{padding:5mm;overflow:hidden;display:flex;align-items:center;justify-content:center;break-after:page;break-inside:avoid}
div:last-child{break-after:auto}
.l{page:l;width:420mm;height:296.5mm}.p{page:p;width:297mm;height:419.5mm}
img{width:100%;height:100%;object-fit:contain;display:block}
@media screen{div{width:100%!important;height:auto!important}}
</style></head><body>${pages.map((p) => `<div class="${p.land ? 'l' : 'p'}"><img alt="" src="${p.url}"></div>`).join('')}</body></html>`
}

export async function printPdfA3(path: string, name: string, onStep?: (k: number, n: number) => void) {
  // الآيفون مابيطبعش من إطار مخفي: بنفتح صفحة قبل أي انتظار عشان المتصفح مايمنعهاش
  const w = IOS ? window.open('', '_blank') : null
  if (w) w.document.write('<p dir="rtl" style="font:18px sans-serif;padding:24px">جارٍ تجهيز الطباعة…</p>')
  let pages: { url: string; land: boolean }[] = []
  const free = () => pages.forEach((p) => URL.revokeObjectURL(p.url))
  try {
    const r = await fetch(await api.sheetUrl(path, name || '', false))
    if (!r.ok) throw new Error('مقدرتش أجيب الـ PDF')
    pages = await renderPages(await r.arrayBuffer(), onStep)
    const html = pagesHtml(pages, (name || 'موازنة').replace(/\.pdf$/i, ''))
    let f: HTMLIFrameElement | null = null, wnd = w as Window | null
    if (!wnd) {
      f = document.createElement('iframe'); f.setAttribute('aria-hidden', 'true')
      f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden'
      document.body.appendChild(f); wnd = f.contentWindow!
    }
    const d = wnd.document
    d.open(); d.write(html); d.close()
    await Promise.all([...d.images].map((im) => im.decode().catch(() => undefined)))
    if (f) {
      const done = () => setTimeout(() => { f!.remove(); free() }, 1000)
      wnd.addEventListener('afterprint', done, { once: true })
    } else setTimeout(free, 600000)
    wnd.focus(); wnd.print()
  } catch (e) { w?.close(); free(); throw e }
}
