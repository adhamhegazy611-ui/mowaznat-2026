// قراءة ملف xlsx كامل: القيم والمعادلات والتنسيقات والألوان والتنسيق الشرطي والدمج والتجميد
import JSZip from 'jszip'
import { parseXml, kid, kids, textOf, unesc, attrs, type XEl } from './xml'
import { BUILTIN } from './fmt'
import { type V, errOf, shiftFormula, colNum, parseAddr, toSerial } from './formula'

export type XColor = { rgb?: string; theme?: number; tint?: number; indexed?: number; auto?: boolean }
export type Font = { b?: boolean; i?: boolean; u?: boolean; strike?: boolean; sz?: number; color?: XColor; name?: string }
export type Fill = { pat?: string; fg?: XColor; bg?: XColor; grad?: XColor }
export type Side = { style?: string; color?: XColor }
export type Border = { l?: Side; r?: Side; t?: Side; b?: Side }
export type Align = { h?: string; v?: string; wrap?: boolean; indent?: number; rot?: number; shrink?: boolean }
export type XF = { fmt: string; fmtId: number; font: number; fill: number; border: number; al?: Align }
export type Dxf = { font?: Font; fill?: Fill; fmt?: string; border?: Border }
export type Box = { r1: number; c1: number; r2: number; c2: number }
export type CFRule = { type: string; op?: string; dxf?: number; pri: number; stop?: boolean; f: string[]; text?: string; ranges: Box[]; base: { r: number; c: number }; rank?: number; bottom?: boolean; percent?: boolean; above?: boolean; equal?: boolean }
export type Cell = { v: V; f?: string; ft?: 'shared' | 'array'; si?: number; aref?: string; s: number; ext?: boolean; part?: boolean }
export type RowInfo = { ht?: number; hidden?: boolean; s?: number }
export type ColInfo = { min: number; max: number; w?: number; hidden?: boolean; s?: number }
export type Anchor = { c: number; co: number; r: number; ro: number } // c/r من 0، والإزاحة بـ EMU
export type Pic = { from: Anchor; to?: Anchor; cx?: number; cy?: number; path: string }
export type Sheet = {
  name: string; path: string; state: string; rtl: boolean; pics: Pic[]; drawRid?: string
  cells: Map<number, Cell>; maxR: number; maxC: number
  cols: ColInfo[]; rows: Map<number, RowInfo>; merges: Box[]; cf: CFRule[]
  freeze: { r: number; c: number }; zoom: number; defColW: number; defRowH: number; grid: boolean; tab?: XColor
}
export type Workbook = {
  sheets: Sheet[]; xfs: XF[]; fonts: Font[]; fills: Fill[]; borders: Border[]; dxfs: Dxf[]
  theme: string[]; names: { name: string; ref: string; local?: number }[]; zip: JSZip; wbPath: string
}

export const K = (r: number, c: number) => r * 16385 + c
export const KR = (k: number) => Math.floor(k / 16385), KC = (k: number) => k % 16385

const IDX = ['000000','FFFFFF','FF0000','00FF00','0000FF','FFFF00','FF00FF','00FFFF','000000','FFFFFF','FF0000','00FF00','0000FF','FFFF00','FF00FF','00FFFF','800000','008000','000080','808000','800080','008080','C0C0C0','808080','9999FF','993366','FFFFCC','CCFFFF','660066','FF8080','0066CC','CCCCFF','000080','FF00FF','FFFF00','00FFFF','800080','800000','008080','0000FF','00CCFF','CCFFFF','CCFFCC','FFFF99','99CCFF','FF99CC','CC99FF','FFCC99','3366FF','33CCCC','99CC00','FFCC00','FF9900','FF6600','666699','969696','003366','339966','003300','333300','993300','993366','333399','333333']
const DEF_THEME = ['FFFFFF', '000000', 'E7E6E6', '44546A', '4472C4', 'ED7D31', 'A5A5A5', 'FFC000', '5B9BD5', '70AD47', '0563C1', '954F72']

