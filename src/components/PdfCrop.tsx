// قص الـ PDF قبل ما يترفع: تختار الصفحات اللي عايزها، وتحدد جزء من الصفحة بالماوس (أو بإيدك على الموبايل)
// المكتبات (pdf.js للعرض و pdf-lib لعمل الملف الجديد) متخزنة على الموقع في /vendor وبتتحمل بس لما تفتح القص
import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Box = [number, number, number, number] // نقطتين بإحداثيات الـ PDF نفسه (x0, y0, x1, y1)
const BASE = import.meta.env.BASE_URL || '/'
const ABS = (p: string) => new URL(BASE + p, location.href).href
let libs: Promise<{ pdfjs: any; PDFLib: any }> | null = null
function loadLibs() {
  if (!libs) {
    libs = (async () => {
      const pdfjs: any = await import(/* @vite-ignore */ BASE + 'vendor/pdf.min.mjs')
      pdfjs.GlobalWorkerOptions.workerSrc = BASE + 'vendor/pdf.worker.min.mjs'
      const PDFLib: any = await import(/* @vite-ignore */ BASE + 'vendor/pdf-lib.esm.min.js')
      return { pdfjs, PDFLib }
    })()
    libs.catch(() => { libs = null })
  }
  return libs
}

/** الملف الجديد: الصفحات المختارة بس، وكل صفحة ليها قص اتقصت عليه */
export async function buildCropped(PDFLib: any, bytes: ArrayBuffer, keep: { i: number; box?: Box | null }[]): Promise<Uint8Array> {
  const src = await PDFLib.PDFDocument.load(bytes, { ignoreEncryption: true })
  const out = await PDFLib.PDFDocument.create()
  const pages = await out.copyPages(src, keep.map((k) => k.i))
  pages.forEach((pg: any, n: number) => {
    const b = keep[n].box
    if (b) {
      const x = Math.min(b[0], b[2]), y = Math.min(b[1], b[3]), w = Math.abs(b[2] - b[0]), h = Math.abs(b[3] - b[1])
      pg.setCropBox(x, y, w, h)
      pg.setMediaBox(x, y, w, h) // عشان الطباعة والعرض في أي برنامج يبقوا على الجزء المقصوص بس
    }
    out.addPage(pg)
  })
  return out.save()
}

/** تنضيف السكان: الخلفية الرمادي/الصفرا تبقى بيضا، والكتابة تغمق وتوضح (بنفس النسبة لكل لون فالأختام بتفضل بألوانها) */
export function enhance(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const img = ctx.getImageData(0, 0, w, h), d = img.data, n = w * h
  const hist = new Uint32Array(256), step = Math.max(1, Math.floor(n / 200000))
  let cnt = 0
  for (let i = 0; i < n; i += step) { const k = i * 4; hist[(d[k] * 77 + d[k + 1] * 150 + d[k + 2] * 29) >> 8]++; cnt++ }
  const pct = (q: number) => { let a = 0; for (let v = 0; v < 256; v++) { a += hist[v]; if (a >= q * cnt) return v } return 255 }
  // الخلفية = أغلب الصفحة؛ الأسود = أغمق كتابة
  const W = Math.max(150, Math.min(250, pct(0.5) - 10)), B = Math.min(pct(0.01), W - 90)
  const lut = new Uint8ClampedArray(256)
  for (let v = 0; v < 256; v++) { const t = Math.max(0, Math.min(1, (v - B) / (W - B))); lut[v] = Math.round(255 * Math.pow(t, 1.4)) }
  for (let k = 0; k < d.length; k += 4) { d[k] = lut[d[k]]; d[k + 1] = lut[d[k + 1]]; d[k + 2] = lut[d[k + 2]] }
  ctx.putImageData(img, 0, 0)
}

