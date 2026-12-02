// الحساب: كل خلية معادلة بتتحسب لما حاجة هي معتمدة عليها تتغير (زي Excel بالظبط)
import { type Workbook, type Cell, K, KR, KC } from './book'
import { parse, calcCell, depsOf, shiftFormula, isErr, VOLATILE, type N, type V, type Book, type Dep } from './formula'

type Snap = { cell: Cell | undefined }
export type Change = { s: number; r: number; c: number }

const same = (a: V, b: V) => (isErr(a) && isErr(b) ? a.e === b.e : a === b || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= Math.abs(a) * 1e-14))

export class Engine implements Book {
  wb: Workbook
  private ast = new Map<string, N | null>() // نص المعادلة → الشجرة
  private st: Map<number, number>[] // 0 محتاجة حساب، 1 بتتحسب، 2 جاهزة
  private names = new Map<string, N | null>()
  private rev: { single: Map<string, string[]>; ranges: { s: number; d: Dep & { si: number }; key: string }[]; vol: string[] } | null = null
  /** خلايا اتغيرت قيمتها المحسوبة (عشان الحفظ) */
  changed = new Set<string>()
  /** خلايا المستخدم عدّلها بإيده */
  edited = new Set<string>()
  /** مجموعات المعادلات المشتركة اللي اتكسرت (اتعدل أولها) */
  brokenShared = new Set<string>()

  constructor(wb: Workbook) {
    this.wb = wb
    this.st = wb.sheets.map((sh) => { const m = new Map<number, number>(); for (const [k, c] of sh.cells) if (c.f && !c.ext) m.set(k, 2); return m })
  }

  // ---- واجهة Book للمعادلات ----
  sheetIdx(name: string) { const n = name.toLowerCase(); return this.wb.sheets.findIndex((s) => s.name.toLowerCase() === n) }
  dims(s: number) { const sh = this.wb.sheets[s]; return { r: sh.maxR, c: sh.maxC } }
  formula(s: number, r: number, c: number) { return this.wb.sheets[s]?.cells.get(K(r, c))?.f }
  name(n: string, s: number): N | null {
    const key = s + '|' + n.toLowerCase()
    if (this.names.has(key)) return this.names.get(key)!
    const d = this.wb.names.find((x) => x.name.toLowerCase() === n.toLowerCase() && x.local === s) ?? this.wb.names.find((x) => x.name.toLowerCase() === n.toLowerCase() && x.local == null)
    let a: N | null = null
    if (d) { try { a = parse(d.ref) } catch { a = null } }
    this.names.set(key, a)
    return a
  }
  parsed(f: string): N | null {
    if (this.ast.has(f)) return this.ast.get(f)!
    let n: N | null = null
    try { n = parse(f) } catch { n = null }
    this.ast.set(f, n)
    return n
  }
  get(s: number, r: number, c: number): V {
    const sh = this.wb.sheets[s]; if (!sh) return null
    const k = K(r, c), cell = sh.cells.get(k)
    if (!cell) return null
    const m = this.st[s], st = m.get(k)
    if (st === 0) this.compute(s, k, cell)
    return cell.v
  }
  private compute(s: number, k: number, cell: Cell) {
    const m = this.st[s]
    m.set(k, 1)
    const n = cell.f ? this.parsed(cell.f) : null
    let v: V
    if (!n) v = { e: '#NAME?' }
    else v = calcCell(n, { s, r: KR(k), c: KC(k), arr: cell.ft === 'array', b: this })
    if (m.get(k) === 1) { // لو مفيش دوران
      if (!same(v, cell.v)) { cell.v = v; this.changed.add(s + ':' + k) }
      m.set(k, 2)
    }
  }

  // ---- الحساب الذكي ----
  private buildRev() {
    const single = new Map<string, string[]>(), ranges: { s: number; d: Dep & { si: number }; key: string }[] = [], vol: string[] = []
    this.wb.sheets.forEach((sh, s) => {
      for (const [k, c] of sh.cells) {
        if (!c.f || c.ext) continue
        const key = s + ':' + k
        if (VOLATILE.test(c.f)) vol.push(key)
        const n = this.parsed(c.f); if (!n) continue
        for (const d of depsOf(n, [], (nm) => this.name(nm, s))) {
          const s1 = d.sheet == null ? s : this.sheetIdx(d.sheet), s2 = d.sheet2 != null ? this.sheetIdx(d.sheet2) : s1
          if (s1 < 0 || s2 < 0) continue
          for (let si = Math.min(s1, s2); si <= Math.max(s1, s2); si++) {
            if (d.r1 === d.r2 && d.c1 === d.c2) { const kk = si + ':' + K(d.r1, d.c1); const L = single.get(kk); if (L) L.push(key); else single.set(kk, [key]) }
            else ranges.push({ s: si, d: { ...d, si }, key })
          }
        }
      }
    })
    this.rev = { single, ranges, vol }
  }
  private invalidate(src: Change[]) {
    if (!this.rev) this.buildRev()
    const R = this.rev!, seen = new Set<string>(), q: string[] = []
    const push = (key: string) => { if (seen.has(key)) return; seen.add(key); q.push(key) }
    const fromCell = (s: number, r: number, c: number) => {
      for (const key of R.single.get(s + ':' + K(r, c)) ?? []) push(key)
      for (const x of R.ranges) if (x.s === s && r >= x.d.r1 && r <= x.d.r2 && c >= x.d.c1 && c <= x.d.c2) push(x.key)
    }
    for (const ch of src) fromCell(ch.s, ch.r, ch.c)
    for (const v of R.vol) push(v)
    while (q.length) {
      const key = q.pop()!, [s, k] = key.split(':').map(Number)
      this.st[s].set(k, 0)
      fromCell(s, KR(k), KC(k))
    }
    return [...seen]
  }
  /** بيحسب كل اللي محتاج حساب؛ بيرجع الخلايا اللي قيمتها اتغيرت */
  private flush(keys: string[]): Change[] {
    const before = new Map<string, V>()
    for (const key of keys) { const [s, k] = key.split(':').map(Number); before.set(key, this.wb.sheets[s].cells.get(k)?.v ?? null) }
    for (const key of keys) { const [s, k] = key.split(':').map(Number); const c = this.wb.sheets[s].cells.get(k); if (c && this.st[s].get(k) === 0) this.compute(s, k, c) }
    const out: Change[] = []
    for (const key of keys) { const [s, k] = key.split(':').map(Number); if (!same(before.get(key)!, this.wb.sheets[s].cells.get(k)?.v ?? null)) out.push({ s, r: KR(k), c: KC(k) }) }
    return out
  }
  /** إعادة حساب كامل (للاختبار) */
  recalcAll(): Change[] {
    const keys: string[] = []
    this.wb.sheets.forEach((sh, s) => { for (const [k, c] of sh.cells) if (c.f && !c.ext) { this.st[s].set(k, 0); keys.push(s + ':' + k) } })
    return this.flush(keys)
  }

