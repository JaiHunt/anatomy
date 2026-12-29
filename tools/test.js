// Functional checks in a real browser: node tools/test.js   (needs the server running)
import { chromium } from 'playwright-core';
const url = process.env.URL_ || 'http://localhost:5178/'; let fail = 0, n = 0;
const ok = (c, m, x = '') => { n++; if (!c) fail++; console.log(c ? 'ok  ' : 'FAIL', m, c ? '' : x); };
const b = await chromium.launch({ channel: 'msedge', args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const open = async (hash = '', o = {}) => { const p = await b.newPage({ viewport: { width: 1440, height: 900 }, ...o }); p.on('pageerror', e => ok(false, 'page error', e.message)); p.on('console', m => m.type() === 'error' && ok(false, 'console error', m.text())); await p.goto(url + hash); await p.waitForSelector('body[data-ready]'); return p; };
const h2 = p => p.locator('#info h2').textContent();
const vis = p => p.evaluate(() => atlas.M.structs.filter(s => atlas.mode[s.id] === 2).length);
// screen position where a named part is actually the frontmost thing
const spot = (p, name) => p.evaluate(name => { const pick = atlas.idImage(innerWidth, innerHeight), id = atlas.M.structs.find(s => s.n === name).id; for (let y = 60; y < 840; y += 6) for (let x = 340; x < 1420; x += 6) if (pick(x, y) === id) { if (pick(x + 3, y + 3) === id) return [x, y]; } return null; }, name);
const settle = p => p.waitForTimeout(900);
await Promise.all([
  (async () => { // the workflow asked for: peel, click the stomach, isolate, read, return
    const p = await open(), all = await vis(p); ok(all > 2500, 'starts with the whole body', all);
    await p.mouse.click(880, 330); ok(/region|triangle|Umbil/i.test(await h2(p)), 'clicking the body selects skin', await h2(p));
    await p.locator('#peel').fill('8'); ok((await vis(p)) < all, 'peeling hides layers');
    const s = await spot(p, 'Stomach'); ok(s, 'stomach is reachable after peeling to organs');
    await p.mouse.click(...s); await p.waitForTimeout(200); ok(await h2(p) === 'Stomach', 'click selects stomach', await h2(p));
    ok(await p.locator('#info dl').textContent().then(t => /churns/.test(t)), 'general information shown');
    await p.waitForFunction(() => /muscular, hollow organ/.test(document.getElementById('info').textContent)); ok(true, 'article loaded');
    await p.click('#info .go'); await settle(p); ok(await vis(p) === 2, 'isolate leaves stomach and its lining', await vis(p));
    ok(await p.evaluate(() => location.hash) === '#stomach', 'link updates'); ok(await p.locator('#labels button:visible').count() >= 4, 'landmark labels shown');
    await p.locator('#labels button', { hasText: 'Fundus' }).click(); await p.waitForTimeout(300); ok(/Fundus of stomach/.test(await p.locator('#info h3').textContent()), 'landmark opens its article');
    const v = () => p.evaluate(() => atlas.camera.position.toArray().join()); const c0 = await v(); await p.mouse.move(700, 450); await p.mouse.down(); await p.mouse.move(850, 480, { steps: 5 }); await p.mouse.up(); await settle(p); ok(c0 !== await v(), 'drag rotates'); ok(await h2(p) === 'Stomach', 'drag does not change selection');
    await p.click('#isoBack'); await settle(p); ok(await vis(p) > 300, 'back to body restores the peeled view', await vis(p));
    await p.click('#undo'); await settle(p); ok(await vis(p) === 2, 'undo returns to isolation'); await p.click('#reset'); ok(await vis(p) === all, 'reset restores everything', await vis(p)); await p.close();
  })(),
  (async () => { // hide, ghost, layer solo, keyboard
    const p = await open(); await p.locator('#peel').fill('9'); const v0 = await vis(p), s = await spot(p, 'Body of sternum'); await p.mouse.click(...s); await p.locator('#info button', { hasText: 'Hide' }).click(); ok(await vis(p) === v0 - 1, 'hide removes one part'); await p.keyboard.press('Control+z'); ok(await vis(p) === v0, 'ctrl+z brings it back');
    await p.locator('#layerList > li:nth-child(10) .seg button', { hasText: 'Ghost' }).click(); ok(await vis(p) === 0, 'ghosted parts are not clickable'); ok(await p.evaluate(() => atlas.pick(880, 300)) === -1, 'clicks pass through ghosts');
    await p.locator('#layerList > li:nth-child(7) .nm').click(); ok(await vis(p) === await p.evaluate(() => atlas.M.structs.filter(s => s.L === 6).length), 'solo shows the lymphatic layer'); await p.close();
  })(),
  (async () => { // search
    const p = await open(); const top = async q => { await p.fill('#search', q); return p.locator('#results li').first().evaluate(e => e.firstChild.textContent); };
    for (const [q, w] of [['stomach', 'Stomach'], ['heart', 'Heart'], ['esophagus', 'Oesophagus'], ['kidney', /kidney/i], ['achilles', /calcaneal tendon/i], ['collarbone', /clavicle/i], ['pituitary', 'Hypophysis'], ['appendix', 'Vermiform appendix'], ['spleen', 'Spleen'], ['femur', /femur/i], ['liver', 'Liver'], ['brain', 'Brain'], ['bladder', /bladder/i], ['rectum', 'Rectum'], ['cecum', /caecum/], ['gaster', 'Stomach'], ['eyeball', 'Eyeball'], ['spine', 'Vertebral column'], ['lungs', 'Lungs']]) { const t = await top(q); ok(typeof w === 'string' ? t === w : w.test(t), 'search ' + q, t); }
    await p.close();
  })(),
  (async () => { // link, brain size, phalanx fix
    const p = await open('#heart'); await settle(p); ok(await h2(p) === 'Heart', 'link opens the heart'); await p.close();
    const q = await open('#brain'); ok(!/[3-9]\d\.\d cm/.test(await q.locator('#info dl').textContent()), 'brain has a sane size', await q.locator('#info dl').textContent());
    await q.goto('about:blank'); await q.goto(url + '#right-distal-phalanx-of-first-finger-of-hand'); await q.waitForSelector('body[data-ready]'); await q.waitForTimeout(700); const t = await q.locator('#info').textContent(); ok(/phalan/i.test(t) && !/hoplite|spear|Greek military/i.test(t), 'finger bones are not described as Greek infantry', t.slice(0, 300)); await q.close();
  })(),
  (async () => { // body types: two toggles, one on at a time
    const p = await open(), lean = p.locator('[data-body="1"]'), fat = p.locator('[data-body="2"]'), on = async b => await b.getAttribute('aria-pressed') === 'true';
    const w = () => p.evaluate(() => [atlas.shape[0], atlas.shape[1]].join()), at = v => p.waitForFunction(v => [atlas.shape[0], atlas.shape[1]].join() === v, v, { timeout: 15000 });
    // silhouette width in pixels at a height on the body (metres)
    const wide = z => p.evaluate(z => { const pick = atlas.idImage(innerWidth, innerHeight), v = atlas.camera.position.clone().set(0, z, 0).project(atlas.camera), y = (1 - v.y) / 2 * innerHeight, cx = (v.x + 1) / 2 * innerWidth; let a = cx, b = cx; while (pick(a - 2, y) >= 0) a -= 2; while (pick(b + 2, y) >= 0) b += 2; return b - a; }, z);
    await p.click('[data-view=front]'); await settle(p); const w0 = await wide(1.08), n0 = await vis(p);
    await lean.click(); await at('1,0'); ok(await on(lean) && !await on(fat), 'lean switches on'); const w1 = await wide(1.08);
    await fat.click(); await at('0,1'); ok(await on(fat) && !await on(lean), 'obese replaces lean'); const w2 = await wide(1.08);
    ok(w2 > w0 * 1.25 && w1 < w0 * 1.05, 'waist: obese is much wider, lean is not', [w1, w0, w2]); ok(await vis(p) === n0, 'every part is still there');
    await p.locator('#peel').fill('1'); const f = await spot(p, 'Subcutaneous fat of abdomen'); ok(f, 'peeling the skin shows fat'); await p.mouse.click(...f); await p.waitForTimeout(200); ok(/insulates/.test(await p.locator('#info dl').textContent()), 'fat has information');
    await p.locator('#peel').fill('8'); await p.mouse.click(...await spot(p, 'Stomach')); await p.click('#info .go'); await settle(p); ok(await vis(p) === 2 && await on(fat), 'a part can be isolated in the obese body'); ok(await p.locator('#labels button:visible').count() >= 4, 'its labels still show');
    await fat.click(); await at('0,0'); ok(!await on(fat), 'clicking again returns to the scanned body'); await p.click('#undo'); await at('0,1'); ok(await on(fat), 'undo covers the body type'); await p.click('#reset'); await at('0,0'); ok(!await on(fat) && !await on(lean), 'reset clears it'); await p.close();
  })(),
  (async () => { // nothing under the skin shows through it, in any body
    const p = await open(); await p.click('[data-view=front]'); await settle(p);
    for (const [index, t] of ['scanned', 'lean', 'obese', 'female', 'female lean', 'female obese'].entries()) {
      if (index === 3) {
        await p.click('[data-body="2"]');
        await p.click('[data-sex="1"]');
      } else if (index) await p.click('[data-body="' + index % 3 + '"]');
      if (index) await p.waitForFunction(i => atlas.shape[i - 1] === 1, index, { timeout: 15000 });
      for (const v of ['front', 'back']) { await p.click(`[data-view=${v}]`); await settle(p); const r = await p.evaluate(() => { const pick = atlas.idImage(innerWidth, innerHeight), M = atlas.M, L = new Map(M.structs.map(s => [s.id, s])), bad = {}; let n = 0, k = 0; for (let y = 130; y < 830; y += 5) for (let x = 340; x < 1420; x += 5) { const id = pick(x, y); if (id < 0) continue; n++; const s = L.get(id); if (M.layers[s.L].key !== 'skin') { k++; bad[s.n] = (bad[s.n] || 0) + 1; } } return [k, n, bad]; }); ok(r[0] / r[1] < .004, `${t} body, ${v}: skin covers everything`, JSON.stringify(r)); } }
    await p.close();
  })(),
  (async () => { // a failed download must not leave the toggle stuck
    const p = await b.newPage({ viewport: { width: 1440, height: 900 } }); await p.goto(url); await p.waitForSelector('body[data-ready]'); await p.route('**/data/obese/**', r => r.abort()); await p.click('[data-body="2"]'); await p.waitForFunction(() => /could not be loaded/.test(document.getElementById('bodyNote').textContent)); ok(await p.locator('[data-body="2"]').getAttribute('aria-pressed') === 'false', 'failed load switches the toggle back off');
    await p.unroute('**/data/obese/**'); await p.click('[data-body="2"]'); await p.waitForFunction(() => atlas.shape[1] === 1, null, { timeout: 15000 }); ok(true, 'and it works on the next try'); await p.close();
  })(),
  (async () => { // the female body
    const p = await open(), F = p.locator('[data-sex="1"]'), Ma = p.locator('[data-sex="0"]'), lean = p.locator('[data-body="1"]'), obese = p.locator('[data-body="2"]'), on = async b => await b.getAttribute('aria-pressed') === 'true';
    const at = v => p.waitForFunction(v => atlas.shape.join() === v, v, { timeout: 15000 }), names = () => p.evaluate(() => atlas.M.structs.filter(s => atlas.mode[s.id]).map(s => atlas.M.layers[s.L].key + ':' + s.n)), all = await vis(p), MALE = /penis|Testis|testicular|Prostate|Seminal|Ductus deferens|Epididymis/, HERS = /Uterine|uterus|Cervix|Vagina|Ovar(y|ian)|uterine tube/;
    let n = await names(); ok(n.some(x => MALE.test(x)) && !n.some(x => HERS.test(x)), 'the male body has only male parts'); await F.click(); await at('0,0,1,0,0'); n = await names();
    ok(await on(F) && !await on(Ma), 'female switches on'); ok(n.includes('skin:Umbilical region') && n.includes('fat:Subcutaneous fat of abdomen'), 'female starts with skin and fat'); ok(!n.some(x => MALE.test(x)), 'male-only parts are gone', n.filter(x => MALE.test(x)).join()); const own = await p.evaluate(() => { const S = atlas.M.structs.filter(s => s.x === 2); return [S.length, S.filter(s => atlas.mode[s.id]).length]; }); ok(own[0] === 56 && own[1] === own[0], 'all 56 female parts are there', own.join());
    ok(await obese.isEnabled() && await lean.isEnabled(), 'both female body types are enabled');
    ok(await p.locator('#layerList > li:nth-child(1) .nm').isEnabled() && /Whole body/.test(await p.locator('#peelOut').textContent()), 'female peel starts at skin');
    await settle(p);
    ok(await spot(p, 'Umbilical region'), 'female skin can be picked');
    await p.fill('#peel', '1');
    ok(await spot(p, 'Subcutaneous fat of abdomen'), 'female fat can be picked through peeled skin');
    await p.fill('#peel', '2');
    ok(!(await names()).some(x => /^(skin|fat):/.test(x)), 'peeling to fascia removes both outer layers');
    const size = await p.evaluate(() => { const S = atlas.M.structs, b = (n, k) => { const s = S.filter(s => s.n === n), v = s.map(s => s[k] || s.b); return [Math.min(...v.map(b => b[0])), Math.max(...v.map(b => b[3])), Math.min(...v.map(b => b[2])), Math.max(...v.map(b => b[5]))]; }; return ['b', 'b3'].map(k => { const h = b('Hip bone', k), s = b('Scapula', k), f = b('Frontal bone', k); return [(h[1] - h[0]) / (h[3] - h[2]), (h[1] - h[0]) / (s[1] - s[0]), f[3]]; }); }); ok(size[1][0] > size[0][0] * 1.05 && size[1][1] > size[0][1] && size[1][2] < size[0][2], 'pelvis is broader for its height and for the shoulders, and she is shorter', JSON.stringify(size));
    await p.locator('#peel').fill('8'); const s = await spot(p, 'Urinary bladder'); ok(s, 'pelvic organs are reachable by peeling'); await p.mouse.click(...await spot(p, 'Stomach')); await p.click('#info .go'); await settle(p); ok(await vis(p) === 2 && await p.locator('#labels button:visible').count() >= 4, 'stomach can be isolated with labels'); await Ma.click(); await at('0,0,0,0,0'); ok(await h2(p) === 'Stomach' && await vis(p) === 2, 'it stays isolated when switching body'); await p.click('#undo'); await at('0,0,1,0,0'); ok(await on(F), 'undo covers the switch');
    await p.click('#reset'); await at('0,0,0,0,0'); ok(await on(Ma) && await vis(p) === all, 'reset brings the whole male body back', await vis(p));
    await p.fill('#search', 'womb'); ok(/female body/.test(await p.locator('#results li').first().textContent()), 'search says when a part is in the other body'); await p.press('#search', 'Enter'); await at('0,0,1,0,0'); await settle(p); ok(await h2(p) === 'Uterus' && await vis(p) === 4, 'searching for the womb switches to the female body', await h2(p) + await vis(p)); ok(/pregnancy/.test(await p.locator('#info dl').textContent()), 'uterus has information'); await p.waitForFunction(() => /reproductive/.test(document.querySelector('#info > div:last-child').textContent)); ok(true, 'and an article');
    for (const [q, w] of [['ovary', /ovary/i], ['fallopian tube', 'Fallopian tube'], ['cervix', 'Cervix'], ['vagina', 'Vagina']]) { await p.fill('#search', q); const t = await p.locator('#results li').first().evaluate(e => e.firstChild.textContent); ok(typeof w === 'string' ? t.startsWith(w) : w.test(t), 'search ' + q, t); }
    await p.fill('#search', 'prostate'); await p.press('#search', 'Enter'); await at('0,0,0,0,0'); await settle(p); ok(await on(Ma) && await h2(p) === 'Prostate' && await vis(p) === 1, 'searching for the prostate switches back'); await F.click(); await at('0,0,1,0,0'); await settle(p); ok(await p.locator('#iso').isHidden() && await vis(p) > 300, 'a part she does not have is let go');
    await lean.click(); await at('0,0,0,1,0'); ok(await on(lean) && await on(F), 'lean works on the female body'); await Ma.click(); await at('1,0,0,0,0'); ok(await on(lean), 'and carries over to the male one'); await obese.click(); await at('0,1,0,0,0'); await F.click(); await at('0,0,0,0,1');
    ok(await on(obese), 'obese carries over to the female body');
    for (const [q, count] of [['Left breast', 4], ['Vulva', 7], ['Clitoris', 2]]) {
      await p.fill('#search', q); await p.press('#search', 'Enter'); await settle(p);
      ok(await h2(p) === q && await vis(p) === count && await on(obese), 'isolate ' + q + ' in female obese');
    }
    await p.fill('#search', 'milk ducts'); await p.press('#search', 'Enter'); await settle(p);
    ok(/lactiferous ducts/i.test(await h2(p)) && await vis(p) === 1, 'milk ducts resolve to a selectable part');
    await Ma.click(); await at('0,1,0,0,0');
    ok(await p.locator('#iso').isHidden() && await on(obese), 'female-only selection clears while keeping body type');
    await p.click('#reset'); await at('0,0,0,0,0'); await p.click('[data-view=front]'); await settle(p);
    ok(await p.evaluate(() => { const pick = atlas.idImage(innerWidth, innerHeight), L = new Map(atlas.M.structs.map(s => [s.id, atlas.M.layers[s.L].key])); let n = 0, k = 0; for (let y = 130; y < 830; y += 8) for (let x = 340; x < 1420; x += 8) { const i = pick(x, y); if (i >= 0) { n++; if (L.get(i) !== 'skin') k++; } } return k / n < .004; }), 'skin covers the male body again'); await p.close();
  })(),
  (async () => { // a link straight to a female organ, and a failed download
    const p = await open('#uterus'); await p.waitForFunction(() => atlas.shape[2] === 1, null, { timeout: 15000 }); await settle(p); ok(await h2(p) === 'Uterus', 'a link opens a female organ'); ok(await p.locator('#labels button:visible').count() >= 3, 'its parts are labelled'); await p.close();
    const q = await b.newPage({ viewport: { width: 1440, height: 900 } }); await q.goto(url); await q.waitForSelector('body[data-ready]'); await q.route('**/data/female/**', r => r.abort()); await q.click('[data-sex="1"]'); await q.waitForFunction(() => /could not be loaded/.test(document.getElementById('bodyNote').textContent)); ok(await q.locator('[data-sex="0"]').getAttribute('aria-pressed') === 'true' && await vis(q) > 2500, 'a failed female download falls back to the male body'); await q.unroute('**/data/female/**'); await q.click('[data-sex="1"]'); await q.waitForFunction(() => atlas.shape[2] === 1, null, { timeout: 15000 }); ok(true, 'and it works on the next try'); await q.close();
  })(),
  (async () => { // phone
    const p = await open('', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }); await p.tap('#layersToggle'); ok(await p.locator('#peel').isVisible(), 'phone: layers sheet opens'); ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'phone: no sideways scroll'); await p.close();
  })(),
]);
// every article reference must resolve
const p = await open(); const r = await p.evaluate(async () => { const M = atlas.M, top = Math.max(...M.structs.map(s => s.a), ...M.nodes.map(n => n.a)); let c = 0; for (let k = 0; k <= Math.floor(top / M.shard); k++) c += (await (await fetch(`data/info/${k}.json`)).json()).length; return [c, top]; }); ok(r[0] > r[1], 'all articles resolve', r);
const fps = await p.evaluate(async () => { const t = performance.now(); let n = 0; while (performance.now() - t < 1500) { atlas.camera.position.applyAxisAngle({ x: 0, y: 1, z: 0 }, .02); await new Promise(requestAnimationFrame); n++; } return Math.round(n / 1.5); }); console.log('     whole-body rotation', fps, 'fps');
const gpu = await p.evaluate(() => { const g = document.createElement('canvas').getContext('webgl2'), e = g.getExtension('WEBGL_debug_renderer_info'); return e && g.getParameter(e.UNMASKED_RENDERER_WEBGL); }); console.log('     on', gpu);
await b.close(); console.log(`${n - fail}/${n} passed`); process.exit(fail ? 1 : 0);
