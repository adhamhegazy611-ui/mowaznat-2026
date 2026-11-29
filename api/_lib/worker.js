// بيشتغل كعملية منفصلة: الذاكرة بتترجع كلها لما يخلص (اللوح الضخمة كانت بتخلّص ذاكرة السيرفر)
const fs = require('fs');
const { spawn } = require('child_process');
const { analyze } = require('./qt');
const { surfaceGroups, civilCounts, scanDwgStream } = require('./surf');
// m.wait: القراءة بتبدأ على طول، والحساب بيستنى رسالة {origin} من الأب (لما يخلص الـ DXF بالتوازي)
let originP = null, originR = null;
process.on('message', async (m) => {
  if (m && m.origin !== undefined && !m.mode) { if (originR) originR(m.origin); else originP = Promise.resolve(m.origin); return; }
  try {
    if (m.mode === 'dxf') {
      let t = fs.readFileSync(m.file, m.latin1 ? 'latin1' : 'utf8');
      try { if (m.unlink) fs.unlinkSync(m.file); } catch (e) { /* */ }
      const r = analyze(t, !!m.latin1); t = null;
      process.send({ ok: true, r });
    } else {
      const ch = spawn(m.bin, ['-O', 'JSON', m.file], { stdio: ['ignore', 'pipe', 'ignore'] });
      const kill = setTimeout(() => ch.kill('SIGKILL'), m.timeout || 60000);
      const J = await scanDwgStream(ch.stdout).finally(() => clearTimeout(kill));
      let origin = m.origin || null;
      if (m.wait) origin = await (originP || new Promise((r) => { originR = r; }));
      const civil = civilCounts(J), sg = surfaceGroups(J, origin || null);
      process.send({ ok: true, r: { civil, groups: sg.groups } });
    }
  } catch (e) { process.send({ ok: false, error: String((e && e.message) || e) }); }
});
