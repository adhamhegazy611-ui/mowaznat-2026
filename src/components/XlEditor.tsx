// تعديل شيت الموازنة جوه الموقع زي Excel بالظبط: المعادلات بتتحسب، نفس الألوان والتنسيق الشرطي، والحفظ في نفس الملف
import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type CSSProperties, type ReactNode, type KeyboardEvent as RKey, type MouseEvent as RMouse } from 'react'
import { createRoot } from 'react-dom/client'
import { ZoomBar, useZoom } from './ZoomBar'
import { readBook, K, KR, KC, type Workbook, type Box, type Anchor } from '../lib/xl/book'
import { Engine } from '../lib/xl/calc'
import { addr, colName, isErr, shiftFormula, parseAddr, type V } from '../lib/xl/formula'
import { xfCss, hAlign, shown, CondFmt, ptPx, colPx, type CS } from '../lib/xl/view'
import { fmtValue } from '../lib/xl/fmt'
import { printSheet } from '../lib/printSheet'
import { buildXlsx } from '../lib/xl/save'

export type XlIO = { load: () => Promise<ArrayBuffer>; save: (data: Uint8Array) => Promise<void>; download?: () => void }

type Sel = { r: number; c: number; r2: number; c2: number }
type Ed = { text: string; mode: 'enter' | 'edit'; from: 'cell' | 'bar' }
type Snap = ReturnType<Engine['snapshot']>
type Act = { si: number; cells: { r: number; c: number; before: Snap; after: Snap }[]; sel: Sel }
type Clip = { si: number; box: Box; tsv: string; cells: { f?: string; v: V; s: number }[][]; cut: boolean }

const HDR_H = 22, RH_W = 46
const norm = (s: Sel): Box => ({ r1: Math.min(s.r, s.r2), c1: Math.min(s.c, s.c2), r2: Math.max(s.r, s.r2), c2: Math.max(s.c, s.c2) })
const inBox = (b: Box, r: number, c: number) => r >= b.r1 && r <= b.r2 && c >= b.c1 && c <= b.c2