/** نسخة صور: كل صفحة بتترسم بدقة كويسة، بتتقص، وبتتنضف ألوانها — للسكانات */
async function buildEnhanced(PDFLib: any, doc: any, keep: { i: number; box?: Box | null }[], onStep?: (k: number) => void): Promise<Uint8Array> {
  const out = await PDFLib.PDFDocument.create()
  for (let k = 0; k < keep.length; k++) {
    onStep?.(k)
    const p = await doc.getPage(keep[k].i + 1), vp1 = p.getViewport({ scale: 1 })
    const s = Math.min(3, 2200 / Math.max(vp1.width, vp1.height)), vp = p.getViewport({ scale: s })
    const c = document.createElement('canvas'); c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height)
    const cx = c.getContext('2d')!; cx.fillStyle = '#fff'; cx.fillRect(0, 0, c.width, c.height)
    await p.render({ canvas: c, canvasContext: cx, viewport: vp }).promise
    let [x, y, w, h] = [0, 0, c.width, c.height]
    const b = keep[k].box
    if (b) {
      const a1 = vp.convertToViewportPoint(b[0], b[1]), a2 = vp.convertToViewportPoint(b[2], b[3])
      x = Math.max(0, Math.floor(Math.min(a1[0], a2[0]))); y = Math.max(0, Math.floor(Math.min(a1[1], a2[1])))
      w = Math.min(c.width - x, Math.ceil(Math.abs(a2[0] - a1[0]))); h = Math.min(c.height - y, Math.ceil(Math.abs(a2[1] - a1[1])))
    }
    const o = document.createElement('canvas'); o.width = w; o.height = h
    const ox = o.getContext('2d')!; ox.drawImage(c, x, y, w, h, 0, 0, w, h)
    enhance(ox, w, h)
    const blob: Blob = await new Promise((r) => o.toBlob((bb) => r(bb!), 'image/jpeg', 0.85))
    const jpg = await out.embedJpg(await blob.arrayBuffer())
    const pg = out.addPage([w / s, h / s])
    pg.drawImage(jpg, { x: 0, y: 0, width: w / s, height: h / s })
  }
  return out.save()
}

type Pg = { vp: any; thumb: string; thumbC: string }

