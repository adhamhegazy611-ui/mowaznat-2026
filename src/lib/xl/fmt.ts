// تنسيق الأرقام زي Excel بالظبط: #,##0 و 0.00 و % والتواريخ والألوان [Red] والأقسام (موجب;سالب;صفر;نص)

export const BUILTIN: Record<number, string> = {
  0: 'General', 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 11: '0.00E+00', 12: '# ?/?', 13: '# ??/??',
  14: 'd/m/yyyy', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'h:mm', 21: 'h:mm:ss', 22: 'd/m/yyyy h:mm',
  37: '#,##0 ;(#,##0)', 38: '#,##0 ;[Red](#,##0)', 39: '#,##0.00;(#,##0.00)', 40: '#,##0.00;[Red](#,##0.00)', 45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mmss.0', 48: '##0.0E+0', 49: '@',
}
const COLORS: Record<string, string> = { red: '#FF0000', blue: '#0000FF', green: '#00FF00', black: '#000000', white: '#FFFFFF', yellow: '#FFFF00', magenta: '#FF00FF', cyan: '#00FFFF' }
const MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const AR = '٠١٢٣٤٥٦٧٨٩'

type Sec = { raw: string; color?: string; cond?: { op: string; v: number }; native: boolean }
const cache = new Map<string, Sec[]>()

function splitSecs(code: string): Sec[] {
  const hit = cache.get(code); if (hit) return hit
  const parts: string[] = []; let cur = '', q = false, br = false
  for (let i = 0; i < code.length; i++) {
    const ch = code[i]
    if (ch === '\\' && !q) { cur += ch + (code[i + 1] ?? ''); i++; continue }
    if (ch === '"') q = !q
    else if (!q && ch === '[') br = true
    else if (!q && ch === ']') br = false
    if (ch === ';' && !q && !br) { parts.push(cur); cur = '' } else cur += ch
  }
  parts.push(cur)
  const secs = parts.map((p): Sec => {
    let color: string | undefined, cond: Sec['cond'], native = false
    const raw = p.replace(/\[([^\]]*)\]/g, (m, inner: string) => {
      const l = inner.toLowerCase()
      if (COLORS[l]) { color = COLORS[l]; return '' }
      if (/^color\d+$/.test(l)) { color = IDX56[+l.slice(5) - 1] ? '#' + IDX56[+l.slice(5) - 1] : undefined; return '' }
      const cm = /^(<=|>=|<>|<|>|=)\s*(-?[\d.]+)$/.exec(inner); if (cm) { cond = { op: cm[1], v: +cm[2] }; return '' }
      if (inner[0] === '$') {
        // [$-2000401] = أرقام عربية (٠١٢٣)؛ [$ج.م.-401] = عملة
        const lm = /^\$([^-]*)-?([0-9A-Fa-f]*)$/.exec(inner)
        if (lm) { const id = parseInt(lm[2] || '0', 16); if ((id & 0xff000000) >> 24 === 2 || (id >>> 24) === 2) native = true; return lm[1] ? '"' + lm[1] + '"' : '' }
        return ''
      }
      if (/^(h+|m+|s+)$/i.test(inner)) return m // [h]:mm مدة
      return ''
    })
    return { raw, color, cond, native }
  })
  cache.set(code, secs)
  return secs
}
const IDX56 = ['000000','FFFFFF','FF0000','00FF00','0000FF','FFFF00','FF00FF','00FFFF','800000','008000','000080','808000','800080','008080','C0C0C0','808080','9999FF','993366','FFFFCC','CCFFFF','660066','FF8080','0066CC','CCCCFF','000080','FF00FF','FFFF00','00FFFF','800080','800000','008080','0000FF','00CCFF','CCFFFF','CCFFCC','FFFF99','99CCFF','FF99CC','CC99FF','FFCC99','3366FF','33CCCC','99CC00','FFCC00','FF9900','FF6600','666699','969696','003366','339966','003300','333300','993300','993366','333399','333333']

const isDateFmt = (s: string) => { const t = s.replace(/"[^"]*"|\\./g, '').replace(/\[[^\]]*\]/g, ''); return /[ydhs]/i.test(t) || (/m/i.test(t) && !/[0#?]/.test(t)) }

/** تقريب زي Excel (النص بيتقرب بعيد عن الصفر) */
function fixed(x: number, d: number): string {
  const p = Math.pow(10, d), y = Math.floor(+(Math.abs(x) * p).toPrecision(15) + 0.5) / p
  return y.toFixed(d)
}
function general(x: number): string {
  if (x === 0) return '0'
  const ax = Math.abs(x)
  if (ax >= 1e11 || ax < 1e-9) {
    let s = x.toExponential(5).replace(/\.?0+e/, 'e')
    s = s.replace(/e([+-])(\d)$/, 'e$10$2').replace('e', 'E')
    return s
  }
  // لحد 11 حرف زي عمود Excel العادي
  const intLen = Math.floor(Math.log10(ax)) + 1
  const dec = Math.max(0, Math.min(10 - Math.max(intLen, 1) - (x < 0 ? 0 : 0), 9))
  let s = fixed(x, dec)
  if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '')
  return (x < 0 ? '-' : '') + s
}