function tint(hex: string, t?: number): string {
  if (!t) return '#' + hex
  let r = parseInt(hex.slice(0, 2), 16) / 255, g = parseInt(hex.slice(2, 4), 16) / 255, b = parseInt(hex.slice(4, 6), 16) / 255
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b); let h = 0, s = 0; let l = (mx + mn) / 2
  if (mx !== mn) { const d = mx - mn; s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn); h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h /= 6 }
  l = t < 0 ? l * (1 + t) : l * (1 - t) + t
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q
  const f = (x: number) => { if (x < 0) x += 1; if (x > 1) x -= 1; return x < 1 / 6 ? p + (q - p) * 6 * x : x < 1 / 2 ? q : x < 2 / 3 ? p + (q - p) * (2 / 3 - x) * 6 : p }
  if (s === 0) { r = g = b = l } else { r = f(h + 1 / 3); g = f(h); b = f(h - 1 / 3) }
  const x = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')
  return '#' + x(r) + x(g) + x(b)
}
/** لون Excel → لون CSS */
export function cssColor(c: XColor | undefined, theme: string[]): string | undefined {
  if (!c || c.auto) return undefined
  if (c.rgb && c.rgb.length >= 6) return tint((c.rgb.length === 8 ? c.rgb.slice(2) : c.rgb).toUpperCase(), c.tint)
  if (c.theme != null && theme[c.theme]) return tint(theme[c.theme], c.tint)
  if (c.indexed != null) { if (c.indexed === 64) return undefined; if (IDX[c.indexed]) return tint(IDX[c.indexed], c.tint) }
  return undefined
}

function col(e?: XEl): XColor | undefined {
  if (!e) return undefined
  const a = e.a, c: XColor = {}
  if (a.rgb) c.rgb = a.rgb
  if (a.theme != null) c.theme = +a.theme
  if (a.indexed != null) c.indexed = +a.indexed
  if (a.tint != null) c.tint = +a.tint
  if (a.auto === '1') c.auto = true
  return c
}
const on = (e?: XEl) => !!e && e.a.val !== '0' && e.a.val !== 'false'
function font(e: XEl): Font {
  const f: Font = {}
  if (on(kid(e, 'b'))) f.b = true
  if (on(kid(e, 'i'))) f.i = true
  const u = kid(e, 'u'); if (u && u.a.val !== 'none') f.u = true
  if (on(kid(e, 'strike'))) f.strike = true
  const sz = kid(e, 'sz'); if (sz) f.sz = +sz.a.val
  const c = col(kid(e, 'color')); if (c) f.color = c
  const n = kid(e, 'name') ?? kid(e, 'rFont'); if (n) f.name = n.a.val
  return f
}
function fill(e: XEl): Fill {
  const p = kid(e, 'patternFill'), g = kid(e, 'gradientFill'), f: Fill = {}
  if (p) { f.pat = p.a.patternType || (kid(p, 'bgColor') || kid(p, 'fgColor') ? 'solid' : undefined); f.fg = col(kid(p, 'fgColor')); f.bg = col(kid(p, 'bgColor')) }
  if (g) { const st = kids(g, 'stop'); f.grad = col(kid(st[0], 'color')) }
  return f
}
function border(e: XEl): Border {
  const side = (n: string): Side | undefined => { const s = kid(e, n); if (!s || !s.a.style) return undefined; return { style: s.a.style, color: col(kid(s, 'color')) } }
  return { l: side('left') ?? side('start'), r: side('right') ?? side('end'), t: side('top'), b: side('bottom') }
}
export function parseBox(s: string): Box | null {
  const [a, b] = s.split(':')
  const A = parseAddr(a) ?? (/^\$?[A-Z]+$/i.test(a) ? { r: 1, c: colNum(a.replace('$', '')) } : /^\$?\d+$/.test(a) ? { r: +a.replace('$', ''), c: 1 } : null)
  if (!A) return null
  if (!b) return { r1: A.r, c1: A.c, r2: A.r, c2: A.c }
  const B = parseAddr(b) ?? (/^\$?[A-Z]+$/i.test(b) ? { r: 1048576, c: colNum(b.replace('$', '')) } : /^\$?\d+$/.test(b) ? { r: +b.replace('$', ''), c: 16384 } : null)
  if (!B) return null
  return { r1: Math.min(A.r, B.r), c1: Math.min(A.c, B.c), r2: Math.max(A.r, B.r), c2: Math.max(A.c, B.c) }
}

