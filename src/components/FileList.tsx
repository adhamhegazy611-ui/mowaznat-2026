// ملفات كتير لكل مشروع: شيتات موازنة إضافية، PDF، تحليل السعر — رفع أكتر من ملف مرة واحدة، فتح، شيل
import { useEffect, useRef, useState } from 'react'
import type { ProjectFile, FileKind } from '../lib/types'
import { api } from '../lib/api'
import { openPdf } from '../lib/files'
import { viewSheet, openSheetEditable } from './SheetViewer'
import { cropPdf } from './PdfCrop'
import { printPdfA3 } from '../lib/printPdf'
import { viewPriceAnalysis } from './PriceAnalysis'

export type Pending = { id: number; k: FileKind; f: File }
const XLS = /\.(xlsx|xlsm|xls|xlsb|csv)$/i
export const KIND: Record<FileKind, { label: string; hint: string; accept: string; ok: RegExp; tag: string; cls: string; add: string; none: string }> = {
  sheet: { label: 'شيتات موازنة إضافية', hint: 'لو الموازنة أكتر من شيت — بتظهر جنب «فتح الشيت»', accept: '.xlsx,.xlsm,.xls,.xlsb,.csv', ok: XLS, tag: 'XLS', cls: 'xls', add: '+ إضافة شيتات', none: 'مفيش شيتات إضافية' },
  pdf: { label: 'PDF الموازنة', hint: 'نسخ PDF من الموازنة — تقدر ترفع أكتر من ملف', accept: '.pdf,application/pdf', ok: /\.pdf$/i, tag: 'PDF', cls: 'pdf', add: '+ إضافة PDF', none: 'مفيش PDF مرفوع' },
  pa: { label: 'تحليل السعر', hint: 'شيتات Excel لتحليل سعر المشروع — للعرض بس، محدش يقدر يعدّل فيها', accept: '.xlsx,.xlsm,.xls,.xlsb,.csv', ok: XLS, tag: 'XLS', cls: 'xls', add: '+ إضافة تحليل سعر', none: 'مفيش تحليل سعر مرفوع' },
}

/** فتح ملف (عرض بس) */
export function openFile(f: ProjectFile, canDl: boolean) {
  if (f.k === 'pdf') return openPdf(f.p, f.n)
  if (f.k === 'pa') { viewPriceAnalysis(f.p, f.n, canDl); return Promise.resolve() }
  if (canDl) openSheetEditable(f.p, f.n); else viewSheet(f.p, f.n)
  return Promise.resolve()
}

/** زرار يطبع PDF الموازنة على A3 على طول */
function PrintA3({ f, onErr }: { f: ProjectFile; onErr: (m: string) => void }) {
  const [t, setT] = useState('')
  return (
    <button type="button" className="btn small no-print" disabled={!!t} title={'طباعة ' + f.n + ' على ورقة A3'} aria-label={'طباعة ' + f.n + ' على ورقة A3'}
      style={{ whiteSpace: 'nowrap', height: 28 }}
      onClick={(e) => {
        e.preventDefault(); e.stopPropagation(); setT('⏳')
        printPdfA3(f.p, f.n, (k, n) => setT(n > 1 ? `⏳ ${k}/${n}` : '⏳')).catch((x) => onErr('تعذّرت الطباعة: ' + (x as Error).message)).finally(() => setT(''))
      }}>{t || '🖨️ A3'}</button>
  )
}