function numPart(v: number, fmt: string): string {
  // v موجب؛ fmt فيه رموز الرقم بس (0 # ? , . E+)
  let f = fmt
  // فاصلة في الآخر = قسمة على 1000
  const tm = /([0#?])(,+)$/.exec(f)
  if (tm) { v /= Math.pow(1000, tm[2].length); f = f.slice(0, tm.index + 1) }
  const em = /[eE]([+-])/.exec(f)
  if (em) {
    const mant = f.slice(0, em.index), expF = f.slice(em.index + 2)
    const dm = /\.([0#?]+)/.exec(mant), d = dm ? dm[1].length : 0
    let e = v === 0 ? 0 : Math.floor(Math.log10(v)); let m = v === 0 ? 0 : v / Math.pow(10, e)
    if (+fixed(m, d) >= 10) { e++; m /= 10 }
    const es = String(Math.abs(e)).padStart(expF.replace(/[^0]/g, '').length || 1, '0')
    return fixed(m, d) + 'E' + (e < 0 ? '-' : em[1] === '+' ? '+' : '') + es
  }
  const dot = f.indexOf('.')
  const ip = dot < 0 ? f : f.slice(0, dot), dp = dot < 0 ? '' : f.slice(dot + 1)
  const dmin = dp.replace(/[^0]/g, '').length, dmax = dp.replace(/[^0#?]/g, '').length
  const s = fixed(v, dmax)
  let [I, D = ''] = s.split('.')
  if (dmax > dmin) { D = D.replace(/0+$/, ''); if (D.length < dmin) D = D.padEnd(dmin, '0') }
  const imin = ip.replace(/[^0]/g, '').length
  if (I === '0' && imin === 0) I = ''
  if (I.length < imin) I = I.padStart(imin, '0')
  if (ip.includes(',') && I) I = I.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  const qd = dp.replace(/[^?]/g, '').length
  if (qd && D.length < dmax) D = D.padEnd(dmax, ' ')
  return I + (dot >= 0 ? '.' + D : '')
}

/** بيبني النص من الكود (النصوص الثابتة + مكان الرقم) — x موجب */
function render(code: string, x: number, isNeg: boolean, autoMinus: boolean): string {
  let out = '', numFmt = '', numAt = -1, pct = 0
  const isNumCh = (c?: string) => c === '0' || c === '#' || c === '?'
  for (let i = 0; i < code.length; i++) {
    const ch = code[i]
    if (ch === '"') { const j = code.indexOf('"', i + 1); out += code.slice(i + 1, j < 0 ? undefined : j); i = j < 0 ? code.length : j; continue }
    if (ch === '\\') { out += code[i + 1] ?? ''; i++; continue }
    if (ch === '_') { out += ' '; i++; continue }
    if (ch === '*') { i++; continue }
    if (ch === '@') continue
    if (ch === '%') { pct++; out += '%'; continue }
    const inNum = numAt >= 0
    if (isNumCh(ch) || ((ch === ',' || ch === '.') && (inNum || isNumCh(code[i + 1]))) || ((ch === 'E' || ch === 'e') && inNum && (code[i + 1] === '+' || code[i + 1] === '-'))) {
      if (numAt < 0) numAt = out.length
      if (ch === 'E' || ch === 'e') { numFmt += 'E' + code[i + 1]; i++; continue }
      numFmt += ch; continue
    }
    out += ch
  }
  if (numAt < 0) return out
  const num = numPart(x * Math.pow(100, pct), numFmt)
  const minus = isNeg && autoMinus ? '-' : ''
  return minus + out.slice(0, numAt) + num + out.slice(numAt)
}

function dateText(x: number, code: string): string {
  const EPOCH = Date.UTC(1899, 11, 30)
  const s = x < 61 ? x + 1 : x
  const ms = Math.round(s * 86400000)
  const d = new Date(EPOCH + ms)
  const Y = d.getUTCFullYear(), M = d.getUTCMonth(), D = d.getUTCDate(), W = d.getUTCDay()
  let h = d.getUTCHours(); const mi = d.getUTCMinutes(), se = d.getUTCSeconds()
  const ampm = /AM\/PM|A\/P/i.test(code)
  let out = ''
  const toks = code.match(/"[^"]*"|\\.|AM\/PM|A\/P|\[h+\]|\[m+\]|\[s+\]|y+|m+|d+|h+|s+|./gi) || []
  let lastH = false
  toks.forEach((t, i) => {
    const l = t.toLowerCase()
    if (t[0] === '"') { out += t.slice(1, -1); return }
    if (t[0] === '\\') { out += t[1]; return }
    if (l === 'am/pm') { out += h < 12 ? 'AM' : 'PM'; return }
    if (l === 'a/p') { out += h < 12 ? 'A' : 'P'; return }
    if (/^\[h+\]$/.test(l)) { out += String(Math.floor(x * 24)); lastH = true; return }
    if (l[0] === 'y') { out += l.length <= 2 ? String(Y % 100).padStart(2, '0') : String(Y); return }
    if (l[0] === 'd') { out += l.length === 1 ? String(D) : l.length === 2 ? String(D).padStart(2, '0') : l.length === 3 ? DAYS[W].slice(0, 3) : DAYS[W]; return }
    if (l[0] === 'h') { const hh = ampm ? (h % 12 || 12) : h; out += l.length === 1 ? String(hh) : String(hh).padStart(2, '0'); lastH = true; return }
    if (l[0] === 's') { out += l.length === 1 ? String(se) : String(se).padStart(2, '0'); return }
    if (l[0] === 'm') {
      const nextS = toks.slice(i + 1).find((q) => /[a-z]/i.test(q))
      const isMin = lastH || (nextS && nextS.toLowerCase()[0] === 's')
      if (isMin && l.length <= 2) { out += l.length === 1 ? String(mi) : String(mi).padStart(2, '0'); lastH = false; return }
      out += l.length === 1 ? String(M + 1) : l.length === 2 ? String(M + 1).padStart(2, '0') : l.length === 3 ? MON[M].slice(0, 3) : l.length === 5 ? MON[M][0] : MON[M]
      return
    }
    out += t
  })
  void h
  return out
}

/** v → النص اللي بيظهر في الخلية + لون التنسيق لو فيه ([Red]) */
export function fmtValue(v: number | string | boolean, code?: string): { t: string; color?: string } {
  code = code || 'General'
  if (typeof v === 'boolean') return { t: v ? 'TRUE' : 'FALSE' }
  const secs = splitSecs(code)
  if (typeof v === 'string') {
    const ts = secs.length >= 4 ? secs[3] : secs.find((s) => s.raw.includes('@'))
    if (!ts) return { t: v }
    return { t: ts.raw.replace(/"([^"]*)"/g, '$1').replace(/\\(.)/g, '$1').replace(/_./g, ' ').replace(/\*./g, '').replace('@', v), color: ts.color }
  }
  if (!isFinite(v)) return { t: '#NUM!' }
  let sec: Sec, x = v, autoMinus = true
  const hasCond = secs.some((s) => s.cond)
  if (hasCond) {
    const test = (s: Sec) => { const c = s.cond!; return c.op === '<' ? v < c.v : c.op === '>' ? v > c.v : c.op === '<=' ? v <= c.v : c.op === '>=' ? v >= c.v : c.op === '=' ? v === c.v : v !== c.v }
    sec = secs.find((s) => s.cond && test(s)) ?? secs.find((s) => !s.cond) ?? secs[0]
    if (sec.cond && sec.cond.op[0] === '<' && v < 0) { x = Math.abs(v); autoMinus = false } else if (v < 0 && sec !== secs[0]) { x = Math.abs(v); autoMinus = false }
  } else if (secs.length === 1 || (v > 0) || (v === 0 && secs.length < 3)) sec = secs[0]
  else if (v < 0) { sec = secs[1] ?? secs[0]; if (secs.length > 1) { x = -v; autoMinus = false } }
  else sec = secs[2]
  let raw = sec.raw.trim() === '' && secs.length > 1 ? '' : sec.raw
  let t: string
  if (/^general$/i.test(raw.trim()) || raw === '') t = raw === '' && secs.length > 1 ? '' : general(x)
  else if (/general/i.test(raw)) t = render(raw.replace(/general/i, '#'), Math.abs(x), x < 0, autoMinus).replace(/#/, general(Math.abs(x)))
  else if (isDateFmt(raw)) t = x < 0 ? '#######' : dateText(x, raw)
  else if (!/[0#?]/.test(raw.replace(/"[^"]*"|\\./g, ''))) t = render(raw, Math.abs(x), x < 0, false)
  else t = render(raw, Math.abs(x), x < 0, autoMinus)
  if (sec.native) t = t.replace(/\d/g, (d) => AR[+d])
  return { t, color: sec.color }
}

export const isDateCode = (code?: string) => !!code && isDateFmt(code.split(';')[0]) && !/^general$/i.test(code)
export const isTextCode = (code?: string) => code === '@'
