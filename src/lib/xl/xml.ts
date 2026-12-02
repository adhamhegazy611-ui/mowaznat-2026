// قارئ XML صغير وسريع (بيشتغل في المتصفح وفي node للاختبار) — كفاية لملفات xlsx
export type XEl = { n: string; a: Record<string, string>; c: XEl[]; t: string }

const ENT: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }
export function unesc(s: string): string {
  if (s.indexOf('&') < 0) return s
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|\w+);/g, (m, e: string) =>
    e[0] === '#' ? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENT[e] ?? m)
}
export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  // حروف التحكم مش مسموحة في XML 1.0
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')

const local = (n: string) => { const i = n.indexOf(':'); return i < 0 ? n : n.slice(i + 1) }
const ATTR = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g

export function attrs(s: string): Record<string, string> {
  const a: Record<string, string> = {}
  if (!s) return a
  ATTR.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = ATTR.exec(s))) a[local(m[1])] = unesc(m[2] ?? m[3] ?? '')
  return a
}

/** بيحوّل نص XML لشجرة (أسماء العناصر من غير البادئة x14: وغيرها) */
export function parseXml(s: string): XEl {
  const root: XEl = { n: '#root', a: {}, c: [], t: '' }
  const st: XEl[] = [root]
  const re = /<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>]*>|([^<]+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(s))) {
    const top = st[st.length - 1]
    if (m[2]) {
      if (m[1]) { if (st.length > 1) st.pop(); continue }
      const el: XEl = { n: local(m[2]), a: attrs(m[3]), c: [], t: '' }
      top.c.push(el)
      if (!m[4]) st.push(el)
    } else if (m[5] != null) top.t += m[5]
    else if (m[6] != null) top.t += unesc(m[6])
  }
  return root
}

export const kid = (e: XEl | undefined, n: string) => e?.c.find((x) => x.n === n)
export const kids = (e: XEl | undefined, n: string) => (e ? e.c.filter((x) => x.n === n) : [])
/** نص العنصر وكل اللي جواه (rich text) */
export function textOf(e?: XEl): string { if (!e) return ''; if (e.n === 't') return e.t; let s = ''; for (const k of e.c) if (k.n !== 'rPh' && k.n !== 'phoneticPr') s += textOf(k); return s }
