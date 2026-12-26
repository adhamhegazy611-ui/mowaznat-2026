// لينك ملف المشروع (Google Drive / OneDrive / أي لينك): بيتعرض زرار يفتح الملف
import { api } from './api'

const XL_MIME: Record<string, string> = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xlsm: 'application/vnd.ms-excel.sheet.macroEnabled.12',
  xls: 'application/vnd.ms-excel',
}
/** اسم ملف ينفع على الويندوز والموبايل: من غير الحروف الممنوعة ومن غير مسافات زيادة */
export const safeFileName = (s: string) =>
  s.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'موازنة'

/** بيفتح شيت الموازنة المرفوع: بينزّل الملف. لو فيه title (اسم المشروع) الملف بينزل باسم المشروع
 *  وبنوع Excel مظبوط (xlsx) عشان يفتح على Excel على الموبايل والكمبيوتر */
export async function openSheet(path: string, name?: string | null, title?: string | null) {
  if (title) {
    try {
      const ext = (/\.(xlsx|xlsm|xls)$/i.exec(path)?.[1] || /\.(xlsx|xlsm|xls)$/i.exec(name || '')?.[1] || 'xlsx').toLowerCase()
      const r = await fetch(await api.sheetUrl(path, '', false), { cache: 'no-store' })
      if (!r.ok) throw new Error(String(r.status))
      const blob = new Blob([await r.arrayBuffer()], { type: XL_MIME[ext] || XL_MIME.xlsx })
      const u = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = u
      a.download = safeFileName(title) + '.' + ext
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(u), 60000)
      return
    } catch { /* لو حصلت مشكلة نرجع للطريقة القديمة */ }
  }
  const url = await api.sheetUrl(path, name || '')
  const a = document.createElement('a')
  a.href = url
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  a.remove()
}

/** بيفتح PDF الموازنة في تاب جديد (عرض، مش تنزيل) */
export async function openPdf(path: string, name?: string | null) {
  const w = window.open('', '_blank') // بنفتح التاب الأول عشان المتصفح مايمنعهوش
  try {
    const url = await api.sheetUrl(path, name || '', false)
    if (w) w.location.href = url
    else window.location.href = url
  } catch (e) { if (w) w.close(); throw e }
}

export const isUrl = (v: string) => /^\s*https?:\/\//i.test(v)

export function fileKind(url: string): { tag: string; label: string; cls: string } {
  const u = url.toLowerCase()
  if (/\.pdf(\?|#|$)/.test(u) || u.includes('/pdf')) return { tag: 'PDF', label: 'فتح الملف', cls: 'pdf' }
  if (/\.(xlsx?|xlsm|csv)(\?|#|$)/.test(u) || u.includes('docs.google.com/spreadsheets') || u.includes(':x:'))
    return { tag: 'XLS', label: 'فتح الشيت', cls: 'xls' }
  if (/\.(docx?)(\?|#|$)/.test(u) || u.includes('docs.google.com/document') || u.includes(':w:'))
    return { tag: 'DOC', label: 'فتح الملف', cls: 'doc' }
  return { tag: '↗', label: 'فتح الملف', cls: 'any' }
}