const join = (base: string, t: string) => {
  if (t.startsWith('/')) return t.slice(1)
  const parts = base.split('/'); parts.pop()
  for (const p of t.split('/')) { if (p === '..') parts.pop(); else if (p !== '.') parts.push(p) }
  return parts.join('/')
}
async function rels(zip: JSZip, path: string): Promise<Record<string, { target: string; type: string }>> {
  const i = path.lastIndexOf('/'), rp = path.slice(0, i + 1) + '_rels/' + path.slice(i + 1) + '.rels'
  const x = await zip.file(rp)?.async('string'); const out: Record<string, { target: string; type: string }> = {}
  if (!x) return out
  for (const r of kids(parseXml(x).c[0], 'Relationship')) out[r.a.Id] = { target: r.a.TargetMode === 'External' ? r.a.Target : join(path, r.a.Target), type: r.a.Type }
  return out
}

export async function readBook(buf: ArrayBuffer | Uint8Array): Promise<Workbook> {
  let zip: JSZip
  try { zip = await JSZip.loadAsync(buf) } catch { throw new Error('الملف ده مش xlsx (ممكن يكون xls قديم) — احفظه من Excel بصيغة xlsx') }
  const ct = await zip.file('[Content_Types].xml')?.async('string') ?? ''
  const wbPath = (/PartName="\/([^"]+)"[^>]*ContentType="application\/vnd\.(?:openxmlformats-officedocument\.spreadsheetml\.sheet|ms-excel\.sheet\.macroEnabled)\.main\+xml"/.exec(ct)?.[1]) ?? 'xl/workbook.xml'
  const wbx = await zip.file(wbPath)?.async('string')
  if (!wbx) throw new Error('الملف ده مش xlsx')
  const wb = parseXml(wbx).c.find((e) => e.n === 'workbook')!
  const wr = await rels(zip, wbPath)
  const find = (type: string) => Object.values(wr).find((r) => r.type.endsWith('/' + type))?.target

  // الثيم
  const theme = [...DEF_THEME]
  const thx = find('theme') && (await zip.file(find('theme')!)?.async('string'))
  if (thx) {
    const sch = /<a:clrScheme[\s\S]*?<\/a:clrScheme>/.exec(thx)?.[0] ?? ''
    const pick = (t: string) => { const m = new RegExp('<a:' + t + '>[\\s\\S]*?(?:srgbClr val="([0-9A-Fa-f]{6})"|lastClr="([0-9A-Fa-f]{6})")').exec(sch); return m ? (m[1] || m[2]).toUpperCase() : null }
    ;['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'].forEach((t, i) => { theme[i] = pick(t) || theme[i] })
  }
  // التنسيقات
  const fonts: Font[] = [], fills: Fill[] = [], borders: Border[] = [], xfs: XF[] = [], dxfs: Dxf[] = []
  const fmts = new Map<number, string>(Object.entries(BUILTIN).map(([k, v]) => [+k, v]))
  const stx = find('styles') && (await zip.file(find('styles')!)?.async('string'))
  if (stx) {
    const ss = parseXml(stx).c.find((e) => e.n === 'styleSheet')!
    for (const f of kids(kid(ss, 'numFmts'), 'numFmt')) fmts.set(+f.a.numFmtId, f.a.formatCode)
    for (const f of kids(kid(ss, 'fonts'), 'font')) fonts.push(font(f))
    for (const f of kids(kid(ss, 'fills'), 'fill')) fills.push(fill(f))
    for (const f of kids(kid(ss, 'borders'), 'border')) borders.push(border(f))
    for (const x of kids(kid(ss, 'cellXfs'), 'xf')) {
      const al = kid(x, 'alignment'), id = +(x.a.numFmtId || 0)
      xfs.push({
        fmtId: id, fmt: fmts.get(id) ?? 'General', font: +(x.a.fontId || 0), fill: +(x.a.fillId || 0), border: +(x.a.borderId || 0),
        al: al ? { h: al.a.horizontal, v: al.a.vertical, wrap: al.a.wrapText === '1' || al.a.wrapText === 'true', indent: al.a.indent ? +al.a.indent : undefined, rot: al.a.textRotation ? +al.a.textRotation : undefined, shrink: al.a.shrinkToFit === '1' } : undefined,
      })
    }
    for (const d of kids(kid(ss, 'dxfs'), 'dxf')) {
      const f = kid(d, 'font'), fl = kid(d, 'fill'), nf = kid(d, 'numFmt'), b = kid(d, 'border')
      dxfs.push({ font: f ? font(f) : undefined, fill: fl ? fill(fl) : undefined, fmt: nf?.a.formatCode, border: b ? border(b) : undefined })
    }
  }
  if (!xfs.length) xfs.push({ fmtId: 0, fmt: 'General', font: 0, fill: 0, border: 0 })
  if (!fonts.length) fonts.push({ sz: 11 })

  // النصوص المشتركة
  const sst: string[] = []
  const ssx = find('sharedStrings') && (await zip.file(find('sharedStrings')!)?.async('string'))
  if (ssx) { const re = /<si>([\s\S]*?)<\/si>|<si\/>/g; let m: RegExpExecArray | null; while ((m = re.exec(ssx))) sst.push(m[1] ? textOf(parseXml('<si>' + m[1] + '</si>').c[0]) : '') }

  // الأسماء المعرّفة
  const names = kids(kid(wb, 'definedNames'), 'definedName').map((d) => ({ name: d.a.name, ref: d.t, local: d.a.localSheetId != null ? +d.a.localSheetId : undefined }))

  const sheets: Sheet[] = []
  for (const se of kids(kid(wb, 'sheets'), 'sheet')) {
    const tgt = wr[se.a.id]?.target
    if (!tgt || !/worksheet/.test(wr[se.a.id].type)) continue
    const x = await zip.file(tgt)?.async('string'); if (x == null) continue
    const sh = readSheet(x, se.a.name, tgt, se.a.state || 'visible', sst, xfs)
    // الصور (اللوجو وغيره)
    if (sh.drawRid) {
      try {
        const dp = (await rels(zip, tgt))[sh.drawRid]?.target
        const dx = dp && (await zip.file(dp)?.async('string'))
        if (dp && dx) {
          const drel = await rels(zip, dp), root = parseXml(dx).c.find((e) => e.n === 'wsDr')
          const anc = (e?: XEl): Anchor | undefined => e ? { c: +(textOf(kid(e, 'col')) || kid(e, 'col')?.t || 0), co: +(kid(e, 'colOff')?.t || 0), r: +(kid(e, 'row')?.t || 0), ro: +(kid(e, 'rowOff')?.t || 0) } : undefined
          for (const a of root?.c ?? []) {
            if (!/Anchor$/.test(a.n)) continue
            const pics: XEl[] = []
            const walk = (e: XEl) => { for (const k of e.c) { if (k.n === 'pic') pics.push(k); else if (k.n === 'grpSp') walk(k) } }
            walk(a)
            for (const pic of pics) {
              const blip = kid(kid(pic, 'blipFill'), 'blip'); const id = blip?.a.embed
              const media = id ? drel[id]?.target : undefined
              if (!media || !zip.file(media)) continue
              const from = anc(kid(a, 'from')), to = anc(kid(a, 'to')), ext = kid(a, 'ext')
              if (!from) continue
              sh.pics.push({ from, to: a.n === 'twoCellAnchor' ? to : undefined, cx: ext ? +ext.a.cx : undefined, cy: ext ? +ext.a.cy : undefined, path: media })
            }
          }
        }
      } catch { /* الصور مش أساسية */ }
    }
    sheets.push(sh)
  }
  if (!sheets.length) throw new Error('الملف مفيهوش شيتات')
  return { sheets, xfs, fonts, fills, borders, dxfs, theme, names, zip, wbPath }
}