  snapshot(s: number, r: number, c: number): Snap { const c0 = this.wb.sheets[s].cells.get(K(r, c)); return { cell: c0 ? { ...c0 } : undefined } }

  /** بيكتب في الخلية: معادلة (=...) أو رقم أو نص — وبيرجع الخلايا اللي اتغيرت */
  setInput(s: number, r: number, c: number, text: string, opts: { asText?: boolean } = {}): { ok: true; changes: Change[] } | { ok: false; err: string } {
    const sh = this.wb.sheets[s], k = K(r, c), old = sh.cells.get(k)
    if (old?.part || (old?.ft === 'array')) return { ok: false, err: 'الخلية دي جزء من معادلة مصفوفة — مينفعش تتعدل لوحدها' }
    const cell: Cell = { v: null, s: old?.s ?? this.defStyle(s, r, c) }
    const t = text
    if (!opts.asText && t.startsWith('=') && t.length > 1) {
      let n: N
      try { n = parse(t) } catch (e) { return { ok: false, err: 'المعادلة فيها غلط: ' + (e as Error).message } }
      cell.f = t.slice(1).trim()
      this.ast.set(cell.f, n)
      if (/\[\d+\]/.test(cell.f.replace(/"[^"]*"/g, ''))) cell.ext = true
    } else if (t === '') cell.v = null
    else if (!opts.asText) {
      const num = parseInput(t)
      cell.v = num != null ? num : /^(true|false)$/i.test(t.trim()) ? t.trim().toUpperCase() === 'TRUE' : t
    } else cell.v = t
    return this.put(s, r, c, cell, old)
  }
  /** بيرجّع خلية لحالتها القديمة (للتراجع) */
  restore(s: number, r: number, c: number, snap: Snap) { return this.put(s, r, c, snap.cell ? { ...snap.cell } : undefined, this.wb.sheets[s].cells.get(K(r, c))) }

  private put(s: number, r: number, c: number, cell: Cell | undefined, old: Cell | undefined): { ok: true; changes: Change[] } {
    const sh = this.wb.sheets[s], k = K(r, c)
    if (old?.ft === 'shared' && old.si != null) {
      // أول المجموعة اتعدل → باقي المجموعة لازم تتكتب صريحة وقت الحفظ
      const isMaster = old.f != null && [...sh.cells.entries()].some(([kk, x]) => kk !== k && x.ft === 'shared' && x.si === old.si)
      if (isMaster) this.brokenShared.add(s + ':' + old.si)
    }
    if (cell && cell.v == null && !cell.f && !cell.s) sh.cells.delete(k); else if (cell) sh.cells.set(k, cell); else sh.cells.delete(k)
    if (r > sh.maxR) sh.maxR = r
    if (c > sh.maxC) sh.maxC = c
    this.edited.add(s + ':' + k)
    this.changed.delete(s + ':' + k)
    this.rev = null
    if (cell?.f && !cell.ext) { this.st[s].set(k, 0); this.compute(s, k, cell) } else this.st[s].delete(k)
    const keys = this.invalidate([{ s, r, c }])
    const ch = this.flush(keys)
    return { ok: true, changes: [{ s, r, c }, ...ch] }
  }
  private defStyle(s: number, r: number, c: number): number {
    const sh = this.wb.sheets[s]
    const ri = sh.rows.get(r); if (ri?.s != null) return ri.s
    const ci = sh.cols.find((x) => c >= x.min && c <= x.max); return ci?.s ?? 0
  }
  /** نسخ معادلة لخلية تانية (المراجع بتتحرك) */
  static shift(f: string, dr: number, dc: number) { return shiftFormula(f, dr, dc) }
}

/** تحويل اللي المستخدم كتبه لرقم: 1,234.5 و 15% و (500) والأرقام العربية */
export function parseInput(t: string): number | null {
  let s = t.trim().replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/٫/g, '.').replace(/٬/g, ',')
  if (!s) return null
  let pct = false; if (s.endsWith('%')) { pct = true; s = s.slice(0, -1).trim() }
  let neg = false; if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1) }
  if (!/^[-+]?(\d{1,3}(,\d{3})+|\d+)?(\.\d+)?([eE][-+]?\d+)?$/.test(s) || !/\d/.test(s)) return null
  let v = parseFloat(s.replace(/,/g, '')); if (isNaN(v)) return null
  if (neg) v = -v; if (pct) v /= 100
  return v
}
