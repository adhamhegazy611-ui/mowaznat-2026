// محرك معادلات Excel: قراءة المعادلة، حسابها، ونقلها (لما تتنسخ لخلية تانية)
import { fmtValue } from './fmt'

export type XErr = { e: string }
export type V = number | string | boolean | XErr | null
export const isErr = (v: unknown): v is XErr => v != null && typeof v === 'object' && 'e' in (v as object)
export const E = {
  div0: { e: '#DIV/0!' }, value: { e: '#VALUE!' }, ref: { e: '#REF!' }, name: { e: '#NAME?' },
  na: { e: '#N/A' }, num: { e: '#NUM!' }, null: { e: '#NULL!' },
} as const
const ERRS = ['#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#N/A', '#NUM!', '#NULL!', '#GETTING_DATA']
export const errOf = (s: string): XErr => ({ e: s })

export const MAXR = 1048576, MAXC = 16384
export function colName(c: number): string { let s = ''; while (c > 0) { const m = (c - 1) % 26; s = String.fromCharCode(65 + m) + s; c = (c - m - 1) / 26 } return s }
export function colNum(s: string): number { let n = 0; for (const ch of s.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64); return n }
export const addr = (r: number, c: number) => colName(c) + r
export function parseAddr(a: string): { r: number; c: number } | null { const m = /^\$?([A-Za-z]{1,3})\$?(\d+)$/.exec(a.trim()); if (!m) return null; const c = colNum(m[1]), r = +m[2]; return c >= 1 && c <= MAXC && r >= 1 && r <= MAXR ? { r, c } : null }

// ---------- التقطيع (tokens) ----------
export type CRef = { r: number; c: number; ar: boolean; ac: boolean } // r=0 → عمود كامل، c=0 → صف كامل
export type RefT = { sheet?: string; sheet2?: string; ext?: string; a: CRef; b?: CRef }
type Tok =
  | { k: 'num'; s: string; v: number } | { k: 'str'; s: string; v: string } | { k: 'bool'; s: string; v: boolean }
  | { k: 'err'; s: string } | { k: 'ref'; s: string; ref: RefT } | { k: 'name'; s: string } | { k: 'fn'; s: string; n: string }
  | { k: 'op'; s: string } | { k: 'p'; s: string } | { k: 'ws'; s: string }