function Cropper({ bytes, name, done }: { bytes: ArrayBuffer; name: string; done: (f: File | null) => void }) {
  const [err, setErr] = useState('')
  const [pages, setPages] = useState<Pg[]>([])
  const [keep, setKeep] = useState<boolean[]>([])
  const [boxes, setBoxes] = useState<(Box | null)[]>([])
  const [cur, setCur] = useState(0)
  const [busy, setBusy] = useState(false)
  const [clean, setClean] = useState(false) // تحسين الألوان (اختياري — الأصل بيترفع زي ما هو)
  const [prog, setProg] = useState('')
  const doc = useRef<any>(null)
  const lib = useRef<any>(null)
  const cv = useRef<HTMLCanvasElement>(null)
  const wrap = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(1)
  const [drag, setDrag] = useState<[number, number, number, number] | null>(null) // بالبكسل على الشاشة

  // تحميل الملف وصور مصغرة لكل الصفحات
  useEffect(() => {
    let dead = false
    ;(async () => {
      try {
        const { pdfjs, PDFLib } = await loadLibs()
        lib.current = PDFLib
        const d = await pdfjs.getDocument({ data: new Uint8Array(bytes.slice(0)), wasmUrl: ABS('vendor/pdfjs/wasm/'), iccUrl: ABS('vendor/pdfjs/iccs/'), cMapUrl: ABS('vendor/pdfjs/cmaps/'), cMapPacked: true, standardFontDataUrl: ABS('vendor/pdfjs/standard_fonts/') }).promise
        doc.current = d
        const n = d.numPages
        setKeep(Array(n).fill(true)); setBoxes(Array(n).fill(null))
        const list: Pg[] = []
        for (let i = 1; i <= n; i++) {
          if (dead) return
          const p = await d.getPage(i)
          const vp = p.getViewport({ scale: 1 })
          const t = p.getViewport({ scale: 110 / vp.width })
          const c = document.createElement('canvas'); c.width = Math.ceil(t.width); c.height = Math.ceil(t.height)
          const tx = c.getContext('2d')!; tx.fillStyle = '#fff'; tx.fillRect(0, 0, c.width, c.height)
          await p.render({ canvas: c, canvasContext: tx, viewport: t }).promise
          const raw = c.toDataURL('image/jpeg', 0.7); enhance(tx, c.width, c.height)
          list.push({ vp, thumb: raw, thumbC: c.toDataURL('image/jpeg', 0.7) })
          if (i === 1 || i % 5 === 0 || i === n) setPages([...list])
        }
      } catch (e) {
        if (!dead) setErr('مقدرتش أفتح الـ PDF: ' + ((e as Error).message || e))
      }
    })()
    return () => { dead = true }
  }, [bytes])

  // الصفحة الكبيرة على قد المساحة
  useEffect(() => {
    let dead = false
    ;(async () => {
      if (!doc.current || !pages[cur] || !cv.current || !wrap.current) return
      const p = await doc.current.getPage(cur + 1)
      const vp1 = p.getViewport({ scale: 1 })
      const W = wrap.current.clientWidth - 8, H = wrap.current.clientHeight - 8
      const s = Math.max(0.2, Math.min(W / vp1.width, H / vp1.height))
      const vp = p.getViewport({ scale: s * (window.devicePixelRatio || 1) })
      const c = cv.current; c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height)
      c.style.width = vp1.width * s + 'px'; c.style.height = vp1.height * s + 'px'
      const cx = c.getContext('2d')!; cx.fillStyle = '#fff'; cx.fillRect(0, 0, c.width, c.height)
      await p.render({ canvas: c, canvasContext: cx, viewport: vp }).promise
      if (clean) enhance(cx, c.width, c.height)
      if (!dead) setScale(s)
    })().catch(() => {})
    return () => { dead = true }
  }, [cur, pages.length > cur, clean])

  const vp = pages[cur]?.vp
  // تحويل بين بكسل الشاشة وإحداثيات الـ PDF (pdf.js بيحسب الدوران والإزاحة)
  const toPdf = (x: number, y: number) => vp.convertToPdfPoint(x / scale, y / scale) as [number, number]
  const toScr = (b: Box) => { const r = [...vp.convertToViewportPoint(b[0], b[1]), ...vp.convertToViewportPoint(b[2], b[3])] as number[]; return [Math.min(r[0], r[2]) * scale, Math.min(r[1], r[3]) * scale, Math.abs(r[2] - r[0]) * scale, Math.abs(r[3] - r[1]) * scale] }
  const pos = (e: React.PointerEvent) => { const r = cv.current!.getBoundingClientRect(); return [Math.max(0, Math.min(r.width, e.clientX - r.left)), Math.max(0, Math.min(r.height, e.clientY - r.top))] }
  const down = (e: React.PointerEvent) => { if (!vp) return; (e.target as Element).setPointerCapture(e.pointerId); const [x, y] = pos(e); setDrag([x, y, x, y]) }
  const move = (e: React.PointerEvent) => { if (!drag) return; const [x, y] = pos(e); setDrag([drag[0], drag[1], x, y]) }
  const up = () => {
    if (!drag) return
    const [a, b, c, d] = drag; setDrag(null)
    if (Math.abs(c - a) < 8 || Math.abs(d - b) < 8) return // ضغطة مش سحب
    const p1 = toPdf(a, b), p2 = toPdf(c, d)
    setBoxes((B) => B.map((x, i) => (i === cur ? [p1[0], p1[1], p2[0], p2[1]] : x)))
    setKeep((K) => K.map((k, i) => (i === cur ? true : k)))
  }
  const sameForAll = () => setBoxes((B) => B.map((x, i) => (keep[i] ? B[cur] : x)))
  const nKeep = keep.filter(Boolean).length

  const finish = async () => {
    if (!nKeep) return setErr('اختار صفحة واحدة على الأقل')
    setBusy(true); setErr('')
    try {
      const K = keep.map((k, i) => (k ? { i, box: boxes[i] } : null)).filter((x): x is { i: number; box: Box | null } => !!x)
      const out = clean ? await buildEnhanced(lib.current, doc.current, K, (k) => setProg('صفحة ' + (k + 1) + ' من ' + K.length)) : await buildCropped(lib.current, bytes, K)
      const base = name.replace(/\.pdf$/i, '').replace(/\s*\(مقصوص\)$/, '')
      done(new File([out], base + ' (مقصوص).pdf', { type: 'application/pdf' }))
    } catch (e) {
      setErr('حصلت مشكلة وأنا بعمل الملف: ' + ((e as Error).message || e)); setBusy(false)
    }
  }

  const sel = boxes[cur] && vp ? toScr(boxes[cur]!) : null
  const dr = drag ? [Math.min(drag[0], drag[2]), Math.min(drag[1], drag[3]), Math.abs(drag[2] - drag[0]), Math.abs(drag[3] - drag[1])] : null
  const rect = dr || sel
  return (
    <div className="sv-back">
      <div className="sv" style={{ width: 'min(1300px,100%)', height: '96vh' }}>
        <div className="sv-hd" style={{ flexWrap: 'wrap' }}>
          <b>✂️ قص الـ PDF</b>
          <span style={{ fontSize: 13, color: '#5b6b63' }}>علّم على الصفحات اللي عايزها، واسحب بالماوس على الصفحة عشان تحدد الجزء اللي هيفضل</span>
          <div style={{ display: 'flex', gap: 6, marginInlineStart: 'auto', flexWrap: 'wrap' }}>
            <label className="btn small" style={{ cursor: 'pointer', background: clean ? '#e7f5ec' : undefined, borderColor: clean ? '#1d7a45' : undefined }} title="الخلفية تبقى بيضا والكتابة تغمق">
              <input type="checkbox" checked={clean} onChange={(e) => setClean(e.target.checked)} style={{ marginInlineEnd: 4 }} />✨ تحسين الألوان
            </label>
            <button type="button" className="btn small" onClick={() => setKeep(keep.map(() => true))}>كل الصفحات</button>
            <button type="button" className="btn small" onClick={() => setKeep(keep.map(() => false))}>ولا صفحة</button>
            <button type="button" className="btn small" disabled={!boxes[cur]} onClick={() => setBoxes((B) => B.map((x, i) => (i === cur ? null : x)))}>مسح القص</button>
            <button type="button" className="btn small" disabled={!boxes[cur]} onClick={sameForAll}>نفس القص لكل الصفحات المختارة</button>
          </div>
          {err && <div style={{ width: '100%', color: '#b42318', fontWeight: 700, fontSize: 13 }}>⚠️ {err}</div>}
        </div>
        <div style={{ flex: 1, display: 'flex', minHeight: 0 }}>
          <div style={{ width: 150, overflowY: 'auto', borderInlineEnd: '1px solid #dfe5e1', padding: 6, background: '#f6f8f7' }}>
            {!pages.length && !err && <div style={{ fontSize: 13, padding: 8 }}>⏳ بيفتح الملف…</div>}
            {pages.map((p, i) => (
              <div key={i} onClick={() => setCur(i)}
                style={{ marginBottom: 8, padding: 4, borderRadius: 8, cursor: 'pointer', border: '2px solid ' + (i === cur ? '#1d7a45' : 'transparent'), opacity: keep[i] ? 1 : 0.4, background: '#fff' }}>
                <img src={clean ? p.thumbC : p.thumb} alt="" style={{ width: '100%', display: 'block' }} />
                <label style={{ display: 'flex', gap: 4, alignItems: 'center', fontSize: 12, marginTop: 3 }} onClick={(e) => e.stopPropagation()}>
                  <input type="checkbox" checked={!!keep[i]} onChange={(e) => setKeep(keep.map((k, j) => (j === i ? e.target.checked : k)))} />
                  صفحة {i + 1}{boxes[i] ? ' ✂️' : ''}
                </label>
              </div>
            ))}
          </div>
          <div ref={wrap} style={{ flex: 1, overflow: 'auto', display: 'grid', placeItems: 'center', background: '#e9edeb', padding: 4 }}>
            <div style={{ position: 'relative', lineHeight: 0, boxShadow: '0 1px 6px rgba(0,0,0,.2)' }}>
              <canvas ref={cv} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => setDrag(null)}
                style={{ cursor: 'crosshair', touchAction: 'none', background: '#fff' }} />
              {rect && (
                <div style={{ position: 'absolute', pointerEvents: 'none', left: rect[0], top: rect[1], width: rect[2], height: rect[3], border: '2px dashed #c0392b', boxShadow: '0 0 0 9999px rgba(0,0,0,.35)' }} />
              )}
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '8px 12px', borderTop: '1px solid #dfe5e1', flexWrap: 'wrap' }}>
          <span style={{ fontSize: 13 }}>{nKeep} من {keep.length} صفحة · {boxes.filter((b, i) => b && keep[i]).length} مقصوصة</span>
          <button type="button" className="btn small" style={{ marginInlineStart: 'auto' }} onClick={() => done(null)}>إلغاء</button>
          <button type="button" className="btn small primary" disabled={busy || !pages.length} onClick={() => void finish()}>{busy ? '⏳ بيعمل الملف… ' + prog : '✓ تمام'}</button>
        </div>
      </div>
    </div>
  )
}

/** بيفتح شاشة القص ويرجّع ملف PDF جديد (أو null لو اتلغى) */
export function cropPdf(src: File | ArrayBuffer, name: string): Promise<File | null> {
  return new Promise((resolve, reject) => {
    const go = (bytes: ArrayBuffer) => {
      const host = document.createElement('div')
      document.body.appendChild(host)
      const root = createRoot(host)
      root.render(<Cropper bytes={bytes} name={name} done={(f) => { root.unmount(); host.remove(); resolve(f) }} />)
    }
    if (src instanceof ArrayBuffer) go(src)
    else src.arrayBuffer().then(go, reject)
  })
}