function readSheet(x: string, name: string, path: string, state: string, sst: string[], xfs: XF[]): Sheet {
  const sh: Sheet = { name, path, state, rtl: false, pics: [], cells: new Map(), maxR: 0, maxC: 0, cols: [], rows: new Map(), merges: [], cf: [], freeze: { r: 0, c: 0 }, zoom: 100, defColW: 8.43 + 5 / 7, defRowH: 15, grid: true }
  const sdA = x.indexOf('<sheetData'), sdB = x.indexOf('</sheetData>')
  const head = sdA >= 0 ? x.slice(0, sdA) : x, tail = sdB >= 0 ? x.slice(sdB + 12) : sdA >= 0 ? x.slice(x.indexOf('>', sdA) + 1) : ''
  const data = sdA >= 0 && sdB >= 0 ? x.slice(x.indexOf('>', sdA) + 1, sdB) : ''
  const meta = parseXml(head + tail.replace(/<\/worksheet>\s*$/, '') + '</worksheet>').c.find((e) => e.n === 'worksheet')
  if (meta) {
    const pr = kid(meta, 'sheetPr'); const tc = kid(pr, 'tabColor'); if (tc) sh.tab = col(tc)
    const dr = kid(meta, 'drawing'); if (dr) sh.drawRid = dr.a.id
    const sv = kid(kid(meta, 'sheetViews'), 'sheetView')
    if (sv) {
      sh.rtl = sv.a.rightToLeft === '1' || sv.a.rightToLeft === 'true'
      if (sv.a.showGridLines === '0' || sv.a.showGridLines === 'false') sh.grid = false
      sh.zoom = +(sv.a.zoomScale || 100) || 100
      const pane = kid(sv, 'pane')
      if (pane && (pane.a.state === 'frozen' || pane.a.state === 'frozenSplit')) sh.freeze = { r: Math.round(+(pane.a.ySplit || 0)), c: Math.round(+(pane.a.xSplit || 0)) }
    }
    const fp = kid(meta, 'sheetFormatPr')
    if (fp) { if (fp.a.defaultColWidth) sh.defColW = +fp.a.defaultColWidth; else if (fp.a.baseColWidth) sh.defColW = +fp.a.baseColWidth + 5 / 7; if (fp.a.defaultRowHeight) sh.defRowH = +fp.a.defaultRowHeight }
    for (const c of kids(kid(meta, 'cols'), 'col')) sh.cols.push({ min: +c.a.min, max: +c.a.max, w: c.a.width ? +c.a.width : undefined, hidden: c.a.hidden === '1' || c.a.hidden === 'true', s: c.a.style ? +c.a.style : undefined })
    for (const m of kids(kid(meta, 'mergeCells'), 'mergeCell')) { const b = parseBox(m.a.ref); if (b) sh.merges.push(b) }
    for (const cf of kids(meta, 'conditionalFormatting')) {
      const ranges = (cf.a.sqref || '').split(/\s+/).map(parseBox).filter((b): b is Box => !!b)
      if (!ranges.length) continue
      const base = { r: ranges[0].r1, c: ranges[0].c1 }
      for (const r of kids(cf, 'cfRule')) sh.cf.push({
        type: r.a.type, op: r.a.operator, dxf: r.a.dxfId != null ? +r.a.dxfId : undefined, pri: +(r.a.priority || 99), stop: r.a.stopIfTrue === '1',
        f: kids(r, 'formula').map((f) => f.t), text: r.a.text, ranges, base, rank: r.a.rank ? +r.a.rank : undefined, bottom: r.a.bottom === '1', percent: r.a.percent === '1',
        above: r.a.aboveAverage !== '0', equal: r.a.equalAverage === '1',
      })
    }
    sh.cf.sort((a, b) => a.pri - b.pri)
  }
  // الخلايا
  const shared = new Map<number, { r: number; c: number; f: string }>(), pend: { k: number; si: number }[] = []
  const rowRe = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g, cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g
  let rm: RegExpExecArray | null, rAuto = 0
  while ((rm = rowRe.exec(data))) {
    const ra = attrs(rm[1]); const r = ra.r ? +ra.r : rAuto + 1; rAuto = r
    const info: RowInfo = {}
    if (ra.ht && (ra.customHeight === '1' || ra.customHeight === 'true' || true)) info.ht = +ra.ht
    if (ra.hidden === '1' || ra.hidden === 'true') info.hidden = true
    if (ra.s && (ra.customFormat === '1' || ra.customFormat === 'true')) info.s = +ra.s
    if (info.ht != null || info.hidden || info.s != null) sh.rows.set(r, info)
    if (!rm[2]) continue
    let cm: RegExpExecArray | null, cAuto = 0
    cellRe.lastIndex = 0
    while ((cm = cellRe.exec(rm[2]))) {
      const ca = attrs(cm[1])
      let c = cAuto + 1
      if (ca.r) { const p = parseAddr(ca.r); if (p) c = p.c }
      cAuto = c
      const inner = cm[2] || ''
      const s = ca.s ? +ca.s : 0
      let v: V = null
      const vm = /<v>([\s\S]*?)<\/v>/.exec(inner)
      const raw = vm ? unesc(vm[1]) : null
      const t = ca.t || 'n'
      if (t === 's') v = raw != null ? sst[+raw] ?? '' : null
      else if (t === 'str') v = raw ?? ''
      else if (t === 'inlineStr') { const im = /<is>([\s\S]*?)<\/is>/.exec(inner); v = im ? textOf(parseXml('<is>' + im[1] + '</is>').c[0]) : '' }
      else if (t === 'b') v = raw === '1' || raw === 'true'
      else if (t === 'e') v = raw ? errOf(raw) : null
      else if (t === 'd') v = raw ? toSerial(new Date(raw)) : null
      else v = raw != null && raw !== '' ? +raw : null
      const cell: Cell = { v, s }
      const fm = /<f\b([^>]*?)(?:\/>|>([\s\S]*?)<\/f>)/.exec(inner)
      if (fm) {
        const fa = attrs(fm[1]), ftxt = fm[2] != null ? unesc(fm[2]) : ''
        if (fa.t === 'shared') {
          cell.ft = 'shared'; cell.si = +fa.si
          if (ftxt) { cell.f = ftxt; shared.set(cell.si, { r, c, f: ftxt }) } else pend.push({ k: K(r, c), si: cell.si })
        } else if (fa.t === 'array') { cell.ft = 'array'; cell.f = ftxt; cell.aref = fa.ref }
        else if (fa.t !== 'dataTable' && ftxt) cell.f = ftxt
      }
      if (cell.f && /\[\d+\]/.test(cell.f.replace(/"[^"]*"/g, ''))) cell.ext = true
      if (v == null && !cell.f && !cell.ft && s === 0) continue
      sh.cells.set(K(r, c), cell)
      if (r > sh.maxR) sh.maxR = r
      if (c > sh.maxC) sh.maxC = c
    }
  }
  for (const p of pend) {
    const m = shared.get(p.si), cell = sh.cells.get(p.k)!
    if (!m) continue
    cell.f = shiftFormula(m.f, Math.floor(p.k / 16385) - m.r, (p.k % 16385) - m.c)
    if (/\[\d+\]/.test(cell.f.replace(/"[^"]*"/g, ''))) cell.ext = true
  }
  // خلايا جوه معادلة مصفوفة (مينفعش تتعدل لوحدها)
  for (const [k, cell] of sh.cells) if (cell.ft === 'array' && cell.aref) {
    const b = parseBox(cell.aref); if (!b) continue
    for (let r = b.r1; r <= b.r2; r++) for (let c = b.c1; c <= b.c2; c++) { const kk = K(r, c); if (kk === k) continue; const o = sh.cells.get(kk); if (o) o.part = true; else sh.cells.set(kk, { v: null, s: 0, part: true }) }
  }
  void xfs
  return sh
}