const SHEET_Q = /^'((?:[^']|'')+)'!/
const SHEET_3D = /^([^\s!'"(),;:{}+\-*/^&=<>%[\]]+):([^\s!'"(),;:{}+\-*/^&=<>%[\]]+)!/
const SHEET_U = /^((?:\[\d+\])?[^\s!'"(),;:{}+\-*/^&=<>%[\]]+|\[\d+\][^\s!'"(),;:{}+\-*/^&=<>%]*)!/
const CELL = /^(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})(?![\w(.])/
const COLR = /^(\$?)([A-Za-z]{1,3}):(\$?)([A-Za-z]{1,3})(?![\w(.\d])/
const ROWR = /^(\$?)(\d{1,7}):(\$?)(\d{1,7})(?![\w(.])/
const NUM = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/
const IDENT = /^[A-Za-z_\\\u0600-\u06FF][\w.\u0600-\u06FF]*/
const ERRT = /^#(?:DIV\/0!|VALUE!|REF!|NAME\?|N\/A|NUM!|NULL!|GETTING_DATA)/i

function cellOf(m: RegExpExecArray): CRef { return { ac: !!m[1], c: colNum(m[2]), ar: !!m[3], r: +m[4] } }

export function tokenize(f: string): Tok[] {
  const out: Tok[] = []
  let i = f.startsWith('=') ? 1 : 0
  while (i < f.length) {
    const s = f.slice(i)
    let m: RegExpExecArray | null
    const ch = s[0]
    if ((m = /^\s+/.exec(s))) { out.push({ k: 'ws', s: m[0] }); i += m[0].length; continue }
    if (ch === '"') {
      let j = 1, v = ''
      for (; j < s.length; j++) { if (s[j] === '"') { if (s[j + 1] === '"') { v += '"'; j++ } else break } else v += s[j] }
      out.push({ k: 'str', s: s.slice(0, j + 1), v }); i += j + 1; continue
    }
    if ((m = ERRT.exec(s))) { out.push({ k: 'err', s: m[0].toUpperCase() }); i += m[0].length; continue }
    // مرجع (ممكن قبله اسم شيت)
    let pre = '', sheet: string | undefined, ext: string | undefined, sheet2: string | undefined
    if ((m = SHEET_Q.exec(s)) || (m = SHEET_3D.exec(s)) || (m = SHEET_U.exec(s))) {
      let nm = m[1].replace(/''/g, "'"), nm2 = m[2]
      const rest = s.slice(m[0].length)
      if (CELL.test(rest) || COLR.test(rest) || ROWR.test(rest) || /^#REF!/i.test(rest)) {
        pre = m[0]
        if (nm2 == null && m[0][0] === "'" && /^[^:\[]+:[^:]+$/.test(nm)) { const i = nm.indexOf(':'); nm2 = nm.slice(i + 1); nm = nm.slice(0, i) }
        const em = /^\[(\d+)\](.*)$/.exec(nm); if (em) { ext = em[1]; sheet = em[2] } else sheet = nm
        if (nm2 != null) sheet2 = nm2
      }
    }
    const r0 = s.slice(pre.length)
    if (pre && /^#REF!/i.test(r0)) { out.push({ k: 'err', s: '#REF!' }); i += pre.length + 5; continue }
    if ((m = COLR.exec(r0))) {
      out.push({ k: 'ref', s: pre + m[0], ref: { sheet, sheet2, ext, a: { ac: !!m[1], c: colNum(m[2]), ar: false, r: 0 }, b: { ac: !!m[3], c: colNum(m[4]), ar: false, r: 0 } } })
      i += pre.length + m[0].length; continue
    }
    if ((m = ROWR.exec(r0)) && (pre || !/^\d/.test(r0) || /^\$?\d+:\$?\d+/.test(r0))) {
      out.push({ k: 'ref', s: pre + m[0], ref: { sheet, sheet2, ext, a: { ar: !!m[1], r: +m[2], ac: false, c: 0 }, b: { ar: !!m[3], r: +m[4], ac: false, c: 0 } } })
      i += pre.length + m[0].length; continue
    }
    if ((m = CELL.exec(r0)) && colNum(m[2]) <= MAXC && +m[4] >= 1) {
      const a = cellOf(m); let len = m[0].length, b: CRef | undefined
      const rest = r0.slice(len)
      let m2: RegExpExecArray | null
      if (rest[0] === ':' && (m2 = CELL.exec(rest.slice(1)))) { b = cellOf(m2); len += 1 + m2[0].length }
      out.push({ k: 'ref', s: pre + r0.slice(0, len), ref: { sheet, sheet2, ext, a, b } }); i += pre.length + len; continue
    }
    if ((m = NUM.exec(s))) { out.push({ k: 'num', s: m[0], v: parseFloat(m[0]) }); i += m[0].length; continue }
    if ((m = IDENT.exec(s))) {
      const w = m[0], after = s.slice(w.length)
      if (/^\s*\(/.test(after) && after[0] === '(') out.push({ k: 'fn', s: w, n: w.toUpperCase().replace(/^_XLFN\.|^_XLWS\./, '').replace(/^_XLFN\./, '') })
      else if (/^(TRUE|FALSE)$/i.test(w)) out.push({ k: 'bool', s: w, v: w.toUpperCase() === 'TRUE' })
      else out.push({ k: 'name', s: w })
      i += w.length; continue
    }
    if ((m = /^(<>|<=|>=|[-+*/^&=<>%:])/.exec(s))) { out.push({ k: 'op', s: m[0] }); i += m[0].length; continue }
    if ('(),;{}'.includes(ch)) { out.push({ k: 'p', s: ch }); i += 1; continue }
    throw new SyntaxError('حرف مش مفهوم: ' + ch)
  }
  return out
}

// ---------- الشجرة (AST) ----------
export type N =
  | { t: 'num'; v: number } | { t: 'str'; v: string } | { t: 'bool'; v: boolean } | { t: 'err'; v: XErr }
  | { t: 'ref'; ref: RefT } | { t: 'name'; n: string } | { t: 'fn'; n: string; a: N[] }
  | { t: 'un'; op: string; x: N } | { t: 'bin'; op: string; a: N; b: N } | { t: 'pct'; x: N }
  | { t: 'arr'; m: V[][] } | { t: 'miss' }

const BP: Record<string, number> = { '=': 10, '<>': 10, '<': 10, '>': 10, '<=': 10, '>=': 10, '&': 20, '+': 30, '-': 30, '*': 40, '/': 40, '^': 50, ':': 80 }

export function parse(f: string): N {
  const tk = tokenize(f).filter((t) => t.k !== 'ws')
  let p = 0
  const peek = () => tk[p], next = () => tk[p++]
  const expect = (s: string) => { const t = next(); if (!t || t.s !== s) throw new SyntaxError('متوقع ' + s) }
  function prim(): N {
    const t = next()
    if (!t) throw new SyntaxError('المعادلة ناقصة')
    switch (t.k) {
      case 'num': return { t: 'num', v: t.v }
      case 'str': return { t: 'str', v: t.v }
      case 'bool': return { t: 'bool', v: t.v }
      case 'err': return { t: 'err', v: errOf(t.s) }
      case 'ref': return { t: 'ref', ref: t.ref }
      case 'name': return { t: 'name', n: t.s }
      case 'fn': {
        expect('('); const a: N[] = []
        if (peek()?.s === ')') { next(); return { t: 'fn', n: t.n, a } }
        for (;;) {
          const q = peek()
          if (q && (q.s === ',' || q.s === ';' || q.s === ')') && q.k === 'p') a.push({ t: 'miss' })
          else a.push(expr(0))
          const d = next(); if (!d) throw new SyntaxError('قوس ناقص')
          if (d.s === ')') break
          if (d.s !== ',' && d.s !== ';') throw new SyntaxError('متوقع , أو )')
        }
        return { t: 'fn', n: t.n, a }
      }
      case 'op':
        if (t.s === '-' || t.s === '+') return { t: 'un', op: t.s, x: expr(60) }
        throw new SyntaxError('علامة في غير مكانها: ' + t.s)
      case 'p':
        if (t.s === '(') { const e = expr(0); expect(')'); return e }
        if (t.s === '{') {
          const m: V[][] = [[]]
          for (;;) {
            let neg = false, x = next()
            if (x && x.s === '-') { neg = true; x = next() }
            if (!x) throw new SyntaxError('مصفوفة ناقصة')
            const v: V = x.k === 'num' ? (neg ? -x.v : x.v) : x.k === 'str' ? x.v : x.k === 'bool' ? x.v : x.k === 'err' ? errOf(x.s) : null
            m[m.length - 1].push(v)
            const d = next(); if (!d) throw new SyntaxError('مصفوفة ناقصة')
            if (d.s === '}') break
            if (d.s === ';') m.push([]); else if (d.s !== ',') throw new SyntaxError('مصفوفة غلط')
          }
          return { t: 'arr', m }
        }
    }
    throw new SyntaxError('مش مفهوم: ' + t.s)
  }
  function expr(rbp: number): N {
    let left = prim()
    for (;;) {
      const t = peek()
      if (!t || t.k !== 'op') break
      if (t.s === '%') { if (70 <= rbp) break; next(); left = { t: 'pct', x: left }; continue }
      const bp = BP[t.s]; if (bp == null || bp <= rbp) break
      next()
      const right = expr(t.s === '^' ? bp : bp) // كل العمليات من الشمال لليمين زي Excel (حتى ^)
      left = { t: 'bin', op: t.s, a: left, b: right }
    }
    return left
  }
  const e = expr(0)
  if (p < tk.length) throw new SyntaxError('فيه حاجة زيادة في المعادلة: ' + tk[p].s)
  return e
}

/** نقل المعادلة لخلية تانية (المراجع اللي من غير $ بتتحرك) */
export function shiftFormula(f: string, dr: number, dc: number): string {
  let tk: Tok[]
  try { tk = tokenize(f) } catch { return f }
  let out = ''
  for (const t of tk) {
    if (t.k !== 'ref' || t.ref.ext) { out += t.s; continue }
    const R = t.ref, sh = (c: CRef): CRef | null => {
      const n = { ...c }
      if (c.r && !c.ar) n.r += dr
      if (c.c && !c.ac) n.c += dc
      if ((c.r && (n.r < 1 || n.r > MAXR)) || (c.c && (n.c < 1 || n.c > MAXC))) return null
      return n
    }
    const a = sh(R.a), b = R.b ? sh(R.b) : undefined
    if (!a || b === null) { out += (t.s.includes('!') ? t.s.slice(0, t.s.lastIndexOf('!') + 1) : '') + '#REF!'; continue }
    const pre = t.s.slice(0, t.s.length - refText({ a: R.a, b: R.b }).length)
    out += pre + refText({ a, b })
  }
  return (f.startsWith('=') ? '=' : '') + out
}
function cText(c: CRef): string {
  if (!c.r) return (c.ac ? '$' : '') + colName(c.c)
  if (!c.c) return (c.ar ? '$' : '') + c.r
  return (c.ac ? '$' : '') + colName(c.c) + (c.ar ? '$' : '') + c.r
}
function refText(R: { a: CRef; b?: CRef }): string { return cText(R.a) + (R.b ? ':' + cText(R.b) : '') }

// ---------- الحساب ----------
export type Rng = { k: 'rng'; s: number; r1: number; c1: number; r2: number; c2: number }
export type Multi = { k: 'multi'; list: Rng[] }
export type Val = V | Rng | V[][] | Multi
const isRng = (v: unknown): v is Rng => v != null && typeof v === 'object' && (v as Rng).k === 'rng'
const isMat = (v: unknown): v is V[][] => Array.isArray(v)
const isMulti = (v: unknown): v is Multi => v != null && typeof v === 'object' && (v as Multi).k === 'multi'

export interface Book {
  get(s: number, r: number, c: number): V
  formula(s: number, r: number, c: number): string | undefined
  sheetIdx(name: string): number
  dims(s: number): { r: number; c: number }
  name(n: string, s: number): N | null
  hiddenRow?(s: number, r: number): boolean
}
export type Ctx = { s: number; r: number; c: number; arr: boolean; b: Book }

class Bail { constructor(public v: XErr) {} }
const bail = (v: XErr): never => { throw new Bail(v) }

export function r15(x: number): number { return x === 0 || !isFinite(x) ? x : +x.toPrecision(15) }
export function numStr(x: number): string {
  if (!isFinite(x)) return '#NUM!'
  const v = r15(x); if (Object.is(v, -0)) return '0'
  const s = String(v)
  return /e/.test(s) ? v.toExponential().replace(/e\+?/, 'E+').replace('E+-', 'E-') : s
}
function parseNumText(s: string): number | null {
  let t = s.trim().replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/٫/g, '.').replace(/٬/g, ',')
  if (!t) return null
  let pct = false; if (t.endsWith('%')) { pct = true; t = t.slice(0, -1) }
  let neg = false; if (/^\(.*\)$/.test(t)) { neg = true; t = t.slice(1, -1) }
  if (!/^[-+]?(\d{1,3}(,\d{3})+|\d*)(\.\d*)?([eE][-+]?\d+)?$/.test(t) || !/\d/.test(t)) return null
  let v = parseFloat(t.replace(/,/g, '')); if (isNaN(v)) return null
  if (neg) v = -v; if (pct) v /= 100
  return v
}
export function toNum(v: V): number { if (typeof v === 'number') return v; if (v == null) return 0; if (typeof v === 'boolean') return v ? 1 : 0; if (isErr(v)) return bail(v); const n = parseNumText(v); return n == null ? bail(E.value) : n }
export function toStr(v: V): string { if (v == null) return ''; if (typeof v === 'number') return numStr(v); if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE'; if (isErr(v)) return bail(v); return v }
function toBool(v: V): boolean { if (typeof v === 'boolean') return v; if (v == null) return false; if (typeof v === 'number') return v !== 0; if (isErr(v)) return bail(v); const u = v.toUpperCase(); if (u === 'TRUE') return true; if (u === 'FALSE') return false; return bail(E.value) }

function clip(b: Book, g: Rng): Rng { const d = b.dims(g.s); return { ...g, r2: Math.min(g.r2, Math.max(d.r, g.r1)), c2: Math.min(g.c2, Math.max(d.c, g.c1)) } }
function rngMat(b: Book, g: Rng): V[][] { const q = clip(b, g), m: V[][] = []; for (let r = q.r1; r <= q.r2; r++) { const row: V[] = []; for (let c = q.c1; c <= q.c2; c++) row.push(b.get(q.s, r, c)); m.push(row) } return m }
function* rngVals(b: Book, g: Rng): Generator<V> { const q = clip(b, g); for (let r = q.r1; r <= q.r2; r++) for (let c = q.c1; c <= q.c2; c++) yield b.get(q.s, r, c) }
function toMat(b: Book, v: Val): V[][] { if (isMulti(v)) return bail(E.value); return isRng(v) ? rngMat(b, v) : isMat(v) ? v : [[v]] }

/** قيمة واحدة من مرجع (التقاطع الضمني زي Excel) */
function one(v: Val, x: Ctx): V {
  if (isMulti(v)) return bail(E.value)
  if (isMat(v)) return v[0]?.[0] ?? null
  if (!isRng(v)) return v
  if (v.r1 === v.r2 && v.c1 === v.c2) return x.b.get(v.s, v.r1, v.c1)
  if (v.c1 === v.c2 && x.r >= v.r1 && x.r <= v.r2) return x.b.get(v.s, x.r, v.c1)
  if (v.r1 === v.r2 && x.c >= v.c1 && x.c <= v.c2) return x.b.get(v.s, v.r1, x.c)
  return bail(E.value)
}

function resolveRef(R: RefT, x: Ctx): Rng | Multi {
  if (R.ext) return bail(E.ref)
  if (R.sheet2 != null) {
    const i1 = x.b.sheetIdx(R.sheet!), i2 = x.b.sheetIdx(R.sheet2)
    if (i1 < 0 || i2 < 0) return bail(E.ref)
    const list: Rng[] = []
    for (let s = Math.min(i1, i2); s <= Math.max(i1, i2); s++) list.push(resolveRef({ ...R, sheet: undefined, sheet2: undefined }, { ...x, s }) as Rng)
    return { k: 'multi', list }
  }
  const s = R.sheet == null ? x.s : x.b.sheetIdx(R.sheet)
  if (s < 0) return bail(E.ref)
  const a = R.a, b = R.b ?? R.a
  let r1 = a.r || 1, r2 = b.r || (a.r ? b.r : MAXR), c1 = a.c || 1, c2 = b.c || (a.c ? b.c : MAXC)
  if (!a.r) { r1 = 1; r2 = MAXR } if (!a.c) { c1 = 1; c2 = MAXC }
  if (r1 > r2) [r1, r2] = [r2, r1]; if (c1 > c2) [c1, c2] = [c2, c1]
  return { k: 'rng', s, r1, c1, r2, c2 }
}

export function cmp(a: V, b: V): number {
  if (a == null) a = typeof b === 'string' ? '' : typeof b === 'boolean' ? false : 0
  if (b == null) b = typeof a === 'string' ? '' : typeof a === 'boolean' ? false : 0
  const ta = typeof a === 'number' ? 0 : typeof a === 'string' ? 1 : 2, tb = typeof b === 'number' ? 0 : typeof b === 'string' ? 1 : 2
  if (ta !== tb) return ta - tb
  if (ta === 0) { const x = r15(a as number), y = r15(b as number); return x < y ? -1 : x > y ? 1 : 0 }
  if (ta === 1) { const x = (a as string).toLowerCase(), y = (b as string).toLowerCase(); return x < y ? -1 : x > y ? 1 : 0 }
  return (a === b ? 0 : a ? 1 : -1)
}

function binop(op: string, a: V, b: V): V {
  try {
    if (isErr(a)) return a; if (isErr(b)) return b
    switch (op) {
      case '+': return toNum(a) + toNum(b)
      case '-': return toNum(a) - toNum(b)
      case '*': return toNum(a) * toNum(b)
      case '/': { const d = toNum(b), n = toNum(a); return d === 0 ? E.div0 : n / d }
      case '^': { const r = Math.pow(toNum(a), toNum(b)); return isFinite(r) ? r : E.num }
      case '&': return toStr(a) + toStr(b)
      case '=': return cmp(a, b) === 0
      case '<>': return cmp(a, b) !== 0
      case '<': return cmp(a, b) < 0
      case '>': return cmp(a, b) > 0
      case '<=': return cmp(a, b) <= 0
      case '>=': return cmp(a, b) >= 0
    }
    return E.value
  } catch (e) { if (e instanceof Bail) return e.v; throw e }
}
function mapMat(a: V[][], b: V[][], f: (x: V, y: V) => V): V[][] {
  const R = Math.max(a.length, b.length), C = Math.max(a[0]?.length ?? 0, b[0]?.length ?? 0), out: V[][] = []
  const at = (m: V[][], r: number, c: number): V => { const rr = m.length === 1 ? 0 : r, cc = m[0].length === 1 ? 0 : c; return rr < m.length && cc < m[0].length ? m[rr][cc] : E.na }
  for (let r = 0; r < R; r++) { const row: V[] = []; for (let c = 0; c < C; c++) row.push(f(at(a, r, c), at(b, r, c))); out.push(row) }
  return out
}

export function evaluate(n: N, x: Ctx): Val {
  switch (n.t) {
    case 'num': return n.v
    case 'str': return n.v
    case 'bool': return n.v
    case 'err': return n.v
    case 'miss': return null
    case 'arr': return n.m
    case 'ref': return resolveRef(n.ref, x)
    case 'name': { const d = x.b.name(n.n, x.s); return d ? evaluate(d, x) : E.name }
    case 'pct': { const v = evaluate(n.x, x); if (x.arr && (isRng(v) || isMat(v))) return toMat(x.b, v).map((r) => r.map((e) => binop('/', e, 100))); return binop('/', one(v, x), 100) }
    case 'un': {
      const v = evaluate(n.x, x)
      if (x.arr && (isRng(v) || isMat(v))) return toMat(x.b, v).map((r) => r.map((e) => (n.op === '-' ? binop('*', e, -1) : binop('+', e, 0))))
      const s = one(v, x); return n.op === '-' ? binop('*', s, -1) : (isErr(s) ? s : s)
    }
    case 'bin': {
      if (n.op === ':') {
        const a = evaluate(n.a, x), b = evaluate(n.b, x)
        if (!isRng(a) || !isRng(b) || a.s !== b.s) return E.value
        return { k: 'rng', s: a.s, r1: Math.min(a.r1, b.r1), c1: Math.min(a.c1, b.c1), r2: Math.max(a.r2, b.r2), c2: Math.max(a.c2, b.c2) }
      }
      const a = evaluate(n.a, x), b = evaluate(n.b, x)
      if (x.arr && (isRng(a) || isMat(a) || isRng(b) || isMat(b))) return mapMat(toMat(x.b, a), toMat(x.b, b), (p, q) => binop(n.op, p, q))
      if (isMat(a) || isMat(b)) return mapMat(toMat(x.b, a), toMat(x.b, b), (p, q) => binop(n.op, p, q))
      let A: V, B: V
      try { A = one(a, x); B = one(b, x) } catch (e) { if (e instanceof Bail) return e.v; throw e }
      return binop(n.op, A, B)
    }
    case 'fn': {
      const f = FN[n.n]
      if (!f) return E.name
      try { return f(n.a, x) } catch (e) { if (e instanceof Bail) return e.v; throw e }
    }
  }
}

/** الحساب النهائي لخلية (قيمة واحدة) */
export function calcCell(n: N, x: Ctx): V {
  try {
    let v = evaluate(n, x)
    if (isMulti(v)) return E.value
    if (isRng(v)) v = x.arr ? (rngMat(x.b, v)[0]?.[0] ?? null) : one(v, x)
    if (isMat(v)) v = v[0]?.[0] ?? null
    if (typeof v === 'number') { if (!isFinite(v)) return E.num; if (Object.is(v, -0)) return 0 }
    return v == null ? 0 : v
  } catch (e) { if (e instanceof Bail) return e.v; throw e }
}

// ---------- الدوال ----------
type Fn = (a: N[], x: Ctx) => Val
const ev = (n: N | undefined, x: Ctx): Val => (n ? evaluate(n, x) : null)
const sv = (n: N | undefined, x: Ctx): V => { const v = one(ev(n, x), x); if (isErr(v)) bail(v); return v }
const nv = (n: N | undefined, x: Ctx, d?: number): number => (n == null || n.t === 'miss') && d != null ? d : toNum(sv(n, x))

/** الأرقام من الوسائط زي SUM: المراجع بتتجاهل النص، والقيم المباشرة بتتحول */
function nums(a: N[], x: Ctx, cb: (v: number) => void, opts: { skipSub?: boolean; countText?: boolean } = {}) {
  for (const n of a) {
    if (n.t === 'miss') continue
    const v0 = evaluate(n, x)
    for (const v of isMulti(v0) ? v0.list : [v0]) {
    if (isRng(v)) {
      const q = clip(x.b, v)
      for (let r = q.r1; r <= q.r2; r++) for (let c = q.c1; c <= q.c2; c++) {
        if (opts.skipSub) { const f = x.b.formula(q.s, r, c); if (f && /SUBTOTAL\s*\(|AGGREGATE\s*\(/i.test(f)) continue }
        const e = x.b.get(q.s, r, c)
        if (typeof e === 'number') cb(e); else if (isErr(e)) bail(e)
      }
    } else if (isMat(v)) { for (const row of v) for (const e of row) { if (typeof e === 'number') cb(e); else if (isErr(e)) bail(e) } }
    else if (isErr(v)) bail(v)
    else if (v == null) continue
    else if (typeof v === 'string' && opts.countText) { const k = parseNumText(v); if (k != null) cb(k) }
    else cb(toNum(v))
    }
  }
}
const agg = (init: number, f: (acc: number, v: number) => number, empty?: number): Fn => (a, x) => {
  let acc = init, k = 0; nums(a, x, (v) => { acc = f(acc, v); k++ }); return k ? acc : empty ?? acc
}

function roundX(x: number, d: number, mode: 'n' | 'u' | 'd'): number {
  const p = Math.pow(10, d), s = x < 0 ? -1 : 1, ax = Math.abs(x)
  const y = +(ax * p).toPrecision(15)
  const k = mode === 'n' ? Math.floor(y + 0.5) : mode === 'u' ? Math.ceil(y) : Math.floor(y)
  return s * k / p
}

// شروط SUMIF/COUNTIF
type Crit = (v: V) => boolean
function crit(c: V): Crit {
  if (isErr(c)) return (v) => isErr(v) && v.e === c.e
  if (typeof c === 'number' || typeof c === 'boolean') return (v) => (typeof v === 'string' ? parseNumText(v) === c : v === c)
  const s = c == null ? '' : String(c)
  const m = /^(<=|>=|<>|<|>|=)?([\s\S]*)$/.exec(s)!
  const op = m[1] || '=', rest = m[2]
  const n = parseNumText(rest)
  if (rest === '' && !m[1]) return (v) => v == null || v === ''
  if (rest === '') return op === '=' ? (v) => v == null || v === '' : op === '<>' ? (v) => !(v == null || v === '') : () => false
  if (n != null) {
    return (v) => {
      const x = typeof v === 'number' ? v : typeof v === 'string' && (op === '=' || op === '<>') ? parseNumText(v) : null
      if (x == null) return op === '<>'
      const k = cmp(x, n)
      return op === '=' ? k === 0 : op === '<>' ? k !== 0 : op === '<' ? k < 0 : op === '>' ? k > 0 : op === '<=' ? k <= 0 : k >= 0
    }
  }
  const up = rest.toUpperCase()
  if (up === 'TRUE' || up === 'FALSE') { const b = up === 'TRUE'; return (v) => (op === '<>' ? v !== b : op === '=' ? v === b : false) }
  if (op === '=' || op === '<>') {
    const re = new RegExp('^' + rest.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/~\*/g, '\u0001').replace(/~\?/g, '\u0002').replace(/\*/g, '[\\s\\S]*').replace(/\?/g, '[\\s\\S]').replace(/\u0001/g, '\\*').replace(/\u0002/g, '\\?') + '$', 'i')
    return op === '=' ? (v) => typeof v === 'string' && re.test(v) : (v) => !(typeof v === 'string' && re.test(v))
  }
  return (v) => { if (typeof v !== 'string') return false; const k = cmp(v, rest); return op === '<' ? k < 0 : op === '>' ? k > 0 : op === '<=' ? k <= 0 : k >= 0 }
}
function rngArg(n: N | undefined, x: Ctx): Rng { const v = ev(n, x); if (!isRng(v)) return bail(E.value); return v }
const rngAt = rngArg
/** نطاق بنفس مقاس التاني بادئ من أوله (زي sum_range في SUMIF) */
const sameSize = (base: Rng, g: Rng): Rng => ({ ...g, r2: g.r1 + (base.r2 - base.r1), c2: g.c1 + (base.c2 - base.c1) })
function ifsCore(a: N[], x: Ctx, sumN: N | undefined, pairs: N[], cb: (v: V) => void) {
  const first = rngArg(pairs[0], x)
  const base = clip(x.b, first)
  const crits: { g: Rng; f: Crit }[] = []
  for (let i = 0; i < pairs.length; i += 2) { const g = rngArg(pairs[i], x); if (i && (g.r2 - g.r1 !== first.r2 - first.r1 || g.c2 - g.c1 !== first.c2 - first.c1)) bail(E.value); crits.push({ g, f: crit(sv(pairs[i + 1], x)) }) }
  const sg = sumN ? sameSize(first, rngArg(sumN, x)) : null
  for (let r = 0; r <= base.r2 - base.r1; r++) for (let c = 0; c <= base.c2 - base.c1; c++) {
    let ok = true
    for (const k of crits) if (!k.f(x.b.get(k.g.s, k.g.r1 + r, k.g.c1 + c))) { ok = false; break }
    if (ok) cb(sg ? x.b.get(sg.s, sg.r1 + r, sg.c1 + c) : null)
  }
}
function lookupMat(n: N | undefined, x: Ctx): V[][] { return toMat(x.b, ev(n, x)) }

const FN: Record<string, Fn> = {
  SUM: agg(0, (s, v) => s + v),
  PRODUCT: agg(1, (s, v) => s * v, 0),
  MAX: agg(-Infinity, (s, v) => Math.max(s, v), 0),
  MIN: agg(Infinity, (s, v) => Math.min(s, v), 0),
  AVERAGE: (a, x) => { let s = 0, k = 0; nums(a, x, (v) => { s += v; k++ }); return k ? s / k : E.div0 },
  COUNT: (a, x) => {
    let k = 0
    for (const n of a) {
      if (n.t === 'miss') continue
      const v = evaluate(n, x)
      if (isRng(v)) { for (const e of rngVals(x.b, v)) if (typeof e === 'number') k++ }
      else if (isMat(v)) { for (const r of v) for (const e of r) if (typeof e === 'number') k++ }
      else if (typeof v === 'number' || typeof v === 'boolean' || (typeof v === 'string' && parseNumText(v) != null)) k++
    }
    return k
  },
  COUNTA: (a, x) => { let k = 0; for (const n of a) { if (n.t === 'miss') continue; const v = evaluate(n, x); if (isRng(v)) { for (const e of rngVals(x.b, v)) if (e != null && e !== '') k++ } else if (isMat(v)) { for (const r of v) for (const e of r) if (e != null) k++ } else if (v != null) k++ } return k },
  COUNTBLANK: (a, x) => { let k = 0; const g = rngArg(a[0], x); for (let r = g.r1; r <= Math.min(g.r2, g.r1 + 200000); r++) for (let c = g.c1; c <= g.c2; c++) { const e = x.b.get(g.s, r, c); if (e == null || e === '') k++ } return k },
  SUMPRODUCT: (a, x) => {
    const ms = a.map((n) => toMat(x.b, ev(n, x)))
    if (!ms.length) return E.value
    const R = ms[0].length, C = ms[0][0]?.length ?? 0
    for (const m of ms) if (m.length !== R || (m[0]?.length ?? 0) !== C) return E.value
    let s = 0
    for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
      let p = 1
      for (const m of ms) { const e = m[r][c]; if (isErr(e)) return e; p *= typeof e === 'number' ? e : 0 }
      s += p
    }
    return s
  },
  SUMIF: (a, x) => { let s = 0; ifsCore(a, x, a[2] ?? a[0], [a[0], a[1]], (v) => { if (typeof v === 'number') s += v; else if (isErr(v)) bail(v) }); return s },
  SUMIFS: (a, x) => { let s = 0; ifsCore(a, x, a[0], a.slice(1), (v) => { if (typeof v === 'number') s += v; else if (isErr(v)) bail(v) }); return s },
  COUNTIF: (a, x) => { let k = 0; ifsCore(a, x, undefined, [a[0], a[1]], () => { k++ }); return k },
  COUNTIFS: (a, x) => { let k = 0; ifsCore(a, x, undefined, a, () => { k++ }); return k },
  AVERAGEIF: (a, x) => { let s = 0, k = 0; ifsCore(a, x, a[2] ?? a[0], [a[0], a[1]], (v) => { if (typeof v === 'number') { s += v; k++ } }); return k ? s / k : E.div0 },
  AVERAGEIFS: (a, x) => { let s = 0, k = 0; ifsCore(a, x, a[0], a.slice(1), (v) => { if (typeof v === 'number') { s += v; k++ } }); return k ? s / k : E.div0 },
  SUBTOTAL: (a, x) => {
    const k = nv(a[0], x) % 100, rest = a.slice(1)
    const L: number[] = []; nums(rest, x, (v) => L.push(v), { skipSub: true })
    switch (k) {
      case 1: return L.length ? L.reduce((p, q) => p + q, 0) / L.length : E.div0
      case 2: return L.length
      case 3: return FN.COUNTA(rest, x)
      case 4: return L.length ? Math.max(...L) : 0
      case 5: return L.length ? Math.min(...L) : 0
      case 6: return L.reduce((p, q) => p * q, 1)
      case 9: return L.reduce((p, q) => p + q, 0)
    }
    return E.value
  },
  LARGE: (a, x) => { const L: number[] = []; nums([a[0]], x, (v) => L.push(v)); const k = nv(a[1], x); L.sort((p, q) => q - p); return k >= 1 && k <= L.length ? L[Math.ceil(k) - 1] : E.num },
  SMALL: (a, x) => { const L: number[] = []; nums([a[0]], x, (v) => L.push(v)); const k = nv(a[1], x); L.sort((p, q) => p - q); return k >= 1 && k <= L.length ? L[Math.ceil(k) - 1] : E.num },
  ROUND: (a, x) => roundX(nv(a[0], x), Math.trunc(nv(a[1], x, 0)), 'n'),
  ROUNDUP: (a, x) => roundX(nv(a[0], x), Math.trunc(nv(a[1], x, 0)), 'u'),
  ROUNDDOWN: (a, x) => roundX(nv(a[0], x), Math.trunc(nv(a[1], x, 0)), 'd'),
  TRUNC: (a, x) => roundX(nv(a[0], x), Math.trunc(nv(a[1], x, 0)), 'd'),
  INT: (a, x) => Math.floor(nv(a[0], x)),
  ABS: (a, x) => Math.abs(nv(a[0], x)),
  SIGN: (a, x) => Math.sign(nv(a[0], x)),
  MOD: (a, x) => { const n = nv(a[0], x), d = nv(a[1], x); if (d === 0) return E.div0; return n - d * Math.floor(n / d) },
  POWER: (a, x) => { const r = Math.pow(nv(a[0], x), nv(a[1], x)); return isFinite(r) ? r : E.num },
  SQRT: (a, x) => { const v = nv(a[0], x); return v < 0 ? E.num : Math.sqrt(v) },
  PI: () => Math.PI,
  EXP: (a, x) => Math.exp(nv(a[0], x)),
  LN: (a, x) => { const v = nv(a[0], x); return v <= 0 ? E.num : Math.log(v) },
  LOG10: (a, x) => { const v = nv(a[0], x); return v <= 0 ? E.num : Math.log10(v) },
  LOG: (a, x) => { const v = nv(a[0], x), b = nv(a[1], x, 10); return v <= 0 || b <= 0 || b === 1 ? E.num : Math.log(v) / Math.log(b) },
  CEILING: (a, x) => { const v = nv(a[0], x), s = nv(a[1], x, 1); if (s === 0) return 0; if (v > 0 && s < 0) return E.num; return Math.ceil(r15(v / s)) * s },
  'CEILING.MATH': (a, x) => { const v = nv(a[0], x), s = Math.abs(nv(a[1], x, 1)) || 1; return Math.ceil(r15(v / s)) * s },
  FLOOR: (a, x) => { const v = nv(a[0], x), s = nv(a[1], x, 1); if (s === 0) return E.div0; if (v > 0 && s < 0) return E.num; return Math.floor(r15(v / s)) * s },
  'FLOOR.MATH': (a, x) => { const v = nv(a[0], x), s = Math.abs(nv(a[1], x, 1)) || 1; return Math.floor(r15(v / s)) * s },
  IF: (a, x) => {
    const c = toBool(sv(a[0], x))
    const pick = c ? a[1] : a[2]
    if (!pick) return c ? 0 : false
    if (pick.t === 'miss') return 0
    return evaluate(pick, x)
  },
  IFERROR: (a, x) => { let v: V; try { v = one(ev(a[0], x), x) } catch (e) { if (e instanceof Bail) v = e.v; else throw e } return isErr(v) ? (a[1] ? one(ev(a[1], x), x) ?? 0 : 0) : v },
  IFNA: (a, x) => { let v: V; try { v = one(ev(a[0], x), x) } catch (e) { if (e instanceof Bail) v = e.v; else throw e } return isErr(v) && v.e === '#N/A' ? (a[1] ? one(ev(a[1], x), x) ?? 0 : 0) : v },
  AND: (a, x) => { let r = true, k = 0; for (const n of a) { const v = ev(n, x); if (isRng(v) || isMat(v)) { for (const row of toMat(x.b, v)) for (const e of row) { if (isErr(e)) bail(e); if (typeof e === 'boolean' || typeof e === 'number') { r = r && !!e; k++ } } } else { r = r && toBool(one(v, x)); k++ } } return k ? r : E.value },
  OR: (a, x) => { let r = false, k = 0; for (const n of a) { const v = ev(n, x); if (isRng(v) || isMat(v)) { for (const row of toMat(x.b, v)) for (const e of row) { if (isErr(e)) bail(e); if (typeof e === 'boolean' || typeof e === 'number') { r = r || !!e; k++ } } } else { r = r || toBool(one(v, x)); k++ } } return k ? r : E.value },
  NOT: (a, x) => !toBool(sv(a[0], x)),
  TRUE: () => true,
  FALSE: () => false,
  ISBLANK: (a, x) => { const v = ev(a[0], x); return one(v, x) == null },
  ISNUMBER: (a, x) => { try { return typeof one(ev(a[0], x), x) === 'number' } catch { return false } },
  ISTEXT: (a, x) => { try { return typeof one(ev(a[0], x), x) === 'string' } catch { return false } },
  ISERROR: (a, x) => { try { return isErr(one(ev(a[0], x), x)) } catch (e) { if (e instanceof Bail) return true; throw e } },
  ISERR: (a, x) => { try { const v = one(ev(a[0], x), x); return isErr(v) && v.e !== '#N/A' } catch (e) { if (e instanceof Bail) return e.v.e !== '#N/A'; throw e } },
  ISNA: (a, x) => { try { const v = one(ev(a[0], x), x); return isErr(v) && v.e === '#N/A' } catch (e) { if (e instanceof Bail) return e.v.e === '#N/A'; throw e } },
  N: (a, x) => { const v = one(ev(a[0], x), x); return typeof v === 'number' ? v : v === true ? 1 : isErr(v) ? v : 0 },
  VLOOKUP: (a, x) => {
    const key = sv(a[0], x), m = lookupMat(a[1], x), col = Math.trunc(nv(a[2], x)), approx = a[3] && a[3].t !== 'miss' ? toBool(sv(a[3], x)) : true
    if (col < 1) return E.value; if (col > (m[0]?.length ?? 0)) return E.ref
    const i = findIn(m.map((r) => r[0]), key, approx ? 1 : 0)
    return i < 0 ? E.na : m[i][col - 1] ?? 0
  },
  HLOOKUP: (a, x) => {
    const key = sv(a[0], x), m = lookupMat(a[1], x), row = Math.trunc(nv(a[2], x)), approx = a[3] && a[3].t !== 'miss' ? toBool(sv(a[3], x)) : true
    if (row < 1) return E.value; if (row > m.length) return E.ref
    const i = findIn(m[0] ?? [], key, approx ? 1 : 0)
    return i < 0 ? E.na : m[row - 1][i] ?? 0
  },
  MATCH: (a, x) => {
    const key = sv(a[0], x), m = lookupMat(a[1], x), t = a[2] && a[2].t !== 'miss' ? Math.sign(nv(a[2], x)) : 1
    const L = m.length === 1 ? m[0] : m.map((r) => r[0])
    const i = findIn(L, key, t)
    return i < 0 ? E.na : i + 1
  },
  INDEX: (a, x) => {
    const v = ev(a[0], x), r = Math.trunc(nv(a[1], x, 0)), c = Math.trunc(nv(a[2], x, 0))
    if (isRng(v)) {
      const R = v.r2 - v.r1 + 1, C = v.c2 - v.c1 + 1
      let rr = r, cc = c
      if (R === 1 && a.length === 2) { cc = r; rr = 1 }
      if (rr > R || cc > C || rr < 0 || cc < 0) return E.ref
      return { k: 'rng', s: v.s, r1: rr ? v.r1 + rr - 1 : v.r1, r2: rr ? v.r1 + rr - 1 : v.r2, c1: cc ? v.c1 + cc - 1 : v.c1, c2: cc ? v.c1 + cc - 1 : v.c2 }
    }
    const m = toMat(x.b, v); const rr = m.length === 1 && a.length === 2 ? 1 : r || 1, cc = m.length === 1 && a.length === 2 ? r : c || 1
    return m[rr - 1]?.[cc - 1] ?? E.ref
  },
  CHOOSE: (a, x) => { const k = Math.trunc(nv(a[0], x)); return k >= 1 && k < a.length ? ev(a[k], x) : E.value },
  ROW: (a, x) => { if (!a.length || a[0].t === 'miss') return x.r; const g = rngArg(a[0], x); return g.r1 },
  COLUMN: (a, x) => { if (!a.length || a[0].t === 'miss') return x.c; const g = rngArg(a[0], x); return g.c1 },
  ROWS: (a, x) => { const v = ev(a[0], x); return isRng(v) ? v.r2 - v.r1 + 1 : toMat(x.b, v).length },
  COLUMNS: (a, x) => { const v = ev(a[0], x); return isRng(v) ? v.c2 - v.c1 + 1 : toMat(x.b, v)[0]?.length ?? 1 },
  CONCATENATE: (a, x) => a.map((n) => toStr(sv(n, x))).join(''),
  CONCAT: (a, x) => { let s = ''; for (const n of a) { const v = ev(n, x); if (isRng(v) || isMat(v)) { for (const r of toMat(x.b, v)) for (const e of r) s += toStr(e) } else s += toStr(one(v, x)) } return s },
  LEFT: (a, x) => toStr(sv(a[0], x)).slice(0, Math.max(0, nv(a[1], x, 1))),
  RIGHT: (a, x) => { const s = toStr(sv(a[0], x)), k = Math.max(0, nv(a[1], x, 1)); return k ? s.slice(-k) : '' },
  MID: (a, x) => { const s = toStr(sv(a[0], x)), st = nv(a[1], x), k = nv(a[2], x); if (st < 1 || k < 0) return E.value; return s.substr(st - 1, k) },
  LEN: (a, x) => toStr(sv(a[0], x)).length,
  TRIM: (a, x) => toStr(sv(a[0], x)).replace(/ +/g, ' ').trim(),
  UPPER: (a, x) => toStr(sv(a[0], x)).toUpperCase(),
  LOWER: (a, x) => toStr(sv(a[0], x)).toLowerCase(),
  SUBSTITUTE: (a, x) => { const s = toStr(sv(a[0], x)), o = toStr(sv(a[1], x)), nw = toStr(sv(a[2], x)); if (!o) return s; if (a[3] && a[3].t !== 'miss') { const k = nv(a[3], x); let i = -1; for (let j = 0; j < k; j++) { i = s.indexOf(o, i + 1); if (i < 0) return s } return s.slice(0, i) + nw + s.slice(i + o.length) } return s.split(o).join(nw) },
  REPT: (a, x) => toStr(sv(a[0], x)).repeat(Math.max(0, Math.trunc(nv(a[1], x)))),
  VALUE: (a, x) => { const v = sv(a[0], x); if (typeof v === 'number') return v; const n = parseNumText(toStr(v)); return n == null ? E.value : n },
  TEXT: (a, x) => { const v = sv(a[0], x), f = toStr(sv(a[1], x)); const n = typeof v === 'number' ? v : parseNumText(toStr(v)); return n == null ? toStr(v) : fmtValue(n, f).t },
  TODAY: () => Math.floor(serialNow()),
  NOW: () => serialNow(),
  DATE: (a, x) => { const y = nv(a[0], x), m = nv(a[1], x), d = nv(a[2], x); return toSerial(new Date(Date.UTC(y < 1900 ? y + 1900 : y, m - 1, d))) },
  YEAR: (a, x) => fromSerial(nv(a[0], x)).getUTCFullYear(),
  MONTH: (a, x) => fromSerial(nv(a[0], x)).getUTCMonth() + 1,
  DAY: (a, x) => fromSerial(nv(a[0], x)).getUTCDate(),
  INDIRECT: (a, x) => { const s = toStr(sv(a[0], x)); try { const n = parse(s); if (n.t !== 'ref') return E.ref; return resolveRef(n.ref, x) } catch { return E.ref } },
  OFFSET: (a, x) => {
    const g = rngArg(a[0], x), dr = Math.trunc(nv(a[1], x, 0)), dc = Math.trunc(nv(a[2], x, 0))
    const h = a[3] && a[3].t !== 'miss' ? Math.trunc(nv(a[3], x)) : g.r2 - g.r1 + 1, w = a[4] && a[4].t !== 'miss' ? Math.trunc(nv(a[4], x)) : g.c2 - g.c1 + 1
    const r1 = g.r1 + dr, c1 = g.c1 + dc
    if (r1 < 1 || c1 < 1 || h < 1 || w < 1) return E.ref
    return { k: 'rng', s: g.s, r1, c1, r2: r1 + h - 1, c2: c1 + w - 1 }
  },
}
FN.IFS = (a, x) => { for (let i = 0; i + 1 < a.length; i += 2) if (toBool(sv(a[i], x))) return evaluate(a[i + 1], x); return E.na }
FN.SWITCH = (a, x) => { const v = sv(a[0], x); let i = 1; for (; i + 1 < a.length; i += 2) if (cmp(v, sv(a[i], x)) === 0) return evaluate(a[i + 1], x); return i < a.length ? evaluate(a[i], x) : E.na }
FN.MAXIFS = (a, x) => { let m = -Infinity; ifsCore(a, x, a[0], a.slice(1), (v) => { if (typeof v === 'number') m = Math.max(m, v) }); return m === -Infinity ? 0 : m }
FN.MINIFS = (a, x) => { let m = Infinity; ifsCore(a, x, a[0], a.slice(1), (v) => { if (typeof v === 'number') m = Math.min(m, v) }); return m === Infinity ? 0 : m }
FN.TEXTJOIN = (a, x) => { const d = toStr(sv(a[0], x)), ig = toBool(sv(a[1], x)); const L: string[] = []; for (const n of a.slice(2)) { const v = ev(n, x); for (const r of isRng(v) || isMat(v) ? toMat(x.b, v) : [[one(v, x)]]) for (const e of r) { const t = toStr(e); if (!ig || t !== '') L.push(t) } } return L.join(d) }
FN.XLOOKUP = (a, x) => { const key = sv(a[0], x), L = toMat(x.b, ev(a[1], x)), R = toMat(x.b, ev(a[2], x)); const flat = L.length === 1 ? L[0] : L.map((r) => r[0]); const i = findIn(flat, key, 0); if (i < 0) return a[3] && a[3].t !== 'miss' ? evaluate(a[3], x) : E.na; return L.length === 1 ? R.map((r) => [r[i]]).length === 1 ? R[0][i] : R[0][i] : R[i]?.[0] ?? E.na }
FN['_XLFN.CONCAT'] = FN.CONCAT
export const knownFn = (n: string) => !!FN[n.toUpperCase()]
export const VOLATILE = /\b(INDIRECT|OFFSET|TODAY|NOW|RAND|RANDBETWEEN)\s*\(/i

function findIn(L: V[], key: V, type: number): number {
  if (type === 0) {
    const f = typeof key === 'string' ? crit('=' + key) : null
    for (let i = 0; i < L.length; i++) { const v = L[i]; if (f ? f(v) : cmp(v, key) === 0 && v != null) return i }
    return -1
  }
  // بحث تقريبي (الجدول مترتب): آخر قيمة ≤ (أو ≥ لو -1)
  let best = -1
  for (let i = 0; i < L.length; i++) {
    const v = L[i]; if (v == null || typeof v !== typeof key) continue
    const k = cmp(v, key)
    if (type > 0 ? k <= 0 : k >= 0) best = i; else break
  }
  return best
}

// التواريخ (نظام 1900 بتاع Excel)
const EPOCH = Date.UTC(1899, 11, 30)
export function toSerial(d: Date): number { const s = (d.getTime() - EPOCH) / 86400000; return s < 61 ? s - 1 : s }
export function fromSerial(s: number): Date { return new Date(EPOCH + (s < 61 ? s + 1 : s) * 86400000) }
function serialNow(): number { const d = new Date(); return toSerial(new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()))) }

/** المراجع اللي المعادلة بتعتمد عليها (للحساب الذكي) */
export type Dep = { sheet?: string; sheet2?: string; r1: number; c1: number; r2: number; c2: number }
export function depsOf(n: N, out: Dep[] = [], names?: (n: string) => N | null, seen = new Set<string>()): Dep[] {
  switch (n.t) {
    case 'ref': {
      if (n.ref.ext) break
      const a = n.ref.a, b = n.ref.b ?? a
      out.push({ sheet: n.ref.sheet, sheet2: n.ref.sheet2, r1: a.r ? Math.min(a.r, b.r || a.r) : 1, r2: a.r ? Math.max(a.r, b.r || a.r) : MAXR, c1: a.c ? Math.min(a.c, b.c || a.c) : 1, c2: a.c ? Math.max(a.c, b.c || a.c) : MAXC })
      break
    }
    case 'name': { if (names && !seen.has(n.n)) { seen.add(n.n); const d = names(n.n); if (d) depsOf(d, out, names, seen) } break }
    case 'fn': n.a.forEach((k) => depsOf(k, out, names, seen)); break
    case 'un': case 'pct': depsOf(n.x, out, names, seen); break
    case 'bin': depsOf(n.a, out, names, seen); depsOf(n.b, out, names, seen); break
  }
  return out
}
export { ERRS }
