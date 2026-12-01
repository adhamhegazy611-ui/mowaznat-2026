// /api/soil — قراءة تقرير التربة (توصيات الإحلال) بالذكاء الاصطناعي — Google Gemini (الرصيد المجاني، من غير كارت)
// GET               → هل المفتاح متركّب
// POST { pages:[{n, img}] } → توصيات الإحلال من الصفحات (صور JPEG base64)
const URL_ = 'https://qadrtqtydtgzachfzpqw.supabase.co';
const ANON = 'sb_publishable_YWBHuhE3Eb3Qs9VkOP1jEA_335B_9SB';
const GM = 'https://generativelanguage.googleapis.com/v1beta/models/';
// الأدق الأول؛ لو حد اليوم بتاعه خلص (429) بنكمّل على اللي بعده
const MODELS = (process.env.SOIL_MODELS || 'gemini-3.8-flash,gemini-3.6-flash,gemini-2.5-flash').split(',');

async function isUser(token) {
  try {
    const r = await fetch(URL_ + '/rest/v1/rpc/is_qt_user', { method: 'POST', headers: { apikey: ANON, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: '{}' });
    return r.ok && (await r.json()) === true;
  } catch (e) { return false; }
}
const msg = (j) => (j && j.error && (j.error.message || (typeof j.error === 'string' ? j.error : ''))) || '';

const SYSTEM = `أنت مهندس جيوتقني بتقرا تقرير استشاري تربة (ميكانيكا تربة وأساسات) لمشروع طرق. التقرير ممكن يكون عربي أو إنجليزي أو الاتنين، وصفحاته صور (ممكن سكانر).
المطلوب: توصيات الإحلال (إحلال / استبدال التربة / replacement / soil replacement / over-excavation and backfill / substitution) بالظبط زي ما الاستشاري كاتبها.
قواعد صارمة:
- كل معلومة لازم تكون من التقرير نفسه. ممنوع التخمين أو الإضافة من عندك. لو حاجة مش مكتوبة حط null واكتبها في "uncertain".
- "quote" = الجملة/الجمل من التقرير حرفياً بلغتها الأصلية (من غير ترجمة ولا تلخيص).
- فرّق بين "عمق الحفر/الإزالة" (excavation_depth_m) و"سمك طبقة الإحلال" (replacement_thickness_m) — ممكن يكونوا مختلفين. الأرقام بالمتر (لو مكتوب بالسنتيمتر حوّل). الأرقام العربية (٠١٢٣٤٥٦٧٨٩) و(٫ ،) حوّلها صح: «٠,٥٠» = 0.50 و«١,٠٠» = 1.00.
- الستيشنات بصيغة 2+500. لو الإحلال على كامل الطريق أو مكان مش بستيشنات اكتب ده في location_note وسيب from/to = null.
- لو فيه أكتر من توصية (مناطق أو أنواع مختلفة) كل واحدة في عنصر لوحدها.
- soil_type بالعربي ومختصر وواضح للمهندس (زي: «تربة زلطية رملية A-1-a / A-1-b»، «سن متدرج 1:2 بدبش»). soil_type_original = حرفياً من التقرير.
- page = رقم الصفحة زي ما هو مكتوب جنب الصورة («صفحة N»).
- box = مكان الجملة في صورة الصفحة [x0,y0,x1,y1] من 0 لـ 1000 (من فوق شمال)، أو null لو مش متأكد.
- لو مفيش توصية إحلال خالص: found=false.
رجّع JSON بس من غير أي كلام تاني، بالشكل ده:
{"found":true,"project":"","consultant":"","report_date":"","recommendations":[{"soil_type":"","soil_type_original":"","alternatives":"","replacement_thickness_m":null,"excavation_depth_m":null,"depth_reference":"","from_station":null,"to_station":null,"location_note":"","compaction":"","condition":"","page":1,"quote":"","box":null}],"other_notes":[""],"uncertain":[""]}`;

function parseJSON(t) {
  const s = String(t || ''), a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(s.slice(a, b + 1)); } catch (e) { return null; }
}

async function ask(key, model, pages, name) {
  const parts = [{ text: 'تقرير: ' + String(name || '').slice(0, 120) + ' — عدد الصفحات المرفقة ' + pages.length }];
  pages.forEach((p) => {
    parts.push({ text: '— صفحة ' + p.n + ' —' });
    if (p.img) parts.push({ inline_data: { mime_type: 'image/jpeg', data: p.img } });
    if (p.text) parts.push({ text: String(p.text).slice(0, 20000) });
  });
  const r = await fetch(GM + model + ':generateContent', {
    method: 'POST',
    headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ systemInstruction: { parts: [{ text: SYSTEM }] }, contents: [{ role: 'user', parts }], generationConfig: { temperature: 0, responseMimeType: 'application/json', maxOutputTokens: 8000 } }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(msg(j) || 'HTTP ' + r.status); e.status = r.status; throw e; }
  const c = j.candidates && j.candidates[0], u = j.usageMetadata || {};
  const txt = ((c && c.content && c.content.parts) || []).filter((x) => !x.thought).map((x) => x.text || '').join('');
  return { result: parseJSON(txt), usage: { in: u.promptTokenCount || 0, out: u.candidatesTokenCount || 0 }, model };
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token || !(await isUser(token))) return res.status(401).json({ error: 'unauthorized' });
  const key = process.env.GEMINI_API_KEY || '';
  if (req.method === 'GET') return res.status(200).json({ ready: !!key, models: MODELS });
  if (!key) return res.status(500).json({ error: 'no-key' });
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });

  let body = req.body; if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  const pages = ((body && body.pages) || []).filter((p) => p && (typeof p.img === 'string' || typeof p.text === 'string')).slice(0, 60)
    .map((p) => ({ n: +p.n || 0, img: typeof p.img === 'string' && /^[A-Za-z0-9+/=]+$/.test(p.img) ? p.img : null, text: typeof p.text === 'string' ? p.text : null }));
  if (!pages.length) return res.status(400).json({ error: 'no pages' });

  let last = null, limited = [];
  for (const model of MODELS) {
    try {
      const out = await ask(key, model, pages, body.name);
      if (!out.result) { last = new Error('bad-json'); continue; }
      out.limited = limited; // موديلات حد اليوم بتاعها خلص
      return res.status(200).json(out);
    } catch (e) {
      last = e;
      if (e.status === 429) { limited.push(model); continue; }
      if (e.status === 400 || e.status === 401 || e.status === 403) { if (/api key|permission|API_KEY/i.test(e.message)) break; }
    }
  }
  const all = limited.length === MODELS.length;
  return res.status(all ? 429 : 502).json({ error: all ? 'daily-limit' : String((last && last.message) || last), limited });
};
