// تحويل تنسيقات Excel لشكل على الشاشة: الخط والألوان والحدود والمحاذاة + التنسيق الشرطي
import { type Workbook, type Cell, type Dxf, type Side, type CFRule, cssColor, K } from './book'
import { fmtValue } from './fmt'
import { parse, calcCell, shiftFormula, isErr, cmp, type V, type N, type Book } from './formula'

export type CS = Record<string, string | number>
const BW: Record<string, string> = { thin: '1px solid', hair: '1px solid', dotted: '1px dotted', dashDot: '1px dashed', dashDotDot: '1px dotted', dashed: '1px dashed', medium: '2px solid', mediumDashed: '2px dashed', mediumDashDot: '2px dashed', mediumDashDotDot: '2px dashed', slantDashDot: '2px dashed', thick: '3px solid', double: '3px double' }
const side = (b: Side | undefined, th: string[]) => (b?.style && BW[b.style] ? BW[b.style] + ' ' + (cssColor(b.color, th) || '#000') : undefined)
export const ptPx = (pt: number) => Math.round(pt * 96 / 72)
export const colPx = (w: number) => Math.max(0, Math.trunc(w * 7 + 0.5))
const FONT = (n?: string) => (n ? '"' + n.replace(/"/g, '') + '", ' : '') + 'Calibri, Arial, "Segoe UI", Tahoma, sans-serif'

const cssCache = new WeakMap<Workbook, Map<number, CS>>()
/** CSS الخلية من تنسيقها (xf) — بيتحفظ عشان السرعة */
export function xfCss(wb: Workbook, s: number): CS {
  let m = cssCache.get(wb); if (!m) { m = new Map(); cssCache.set(wb, m) }
  const hit = m.get(s); if (hit) return hit
  const xf = wb.xfs[s] ?? wb.xfs[0], f = wb.fonts[xf.font] ?? wb.fonts[0] ?? {}, fl = wb.fills[xf.fill], b = wb.borders[xf.border], th = wb.theme
  const o: CS = {}
  if (f.b) o.fontWeight = 700
  if (f.i) o.fontStyle = 'italic'
  const dec = [f.u && 'underline', f.strike && 'line-through'].filter(Boolean).join(' '); if (dec) o.textDecoration = dec
  if (f.sz) o.fontSize = ptPx(f.sz) + 'px'
  const fc = cssColor(f.color, th); if (fc) o.color = fc
  o.fontFamily = FONT(f.name)
  if (fl?.pat && fl.pat !== 'none') { const bg = cssColor(fl.pat === 'solid' ? fl.fg ?? fl.bg : fl.fg ?? fl.bg, th); if (bg) o.background = bg }
  else if (fl?.grad) { const bg = cssColor(fl.grad, th); if (bg) o.background = bg }
  if (b) { const t = side(b.t, th), bb = side(b.b, th), l = side(b.l, th), r = side(b.r, th); if (t) o.borderTop = t; if (bb) o.borderBottom = bb; if (l) o.borderLeft = l; if (r) o.borderRight = r }
  const al = xf.al
  if (al?.v === 'top') o.verticalAlign = 'top'; else if (al?.v === 'center' || al?.v === 'distributed' || al?.v === 'justify') o.verticalAlign = 'middle'; else o.verticalAlign = 'bottom'
  if (al?.wrap) { o.whiteSpace = 'pre-wrap'; o.wordBreak = 'break-word' }
  if (al?.indent) o.paddingInline = 3 + al.indent * 9 + 'px'
  m.set(s, o)
  return o
}
/** المحاذاة الأفقية: لو General الأرقام ناحية الآخر والنص ناحية الأول (زي Excel) */
export function hAlign(wb: Workbook, cell: Cell | undefined, v: V): string {
  const h = cell ? wb.xfs[cell.s]?.al?.h : undefined
  if (h === 'center' || h === 'centerContinuous' || h === 'distributed') return 'center'
  if (h === 'left' || h === 'right') return h
  if (h === 'justify') return 'justify'
  if (typeof v === 'number') return 'end'
  if (typeof v === 'boolean' || isErr(v)) return 'center'
  return 'start'
}
/** النص اللي بيظهر + لون التنسيق ([Red]) */
export function shown(wb: Workbook, cell: Cell | undefined): { t: string; color?: string } {
  if (!cell || cell.v == null) return { t: '' }
  const v = cell.v
  if (isErr(v)) return { t: v.e }
  const code = wb.xfs[cell.s]?.fmt
  return fmtValue(v, code)
}

// ---------- التنسيق الشرطي ----------
export type CFStyle = { color?: string; bg?: string; b?: boolean; i?: boolean; u?: boolean; strike?: boolean; bt?: string; bb?: string; bl?: string; br?: string; fmt?: string }
export class CondFmt {
  private dup = new Map<CFRule, Map<string, number>>()
  private ast = new Map<string, N | null>()
  constructor(private wb: Workbook, private s: number, private book: Book) {}
  reset() { this.dup.clear() }
  private val(f: string, rule: CFRule, r: number, c: number): V {
    const g = shiftFormula(f, r - rule.base.r, c - rule.base.c)
    let n = this.ast.get(g)
    if (n === undefined) { try { n = parse(g) } catch { n = null } this.ast.set(g, n) }
    if (!n) return null
    return calcCell(n, { s: this.s, r, c, arr: false, b: this.book })
  }
  private dupMap(rule: CFRule): Map<string, number> {
    let m = this.dup.get(rule); if (m) return m
    m = new Map(); const sh = this.wb.sheets[this.s]
    for (const b of rule.ranges) for (let r = b.r1; r <= Math.min(b.r2, sh.maxR); r++) for (let c = b.c1; c <= Math.min(b.c2, sh.maxC); c++) {
      const v = sh.cells.get(K(r, c))?.v; if (v == null || v === '') continue
      const key = typeof v === 'string' ? 's' + v.toLowerCase() : isErr(v) ? 'e' + v.e : 'n' + String(v)
      m.set(key, (m.get(key) ?? 0) + 1)
    }
    this.dup.set(rule, m); return m
  }
  private test(rule: CFRule, r: number, c: number, v: V): boolean {
    switch (rule.type) {
      case 'cellIs': {
        if (isErr(v)) return false
        const a = rule.f[0] != null ? this.val(rule.f[0], rule, r, c) : null, b = rule.f[1] != null ? this.val(rule.f[1], rule, r, c) : null
        const x = v == null ? 0 : v
        switch (rule.op) {
          case 'lessThan': return cmp(x, a) < 0
          case 'lessThanOrEqual': return cmp(x, a) <= 0
          case 'greaterThan': return cmp(x, a) > 0
          case 'greaterThanOrEqual': return cmp(x, a) >= 0
          case 'equal': return cmp(x, a) === 0
          case 'notEqual': return cmp(x, a) !== 0
          case 'between': { const lo = cmp(a, b) <= 0 ? a : b, hi = lo === a ? b : a; return cmp(x, lo) >= 0 && cmp(x, hi) <= 0 }
          case 'notBetween': { const lo = cmp(a, b) <= 0 ? a : b, hi = lo === a ? b : a; return cmp(x, lo) < 0 || cmp(x, hi) > 0 }
        }
        return false
      }
      case 'expression': { const k = rule.f[0] != null ? this.val(rule.f[0], rule, r, c) : false; return k === true || (typeof k === 'number' && k !== 0) }
      case 'duplicateValues': case 'uniqueValues': {
        if (v == null || v === '') return false
        const key = typeof v === 'string' ? 's' + v.toLowerCase() : isErr(v) ? 'e' + v.e : 'n' + String(v)
        const n = this.dupMap(rule).get(key) ?? 0
        return rule.type === 'duplicateValues' ? n > 1 : n === 1
      }
      case 'containsText': return typeof v === 'string' && !!rule.text && v.toLowerCase().includes(rule.text.toLowerCase())
      case 'notContainsText': return !(typeof v === 'string' && !!rule.text && v.toLowerCase().includes(rule.text.toLowerCase()))
      case 'beginsWith': return typeof v === 'string' && !!rule.text && v.toLowerCase().startsWith(rule.text.toLowerCase())
      case 'endsWith': return typeof v === 'string' && !!rule.text && v.toLowerCase().endsWith(rule.text.toLowerCase())
      case 'containsBlanks': return v == null || (typeof v === 'string' && !v.trim())
      case 'notContainsBlanks': return !(v == null || (typeof v === 'string' && !v.trim()))
      case 'containsErrors': return isErr(v)
      case 'notContainsErrors': return !isErr(v)
    }
    return false
  }
  /** تنسيق الخلية الناتج من القواعد (الأولوية الأعلى تكسب) */
  style(r: number, c: number, v: V): CFStyle | null {
    const sh = this.wb.sheets[this.s]
    let out: CFStyle | null = null
    for (const rule of sh.cf) {
      if (!rule.ranges.some((b) => r >= b.r1 && r <= b.r2 && c >= b.c1 && c <= b.c2)) continue
      let ok = false
      try { ok = this.test(rule, r, c, v) } catch { ok = false }
      if (!ok) continue
      const d: Dxf | undefined = rule.dxf != null ? this.wb.dxfs[rule.dxf] : undefined
      if (d) {
        out = out || {}
        const th = this.wb.theme
        if (d.font) {
          const fc = cssColor(d.font.color, th); if (fc && out.color == null) out.color = fc
          if (d.font.b != null && out.b == null) out.b = d.font.b
          if (d.font.i != null && out.i == null) out.i = d.font.i
          if (d.font.u && out.u == null) out.u = true
          if (d.font.strike && out.strike == null) out.strike = true
        }
        if (d.fill && out.bg == null) { const bg = cssColor(d.fill.bg ?? d.fill.fg, th) ?? cssColor(d.fill.fg, th); if (bg) out.bg = bg }
        if (d.border) { const t = side(d.border.t, th), bb = side(d.border.b, th), l = side(d.border.l, th), rr = side(d.border.r, th); if (t && !out.bt) out.bt = t; if (bb && !out.bb) out.bb = bb; if (l && !out.bl) out.bl = l; if (rr && !out.br) out.br = rr }
        if (d.fmt && !out.fmt) out.fmt = d.fmt
      }
      if (rule.stop) break
    }
    return out
  }
}
