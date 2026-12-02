// الحفظ في نفس ملف الإكسيل: بنغيّر الخلايا اللي اتعدلت بس، وكل حاجة تانية في الملف بتفضل زي ما هي
import { type Cell, K, KR, KC } from './book'
import type { Engine } from './calc'
import { esc } from './xml'
import { addr, isErr, type V } from './formula'

function vPart(v: V): { t: string; v: string } {
  if (v == null) return { t: '', v: '' }
  if (typeof v === 'number') return { t: '', v: '<v>' + (isFinite(v) ? String(v) : '0') + '</v>' }
  if (typeof v === 'boolean') return { t: ' t="b"', v: '<v>' + (v ? 1 : 0) + '</v>' }
  if (isErr(v)) return { t: ' t="e"', v: '<v>' + esc(v.e) + '</v>' }
  return { t: ' t="str"', v: '<v>' + esc(v) + '</v>' }
}
/** خلية كاملة جديدة */
function cellXml(r: number, c: number, cell: Cell | undefined): string {
  if (!cell) return ''
  const s = cell.s ? ' s="' + cell.s + '"' : ''
  if (cell.f != null) { const p = vPart(cell.v); return '<c r="' + addr(r, c) + '"' + s + p.t + '><f>' + esc(cell.f) + '</f>' + p.v + '</c>' }
  const v = cell.v
  if (v == null) return s ? '<c r="' + addr(r, c) + '"' + s + '/>' : ''
  if (typeof v === 'string') return '<c r="' + addr(r, c) + '"' + s + ' t="inlineStr"><is><t xml:space="preserve">' + esc(v) + '</t></is></c>'
  const p = vPart(v); return '<c r="' + addr(r, c) + '"' + s + p.t + '>' + p.v + '</c>'
}
/** معادلة اتحسبت من جديد: نغيّر القيمة بس ونسيب المعادلة زي ما هي */
function valueOnly(orig: string, v: V): string {
  const m = /^<c\b([^>]*?)(\/?)>([\s\S]*)$/.exec(orig); if (!m) return orig
  const at = m[1].replace(/\s+t="[^"]*"/, ''), p = vPart(v)
  let inner = m[2] ? '' : m[3].replace(/<\/c>\s*$/, '')
  inner = inner.replace(/<v>[\s\S]*?<\/v>|<v\/>/, '').replace(/<is>[\s\S]*?<\/is>/, '')
  const fEnd = inner.search(/<\/f>|<f\b[^>]*\/>/)
  if (fEnd >= 0) { const close = inner.indexOf('>', fEnd) + 1; inner = inner.slice(0, close) + p.v + inner.slice(close) } else inner = p.v + inner
  return '<c' + at + p.t + '>' + inner + '</c>'
}

type Job = { full: Map<number, true>; val: Map<number, true> }