type Geo = {
  rows: number[]; rowH: number[]; rowTop: number[]; rIdx: Map<number, number>
  cols: number[]; colW: number[]; colLeft: number[]; cIdx: Map<number, number>
  frR: number; frC: number; total: number
  span: Map<number, { rs: number; cs: number }>; covered: Set<number>; mergeAt: Map<number, Box>
  clean: boolean; kind: string[]; headTop: number; hdrH: number; rhW: number; serial?: Set<number>; desc?: Set<number>; totc?: Set<number>
}
function spans(sh: Workbook['sheets'][number], rows: number[], cols: number[], R: number, C: number) {
  const span = new Map<number, { rs: number; cs: number }>(), covered = new Set<number>(), mergeAt = new Map<number, Box>()
  const rs = new Set(rows), cs = new Set(cols)
  for (const m of sh.merges) {
    const vr: number[] = [], vc: number[] = []
    for (let r = m.r1; r <= Math.min(m.r2, R); r++) if (rs.has(r)) vr.push(r)
    for (let c = m.c1; c <= Math.min(m.c2, C); c++) if (cs.has(c)) vc.push(c)
    if (!vr.length || !vc.length) continue
    for (let r = m.r1; r <= Math.min(m.r2, R); r++) for (let c = m.c1; c <= Math.min(m.c2, C); c++) { const k = K(r, c); mergeAt.set(k, m); covered.add(k) }
    const a = K(vr[0], vc[0]); covered.delete(a); span.set(a, { rs: vr.length, cs: vc.length })
  }
  return { span, covered, mergeAt }
}
const TOTAL = /إجمال|اجمال|الاجمالى|مجموع|total/i
/** الشكل النضيف: من غير الصفوف والأعمدة الفاضية، ونعرف العنوان والهيدر والإجماليات */
export function geometryClean(wb: Workbook, si: number, z: number): Geo {
  const sh = wb.sheets[si]
  const hidC = (c: number) => !!sh.cols.find((x) => c >= x.min && c <= x.max && x.hidden)
  const byRow = new Map<number, { c: number; v: V; f: boolean }[]>(), usedC = new Set<number>()
  for (const [k, cell] of sh.cells) {
    const r = KR(k), c = KC(k)
    if (sh.rows.get(r)?.hidden || hidC(c)) continue
    if (cell.f == null && (cell.v == null || cell.v === '')) continue
    if (typeof cell.v === 'string' && !cell.v.trim()) continue
    if (cell.v === 0 || cell.v == null || cell.v === '') continue // الأصفار والمعادلات الفاضية مش بتخلّي العمود/الصف يظهر
    usedC.add(c); const L = byRow.get(r); const it = { c, v: cell.v, f: cell.f != null }; if (L) L.push(it); else byRow.set(r, [it])
  }
  const rowsAll = [...byRow.keys()].sort((a, b) => a - b), cols = [...usedC].sort((a, b) => a - b)
  const stat = (r: number) => { const L = byRow.get(r) ?? []; let n = 0, t = 0, tot = false, grand = false; for (const x of L) { if (typeof x.v === 'number') { if (x.v !== 0) n++ } else if (typeof x.v === 'string' && x.v.trim()) { t++; if (TOTAL.test(x.v)) tot = true; if (/الكل[يى]|(الا|الإ)جمال[يى] العام/.test(x.v)) grand = true } } return { n, t, tot, grand } }
  // الهيدر: أول صف فيه 3 نصوص أو أكتر وبعده أرقام
  let h = -1
  for (let i = 0; i < Math.min(rowsAll.length, 40) && h < 0; i++) {
    const st = stat(rowsAll[i]); if (st.t < 3 || st.n > 0) continue
    for (let j = i + 1; j <= i + 4 && j < rowsAll.length; j++) if (stat(rowsAll[j]).n >= 2) { h = i; break }
  }
  let hEnd = h
  while (h >= 0 && hEnd + 1 < rowsAll.length && hEnd - h < 2) { const st = stat(rowsAll[hEnd + 1]); if (st.n === 0 && st.t >= 2) hEnd++; else break }
  const kind0: string[] = rowsAll.map((r, i) => {
    const st = stat(r)
    if (h >= 0 && i < h) return 'title'
    if (h >= 0 && i <= hEnd) return 'head'
    if (st.tot && st.grand && st.n > 0) return 'grand'
    if (st.tot && st.n > 0) return 'tot'
    if (st.n === 0 && st.t >= 3) return 'head' // هيدر جدول تاني في نفس الشيت
    if (st.n === 0 && st.t <= 2) return h < 0 && i < 5 ? 'title' : 'sec'
    return 'data'
  })
  // صفوف العنوان اللي مفيهاش كلام (أرقام مساعدة بس) مش بتظهر
  const keep = rowsAll.map((r, i) => !(kind0[i] === 'title' && stat(r).t === 0))
  const rowsK = rowsAll.filter((_, i) => keep[i]), kind = kind0.filter((_, i) => keep[i])
  rowsAll.length = 0; rowsAll.push(...rowsK)
  if (h >= 0) { const gone = keep.slice(0, h).filter((k) => !k).length; h -= gone; hEnd -= gone }
  const H: Record<string, number> = { title: 34, head: 58, sec: 42, data: 50, tot: 52, grand: 60 }
  const rows: number[] = [], rowH: number[] = [], rowTop: number[] = [], rIdx = new Map<number, number>()
  let y = 0
  rowsAll.forEach((r, i) => { const hh = Math.round((i === 0 && kind[i] === 'title' ? 50 : H[kind[i]]) * z); rIdx.set(r, i); rows.push(r); rowH.push(hh); rowTop.push(y); y += hh })
  const { span, covered, mergeAt } = spans(sh, rows, cols, sh.maxR, sh.maxC)
  // عرض العمود على قد اللي جواه
  const colW: number[] = [], colLeft: number[] = [], cIdx = new Map<number, number>()
  let x = 0
  cols.forEach((c, j) => {
    let mx = 4, txt = 0, num = 0
    rowsAll.forEach((r, i) => {
      if (kind[i] === 'title') return
      const k = K(r, c); if (span.get(k) && span.get(k)!.cs > 1) return
      const cell = sh.cells.get(k); if (!cell || cell.v == null) return
      const t = shown(wb, cell).t
      if (typeof cell.v === 'string') txt++; else num++
      mx = Math.max(mx, kind[i] === 'head' ? Math.ceil(t.length / 2) : Math.min(t.length, 70))
    })
    const isTxt = txt > num
    const w = Math.max(64, Math.min(isTxt ? 420 : 200, mx * (isTxt ? 8.2 : 9.6) + 34))
    cIdx.set(c, j); colW.push(Math.round(w * z)); colLeft.push(x); x += Math.round(w * z)
  })
  const frR = h >= 0 && h < 25 ? hEnd + 1 : 0
  // عمود المسلسل (م): اسمه في الهيدر «م/مسلسل» أو أول عمود أرقامه صغيرة صحيحة
  const serial = new Set<number>()
  cols.forEach((c, j) => {
    const hd = rowsAll.some((r, i) => kind[i] === 'head' && /^\s*(م|م\.|مسلسل|ت|#)\s*$/.test(String(sh.cells.get(K(r, c))?.v ?? '')))
    let ints = 0, other = 0
    rowsAll.forEach((r, i) => { if (kind[i] !== 'data' && kind[i] !== 'tot') return; const v = sh.cells.get(K(r, c))?.v; if (v == null || v === '') return; if (typeof v === 'number' && Number.isInteger(v) && v > 0 && v < 1000) ints++; else other++ })
    if (hd || (j === 0 && ints >= 2 && other === 0)) serial.add(c)
  })
  // عمود «بيان الاعمال»: اسمه في الهيدر فيه «بيان»، ولو مفيش: أعرض عمود نصوص
  const desc = new Set<number>()
  cols.forEach((c) => { if (rowsAll.some((r, i) => kind[i] === 'head' && /بيان|البند|وصف/.test(String(sh.cells.get(K(r, c))?.v ?? '')))) desc.add(c) })
  if (!desc.size) {
    let best = -1, bw = 0
    cols.forEach((c, j) => {
      let t = 0; rowsAll.forEach((r, i) => { if (kind[i] === 'data' && typeof sh.cells.get(K(r, c))?.v === 'string') t++ })
      if (t >= 2 && colW[j] > bw && !serial.has(c)) { bw = colW[j]; best = c }
    })
    if (best >= 0) desc.add(best)
  }
  // عمود «الإجمالي»: لونه أتقل عشان يبان
  const totc = new Set<number>()
  cols.forEach((c) => { if (rowsAll.some((r, i) => kind[i] === 'head' && /^\s*ال?[إا]جمال[يى]/.test(String(sh.cells.get(K(r, c))?.v ?? '')))) totc.add(c) })
  return { rows, rowH, rowTop, rIdx, cols, colW, colLeft, cIdx, frR, frC: 0, total: y, span, covered, mergeAt, clean: true, kind, headTop: h >= 0 ? rowTop[h] : 0, hdrH: 0, rhW: 0, serial, desc, totc }
}
function geometry(wb: Workbook, si: number, z: number): Geo {
  const sh = wb.sheets[si]
  const R = Math.min(1048576, Math.max(sh.maxR, sh.freeze.r) + 60), C = Math.min(16384, Math.max(sh.maxC, sh.freeze.c, 20) + 10)
  const colWidth = (c: number) => { const ci = sh.cols.find((x) => c >= x.min && c <= x.max); return ci?.hidden ? -1 : Math.max(2, Math.round(colPx(ci?.w ?? sh.defColW) * z)) }
  const rows: number[] = [], rowH: number[] = [], rowTop: number[] = [], rIdx = new Map<number, number>()
  let y = 0
  for (let r = 1; r <= R; r++) { const ri = sh.rows.get(r); if (ri?.hidden) continue; const h = Math.max(4, Math.round(ptPx(ri?.ht ?? sh.defRowH) * z)); rIdx.set(r, rows.length); rows.push(r); rowH.push(h); rowTop.push(y); y += h }
  const cols: number[] = [], colW: number[] = [], colLeft: number[] = [], cIdx = new Map<number, number>()
  let x = 0
  for (let c = 1; c <= C; c++) { const w = colWidth(c); if (w <= 0) continue; cIdx.set(c, cols.length); cols.push(c); colW.push(w); colLeft.push(x); x += w }
  const { span, covered, mergeAt } = spans(sh, rows, cols, R, C)
  let frR = 0; for (const r of rows) if (r <= sh.freeze.r) frR++
  let frC = 0; for (const c of cols) if (c <= sh.freeze.c) frC++
  return { rows, rowH, rowTop, rIdx, cols, colW, colLeft, cIdx, frR, frC, total: y, span, covered, mergeAt, clean: false, kind: [], headTop: 0, hdrH: HDR_H, rhW: RH_W }
}

/** لون التنسيق الشرطي → أحمر / أخضر / أصفر بتوع المنظومة */
function toneOf(css?: string): string {
  const m = css && /^#([0-9a-f]{6})$/i.exec(css); if (!m) return ''
  const n = parseInt(m[1], 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255
  if (r > g + 25 && r > b + 25) return g > 170 && r > 220 && b < 150 ? 'warn' : 'neg'
  if (g > r + 15 && g > b + 15) return 'pos'
  if (r > 200 && g > 180 && b < 140) return 'warn'
  return ''
}

function Editor({ name, io, onClose }: { name: string; io: XlIO; onClose: () => void }) {
  const [eng, setEng] = useState<Engine | null>(null)
  const [err, setErr] = useState('')
  const [si, setSi] = useState(0)
  const [sel, setSel] = useState<Sel>({ r: 1, c: 1, r2: 1, c2: 1 })
  const [ed, setEd] = useState<Ed | null>(null)
  const [ver, bump] = useReducer((x: number) => x + 1, 0)
  const [dirty, setDirty] = useState(false)
  const [msg, setMsg] = useState<{ t: string; bad?: boolean } | null>(null)
  const [saving, setSaving] = useState(false)
  const [mode, setModeS] = useState<'clean' | 'excel'>(() => { try { return localStorage.getItem('xe_mode') === 'excel' ? 'excel' : 'clean' } catch { return 'clean' } })
  const setMode = (m: 'clean' | 'excel') => { setModeS(m); try { localStorage.setItem('xe_mode', m) } catch { /* */ } }
  const clean = mode === 'clean'
  const [zx, setZx] = useZoom('xe', 0.9), [zc, setZc] = useZoom('xec', 1)
  const z = clean ? zc : zx, setZ = clean ? setZc : setZx
  const [win, setWin] = useState({ top: 0, h: 900, left: 0, w: 1600 })
  // الطباعة: بنرسم الشيت كله (مش اللي باين بس) على زووم 100% وبعدين نطبعه
  const [pr, setPr] = useState<null | number>(null)
  const undoS = useRef<Act[]>([]), redoS = useRef<Act[]>([])
  const clip = useRef<Clip | null>(null)
  const body = useRef<HTMLDivElement>(null), root = useRef<HTMLDivElement>(null), cellIn = useRef<HTMLInputElement>(null), barIn = useRef<HTMLInputElement>(null)
  const drag = useRef(false)
  const [imgs, setImgs] = useState<Map<string, string>>(new Map())
  const flash = (t: string, bad = false) => { setMsg({ t, bad }); window.setTimeout(() => setMsg((m) => (m && m.t === t ? null : m)), bad ? 6000 : 2500) }

  useEffect(() => {
    let dead = false
    ;(async () => {
      try {
        const wb = await readBook(await io.load())
        if (dead) return
        const e = new Engine(wb)
        const first = wb.sheets.findIndex((s) => s.state === 'visible')
        setSi(first < 0 ? 0 : first); setEng(e)
      } catch (x) { if (!dead) setErr((x as Error).message) }
    })()
    return () => { dead = true }
  }, [io])

  const wb = eng?.wb
  const sh = wb?.sheets[si]
  // الصور (اللوجو): بنطلعها من جوه الملف
  useEffect(() => {
    if (!wb) return
    let dead = false; const urls: string[] = []
    ;(async () => {
      const m = new Map<string, string>()
      const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', svg: 'image/svg+xml', webp: 'image/webp' }
      for (const p of new Set(wb.sheets.flatMap((x) => x.pics.map((q) => q.path)))) {
        const ext = (p.split('.').pop() || '').toLowerCase(); if (!MIME[ext]) continue
        const f = wb.zip.file(p); if (!f) continue
        const u = URL.createObjectURL(new Blob([await f.async('uint8array')], { type: MIME[ext] })); urls.push(u); m.set(p, u)
      }
      if (!dead) setImgs(m)
    })()
    return () => { dead = true; urls.forEach((u) => URL.revokeObjectURL(u)) }
  }, [wb])
  // على الموبايل: مفيش تجميد صفوف/أعمدة في شكل Excel (كله بيتحرك مع بعض) والشيت بيفتح على قد عرض الشاشة
  const MOB = typeof window !== 'undefined' && window.matchMedia('(max-width: 760px)').matches
  const geo = useMemo(() => {
    if (!wb) return null
    const g = clean ? geometryClean(wb, si, z) : geometry(wb, si, z)
    return MOB ? { ...g, frR: 0, frC: 0 } : g
  }, [wb, si, z, clean, sh?.maxR, sh?.maxC, clean && ver]) // eslint-disable-line react-hooks/exhaustive-deps
  const fitW = () => {
    if (!wb || !body.current) return
    const g = clean ? geometryClean(wb, si, 1) : geometry(wb, si, 1)
    const w = (g.colLeft.length ? g.colLeft[g.colLeft.length - 1] + g.colW[g.colW.length - 1] : 0) + g.rhW
    if (w > 0) setZ(Math.max(MOB ? 0.5 : clean ? 0.5 : 0.3, Math.min(1, (body.current.clientWidth - 4) / w)))
  }
  // لو الزووم المحفوظ على الموبايل صغير أوي (من الفتح على قد الشاشة القديم) نرجّعه لحجم مريح عشان الموبايل مايهنجش
  // الموبايل: الشيت بيفتح على قد عرض الشاشة (مرة لكل شيت ولكل شكل)
  const fitted = useRef(new Set<string>())
  useEffect(() => { if (MOB && wb && body.current && !fitted.current.has(si + mode)) { fitted.current.add(si + mode); window.setTimeout(fitW, 0) } }, [wb, si, mode]) // eslint-disable-line react-hooks/exhaustive-deps
  // (الفتح على قد الشاشة لوحده اتشال: على الموبايل الزووم الصغير كان بيرسم خانات كتير مرة واحدة والموبايل بيهنج)
  const cf = useMemo(() => (eng ? new CondFmt(eng.wb, si, eng) : null), [eng, si])
  useEffect(() => { cf?.reset() }, [ver, cf])

  // أول ما الشيت يفتح: نروح لأول خلية بعد التجميد
  const zoomed = useRef(new Set<number>())
  useEffect(() => {
    if (!sh) return
    const r = Math.max(1, sh.freeze.r + 1), c = Math.max(1, sh.freeze.c + 1); setSel({ r, c, r2: r, c2: c }); body.current?.scrollTo(0, 0)
    // أول مرة الشيت يفتح: نفس الزووم المحفوظ في الملف (زي Excel)
    if (!MOB && !zoomed.current.has(si)) { zoomed.current.add(si); if (sh.zoom && sh.zoom !== 100) setZx(Math.max(0.3, Math.min(2, sh.zoom / 100))) }
  }, [si, eng]) // eslint-disable-line react-hooks/exhaustive-deps

  // الشكل النضيف: نبدأ من أول صف بيانات بعد الهيدر
  useEffect(() => { if (geo?.clean && sh) { const i = Math.min(geo.rows.length - 1, geo.frR); const r = geo.rows[i] ?? 1, c = geo.cols[0] ?? 1; setSel({ r, c, r2: r, c2: c }) } }, [si, eng, clean]) // eslint-disable-line react-hooks/exhaustive-deps
  const onScroll = () => { const b = body.current; if (b) setWin({ top: b.scrollTop, h: b.clientHeight, left: Math.abs(b.scrollLeft), w: b.clientWidth }) }
  useEffect(() => { onScroll() }, [z, geo]) // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- تنقّل ----------
  const anchorOf = useCallback((r: number, c: number) => { const m = geo?.mergeAt.get(K(r, c)); return m ? { r: m.r1, c: m.c1, m } : { r, c, m: undefined } }, [geo])
  const step = (r: number, c: number, dr: number, dc: number): { r: number; c: number } => {
    if (!geo) return { r, c }
    const m = geo.mergeAt.get(K(r, c))
    if (m) { if (dr > 0) r = m.r2; if (dr < 0) r = m.r1; if (dc > 0) c = m.c2; if (dc < 0) c = m.c1 }
    let ri = geo.rIdx.get(r) ?? 0, ci = geo.cIdx.get(c) ?? 0
    ri = Math.max(0, Math.min(geo.rows.length - 1, ri + dr)); ci = Math.max(0, Math.min(geo.cols.length - 1, ci + dc))
    return { r: geo.rows[ri], c: geo.cols[ci] }
  }
  const ensureVisible = (r: number, c: number) => {
    const b = body.current; if (!b || !geo) return
    const ri = geo.rIdx.get(r), ci = geo.cIdx.get(c); if (ri == null || ci == null) return
    const frH = geo.frR ? geo.rowTop[geo.frR - 1] + geo.rowH[geo.frR - 1] - (geo.clean ? geo.headTop : 0) : 0, frW = geo.frC ? geo.colLeft[geo.frC - 1] + geo.colW[geo.frC - 1] : 0
    const HDR_H = geo.hdrH, RH_W = geo.rhW
    if (ri >= geo.frR) {
      const top = geo.rowTop[ri] + HDR_H, bot = geo.rowTop[ri] + geo.rowH[ri] + HDR_H
      if (top - frH < b.scrollTop + HDR_H) b.scrollTop = top - (HDR_H + frH)
      else if (bot > b.scrollTop + b.clientHeight) b.scrollTop = bot - b.clientHeight + 4
    }
    if (ci >= geo.frC) {
      const l = geo.colLeft[ci] + RH_W, rr = geo.colLeft[ci] + geo.colW[ci] + RH_W
      const sx = Math.abs(b.scrollLeft)
      const sign = sh?.rtl && b.scrollLeft <= 0 ? -1 : 1
      if (l - frW < sx + RH_W) b.scrollLeft = sign * (l - (RH_W + frW))
      else if (rr > sx + b.clientWidth) b.scrollLeft = sign * (rr - b.clientWidth + 4)
    }
  }
  const go = (r: number, c: number, extend = false) => {
    const a = anchorOf(r, c)
    setSel((s) => (extend ? { ...s, r2: r, c2: c } : { r: a.r, c: a.c, r2: a.m ? a.m.r2 : a.r, c2: a.m ? a.m.c2 : a.c }))
    ensureVisible(r, c)
  }

  // ---------- تعديل ----------
  const record = (cells: Act['cells']) => {
    if (!cells.length) return
    undoS.current.push({ si, cells, sel }); if (undoS.current.length > 200) undoS.current.shift()
    redoS.current = []; setDirty(true); bump()
  }
  const isTextFmt = (r: number, c: number) => { const cell = sh?.cells.get(K(r, c)); return !!cell && wb?.xfs[cell.s]?.fmt === '@' }
  const write = (r: number, c: number, text: string, cells: Act['cells'], opt: { asText?: boolean; style?: number } = {}): boolean => {
    if (!eng) return false
    const before = eng.snapshot(si, r, c)
    const res = eng.setInput(si, r, c, text, { asText: opt.asText || isTextFmt(r, c) })
    if (!res.ok) { flash(res.err, true); return false }
    if (opt.style != null) { const cell = sh!.cells.get(K(r, c)); if (cell) cell.s = opt.style; else if (opt.style) sh!.cells.set(K(r, c), { v: null, s: opt.style }) }
    cells.push({ r, c, before, after: eng.snapshot(si, r, c) })
    return true
  }
  const rawText = (r: number, c: number): string => {
    const cell = sh?.cells.get(K(r, c)); if (!cell) return ''
    if (cell.f != null) return '=' + cell.f
    const v = cell.v
    if (v == null) return ''
    if (typeof v === 'number') { const f = wb!.xfs[cell.s]?.fmt ?? ''; if (/%/.test(f)) return String(+(v * 100).toPrecision(15)) + '%'; return String(+v.toPrecision(15)) }
    if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE'
    if (isErr(v)) return v.e
    return v
  }
  const startEdit = (mode: Ed['mode'], text?: string, from: Ed['from'] = 'cell') => {
    const cell = sh?.cells.get(K(sel.r, sel.c))
    if (cell?.part || cell?.ft === 'array') { flash('الخلية دي جزء من معادلة مصفوفة — مينفعش تتعدل لوحدها', true); return }
    setEd({ text: text ?? rawText(sel.r, sel.c), mode, from })
  }
  useEffect(() => { if (ed?.from === 'cell') { const i = cellIn.current; if (i) { i.focus(); const n = i.value.length; i.setSelectionRange(n, n) } } }, [ed?.from, ed != null]) // eslint-disable-line react-hooks/exhaustive-deps
  const commit = (move: [number, number] | null): boolean => {
    if (!ed) return true
    const cells: Act['cells'] = []
    let text = ed.text
    if (text.startsWith('=')) { const opens = (text.match(/\(/g) || []).length - (text.match(/\)/g) || []).length; if (opens > 0) text += ')'.repeat(opens) }
    if (text !== rawText(sel.r, sel.c)) { if (!write(sel.r, sel.c, text, cells)) return false }
    record(cells); setEd(null)
    root.current?.focus()
    if (move) { const p = step(sel.r, sel.c, move[0], move[1]); go(p.r, p.c) }
    return true
  }
  const cancel = () => { setEd(null); root.current?.focus() }
  const clearSel = () => {
    if (!sh) return
    const b = norm(sel), cells: Act['cells'] = []
    for (const [k, cell] of [...sh.cells]) { const r = KR(k), c = KC(k); if (!inBox(b, r, c) || (cell.v == null && cell.f == null) || cell.part || cell.ft === 'array') continue; write(r, c, '', cells) }
    record(cells)
  }
  const applyAct = (a: Act, back: boolean) => {
    if (!eng) return
    const list = back ? [...a.cells].reverse() : a.cells
    for (const x of list) eng.restore(a.si, x.r, x.c, back ? x.before : x.after)
    if (a.si !== si) setSi(a.si)
    setSel(a.sel); setDirty(true); bump()
  }
  const undo = () => { const a = undoS.current.pop(); if (!a) return; applyAct(a, true); redoS.current.push(a) }
  const redo = () => { const a = redoS.current.pop(); if (!a) return; applyAct(a, false); undoS.current.push(a) }

  const copy = (cut: boolean): string => {
    if (!sh || !wb) return ''
    const b = norm(sel), cells: Clip['cells'] = [], lines: string[] = []
    for (let r = b.r1; r <= b.r2; r++) {
      if (geo && !geo.rIdx.has(r)) continue
      const row: Clip['cells'][number] = [], txt: string[] = []
      for (let c = b.c1; c <= b.c2; c++) {
        if (geo && !geo.cIdx.has(c)) continue
        const cell = sh.cells.get(K(r, c))
        row.push({ f: cell?.f, v: cell?.v ?? null, s: cell?.s ?? 0 })
        txt.push(shown(wb, cell).t)
      }
      cells.push(row); lines.push(txt.join('\t'))
    }
    const tsv = lines.join('\n')
    clip.current = { si, box: b, tsv, cells, cut }
    return tsv
  }
  const paste = (text: string) => {
    if (!sh || !geo) return
    const cells: Act['cells'] = []
    const c0 = clip.current
    const visR = (start: number, n: number) => { const out: number[] = []; let i = geo.rIdx.get(start) ?? 0; while (out.length < n && i < geo.rows.length) out.push(geo.rows[i++]); return out }
    const visC = (start: number, n: number) => { const out: number[] = []; let i = geo.cIdx.get(start) ?? 0; while (out.length < n && i < geo.cols.length) out.push(geo.cols[i++]); return out }
    if (c0 && text.replace(/\r/g, '').replace(/\n$/, '') === c0.tsv) {
      const R = visR(sel.r, c0.cells.length), C = visC(sel.c, c0.cells[0]?.length ?? 0)
      const dr = sel.r - c0.box.r1, dc = sel.c - c0.box.c1
      c0.cells.forEach((row, i) => row.forEach((x, j) => {
        const r = R[i], c = C[j]; if (r == null || c == null) return
        const t = x.f != null ? '=' + (c0.cut ? x.f : shiftFormula(x.f, dr, dc)) : x.v == null ? '' : typeof x.v === 'number' ? String(x.v) : typeof x.v === 'boolean' ? (x.v ? 'TRUE' : 'FALSE') : isErr(x.v) ? x.v.e : x.v
        write(r, c, t, cells, { asText: typeof x.v === 'string' && x.f == null, style: x.s })
      }))
      if (c0.cut && c0.si === si) {
        for (let r = c0.box.r1; r <= c0.box.r2; r++) for (let c = c0.box.c1; c <= c0.box.c2; c++) if (!(r >= sel.r && r < sel.r + R.length && c >= sel.c && c < sel.c + C.length)) write(r, c, '', cells)
        clip.current = null
      }
      setSel({ r: sel.r, c: sel.c, r2: R[R.length - 1] ?? sel.r, c2: C[C.length - 1] ?? sel.c })
    } else {
      const rows = text.replace(/\r/g, '').replace(/\n$/, '').split('\n').map((l) => l.split('\t'))
      const R = visR(sel.r, rows.length), C = visC(sel.c, Math.max(...rows.map((x) => x.length)))
      rows.forEach((row, i) => row.forEach((t, j) => { const r = R[i], c = C[j]; if (r != null && c != null) write(r, c, t, cells) }))
      setSel({ r: sel.r, c: sel.c, r2: R[R.length - 1] ?? sel.r, c2: C[C.length - 1] ?? sel.c })
    }
    record(cells)
  }
  const fill = (down: boolean) => {
    if (!sh) return
    const b = norm(sel), cells: Act['cells'] = []
    if (down ? b.r1 === b.r2 : b.c1 === b.c2) return
    for (let i = down ? b.c1 : b.r1; i <= (down ? b.c2 : b.r2); i++) {
      const sr = down ? b.r1 : i, sc = down ? i : b.c1, src = sh.cells.get(K(sr, sc))
      for (let j = (down ? b.r1 : b.c1) + 1; j <= (down ? b.r2 : b.c2); j++) {
        const r = down ? j : i, c = down ? i : j
        if (geo && (!geo.rIdx.has(r) || !geo.cIdx.has(c))) continue
        const t = src?.f != null ? '=' + shiftFormula(src.f, r - sr, c - sc) : src?.v == null ? '' : typeof src.v === 'number' ? String(src.v) : isErr(src.v) ? src.v.e : String(src.v)
        write(r, c, t, cells, { asText: typeof src?.v === 'string' && src?.f == null, style: src?.s })
      }
    }
    record(cells)
  }

  const save = async () => {
    if (!eng || saving) return
    if (ed && !commit(null)) return
    setSaving(true); setMsg({ t: '⏳ بيحفظ…' })
    try { const data = await buildXlsx(eng); await io.save(data); setDirty(false); flash('✓ اتحفظ في نفس الشيت') }
    catch (x) { flash('⚠️ ماتحفظش: ' + (x as Error).message, true) }
    setSaving(false)
  }
  const close = () => { if (dirty && !confirm('فيه تعديلات ماتحفظتش. تقفل من غير حفظ؟')) return; onClose() }

  // ---------- الكيبورد ----------
  const onKey = (e: RKey) => {
    if (!sh || !geo) return
    const ctrl = e.ctrlKey || e.metaKey, k = e.key
    const rtl = sh.rtl
    const H = (dc: number) => (rtl ? -dc : dc)
    if (ed) {
      if (k === 'Enter') { e.preventDefault(); commit(e.shiftKey ? [-1, 0] : [1, 0]) }
      else if (k === 'Tab') { e.preventDefault(); commit([0, e.shiftKey ? -1 : 1]) }
      else if (k === 'Escape') { e.preventDefault(); cancel() }
      else if (ed.mode === 'enter' && ed.from === 'cell' && /^Arrow/.test(k) && !ed.text.startsWith('=')) {
        e.preventDefault(); commit(k === 'ArrowUp' ? [-1, 0] : k === 'ArrowDown' ? [1, 0] : k === 'ArrowLeft' ? [0, H(-1)] : [0, H(1)])
      }
      return
    }
    if (ctrl && (k === 's' || k === 'S' || k === 'س')) { e.preventDefault(); void save(); return }
    if (ctrl && (k === 'p' || k === 'P' || k === 'ح')) { e.preventDefault(); startPrint(); return }
    if (ctrl && (k === 'z' || k === 'Z' || k === 'ئ')) { e.preventDefault(); undo(); return }
    if (ctrl && (k === 'y' || k === 'Y' || k === 'غ')) { e.preventDefault(); redo(); return }
    if (ctrl && (k === 'd' || k === 'D' || k === 'ي')) { e.preventDefault(); fill(true); return }
    if (ctrl && (k === 'r' || k === 'R' || k === 'ق')) { e.preventDefault(); fill(false); return }
    if (ctrl && (k === 'a' || k === 'A' || k === 'ش')) { e.preventDefault(); setSel({ r: 1, c: 1, r2: sh.maxR || 1, c2: sh.maxC || 1 }); return }
    const cur = { r: sel.r2, c: sel.c2 }
    const mv = (dr: number, dc: number) => {
      e.preventDefault()
      if (e.shiftKey) { const p = step(cur.r, cur.c, dr, dc); go(p.r, p.c, true) }
      else { const p = step(sel.r, sel.c, dr, dc); go(p.r, p.c) }
    }
    switch (k) {
      case 'ArrowUp': return mv(ctrl ? -100000 : -1, 0)
      case 'ArrowDown': return mv(ctrl ? Math.max(1, (geo.rIdx.get(sh.maxR) ?? 0) - (geo.rIdx.get(sel.r) ?? 0)) : 1, 0)
      case 'ArrowLeft': return mv(0, H(-1) * (ctrl ? 100000 : 1))
      case 'ArrowRight': return mv(0, H(1) * (ctrl ? 100000 : 1))
      case 'Enter': return mv(e.shiftKey ? -1 : 1, 0)
      case 'Tab': e.preventDefault(); { const p = step(sel.r, sel.c, 0, e.shiftKey ? -1 : 1); go(p.r, p.c) } return
      case 'PageDown': return mv(25, 0)
      case 'PageUp': return mv(-25, 0)
      case 'Home': e.preventDefault(); go(ctrl ? geo.rows[0] : sel.r, geo.cols[0]); return
      case 'F2': e.preventDefault(); startEdit('edit'); return
      case 'Delete': e.preventDefault(); clearSel(); return
      case 'Backspace': e.preventDefault(); startEdit('enter', ''); return
    }
    if (!ctrl && !e.altKey && k.length === 1) { e.preventDefault(); startEdit('enter', k) }
  }
  useEffect(() => {
    const onCopy = (e: ClipboardEvent) => { if (ed || !root.current?.contains(document.activeElement)) return; e.preventDefault(); e.clipboardData?.setData('text/plain', copy(false)) }
    const onCut = (e: ClipboardEvent) => { if (ed || !root.current?.contains(document.activeElement)) return; e.preventDefault(); e.clipboardData?.setData('text/plain', copy(true)) }
    const onPaste = (e: ClipboardEvent) => { if (ed || !root.current?.contains(document.activeElement)) return; e.preventDefault(); paste(e.clipboardData?.getData('text/plain') ?? '') }
    document.addEventListener('copy', onCopy); document.addEventListener('cut', onCut); document.addEventListener('paste', onPaste)
    const up = () => { drag.current = false }
    document.addEventListener('mouseup', up)
    const bu = (e: BeforeUnloadEvent) => { if (dirty) { e.preventDefault(); e.returnValue = '' } }
    window.addEventListener('beforeunload', bu)
    return () => { document.removeEventListener('copy', onCopy); document.removeEventListener('cut', onCut); document.removeEventListener('paste', onPaste); document.removeEventListener('mouseup', up); window.removeEventListener('beforeunload', bu) }
  })

  // ---------- الماوس ----------
  const pointable = () => { if (!ed || !ed.text.startsWith('=')) return false; const t = ed.text.trimEnd(); return /[=+\-*/^&(,;<>:]$/.test(t) }
  const onCellDown = (e: RMouse, r: number, c: number) => {
    if (e.button !== 0) return
    if (pointable()) {
      e.preventDefault()
      setEd((x) => (x ? { ...x, text: x.text + addr(r, c) } : x))
      window.setTimeout(() => (ed?.from === 'bar' ? barIn.current : cellIn.current)?.focus(), 0)
      return
    }
    if (ed && !commit(null)) return
    const a = anchorOf(r, c)
    // الموبايل: دوسة تانية على نفس الخانة = تعديل (الكيبورد بيفتح على شريط المعادلة فوق)
    if (MOB && !ed && !e.shiftKey && sel.r === a.r && sel.c === a.c && sel.r2 === (a.m ? a.m.r2 : a.r) && sel.c2 === (a.m ? a.m.c2 : a.c)) { barIn.current?.focus(); return }
    e.preventDefault(); root.current?.focus()
    if (e.shiftKey) { setSel((s) => ({ ...s, r2: r, c2: c })); return }
    setSel({ r: a.r, c: a.c, r2: a.m ? a.m.r2 : a.r, c2: a.m ? a.m.c2 : a.c }); drag.current = true
  }
  const onCellEnter = (r: number, c: number) => { if (drag.current && !ed) setSel((s) => ({ ...s, r2: r, c2: c })) }
  const onHdrDown = (e: RMouse, kind: 'r' | 'c', n: number) => {
    if (ed && !commit(null)) return
    e.preventDefault(); root.current?.focus()
    if (kind === 'c') setSel((s) => (e.shiftKey ? { ...s, r: 1, r2: Math.max(sh!.maxR, 1), c2: n } : { r: 1, c: n, r2: Math.max(sh!.maxR, 1), c2: n }))
    else setSel((s) => (e.shiftKey ? { ...s, c: 1, c2: Math.max(sh!.maxC, 1), r2: n } : { r: n, c: 1, r2: n, c2: Math.max(sh!.maxC, 1) }))
  }

  // ---------- العرض ----------
  const box = norm(sel)
  const active = sh?.cells.get(K(sel.r, sel.c))
  const stats = useMemo(() => {
    if (!sh || (box.r1 === box.r2 && box.c1 === box.c2)) return null
    let s = 0, n = 0, cnt = 0
    for (const [k, cell] of sh.cells) { const r = KR(k), c = KC(k); if (!inBox(box, r, c)) continue; if (cell.v != null && cell.v !== '') cnt++; if (typeof cell.v === 'number') { s += cell.v; n++ } }
    return { s, n, cnt }
  }, [sh, box.r1, box.r2, box.c1, box.c2, ver]) // eslint-disable-line react-hooks/exhaustive-deps

  let grid: ReactNode = null
  if (wb && sh && geo && cf) {
    const HDR_H = geo.hdrH, RH_W = geo.rhW, CL = geo.clean
    const frH = geo.frR ? geo.rowTop[geo.frR - 1] + geo.rowH[geo.frR - 1] : 0
    const viewTop = Math.max(0, win.top - HDR_H - frH + (geo.frR ? geo.rowTop[geo.frR] ?? 0 : 0))
    let i0 = geo.frR, i1 = geo.rows.length - 1
    if (pr == null) { let lo = geo.frR, hi = geo.rows.length - 1; while (lo < hi) { const mid = (lo + hi) >> 1; if (geo.rowTop[mid] + geo.rowH[mid] <= viewTop) lo = mid + 1; else hi = mid } i0 = Math.max(geo.frR, lo - 12) }
    if (pr == null) { const end = viewTop + win.h + 300; let j = i0; while (j < geo.rows.length - 1 && geo.rowTop[j] < end) j++; i1 = Math.min(geo.rows.length - 1, j + 12) }
    // نوسّع لفوق عشان الخلايا المدموجة اللي بتبدأ قبل الشباك
    for (const m of sh.merges) { const a = geo.rIdx.get(m.r1), b2 = geo.rIdx.get(m.r2) ?? a; if (a != null && b2 != null && a < i0 && b2 >= i0 && a >= geo.frR) i0 = a }
    // الأعمدة اللي باينة بس (+ احتياطي)
    const frW = geo.frC ? geo.colLeft[geo.frC - 1] + geo.colW[geo.frC - 1] : 0
    const vl = Math.max(0, win.left - RH_W - frW + (geo.frC ? geo.colLeft[geo.frC] ?? 0 : 0))
    let j0 = geo.frC, j1 = geo.cols.length - 1
    if (pr == null) { let lo = geo.frC, hi = geo.cols.length - 1; while (lo < hi) { const mid = (lo + hi) >> 1; if (geo.colLeft[mid] + geo.colW[mid] <= vl) lo = mid + 1; else hi = mid } j0 = Math.max(geo.frC, lo - 4) }
    if (pr == null) { const end = vl + win.w + 400; let j = j0; while (j < geo.cols.length - 1 && geo.colLeft[j] < end) j++; j1 = Math.min(geo.cols.length - 1, j + 4) }
    for (const m of sh.merges) {
      const ra = geo.rIdx.get(m.r1) ?? -1, rb = geo.rIdx.get(m.r2) ?? ra
      if (rb < i0 && ra >= geo.frR) continue
      if (ra > i1) continue
      const a = geo.cIdx.get(m.c1), b2 = geo.cIdx.get(m.c2) ?? a
      if (a != null && b2 != null && a < j0 && b2 >= j0 && a >= geo.frC) j0 = a
    }
    const showGrid = sh.grid
    const colsTotal = geo.colLeft.length ? geo.colLeft[geo.colLeft.length - 1] + geo.colW[geo.colW.length - 1] : 0
    const renderRow = (i: number, frozen: boolean, last: number) => {
      const r = geo.rows[i]
      const tds: ReactNode[] = []
      if (CL && geo.kind[i] === 'title') {
        const parts: { c: number; t: string }[] = []
        for (const c of geo.cols) { const cell = sh.cells.get(K(r, c)); if (cell && typeof cell.v === 'string' && cell.v.trim()) parts.push({ c, t: cell.v.replace(/ـ{2,}/g, '').trim() }) }
        const c0 = parts[0]?.c ?? geo.cols[0]
        const isAct = r === sel.r && parts.some((p) => p.c === sel.c)
        return (
          <tr key={r} className="k-title" style={{ height: geo.rowH[i] }}>
            <td colSpan={geo.cols.length} data-r={r} data-c={c0} className={'k' + (isAct ? ' a' : '')} style={{ fontSize: (i === 0 ? 22 : 15.5) * z + 'px' }}
              onMouseDown={(e) => onCellDown(e, r, isAct ? sel.c : c0)} onDoubleClick={() => startEdit('edit')}>
              {isAct && ed && ed.from === 'cell'
                ? <input ref={cellIn} className="xe-in" dir="auto" value={ed.text} onChange={(e) => setEd({ ...ed, text: e.target.value })} />
                : <span className="ttl">{parts.map((p) => p.t).join('  ·  ')}</span>}
            </td>
          </tr>
        )
      }
      for (let j = 0; j < geo.cols.length; j++) {
        if (j >= geo.frC && j < j0) { if (j === geo.frC && j0 > geo.frC) tds.push(<td key="gl" className="gap" colSpan={j0 - geo.frC} />); continue }
        if (j > j1) { tds.push(<td key="gr" className="gap" colSpan={geo.cols.length - j1 - 1} />); break }
        const c = geo.cols[j], k = K(r, c)
        if (geo.covered.has(k)) continue
        const sp = geo.span.get(k)
        const cell = sh.cells.get(k)
        const v = cell?.v ?? null
        if (CL) {
          const kd = geo.kind[i]
          const st: CSSProperties = { fontSize: 15 * z + 'px' }
          let txt = cell && v != null ? shown(wb, cell).t : ''
          // الأرقام اللي من غير تنسيق في الإكسيل: نحط فاصلة الآلاف ورقمين عشرية بالكتير عشان تتقري
          if (typeof v === 'number' && /^general$/i.test(wb.xfs[cell!.s]?.fmt ?? 'General')) txt = v.toLocaleString('en-US', { maximumFractionDigits: 2 })
          // فاصلة الآلاف للأرقام الكبيرة (ماعدا السنين)
          else if (typeof v === 'number' && /^-?\d{4,}(\.\d+)?$/.test(txt) && !(Number.isInteger(v) && v >= 1900 && v <= 2100)) txt = txt.replace(/^(-?)(\d+)/, (_m, sg: string, d: string) => sg + d.replace(/\B(?=(\d{3})+(?!\d))/g, ','))
          const cls: string[] = ['k']
          if (typeof v === 'number') {
            cls.push('n') // الاتجاه ltr على الرقم نفسه جوه (مش على الخلية) عشان الحدود تفضل زي بعض
            if (txt.startsWith('(') && v < 0) txt = '-' + txt.replace(/[()]/g, '')
            if (v < 0 && !/[1-9١-٩]/.test(txt)) txt = txt.replace('-', '') // -0 = صفر
            else if (v < 0) cls.push('neg')
          } else if (isErr(v)) cls.push('err')
          if (cell?.f != null && kd !== 'head') cls.push('fx')
          if (geo.serial?.has(c) && kd !== 'head') cls.push('sr')
          if (geo.desc?.has(c) && kd !== 'head' && kd !== 'title') cls.push('desc')
          if (geo.totc?.has(c) && kd === 'data') cls.push('totc')
          // التنسيق الشرطي اللي في الإكسيل → ألوان المنظومة
          const cfs = cf.style(r, c, v)
          const hue = cfs && kd !== 'head' && kd !== 'title' ? toneOf(cfs.bg ?? cfs.color) : ''
          if (hue && !cls.includes('neg')) cls.push(hue)
          if (sp && sp.cs > 1 && typeof v !== 'number') st.textAlign = 'center'
          if (frozen && kd === 'head') { st.position = 'sticky'; st.top = geo.rowTop[i] - geo.headTop; st.zIndex = 3 }
          const rs = sp ? Math.min(sp.rs, last - i + 1) : 1
          const inSel = inBox(box, r, c) || (sp && box.r1 <= r + sp.rs - 1 && box.r2 >= r && box.c1 <= c + sp.cs - 1 && box.c2 >= c)
          const isAct = r === sel.r && c === sel.c
          const cs = sp ? Math.min(sp.cs, j1 + 1 - j) : 1
          if (inSel) cls.push('s'); if (isAct) cls.push('a')
          tds.push(
            <td key={c} data-r={r} data-c={c} rowSpan={rs > 1 ? rs : undefined} colSpan={cs > 1 ? cs : undefined} className={cls.join(' ')} style={st}
              title={typeof v === 'string' && v.length > 40 ? v : cell?.f != null ? '= ' + cell.f : undefined}
              onMouseDown={(e) => onCellDown(e, r, c)} onMouseEnter={() => onCellEnter(r, c)} onDoubleClick={() => startEdit('edit')}>
              {isAct && ed && ed.from === 'cell'
                ? <input ref={cellIn} className="xe-in" dir="auto" value={ed.text} onChange={(e) => setEd({ ...ed, text: e.target.value })} />
                : typeof v === 'number' || isErr(v) ? <span className="v">{txt}</span> : <span className="t">{txt}</span>}
            </td>,
          )
          continue
        }
        const base: CS = cell ? xfCss(wb, cell.s) : (() => { const ci = sh.cols.find((x) => c >= x.min && c <= x.max), ri = sh.rows.get(r); const s = ri?.s ?? ci?.s; return s ? xfCss(wb, s) : {} })()
        const st: CSSProperties = { ...(base as CSSProperties) }
        // الزووم: بنكبّر الخط نفسه (مش CSS zoom) عشان التجميد يفضل مظبوط
        st.fontSize = Math.max(6, (parseFloat(String(base.fontSize ?? '')) || 14.67) * z) + 'px'
        if (base.paddingInline) st.paddingInline = parseFloat(String(base.paddingInline)) * z + 'px'
        let txt = ''
        let fcol: string | undefined
        if (cell && v != null) { const d = shown(wb, cell); txt = d.t; fcol = d.color }
        const cfs = cf.style(r, c, v)
        if (cfs) {
          if (cfs.fmt && typeof v === 'number') { const d = fmtValue(v, cfs.fmt); txt = d.t; if (d.color) fcol = d.color }
          if (cfs.bg) st.background = cfs.bg
          if (cfs.color) st.color = cfs.color
          if (cfs.b != null) st.fontWeight = cfs.b ? 700 : 400
          if (cfs.i != null) st.fontStyle = cfs.i ? 'italic' : 'normal'
          if (cfs.u || cfs.strike) st.textDecoration = [cfs.u && 'underline', cfs.strike && 'line-through'].filter(Boolean).join(' ')
          if (cfs.bt) st.borderTop = cfs.bt; if (cfs.bb) st.borderBottom = cfs.bb; if (cfs.bl) st.borderLeft = cfs.bl; if (cfs.br) st.borderRight = cfs.br
        }
        if (fcol) st.color = fcol
        const al = hAlign(wb, cell, v)
        st.textAlign = al as CSSProperties['textAlign']
        if (typeof v === 'number') {
          // الأرقام بتتكتب من الشمال لليمين (-1,234 مش 1,234-) زي Excel
          st.direction = 'ltr'
          st.textAlign = al === 'end' ? (sh.rtl ? 'left' : 'right') : al === 'start' ? (sh.rtl ? 'right' : 'left') : (al as CSSProperties['textAlign'])
        }
        // النص الطويل يعدّي على الخلايا الفاضية جنبه (زي Excel)
        if (txt && typeof v === 'string' && !st.whiteSpace && !sp) {
          const nxt = sh.cells.get(K(r, geo.cols[j + 1] ?? c + 1))
          if (!nxt || nxt.v == null || nxt.v === '') { st.overflow = 'visible'; st.position = 'relative'; st.zIndex = 1 }
        }
        if (!showGrid) { st.borderTopColor = st.borderTop ? undefined : 'transparent' }
        const fc = j < geo.frC
        if (frozen || fc) {
          st.position = 'sticky'
          if (frozen) st.top = HDR_H + geo.rowTop[i]
          if (fc) { if (sh.rtl) st.right = RH_W + geo.colLeft[j]; else st.left = RH_W + geo.colLeft[j] } // فعلي مش منطقي: الأرقام اتجاهها ltr
          st.zIndex = frozen && fc ? 4 : 3
          if (!st.background) st.background = '#fff'
        }
        const rs = sp ? Math.min(sp.rs, last - i + 1) : 1
        const inSel = inBox(box, r, c) || (sp && box.r1 <= r + sp.rs - 1 && box.r2 >= r && box.c1 <= c + sp.cs - 1 && box.c2 >= c)
        const isAct = r === sel.r && c === sel.c
        const cs = sp ? Math.min(sp.cs, (j < geo.frC ? geo.frC : j1 + 1) - j) : 1
        tds.push(
          <td key={c} data-r={r} data-c={c} rowSpan={rs > 1 ? rs : undefined} colSpan={cs > 1 ? cs : undefined}
            className={(inSel ? 's' : '') + (isAct ? ' a' : '') + (showGrid ? '' : ' ng')} style={st}
            onMouseDown={(e) => onCellDown(e, r, c)} onMouseEnter={() => onCellEnter(r, c)} onDoubleClick={() => startEdit('edit')}>
            {isAct && ed && ed.from === 'cell'
              ? <input ref={cellIn} className="xe-in" dir="auto" value={ed.text} onChange={(e) => setEd({ ...ed, text: e.target.value })} style={{ minWidth: '100%', fontSize: st.fontSize, fontFamily: st.fontFamily as string }} />
              : txt}
          </td>,
        )
      }
      const rowSel = r >= box.r1 && r <= box.r2
      if (CL) return <tr key={r} className={'k-' + geo.kind[i] + (geo.kind[i] === 'data' && (i - geo.frR) % 2 ? ' odd' : '')} style={{ height: geo.rowH[i] }}>{tds}</tr>
      return (
        <tr key={r} style={{ height: geo.rowH[i] }}>
          <th className={'rh' + (rowSel ? ' on' : '')} style={frozen ? { top: HDR_H + geo.rowTop[i], zIndex: 6 } : undefined} onMouseDown={(e) => onHdrDown(e, 'r', r)}>{r}</th>
          {tds}
        </tr>
      )
    }
    const bodyRows: ReactNode[] = []
    for (let i = 0; i < geo.frR; i++) bodyRows.push(renderRow(i, true, geo.frR - 1))
    const topGap = geo.rowTop[i0] - (geo.frR ? geo.rowTop[geo.frR] ?? 0 : 0)
    if (topGap > 0) bodyRows.push(<tr key="gt" style={{ height: topGap }}><td colSpan={geo.cols.length + (CL ? 0 : 1)} className="gap" /></tr>)
    for (let i = i0; i <= i1; i++) bodyRows.push(renderRow(i, false, i1))
    const botGap = geo.total - (geo.rowTop[i1] + geo.rowH[i1])
    if (botGap > 0) bodyRows.push(<tr key="gb" style={{ height: botGap }}><td colSpan={geo.cols.length + (CL ? 0 : 1)} className="gap" /></tr>)
    const ax = (a: Anchor) => { let j = geo.cIdx.get(a.c + 1); let off = a.co / 9525 * z; if (j == null) { j = geo.cols.findIndex((c) => c > a.c + 1); off = 0 } return j < 0 ? colsTotal : geo.colLeft[j] + off }
    const ay = (a: Anchor) => { let i = geo.rIdx.get(a.r + 1); let off = a.ro / 9525 * z; if (i == null) { i = geo.rows.findIndex((r) => r > a.r + 1); off = 0 } return i < 0 ? geo.total : geo.rowTop[i] + off }
    const pics = CL ? [] : sh.pics.map((p, n) => {
      const u = imgs.get(p.path); if (!u) return null
      const x1 = ax(p.from), y1 = ay(p.from)
      const w = p.to ? ax(p.to) - x1 : (p.cx ?? 0) / 9525 * z, h = p.to ? ay(p.to) - y1 : (p.cy ?? 0) / 9525 * z
      if (w <= 1 || h <= 1) return null
      return <img key={n} src={u} alt="" className="xe-pic" style={{ top: HDR_H + y1, [sh.rtl ? 'right' : 'left']: RH_W + x1, width: w, height: h }} />
    })
    grid = (
      <>
      {pics}
      <table className={CL ? 'xe-t xe-clean' : 'xe-t'} dir={sh.rtl ? 'rtl' : 'ltr'} style={{ width: RH_W + colsTotal, fontSize: 14.67 * z }}>
        <colgroup>{!CL && <col style={{ width: RH_W }} />}{geo.colW.map((w, j) => <col key={j} style={{ width: w }} />)}</colgroup>
        {!CL && <thead>
          <tr style={{ height: HDR_H }}>
            <th className="corner" onMouseDown={(e) => { e.preventDefault(); setSel({ r: 1, c: 1, r2: Math.max(sh.maxR, 1), c2: Math.max(sh.maxC, 1) }) }} />
            {geo.cols.map((c, j) => <th key={c} className={'ch' + (c >= box.c1 && c <= box.c2 ? ' on' : '')} style={j < geo.frC ? { [sh.rtl ? 'right' : 'left']: RH_W + geo.colLeft[j], zIndex: 8 } : undefined} onMouseDown={(e) => onHdrDown(e, 'c', c)}>{colName(c)}</th>)}
          </tr>
        </thead>}
        <tbody>{bodyRows}</tbody>
      </table>
      </>
    )
  }

  const visible = wb ? wb.sheets.map((s, i) => ({ s, i })).filter((x) => x.s.state === 'visible') : []
  const barText = ed ? ed.text : rawText(sel.r, sel.c)
  const ref = box.r1 === box.r2 && box.c1 === box.c2 ? addr(sel.r, sel.c) : addr(box.r1, box.c1) + ':' + addr(box.r2, box.c2)
  const fmtN = (x: number) => x.toLocaleString('en-US', { maximumFractionDigits: 2 })
  const sel1 = active?.ext ? '🔗 المعادلة دي بتاخد من ملف تاني — قيمتها مش هتتغير هنا' : active?.part || active?.ft === 'array' ? '{ } معادلة مصفوفة' : ''

  function startPrint() {
    if (!eng || pr != null) return
    if (ed && !commit(null)) return
    setPr(z); setZ(1)
  }
  useEffect(() => {
    if (pr == null || z !== 1) return
    let off = false
    const t = setTimeout(async () => {
      const el = body.current?.querySelector('.xe-zoom') as HTMLElement | null
      try { if (el && geo) await printSheet(el, (name || 'الموازنة').replace(/\.[^.]+$/, '') + (visible.length > 1 && sh ? ' - ' + sh.name : ''), { hdrH: geo.hdrH, rhW: geo.rhW }) }
      catch (e) { setMsg({ t: 'مقدرتش أطبع: ' + (e as Error).message, bad: true }) }
      if (!off) { setZ(pr); setPr(null) }
    }, 120)
    return () => { off = true; clearTimeout(t) }
  }, [pr, z]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="sv-back xe-back">
      <div className="sv xe" ref={root} tabIndex={0} onKeyDown={onKey}>
        <div className="sv-hd xe-hd" style={{ flexWrap: 'wrap', gap: 8 }}>
          <span className="file-link xls" style={{ pointerEvents: 'none' }}><span className="fi">XLS</span>{name || 'شيت الموازنة'}</span>
          <span className="sv-ro" style={{ background: dirty ? '#fff4e0' : '#e8f4ec', color: dirty ? '#9a5b00' : '#1d7a45' }}>{dirty ? '✏️ فيه تعديلات ماتحفظتش' : '✏️ تعديل'}</span>
          <div className="xe-tools" style={{ display: 'flex', gap: 6, marginInlineStart: 'auto', flexWrap: 'wrap', alignItems: 'center' }}>
            <div className="xe-seg" role="group">
              <button type="button" className={clean ? 'on' : ''} onClick={() => setMode('clean')}>✨ شكل المنظومة</button>
              <button type="button" className={!clean ? 'on' : ''} onClick={() => setMode('excel')}>📗 شكل Excel</button>
            </div>
            <button type="button" className="btn small" onClick={undo} disabled={!undoS.current.length} title="تراجع (Ctrl+Z)">↶</button>
            <button type="button" className="btn small" onClick={redo} disabled={!redoS.current.length} title="إعادة (Ctrl+Y)">↷</button>
            <ZoomBar z={z} set={setZ} fit={fitW} />
            {io.download && <button type="button" className="btn small xe-dl" onClick={io.download} title="بينزل باسم المشروع ويفتح على Excel">⬇ تنزيل Excel</button>}
            <button type="button" className="btn small xe-pr" onClick={startPrint} disabled={!eng || pr != null} title="طباعة الشيت (Ctrl+P)">{pr != null ? '⏳ بيجهز…' : '🖨 طباعة'}</button>
            <button type="button" className="btn small primary xe-save" onClick={() => void save()} disabled={!eng || saving || !dirty} title="Ctrl+S">💾 حفظ</button>
            <button type="button" className="btn small" onClick={close}>✕ إغلاق</button>
          </div>
        </div>
        <div className="xe-bar">
          <span className="xe-ref">{ref}</span>
          <span className="xe-fx">fx</span>
          <input ref={barIn} className="xe-fin" dir="auto" value={barText} disabled={!eng}
            onFocus={() => { if (!ed) startEdit('edit', undefined, 'bar'); else if (ed.from !== 'bar') setEd({ ...ed, from: 'bar' }) }}
            onChange={(e) => setEd(ed ? { ...ed, text: e.target.value } : { text: e.target.value, mode: 'edit', from: 'bar' })}
            onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); commit([1, 0]) } else if (e.key === 'Escape') { e.preventDefault(); cancel() } else if (e.key === 'Tab') { e.preventDefault(); commit([0, 1]) } }} />
        </div>
        {sel1 && <div className="xe-note">{sel1}</div>}
        <div className="xe-body" ref={body} onScroll={onScroll}>
          {err ? <div className="sv-msg err">{err}</div> : !grid ? <div className="sv-msg">جاري فتح الشيت…</div> : <div className="xe-zoom">{grid}</div>}
        </div>
        <div className="xe-foot">
          {visible.length > 1 && <div className="xe-tabs">{visible.map(({ s, i }) => <button key={i} className={i === si ? 'on' : ''} onClick={() => { if (ed && !commit(null)) return; setSi(i) }}>{s.name}</button>)}</div>}
          <div className="xe-stat">
            {msg ? <b style={{ color: msg.bad ? '#c0392b' : '#1d7a45' }}>{msg.t}</b>
              : stats ? <>المجموع: <b>{fmtN(stats.s)}</b> · المتوسط: <b>{stats.n ? fmtN(stats.s / stats.n) : '—'}</b> · العدد: <b>{stats.cnt}</b></>
                : MOB ? <span style={{ opacity: 0.75 }}>✏️ للتعديل: دوس على الخانة مرتين (أو اكتب في شريط fx فوق) وبعدين 💾 حفظ</span>
                : <span className="xe-keys" style={{ opacity: 0.7 }}>Enter تأكيد · F2 تعديل · Ctrl+Z تراجع · Ctrl+C / Ctrl+V نسخ ولصق · Ctrl+D تكملة لتحت · Ctrl+S حفظ</span>}
          </div>
        </div>
      </div>
    </div>
  )
}

/** يفتح محرر الشيت (Excel جوه الموقع) */
export function openXlEditor(name: string, io: XlIO) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const close = () => { root.unmount(); host.remove() }
  root.render(<Editor name={name} io={io} onClose={close} />)
}
export { parseAddr }
