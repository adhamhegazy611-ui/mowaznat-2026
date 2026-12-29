/** طباعة شيت: بنعمل نسخة من الجدول في iframe مخفي ونطبعها على ورقة A3 على قد عرض الصفحة */
export async function printSheet(src: HTMLElement, title: string, opt: { hdrH?: number; rhW?: number } = {}) {
  const box = src.cloneNode(true) as HTMLElement
  // من غير التحديد وعناوين الصفوف/الأعمدة بتاعة Excel
  box.querySelectorAll('td').forEach((td) => { td.classList.remove('s', 'a') })
  box.querySelectorAll('thead').forEach((x) => x.remove())
  box.querySelectorAll('th.rh').forEach((x) => x.remove())
  box.querySelectorAll('input').forEach((x) => { const s = document.createElement('span'); s.textContent = (x as HTMLInputElement).value; x.replaceWith(s) })
  box.querySelectorAll('td.gap').forEach((x) => x.closest('tr')?.remove())
  const tb = box.querySelector('table') as HTMLTableElement | null
  if (!tb) return
  const hdrH = opt.hdrH || 0, rhW = opt.rhW || 0
  if (rhW) { tb.querySelector('colgroup col')?.remove(); tb.style.width = (parseFloat(tb.style.width) - rhW) + 'px' }
  box.querySelectorAll<HTMLElement>('.xe-pic').forEach((p) => {
    p.style.top = (parseFloat(p.style.top) - hdrH) + 'px'
    if (p.style.left) p.style.left = (parseFloat(p.style.left) - rhW) + 'px'
    if (p.style.right) p.style.right = (parseFloat(p.style.right) - rhW) + 'px'
  })
  const w = parseFloat(tb.style.width) || src.scrollWidth
  const land = w > 760
  const pageW = land ? 1520 : 1055 // عرض A3 بعد الهوامش (px)
  const zoom = Math.min(1.6, pageW / w) // الشيت الصغير بيكبر عشان يملا عرض الورقة
  const styles = [...document.querySelectorAll('style, link[rel="stylesheet"]')].map((x) => x.outerHTML).join('')
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))
  const html = `<!doctype html><html dir="rtl"><head><meta charset="utf-8"><base href="${esc(location.href)}"><title>${esc(title)}</title>${styles}
<style>
@page{size:A3 ${land ? 'landscape' : 'portrait'};margin:8mm}
html,body{background:#fff!important;margin:0;padding:0}
*{-webkit-print-color-adjust:exact;print-color-adjust:exact}
.pz{zoom:${zoom}}
.xe-zoom{width:auto}
.xe-t td,.xe-t th,[style*="sticky"]{position:static!important}
.xe-t td{cursor:auto}
.xe-clean{box-shadow:none!important;border:1px solid #dfe5e1}
.xe-clean td .t{-webkit-line-clamp:unset!important;display:block!important}
tr{break-inside:avoid;page-break-inside:avoid}
</style></head><body><div class="xe"><div class="pz">${box.outerHTML}</div></div></body></html>`
  const f = document.createElement('iframe')
  f.setAttribute('aria-hidden', 'true')
  f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden'
  document.body.appendChild(f)
  const d = f.contentDocument!
  d.open(); d.write(html); d.close()
  // نستنى ملفات الـ CSS والخطوط
  const links = [...d.querySelectorAll('link[rel="stylesheet"]')] as HTMLLinkElement[]
  await Promise.race([
    Promise.all(links.map((l) => (l.sheet ? Promise.resolve() : new Promise((r) => { l.onload = l.onerror = r })))),
    new Promise((r) => setTimeout(r, 3000)),
  ])
  try { await (d as Document & { fonts?: FontFaceSet }).fonts?.ready } catch { /* */ }
  await new Promise((r) => setTimeout(r, 150))
  const wnd = f.contentWindow!
  const done = () => setTimeout(() => f.remove(), 500)
  wnd.addEventListener('afterprint', done)
  wnd.focus(); wnd.print()
  setTimeout(() => { if (f.isConnected) f.remove() }, 60000)
}