export async function buildXlsx(eng: Engine): Promise<Uint8Array> {
  const wb = eng.wb, zip = wb.zip
  const jobs = new Map<number, Job>()
  const job = (s: number) => { let j = jobs.get(s); if (!j) { j = { full: new Map(), val: new Map() }; jobs.set(s, j) } return j }
  for (const key of eng.edited) { const [s, k] = key.split(':').map(Number); job(s).full.set(k, true) }
  for (const key of eng.changed) { const [s, k] = key.split(':').map(Number); if (!job(s).full.has(k)) job(s).val.set(k, true) }
  for (const g of eng.brokenShared) {
    const [s, si] = g.split(':').map(Number)
    for (const [k, c] of wb.sheets[s].cells) if (c.ft === 'shared' && c.si === si) { job(s).full.set(k, true); job(s).val.delete(k) }
  }
  let anyFormula = false
  for (const [s, j] of jobs) {
    const sh = wb.sheets[s]
    let x = await zip.file(sh.path)!.async('string')
    const sdOpen = /<sheetData\b[^>]*?(\/?)>/.exec(x)
    if (!sdOpen) continue
    let data = '', a = sdOpen.index + sdOpen[0].length, b = a
    if (!sdOpen[1]) { b = x.indexOf('</sheetData>', a); data = x.slice(a, b) }
    // الصفوف الموجودة
    const rows: { r: number; open: string; body: string | null }[] = []
    const rowRe = /<row\b([^>]*?)(\/?)>([\s\S]*?)(?:<\/row>|(?=<row\b)|$)/g
    let m: RegExpExecArray | null, auto = 0
    while ((m = rowRe.exec(data))) {
      if (!m[0]) { rowRe.lastIndex++; continue }
      const rm = /\br="(\d+)"/.exec(m[1]); const r = rm ? +rm[1] : auto + 1; auto = r
      rows.push({ r, open: '<row' + m[1] + '>', body: m[2] ? null : m[3] })
    }
    const want = new Map<number, number[]>()
    for (const k of [...j.full.keys(), ...j.val.keys()]) { const r = KR(k); const L = want.get(r); if (L) L.push(k); else want.set(r, [k]) }
    const byR = new Map(rows.map((x, i) => [x.r, i]))
    for (const [r, keys] of want) {
      let i = byR.get(r)
      if (i == null) { rows.push({ r, open: '<row r="' + r + '">', body: '' }); i = rows.length - 1; byR.set(r, i) }
      const row = rows[i]
      const cells: { c: number; xml: string }[] = []
      const cellRe = /<c\b[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g
      let cm: RegExpExecArray | null, ca = 0
      while ((cm = cellRe.exec(row.body ?? ''))) {
        const am = /^<c\b[^>]*?\br="([A-Z]+)(\d+)"/.exec(cm[0])
        let c = ca + 1
        if (am) { c = 0; for (const ch of am[1]) c = c * 26 + ch.charCodeAt(0) - 64 }
        ca = c; cells.push({ c, xml: cm[0] })
      }
      for (const k of keys) {
        const c = KC(k), cell = sh.cells.get(k), idx = cells.findIndex((q) => q.c === c)
        let xml: string
        if (j.full.has(k)) { xml = cellXml(r, c, cell); if (cell?.f) anyFormula = true }
        else xml = idx >= 0 ? valueOnly(cells[idx].xml, cell?.v ?? null) : cellXml(r, c, cell)
        if (idx >= 0) { if (xml) cells[idx].xml = xml; else cells.splice(idx, 1) }
        else if (xml) cells.push({ c, xml })
      }
      cells.sort((p, q) => p.c - q.c)
      // نشيل spans القديمة عشان مايبقاش فيها تعارض
      row.open = row.open.replace(/\s+spans="[^"]*"/, '')
      row.body = cells.map((q) => q.xml).join('')
    }
    rows.sort((p, q) => p.r - q.r)
    const nd = rows.map((q) => (q.body == null ? q.open.replace(/>$/, '/>') : q.open + q.body + '</row>')).join('')
    x = sdOpen[1] ? x.slice(0, sdOpen.index) + '<sheetData>' + nd + '</sheetData>' + x.slice(a) : x.slice(0, a) + nd + x.slice(b)
    x = x.replace(/<dimension ref="[^"]*"\/>/, '<dimension ref="A1:' + addr(Math.max(1, sh.maxR), Math.max(1, sh.maxC)) + '"/>')
    zip.file(sh.path, x)
    for (const k of j.full.keys()) { const c = sh.cells.get(k); if (c && c.ft === 'shared') { c.ft = undefined; c.si = undefined } }
  }
  // Excel يعيد الحساب أول ما يفتح الملف، ونشيل calcChain (بيتعمل من جديد)
  let wx = await zip.file(wb.wbPath)!.async('string')
  if (/<calcPr\b/.test(wx)) wx = wx.replace(/<calcPr\b([^>]*?)(\/?)>/, (_m, at: string, sl: string) => '<calcPr' + at.replace(/\s+fullCalcOnLoad="[^"]*"/, '') + ' fullCalcOnLoad="1"' + sl + '>')
  else if (/<\/definedNames>/.test(wx)) wx = wx.replace('</definedNames>', '</definedNames><calcPr fullCalcOnLoad="1"/>')
  else wx = wx.replace(/<\/sheets>/, '</sheets><calcPr fullCalcOnLoad="1"/>')
  zip.file(wb.wbPath, wx)
  if (anyFormula || true) {
    const cc = Object.keys(zip.files).find((p) => /(^|\/)calcChain\.xml$/i.test(p))
    if (cc) {
      zip.remove(cc)
      const relP = wb.wbPath.replace(/([^/]+)$/, '_rels/$1.rels')
      const rx = await zip.file(relP)?.async('string'); if (rx) zip.file(relP, rx.replace(/<Relationship\b[^>]*calcChain[^>]*\/>/g, ''))
      const ct = await zip.file('[Content_Types].xml')?.async('string'); if (ct) zip.file('[Content_Types].xml', ct.replace(/<Override\b[^>]*calcChain[^>]*\/>/g, ''))
    }
  }
  const out = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 6 } })
  eng.edited.clear(); eng.changed.clear(); eng.brokenShared.clear()
  return out
}
export { K }
