// Browser check: node tools/shoot.js <out_dir> [scene...]   (needs the server running)
import { chromium } from 'playwright-core';
const [out, ...want] = process.argv.slice(2), url = process.env.URL_ || 'http://localhost:5178/';
const scenes = {
  start: async p => {},
  dark: async p => { await p.emulateMedia({ colorScheme: 'dark' }); await p.waitForTimeout(200); },
  muscles: async p => { await peel(p, 3); },
  vessels: async p => { await peel(p, 4); },
  organs: async p => { await peel(p, 8); },
  skeleton: async p => { await peel(p, 9); },
  back: async p => { await peel(p, 3); await p.click('[data-view=back]'); },
  stomach: async p => { await find(p, 'stomach'); },
  heart: async p => { await find(p, 'heart'); },
  brain: async p => { await find(p, 'brain'); },
  gut: async p => { await find(p, 'digestive canal'); },
  lymph: async p => { await p.click('#layerList > li:nth-child(7) .nm'); },
  explode: async p => { await find(p, 'heart'); await p.fill('#explode', '70'); },
  eye: async p => { await find(p, 'eyeball'); },
  liver: async p => { await find(p, 'liver'); },
  lungs: async p => { await find(p, 'lungs'); },
  kidney: async p => { await find(p, 'left kidney'); },
  hand: async p => { await find(p, 'bones of hand'); },
  biceps: async p => { await find(p, 'biceps brachii'); },
  darkorgans: async p => { await p.emulateMedia({ colorScheme: 'dark' }); await peel(p, 8); const [x, y] = await p.evaluate(() => { const id = atlas.M.structs.find(s => s.n === 'Stomach').id; for (let y = 60; y < 840; y += 6) for (let x = 340; x < 1420; x += 6) if (atlas.pick(x, y) === id) return [x, y]; }); await p.mouse.click(x, y); },
  nerves: async p => { await p.click('#layerList > li:nth-child(6) .nm'); },
  spread: async p => { await peel(p, 4); await p.fill('#explode', '45'); },
  tablet: async p => { await p.setViewportSize({ width: 1024, height: 768 }); await find(p, 'left kidney'); },
  face: async p => { await p.evaluate(() => { const S = atlas.M.structs.filter(s => /^(Orbital region|Oral region|Frontal region)/.test(s.n)).map(s => s.id); atlas.frame(S, [.3, 0, 1], true); }); },
  breast: async p => { await find(p, 'left breast'); },
  vulva: async p => { await find(p, 'vulva'); },
  womb: async p => { await find(p, 'uterus'); },
  femalegenital: async p => { await find(p, 'female genital system'); },
  context: async p => { await find(p, 'stomach'); await p.check('#isoGhost'); },
};
// bodies: <lean|obese|female|femalelean|femaleobese>-<peel>-<view>, such as obese-0-left
const body = async (p, n) => { const [t, k, v] = n.split('-'), her = t.startsWith('female'); if (her) await p.click('[data-sex="1"]'); if (t !== 'female') await p.click(`[data-body="${t.endsWith('lean') ? 1 : 2}"]`); await p.waitForFunction(k => atlas.shape[k] > .999, { lean: 0, obese: 1, female: 2, femalelean: 3, femaleobese: 4 }[t]); if (+k) await peel(p, +k); if (v) await p.click(`[data-view=${v}]`); };
// close-ups: at_<lean|obese|scan>_<peel>_x_y_z_distance, in metres from the front, negative distance from behind
const at = async (p, n) => { const [, t, k, x, y, z, d] = n.split('_'); if (t !== 'scan') await body(p, t + '-0'); if (+k) await peel(p, +k); await p.waitForTimeout(200); await p.evaluate(([x, y, z, d]) => { atlas.ctl.enableDamping = false; atlas.ctl.target.set(x, z, -y); atlas.camera.position.set(x, z, -y + d); atlas.ctl.dispatchEvent({ type: 'change' }); }, [x, y, z, d].map(Number)); };
const peel = (p, n) => p.locator('#peel').fill(String(n));
const find = async (p, q) => { await p.fill('#search', q); await p.press('#search', 'Enter'); };
const b = await chromium.launch({ channel: 'msedge', args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
let bad = 0;
await Promise.all((want.length ? want : Object.keys(scenes)).map(async n => {
  const p = await b.newPage({ viewport: n.startsWith('m_') ? { width: 390, height: 844 } : { width: 1440, height: 900 }, colorScheme: 'light' });
  p.on('console', m => { if (/error|warning/.test(m.type())) { bad++; console.log(n, m.type(), m.text().slice(0, 600)); } }); p.on('pageerror', e => { bad++; console.log(n, 'PAGEERROR', e.message); });
  const t = Date.now(); await p.goto(url); await p.waitForSelector('body[data-ready]', { timeout: 45000 }); const ms = Date.now() - t;
  await (scenes[n.replace('m_', '')] || (/^at_/.test(n) ? at : body))(p, n); await p.waitForTimeout(1500); await p.screenshot({ path: `${out}/${n}.png` }); console.log(n, 'ready', ms + 'ms'); await p.close();
}));
await b.close(); console.log('problems', bad);