let seq = 1
export default function FileList({ kind, files, pending, ro, setFiles, setPending, setErr }: {
  kind: FileKind
  files: ProjectFile[] // الموجودة (من غير اللي اتشالت)
  pending: Pending[]
  ro: boolean
  setFiles: (f: ProjectFile[]) => void // بيشيل ملف موجود
  setPending: (p: Pending[]) => void
  setErr: (e: string) => void
}) {
  const K = KIND[kind]
  const mine = files.filter((f) => f.k === kind), adds = pending.filter((p) => p.k === kind)
  const pick = (list: FileList | null) => {
    const fs = [...(list || [])]
    const bad = fs.find((f) => !K.ok.test(f.name)); if (bad) return setErr('«' + bad.name + '» نوعه مش مناسب هنا')
    const big = fs.find((f) => f.size > 50 * 1024 * 1024); if (big) return setErr('«' + big.name + '» أكبر من 50 ميجا')
    setErr('')
    setPending([...pending, ...fs.map((f) => ({ id: seq++, k: kind, f }))])
  }
  const crop = async (src: File | ProjectFile) => {
    try {
      setErr('')
      let bytes: File | ArrayBuffer, nm: string
      if (src instanceof File) { bytes = src; nm = src.name }
      else { const r = await fetch(await api.sheetUrl(src.p, src.n || '', false)); if (!r.ok) throw new Error('مقدرتش أجيب الـ PDF'); bytes = await r.arrayBuffer(); nm = src.n || 'موازنة.pdf' }
      const out = await cropPdf(bytes, nm); if (!out) return
      if (src instanceof File) setPending(pending.map((p) => (p.f === src ? { ...p, f: out } : p)))
      else { setFiles(files.filter((x) => x !== src)); setPending([...pending, { id: seq++, k: kind, f: out }]) }
    } catch (x) { setErr((x as Error).message) }
  }
  return (
    <div className="field wide">
      <div className="lab">{K.label}<span className="x">{K.hint}</span></div>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
        {!mine.length && !adds.length && <span style={{ color: 'var(--ink-3)', fontSize: 13 }}>{K.none}</span>}
        {mine.map((f) => (
          <span key={f.p} style={{ display: 'inline-flex', gap: 2, alignItems: 'center' }}>
            <a className={'file-link ' + K.cls} href="#" title={'فتح ' + f.n}
              onClick={(e) => { e.preventDefault(); openFile(f, !ro).catch((x) => setErr((x as Error).message)) }}>
              <span className="fi">{K.tag}</span>{f.n}
            </a>
            {kind === 'pdf' && <PrintA3 f={f} onErr={setErr} />}
            {!ro && kind === 'pdf' && <button type="button" className="btn small" title="قص" onClick={() => void crop(f)}>✂️</button>}
            {!ro && <button type="button" className="btn small" title="شيل الملف (لما تحفظ)" onClick={() => setFiles(files.filter((x) => x !== f))}>✕</button>}
          </span>
        ))}
        {adds.map((p) => (
          <span key={p.id} style={{ display: 'inline-flex', gap: 2, alignItems: 'center' }}>
            <span className={'file-link ' + K.cls}><span className="fi">{K.tag}</span>{p.f.name} — هيترفع لما تحفظ</span>
            {kind === 'pdf' && <button type="button" className="btn small" title="قص" onClick={() => void crop(p.f)}>✂️</button>}
            <button type="button" className="btn small" title="إلغاء" onClick={() => setPending(pending.filter((x) => x !== p))}>✕</button>
          </span>
        ))}
        {!ro && (
          <label className="btn small" style={{ cursor: 'pointer' }}>
            {K.add}
            <input type="file" hidden multiple accept={K.accept} onChange={(e) => { pick(e.target.files); e.target.value = '' }} />
          </label>
        )}
      </div>
    </div>
  )
}

/** في الجدول: زرار لكل نوع؛ لو أكتر من ملف بيفتح قايمة صغيرة */
export function FilesChip({ kind, files, canDl, label, onErr }: { kind: FileKind; files: ProjectFile[]; canDl: boolean; label: string; onErr: (m: string) => void }) {
  const K = KIND[kind]
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!open) return
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h)
  }, [open])
  if (!files.length) return null
  const go = (f: ProjectFile) => { setOpen(false); openFile(f, canDl).catch((x) => onErr((x as Error).message)) }
  return (
    <span ref={ref} style={{ position: 'relative', display: 'inline-flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' }}>
      <a className={'file-link ' + K.cls} href="#" title={files.map((f) => f.n).join('\n')}
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); if (files.length === 1) go(files[0]); else setOpen(!open) }}>
        <span className="fi">{K.tag}</span>{label}{files.length > 1 ? ' (' + files.length + ')' : ''}
      </a>
      {kind === 'pdf' && files.length === 1 && <PrintA3 f={files[0]} onErr={onErr} />}
      {open && (
        <div onClick={(e) => e.stopPropagation()} style={{ position: 'absolute', zIndex: 50, top: '100%', insetInlineStart: 0, marginTop: 4, background: 'var(--card, #fff)', border: '1px solid var(--line, #dfe5e1)', borderRadius: 10, boxShadow: '0 6px 20px rgba(0,0,0,.15)', padding: 4, minWidth: 220, maxWidth: 360 }}>
          {files.map((f) => (
            <div key={f.p} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <a href="#" onClick={(e) => { e.preventDefault(); go(f) }}
                style={{ flex: 1, minWidth: 0, display: 'block', padding: '6px 8px', borderRadius: 6, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontSize: 13 }}>{f.n}</a>
              {kind === 'pdf' && <PrintA3 f={f} onErr={onErr} />}
            </div>
          ))}
        </div>
      )}
    </span>
  )
}
