// /api/soil — قراءة تقرير التربة (توصيات الإحلال) بالذكاء الاصطناعي عن طريق Vercel AI Gateway
// GET  ?credits=1           → رصيد الشهر (الرصيد المجاني $5 كل 30 يوم)
// POST { pages:[{n, img}] } → توصيات الإحلال من الصفحات (صور JPEG base64) + تكلفة القراءة
const URL_ = 'https://qadrtqtydtgzachfzpqw.supabase.co';
const ANON = 'sb_publishable_YWBHuhE3Eb3Qs9VkOP1jEA_335B_9SB';
const GW = 'https://ai-gateway.vercel.sh/v1';
// الأدق الأول؛ لو مش متاح في الرصيد المجاني بنرجع للأرخص
const MODELS = (process.env.SOIL_MODELS || 'anthropic/claude-sonnet-5.5,anthropic/claude-haiku-5.5').split(',');
const PRICE = { 'anthropic/claude-sonnet-5.5': [2, 10], 'anthropic/claude-haiku-5.5': [0.1, 0.5] }; // $ لكل مليون توكن (دخول، خروج)

const gwKey = (req) => process.env.AI_GATEWAY_API_KEY || req.headers['x-vercel-oidc-token'] || process.env.VERCEL_OIDC_TOKEN || '';

async function isUser(token) {
  try {
    const r = await fetch(URL_ + '/rest/v1/rpc/is_qt_user', { method: 'POST', headers: { apikey: ANON, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: '{}' });
    return r.ok && (await r.json()) === true;
  } catch (e) { return false; }
}
async function credits(key) {
  try {
    const r = await fetch(GW + '/credits', { headers: { Authorization: 'Bearer ' + key } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return { error: msg(j) || 'HTTP ' + r.status, status: r.status };
    return { balance: +j.balance, used: +j.total_used };
  } catch (e) { return { error: String(e.message || e) }; }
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
  const content = [{ type: 'text', text: 'تقرير: ' + String(name || '').slice(0, 120) + ' — عدد الصفحات المرفقة ' + pages.length }];
  pages.forEach((p) => {
    content.push({ type: 'text', text: '— صفحة ' + p.n + ' —' });
    if (p.img) content.push({ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + p.img } });
    if (p.text) content.push({ type: 'text', text: String(p.text).slice(0, 20000) });
  });
  const r = await fetch(GW + '/chat/completions', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, temperature: 0, max_tokens: 4000, messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content }] }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(msg(j) || 'HTTP ' + r.status); e.status = r.status; throw e; }
  const u = j.usage || {}, pr = PRICE[model] || [0, 0];
  const cost = ((u.prompt_tokens || 0) * pr[0] + (u.completion_tokens || 0) * pr[1]) / 1e6;
  const txt = j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
  return { result: parseJSON(Array.isArray(txt) ? txt.map((x) => x.text || '').join('') : txt), usage: { in: u.prompt_tokens || 0, out: u.completion_tokens || 0 }, cost: +cost.toFixed(4), model };
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token || !(await isUser(token))) return res.status(401).json({ error: 'unauthorized' });
  const key = gwKey(req);
  if (!key) return res.status(500).json({ error: 'no-gateway-key' });

  if (req.method === 'GET') return res.status(200).json(await credits(key));
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });

  let body = req.body; if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  const pages = ((body && body.pages) || []).filter((p) => p && (typeof p.img === 'string' || typeof p.text === 'string')).slice(0, 60)
    .map((p) => ({ n: +p.n || 0, img: typeof p.img === 'string' && /^[A-Za-z0-9+/=]+$/.test(p.img) ? p.img : null, text: typeof p.text === 'string' ? p.text : null }));
  if (!pages.length) return res.status(400).json({ error: 'no pages' });

  // قبل القراءة: لو الرصيد خلص منكملش
  const c0 = await credits(key);
  if (c0.balance != null && c0.balance <= 0.005) return res.status(402).json({ error: 'no-credit', credits: c0 });

  let last = null;
  for (const model of MODELS) {
    try {
      const out = await ask(key, model, pages, body.name);
      if (!out.result) { last = new Error('bad-json'); continue; }
      out.credits = await credits(key);
      return res.status(200).json(out);
    } catch (e) {
      last = e;
      if (e.status === 401 || e.status === 402 || /credit card/i.test(e.message)) break; // مفتاح/رصيد: موديل تاني مش هيفرق
    }
  }
  return res.status(502).json({ error: String((last && last.message) || last), credits: c0 });
};
