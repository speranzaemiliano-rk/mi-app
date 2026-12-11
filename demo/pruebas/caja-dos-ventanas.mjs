// Caja diaria (caja/app.html) — VARIAS VENTANAS a la vez. Con la Caja abierta en dos ventanas (la app instalada + una pestaña, o «Ir a Caja» dos veces) cada una
// trabaja con su copia en memoria y `saveUser()` escribía la copia ENTERA: la segunda en guardar pisaba lo de la primera. Síntoma reportado: «le devolví y no
// ajustó el saldo final… lo volví a abrir y no me tomó los movimientos de hoy» (en el detalle de créditos la lista mostraba la devolución —memoria— y el total no
// —almacenamiento—; al reabrir, había desaparecido). Ahora las ventanas se avisan por el evento `storage`, antes de guardar se junta lo que guardó la otra (tres
// vías: base / esta ventana / la otra, entrada por entrada), y un guardado que falla avisa en rojo. No usa la demo: abre la Caja directo.
// Uso: node caja-dos-ventanas.mjs   (PLAYWRIGHT_MODULE / ROOT como en demo-lib)
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import fs from 'fs';
import path from 'path';
const _req = createRequire(import.meta.url);
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || (() => { try { return _req.resolve('playwright'); } catch (e) { return '/opt/node22/lib/node_modules/playwright/index.mjs'; } })());
const AQUI = path.dirname(fileURLToPath(import.meta.url));
const ROOT = process.env.ROOT || path.resolve(AQUI, '../..');
const MIME = { '.html': 'text/html', '.js': 'application/javascript', '.json': 'application/json', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const JS = x => JSON.stringify(x);
const res = [];
const ok = (n, c, x) => res.push([c ? 'OK ' : 'FALLA', n, c ? '' : x]);
const _volcar = e => { console.log(res.map(r => r.join(' ')).join('\n')); console.log('ABORTÓ:', String((e && e.message) || e).split('\n')[0]); process.exit(1); };
process.on('uncaughtException', _volcar); process.on('unhandledRejection', _volcar);

const hoy = new Date(); const ISO = hoy.getFullYear() + '-' + String(hoy.getMonth() + 1).padStart(2, '0') + '-' + String(hoy.getDate()).padStart(2, '0');
// Movimientos de «E» como en la captura del reclamo (antes de la devolución de hoy)
const E = [['2026-07-22', 600000, 'Adelanto'], ['2026-07-24', 500000, 'a devolver SP'], ['2026-08-05', -100000, 'Adelanto Devolucion'], ['2026-09-11', -500000, 'Devolucion'], ['2026-10-07', -500000, 'Devolucion queda en 0'], ['2026-10-16', 70000, ''], ['2026-10-19', -70000, ''], ['2026-11-13', 463500, 'Ad devolver 24 hs'], ['2026-11-18', -185000, 'Devolucion Parcial'], ['2026-11-30', 2000000, 'Prestamo'], ['2026-12-04', 3500000, 'adelanto']];
let si = 0;
const dias = E.map(([iso, imp, cpt], i) => { const [y, m, d] = iso.split('-').map(Number); const cid = 'C' + i; const mov = { imp: -imp, cpt: 'Crédito', ref: 'Crédito', cid };
  const dia = { src: 'user', sheet: 'USER-' + iso, y, m, d, date: String(d).padStart(2, '0') + '/' + String(m).padStart(2, '0') + '/' + y, iso, wd: 1, si, sf: si - imp, ing: imp < 0 ? -imp : 0, egr: imp > 0 ? -imp : 0, nmov: 1, dif: null, fis: null, chq: null, empty: false, caja: [], movs: [mov], credMovs: [{ imp, note: 'E', cid, ...(cpt ? { cpt } : {}) }], credAdj: imp, credSi: 0, cred: 0 }; si = dia.sf; return dia; });
const semilla = { caja_contexts_v1: [{ id: 'fk', empresa: 'FEKOMP', proyecto: 'Alquileres' }], caja_active_context_v1: 'fk', caja_active_currency_v1: 'ARS', 'caja_user_days_v2::fk::ARS': dias };

const b = await chromium.launch({ executablePath: process.env.CHROMIUM || '/opt/pw-browsers/chromium' });
async function contexto(sem = semilla) {
  const c = await b.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true });
  await c.route('**/*', r => { const u = r.request().url(); if (u.startsWith('http://localhost:8099')) { const f = path.join(ROOT, decodeURIComponent(new URL(u).pathname)); if (fs.existsSync(f) && fs.statSync(f).isFile()) return r.fulfill({ status: 200, contentType: MIME[path.extname(f)] || 'text/plain', body: fs.readFileSync(f) }); return r.fulfill({ status: 404, body: '' }); } return r.fulfill({ status: 200, contentType: /\.js(\?|$)/.test(u) ? 'application/javascript' : 'text/plain', body: '' }); });
  await c.addInitScript(s => { if (!localStorage.getItem('__seeded')) { Object.keys(s).forEach(k => localStorage.setItem(k, typeof s[k] === 'string' ? s[k] : JSON.stringify(s[k]))); localStorage.setItem('__seeded', '1'); } }, sem);
  return c;
}
const errores = [];
const abrir = async c => { const p = await c.newPage(); p.on('pageerror', e => errores.push(e.message)); await p.goto('http://localhost:8099/caja/app.html', { waitUntil: 'load' }); await p.waitForTimeout(900); await p.evaluate(() => { window.alert = () => {}; window.confirm = () => true; }); return p; };
// Lo que muestra el detalle de créditos para una persona: total del encabezado y renglones
const detalle = (p, quien = 'E') => p.evaluate(q => { renderCreditDetailModal(null); const card = [...document.querySelectorAll('.credcard')].find(x => x.querySelector('.credname').textContent.trim() === q); if (!card) return null;
  const num = t => { const neg = /-/.test(t); const v = Number(t.replace(/[^\d,]/g, '').replace(',', '.')); return neg ? -v : v; };
  return { head: num(card.querySelector('.credtot').textContent), n: card.querySelectorAll('.credmov').length, suma: Math.round([...card.querySelectorAll('.credimp')].reduce((s, x) => s + num(x.textContent), 0) * 100) / 100 }; }, quien);
const guardado = p => p.evaluate(() => JSON.parse(localStorage.getItem('caja_user_days_v2::fk::ARS') || '[]'));
const hoyGuardado = async p => (await guardado(p)).find(d => d.iso === ISO);
const devolucion = p => p.evaluate(iso => aplicarAjusteCreditoHoy(iso, -5218500, 'E', true, 'Devolucion'), ISO);

// ── A. El reclamo, tal cual: dos ventanas abiertas, una carga la devolución y la otra guarda después ──
{
  const c = await contexto(); const A = await abrir(c); const B = await abrir(c);
  const antes = await detalle(A);
  ok('A0 el estado de partida es el de la captura: total $5.778.500 con 11 renglones', antes && antes.head === 5778500 && antes.n === 11 && antes.suma === 5778500, JS(antes));
  const viejaB = await B.evaluate(() => JSON.stringify(userDays));      // lo que tenía la ventana B antes de que A cargara nada
  await devolucion(A);
  await B.waitForTimeout(400);                                           // el evento `storage` llega a la otra ventana
  const dB = await detalle(B);
  ok('A1 la otra ventana se entera sola: ve la devolución y el total nuevo sin recargar', dB && dB.n === 12 && dB.head === 560000, JS(dB));
  // Se la vuelve a dejar «vieja» (como una ventana en segundo plano que no procesó el evento) y guarda otra cosa del mismo día
  await B.evaluate(v => { userDays = JSON.parse(v); _anotarBase(userDaysKey(), userDays); }, viejaB);
  await B.evaluate(iso => aplicarAjusteCreditoHoy(iso, 1000, 'Otra persona', true, 'Prueba'), ISO);
  const dia = await hoyGuardado(B);
  const notas = ((dia && dia.credMovs) || []).map(cm => cm.note + ':' + cm.imp).sort();
  ok('A2 lo que guardó la ventana vieja NO pisa la devolución: hoy tiene las dos cosas', JS(notas) === JS(['E:-5218500', 'Otra persona:1000']), JS(notas));
  ok('A3 y el efectivo de hoy suma las dos contrapartidas', dia && dia.movs.length === 2, JS(dia && dia.movs));
  const dA = await detalle(A);
  ok('A4 la ventana que cargó la devolución ve el total correcto (el encabezado coincide con la suma de sus renglones)', dA && dA.n === 12 && dA.head === 560000 && dA.suma === dA.head, JS(dA));
  const R = await abrir(c);
  const dR = await detalle(R);
  ok('A5 al reabrir la Caja la devolución sigue ahí (antes desaparecía)', dR && dR.n === 12 && dR.head === 560000, JS(dR));
  const dO = await detalle(R, 'Otra persona');
  ok('A6 y lo de la otra ventana también', dO && dO.head === 1000, JS(dO));
  await c.close();
}

// ── B. Cada ventana cargó un DÍA distinto ──
{
  const c = await contexto(); const A = await abrir(c); const B = await abrir(c);
  const viejaB = await B.evaluate(() => JSON.stringify(userDays));
  await devolucion(A); await B.waitForTimeout(300);
  await B.evaluate(v => { userDays = JSON.parse(v); _anotarBase(userDaysKey(), userDays); }, viejaB);
  // B (vieja) edita un día VIEJO que A no tocó
  await B.evaluate(() => aplicarAjusteCreditoHoy('2026-12-04', 2500, 'Rocio', true, 'Prestamo'));
  const g = await guardado(B);
  ok('B1 un día que sólo tocó una ventana se conserva (y también el de la otra)', g.some(d => d.iso === ISO && (d.credMovs || []).some(cm => cm.note === 'E' && cm.imp === -5218500)) && g.some(d => d.iso === '2026-12-04' && (d.credMovs || []).some(cm => cm.note === 'Rocio')), JS(g.filter(d => [ISO, '2026-12-04'].includes(d.iso)).map(d => d.iso + ':' + d.credMovs.length)));
  await c.close();
}

// ── C. Una ventana BORRA algo y la otra (vieja) agrega: el borrado no se «resucita» ──
{
  const c = await contexto(); const A = await abrir(c); const B = await abrir(c);
  await devolucion(A); await B.waitForTimeout(300);                       // hoy ya tiene la devolución en las dos
  const viejaB = await B.evaluate(() => JSON.stringify(userDays));
  // A borra la devolución de hoy
  await A.evaluate(iso => { const d = userDays.find(x => x.iso === iso); const i = d.credMovs.findIndex(cm => cm.imp === -5218500); deleteCreditNoteEntry(iso, i); }, ISO);
  await B.waitForTimeout(300);
  await B.evaluate(v => { userDays = JSON.parse(v); _anotarBase(userDaysKey(), userDays); }, viejaB);   // B sigue creyendo que existe
  await B.evaluate(iso => aplicarAjusteCreditoHoy(iso, 700, 'Mile', true, 'Mile'), ISO);
  const dia = await hoyGuardado(B);
  const notas = ((dia && dia.credMovs) || []).map(cm => cm.note + ':' + cm.imp).sort();
  ok('C1 lo que borró una ventana queda borrado y lo que agregó la otra se conserva', JS(notas) === JS(['Mile:700']), JS(notas));
  ok('C2 el movimiento de efectivo de lo borrado tampoco vuelve', dia && dia.movs.length === 1, JS(dia && dia.movs));
  await c.close();
}

// ── D. Las dos ventanas agregan lo MISMO que no existía (dos entradas idénticas son dos entradas) ──
{
  const c = await contexto(); const A = await abrir(c); const B = await abrir(c);
  const viejaB = await B.evaluate(() => JSON.stringify(userDays));
  await A.evaluate(iso => aplicarAjusteCreditoHoy(iso, 500, 'Mile', true, 'Adelanto'), ISO); await B.waitForTimeout(300);
  await B.evaluate(v => { userDays = JSON.parse(v); _anotarBase(userDaysKey(), userDays); }, viejaB);
  await B.evaluate(iso => aplicarAjusteCreditoHoy(iso, 500, 'Mile', true, 'Adelanto'), ISO);
  const dia = await hoyGuardado(B);
  ok('D1 dos adelantos iguales cargados por separado quedan los dos', dia && dia.credMovs.filter(cm => cm.note === 'Mile' && cm.imp === 500).length === 2, JS(dia && dia.credMovs));
  await c.close();
}

// ── E. Si guardar falla, AVISA (antes callaba) y se puede bajar un respaldo de lo que se ve ──
{
  const c = await contexto(); const A = await abrir(c);
  await A.evaluate(() => { window.__romper = true; const o = localStorage.setItem; localStorage.setItem = function (k, v) { if (window.__romper && /^caja_user_days_v2/.test(k)) { const e = new Error('quota'); e.name = 'QuotaExceededError'; throw e; } return o.call(localStorage, k, v); }; });   // (la Caja ya reemplazó localStorage.setItem para sincronizar: se envuelve ESA función)
  await devolucion(A);
  const barra = await A.evaluate(() => { const e = document.getElementById('noGuardoBar'); return e ? e.textContent.replace(/\s+/g, ' ') : null; });
  ok('E1 un guardado que falla muestra el aviso en rojo, dice que la memoria está llena y no callar', !!barra && /No se pudieron guardar/.test(barra) && /memoria del navegador está llena/.test(barra) && /No cierres ni recargues/.test(barra), barra);
  const dE = await detalle(A);
  ok('E2 aunque no se haya podido guardar, el total y la lista de la pantalla coinciden (misma fuente)', dE && dE.n === 12 && dE.head === 560000 && dE.suma === dE.head, JS(dE));
  const [desc] = await Promise.all([A.waitForEvent('download', { timeout: 5000 }), A.evaluate(() => descargarRespaldoPantalla())]);
  const txt = fs.readFileSync(await desc.path(), 'utf8'); let resp = null; try { resp = JSON.parse(txt); } catch (e) {}
  const diaR = resp && resp.data && resp.data.fk && resp.data.fk.ARS && resp.data.fk.ARS.find(d => d.iso === ISO);
  ok('E3 el respaldo baja LO QUE SE VE (con la devolución de hoy), no lo que quedó en el almacenamiento', !!diaR && diaR.credMovs.some(cm => cm.imp === -5218500), JS(diaR));
  await A.evaluate(() => { window.__romper = false; });
  await devolucion(A);
  ok('E4 cuando vuelve a guardarse bien, el aviso desaparece', (await A.evaluate(() => !document.getElementById('noGuardoBar'))));
  await c.close();
}

// ── F. Sin dos ventanas todo sigue igual (el camino de siempre) ──
{
  const c = await contexto(); const A = await abrir(c);
  await devolucion(A);
  const d = await detalle(A);
  ok('F1 una sola ventana: la devolución baja el total de E a $560.000 y queda guardada', d && d.head === 560000 && d.n === 12 && (await hoyGuardado(A)).credMovs.length === 1, JS(d));
  ok('F2 sin aviso de guardado', await A.evaluate(() => !document.getElementById('noGuardoBar')));
  await c.close();
}

// ── G. La unión de tres vías (función pura, extraída del código) ──
{
  const fuente = fs.readFileSync(path.join(ROOT, 'caja/app.html'), 'utf8');
  const m = fuente.match(/\/\* <union-dias> \*\/([\s\S]*?)\/\* <\/union-dias> \*\//);
  const f = m ? new Function(m[1] + '; return {_unirListas, _unirDia, _firmaDia, _unirPorId, _primerIso, _canon, _colapsarDias: typeof _colapsarDias === "function" ? _colapsarDias : null, _diaDeIso: typeof _diaDeIso === "function" ? _diaDeIso : null};')() : null;
  ok('G0 la unión está en el código, entre marcas', !!f);
  if (f) {
    const a = x => ({ imp: x }), L = (...v) => v.map(a);
    const eq = (r, e) => JS(r) === JS(e);
    ok('G1 lo que agregó la otra se suma', eq(f._unirListas(L(1), L(1), L(1, 2)), L(1, 2)));
    ok('G2 lo que agregaron las dos se conserva (queda lo mío y se suma lo de la otra)', eq(f._unirListas(L(1), L(1, 3), L(1, 2)), L(1, 3, 2)));
    ok('G3 lo que quitó la otra se quita', eq(f._unirListas(L(1, 2), L(1, 2), L(1)), L(1)));
    ok('G4 si yo agregué algo y la otra quitó otra cosa, quedan las dos decisiones', eq(f._unirListas(L(1, 2), L(1, 2, 3), L(1)), L(1, 3)));
    ok('G5 si las dos quitaron lo mismo no se quita de más', eq(f._unirListas(L(1, 2), L(1), L(1)), L(1)));
    ok('G6 entradas idénticas se cuentan (multiconjunto)', eq(f._unirListas(L(5), L(5, 5), L(5, 5)), L(5, 5, 5)));
    ok('G7 sin base (el día lo crearon las dos por separado) quedan las dos listas', eq(f._unirListas([], L(1), L(2)), L(1, 2)));
    const dia = (o) => Object.assign({ iso: '2026-12-11', empty: false, movs: [], credMovs: [], fisMovs: [], caja: [], chq: null, fis: null }, o);
    const u = f._unirDia(dia({ chq: 100 }), dia({ chq: 100, movs: [a(1)] }), dia({ chq: 250, credMovs: [a(2)] }));
    ok('G8 un valor que yo no toqué lo toma de la otra ventana; las listas se unen', u.chq === 250 && u.movs.length === 1 && u.credMovs.length === 1, JS(u));
    const u2 = f._unirDia(dia({ chq: 100 }), dia({ chq: 300 }), dia({ chq: 250 }));
    ok('G9 un valor que cambié yo se respeta', u2.chq === 300, JS(u2));
    const u3 = f._unirDia(dia({ movs: [a(1), a(2)] }), dia({ movs: [a(1), a(2), a(3)] }), dia({ empty: true }));
    ok('G10 una lápida (día borrado) de la otra no se come lo que cargué yo', u3.empty === false && u3.movs.length === 1 && u3.movs[0].imp === 3, JS(u3));
    ok('G11 la firma no cambia por lo derivado (saldos) pero sí por una entrada', f._firmaDia({ iso: 'x', sf: 1, si: 2, movs: [] }) === f._firmaDia({ iso: 'x', sf: 9, si: 8, movs: [] }) && f._firmaDia({ iso: 'x', movs: [] }) !== f._firmaDia({ iso: 'x', movs: [a(1)] }));

    // — retoques de la revisión independiente —
    const cm = (imp, cid, extra = {}) => Object.assign({ imp, note: 'Juan', cid }, extra);
    ok('G12 una entrada con el mismo `cid` es UNA cosa: si las dos ventanas la editaron queda la de esta, no las dos', (() => { const r = f._unirListas([cm(300, 'C1')], [cm(1700, 'C1')], [cm(1500, 'C1')]); return r.length === 1 && r[0].imp === 1700; })());
    ok('G13 dos entradas iguales SIN cid (dos adelantos idénticos) se conservan las dos', f._unirListas([], [{ imp: 500, note: 'Mile' }], [{ imp: 500, note: 'Mile' }]).length === 2);
    ok('G14 la identidad ignora el orden de las claves y los campos vacíos ({imp,cpt,ref:\'\'} = {ref:\'\',cpt,imp} = {imp,cpt})', f._firmaDia({ iso: 'x', movs: [{ imp: 1, cpt: 'a', ref: '' }] }) === f._firmaDia({ iso: 'x', movs: [{ ref: '', cpt: 'a', imp: 1 }] }) && f._firmaDia({ iso: 'x', movs: [{ imp: 1, cpt: 'a', ref: '' }] }) === f._firmaDia({ iso: 'x', movs: [{ imp: 1, cpt: 'a' }] }));
    ok('G15 reescribir una entrada sin cambiarla (el editor) no cuenta como cambio: la que sigue en la base no se duplica', (() => { const r = f._unirListas([{ imp: -300, cpt: 'Crédito', ref: 'Crédito', cid: 'C1' }], [{ imp: -300, cpt: 'Crédito', ref: 'Crédito', cid: 'C1' }, { imp: 70, cpt: 'x', ref: '' }], [{ imp: -300, cpt: 'Crédito', ref: 'Crédito', cid: 'C1' }, { imp: 50, cpt: 'y' }]); return r.length === 3; })());
    const dia2 = (o) => Object.assign({ iso: '2026-12-11', empty: false, movs: [], credMovs: [], fisMovs: [], caja: [], chq: null, fis: null }, o);
    const uf = f._unirDia(dia2({ caja: [100], fis: 100 }), dia2({ caja: [100, 20], fis: 120 }), dia2({ caja: [100, -5], fis: 95 }));
    ok('G16 el conteo físico (fis) es la suma de sus partes unidas', uf.caja.length === 3 && uf.fis === 115, JS(uf));
    const P = (id, v) => ({ id, v });
    const ids = r => r.map(x => x.id).sort().join(',');
    ok('G17 por id: lo que agregó la otra se suma y lo mío se conserva', ids(f._unirPorId([P('a', 1)], [P('a', 1), P('b', 1)], [P('a', 1), P('c', 1)])) === 'a,b,c');
    ok('G18 por id: lo que borró la otra (y yo no toqué) se va; lo que borré yo no vuelve', ids(f._unirPorId([P('a', 1), P('b', 1)], [P('a', 1), P('b', 1)], [P('a', 1)])) === 'a' && ids(f._unirPorId([P('a', 1), P('b', 1)], [P('a', 1)], [P('a', 1), P('b', 1)])) === 'a');
    ok('G19 por id: si sólo la otra lo cambió manda la otra; si lo cambié yo, lo mío', f._unirPorId([P('a', 1)], [P('a', 1)], [P('a', 2)])[0].v === 2 && f._unirPorId([P('a', 1)], [P('a', 3)], [P('a', 2)])[0].v === 3);
    ok('G20 por id: una lápida impide que vuelva lo que la otra tenía', ids(f._unirPorId([], [P('a', 1)], [P('a', 1), P('z', 1)], x => x.id !== 'z')) === 'a');
    // — segunda ronda de revisión (v132) —
    ok('G21b existen _colapsarDias y _diaDeIso', !!(f._colapsarDias && f._diaDeIso));
    if (f._colapsarDias && f._diaDeIso) {
    const lapG = iso => ({ iso, empty: true, movs: [] }), realG = (iso, n) => ({ iso, empty: false, movs: [a(n)] });
    ok('G22 datos viejos con DOS entradas de la misma fecha (lápida y día real): queda la que tiene datos, sea cual sea el orden', (() => { const r1 = f._colapsarDias([lapG('x'), realG('x', 5)]), r2 = f._colapsarDias([realG('x', 5), lapG('x')]); return r1.length === 1 && !r1[0].empty && r2.length === 1 && !r2[0].empty; })());
    ok('G23 sin repetidas devuelve la misma lista; con dos lápidas queda una; con dos días con datos queda la última', (() => { const l = [realG('a', 1), realG('b', 2)]; return f._colapsarDias(l) === l && f._colapsarDias([lapG('x'), lapG('x')]).length === 1 && f._colapsarDias([realG('x', 1), realG('x', 2)])[0].movs[0].imp === 2; })());
    ok('G24 el día de una fecha: la última entrada con datos, o la última si no hay', f._diaDeIso([lapG('x'), realG('x', 7), lapG('y')], 'x').movs[0].imp === 7 && f._diaDeIso([lapG('y')], 'y').empty === true && f._diaDeIso([], 'z') === null);
    }
    const dsin = (o) => Object.assign({ iso: 'x', empty: false, movs: [], credMovs: [], fisMovs: [], caja: [], chq: null, fis: null }, o);
    const usc = f._unirDia(dsin({ movs: [a(1)] }), dsin({ movs: [a(1), a(2)] }), dsin({ movs: [a(1), a(3)] }));
    ok('G25 sin partes de conteo físico, la unión NO inventa un fis (queda sin conteo, no 0)', usc.fis === null && (usc.caja || []).length === 0, JS(usc));
    const ucf = f._unirDia(dsin({ caja: [10.1], fis: 10.1 }), dsin({ caja: [10.1, 20.2], fis: 30.3 }), dsin({ caja: [10.1, 0.1], fis: 10.2 }));
    ok('G26 el fis unido se redondea a centavos (10,1 + 20,2 + 0,1 = 30,4 y no 30,400000000000002)', ucf.fis === 30.4, JS(ucf.fis));
    ok('G27 varias copias idénticas: si la otra quitó UNA de dos, queda la otra (no se borran todas)', JS(f._unirListas(L(7, 7), L(7, 7), L(7))) === JS(L(7)) && JS(f._unirListas(L(7, 7), L(7, 7), L(7, 7, 7))) === JS(L(7, 7, 7)));
    ok('G21 el primer día con datos (ignora las lápidas)', f._primerIso([{ iso: '2026-12-03' }, { iso: '2026-12-01', empty: true }, { iso: '2026-12-02' }]) === '2026-12-02');
  }
}


// ───────────────────────── Retoques de la revisión independiente ─────────────────────────
const mk = (iso, si, movs, extra = {}) => { const [y, m, d] = iso.split('-').map(Number); const ing = movs.filter(x => x.imp > 0).reduce((t, x) => t + x.imp, 0), egr = movs.filter(x => x.imp < 0).reduce((t, x) => t + x.imp, 0);
  return Object.assign({ src: 'user', sheet: 'USER-' + iso, y, m, d, date: String(d).padStart(2, '0') + '/' + String(m).padStart(2, '0') + '/' + y, iso, wd: 1, si, sf: si + ing + egr, ing, egr, nmov: movs.length, dif: null, fis: null, chq: null, empty: false, caja: [], movs, credMovs: [], credSi: 0, cred: 0, credAdj: 0 }, extra); };
const CTX_FK = { id: 'fk', empresa: 'FEKOMP', proyecto: 'Alquileres' }, CTX_OT = { id: 'ot', empresa: 'Otra SA', proyecto: 'Principal' };
const semD = (dias, ctxs, extra = {}) => Object.assign({ caja_contexts_v1: ctxs || [CTX_FK], caja_active_context_v1: (ctxs || [CTX_FK])[0].id, caja_active_currency_v1: 'ARS', 'caja_user_days_v2::fk::ARS': dias }, extra);
const leer = (p, k = 'caja_user_days_v2::fk::ARS') => p.evaluate(k => JSON.parse(localStorage.getItem(k) || 'null'), k);
const diaG = async (p, iso, k) => ((await leer(p, k)) || []).find(d => d.iso === iso);
const imps = d => ((d && d.movs) || []).map(m => m.imp).sort((a, c) => a - c);
const congelar = p => p.evaluate(() => { _applyingRemote = true; });   // una ventana «en segundo plano» que NO procesa el evento `storage` (el listener de la app sale si _applyingRemote; un listener propio en captura no sirve: Chrome respeta el orden de alta)
const espiarToasts = p => p.evaluate(() => { window.__t = []; window.__ta = []; ['toast', 'toastAviso'].forEach(n => { const o = window[n]; window[n] = function (m) { window.__t.push(String(m)); if (n === 'toastAviso') window.__ta.push(String(m)); return o.apply(this, arguments); }; }); });
const D1 = '2026-12-01', D2 = '2026-12-02';
const ENTRE = (ms) => new Promise(r => setTimeout(r, ms));

// ── H. Con el editor del día ABIERTO, lo que carga la otra ventana no se pisa al guardar (el reclamo original, por el camino del editor) ──
{
  const base = () => [mk(D1, 0, [{ imp: 1000, cpt: 'Venta', ref: '' }]), mk(ISO, 1000, [{ imp: 500, cpt: 'Cobro mostrador', ref: '' }, { imp: 700, cpt: 'Otro cobro', ref: '' }])];
  let c = await contexto(semD(base())); let A = await abrir(c); let B = await abrir(c);
  await espiarToasts(A);
  await A.evaluate(iso => { openEditor(days.find(d => d.iso === iso)); edState.movs.push({ type: 'in', amt: '300', cpt: 'tipeado en A', ref: '' }); }, ISO);
  await B.evaluate(iso => aplicarAjusteCreditoHoy(iso, -200, 'E', true, 'Devolucion'), ISO);
  await A.waitForTimeout(500);
  const abierto = await A.evaluate(() => document.getElementById('edOverlay').classList.contains('on'));
  const toasts = await A.evaluate(() => window.__t);
  ok('H1 el editor sigue abierto en la ventana A y avisa que otra ventana modificó ESE día', abierto && toasts.some(t => /Otra ventana modificó el día que estás editando/.test(t)), JS(toasts));
  ok('H1b y lo avisa como AVISO (toastAviso: rojo, sin el ✓ de éxito), no como un toast más', (await A.evaluate(() => window.__ta)).some(t => /Otra ventana modificó el día que estás editando/.test(t)), JS(await A.evaluate(() => window.__ta)));
  await A.evaluate(() => { document.getElementById('f_chq').value = '123'; saveDay(); });
  await A.waitForTimeout(300);
  let d = await diaG(A, ISO);
  ok('H2 al guardar el editor se SUMA lo de la otra ventana: queda la devolución (crédito y su efectivo) y lo tipeado', d && d.credMovs.length === 1 && d.credMovs[0].imp === -200 && JS(imps(d)) === JS([200, 300, 500, 700]) && d.chq === 123, JS(d));
  ok('H3 la otra ventana ve lo mismo', JS(imps(await diaG(B, ISO))) === JS([200, 300, 500, 700]));
  await c.close();

  c = await contexto(semD(base())); A = await abrir(c); B = await abrir(c);
  await A.evaluate(iso => { openEditor(days.find(d => d.iso === iso)); }, ISO);
  await B.evaluate(iso => deleteMov(iso, 1), ISO);                      // B borra «Otro cobro»
  await A.waitForTimeout(400);
  await A.evaluate(() => { document.getElementById('f_chq').value = '5'; saveDay(); });
  await A.waitForTimeout(300);
  d = await diaG(A, ISO);
  ok('H4 lo que la otra ventana BORRÓ mientras el editor estaba abierto no resucita al guardar', d && JS(imps(d)) === JS([500]) && d.chq === 5, JS(d));
  await c.close();

  c = await contexto(semD(base())); A = await abrir(c); B = await abrir(c);
  await A.evaluate(iso => { openEditor(days.find(d => d.iso === iso)); }, ISO);
  await B.evaluate(iso => deleteDay(iso), ISO);                         // B elimina el día entero
  await A.waitForTimeout(400);
  await A.evaluate(() => { window.confirm = () => false; saveDay(); });
  await A.waitForTimeout(250);
  d = await diaG(A, ISO);
  ok('H5 si la otra ventana ELIMINÓ el día, el editor pregunta antes de resucitarlo (y al decir que no, queda eliminado y el editor abierto)', d && d.empty === true && await A.evaluate(() => document.getElementById('edOverlay').classList.contains('on')), JS(d));
  await A.evaluate(() => { window.confirm = () => true; saveDay(); });
  await A.waitForTimeout(250);
  d = await diaG(A, ISO);
  ok('H6 al confirmar, el día vuelve con lo que había en el editor', d && !d.empty && JS(imps(d)) === JS([500, 700]), JS(d));
  await c.close();
}

// ── I. El `cid` (el vínculo crédito ↔ efectivo) sobrevive al editor: sin eso, dos ventanas duplicaban créditos o resucitaban lo borrado ──
{
  const dCred = () => mk(D1, 0, [{ imp: 1000, cpt: 'Venta', ref: '' }, { imp: -300, cpt: 'Crédito otorgado — Juan', ref: 'Crédito', cid: 'C1' }], { credMovs: [{ imp: 300, note: 'Juan', cid: 'C1' }], credAdj: 300, cred: 300 });
  let c = await contexto(semD([dCred()])); let A = await abrir(c); let B = await abrir(c);
  await A.evaluate(([i]) => { editDay(i); edState.movs.push({ type: 'in', amt: '50', cpt: 'propina', ref: '' }); }, [D1]);
  await B.evaluate(([i]) => { editDay(i); edState.movs.push({ type: 'in', amt: '70', cpt: 'otra venta', ref: '' }); }, [D1]);
  await A.evaluate(() => saveDay()); await A.waitForTimeout(400);
  await B.evaluate(() => saveDay()); await B.waitForTimeout(300);
  let d = await diaG(B, D1);
  ok('I1 los DOS guardan el mismo día por el editor: un solo crédito, un solo efectivo del crédito, y las dos ventas nuevas', d && d.credMovs.length === 1 && d.movs.filter(m => m.cid === 'C1').length === 1 && JS(imps(d)) === JS([-300, 50, 70, 1000]) && d.cred === 300, JS(d));
  ok('I2 el crédito conserva su `cid` después de pasar por el editor', d && d.credMovs[0].cid === 'C1' && d.movs.some(m => m.cid === 'C1'), JS(d));
  await c.close();

  c = await contexto(semD([dCred()])); A = await abrir(c); B = await abrir(c); await congelar(B);
  await A.evaluate(([i]) => { editDay(i); edState.movs.push({ type: 'in', amt: '50', cpt: 'propina', ref: '' }); saveDay(); }, [D1]); await A.waitForTimeout(300);
  await B.evaluate(([i]) => { editDay(i); edState.movs.push({ type: 'in', amt: '70', cpt: 'otra venta', ref: '' }); saveDay(); }, [D1]); await B.waitForTimeout(300);
  d = await diaG(B, D1);
  ok('I3 igual con una ventana que no procesó el evento: no se duplica el crédito ni su efectivo', d && d.credMovs.length === 1 && d.movs.filter(m => m.cid === 'C1').length === 1 && JS(imps(d)) === JS([-300, 50, 70, 1000]), JS(d));
  ok('I3b lo derivado queda consistente tras unir (créditos, saldo y sello)', d && d.credAdj === 300 && d.cred === 300 && Math.abs(d.sf - (d.si + d.ing + d.egr)) < 0.005 && typeof d.mod === 'number', JS(d));
  await c.close();

  c = await contexto(semD([dCred()])); A = await abrir(c); B = await abrir(c); await congelar(B);
  const prompts = (p, m) => p.evaluate(([i0, m]) => { const r = ['Juan', '', String(m)]; let i = 0; window.prompt = () => r[i++]; editCreditNoteEntry(i0, 0); }, [D1, m]);
  await prompts(A, 1500); await A.waitForTimeout(250);
  await prompts(B, 1700); await B.waitForTimeout(250);
  d = await diaG(B, D1);
  ok('I4 las dos ventanas editan el MISMO crédito: queda UNO (el de la que guardó última) y un solo efectivo', d && d.credMovs.length === 1 && d.credMovs[0].imp === 1700 && d.movs.filter(m => m.cid === 'C1').length === 1 && d.movs.find(m => m.cid === 'C1').imp === -1700, JS(d));
  await c.close();

  c = await contexto(semD([dCred()])); A = await abrir(c); B = await abrir(c); await congelar(B);
  await A.evaluate(([i]) => { window.confirm = () => true; deleteCreditNoteEntry(i, 0); }, [D1]); await A.waitForTimeout(250);
  await B.evaluate(([i]) => { editDay(i); edState.movs.push({ type: 'in', amt: '70', cpt: 'otra venta', ref: '' }); saveDay(); }, [D1]); await B.waitForTimeout(300);
  d = await diaG(B, D1);
  ok('I5 un crédito que borró la otra ventana NO resucita cuando esta guarda el día por el editor', d && d.credMovs.length === 0 && d.cred === 0 && JS(imps(d)) === JS([70, 1000]), JS(d));
  await c.close();
}

// ── J. Si en otra ventana se elimina el proyecto activo de ESTA, esta pasa a otra caja CON los días de esa caja (antes seguía con los del borrado y los escribía encima) ──
{
  const dOt = [mk('2026-11-02', 0, [{ imp: 9000000, cpt: 'Historia de Otra SA', ref: '' }]), mk('2026-11-03', 9000000, [{ imp: 100, cpt: 'y', ref: '' }])];
  const sem = semD([mk(D1, 1000, [{ imp: 500, cpt: 'x', ref: '' }])], [CTX_FK, CTX_OT], { 'caja_user_days_v2::ot::ARS': dOt });
  const c = await contexto(sem); const A = await abrir(c); const B = await abrir(c);
  await B.evaluate(() => { document.getElementById('ctxProyectoDel').onclick(); });   // B elimina «fk», el proyecto activo de las dos
  await A.waitForTimeout(600);
  const est = await A.evaluate(() => ({ activo: activeContextId, dias: userDays.map(d => d.iso) }));
  ok('J1 la ventana A pasa a la caja que queda y MUESTRA sus días', est.activo === 'ot' && JS(est.dias) === JS(['2026-11-02', '2026-11-03']), JS(est));
  await A.evaluate(iso => aplicarAjusteCreditoHoy(iso, 1000, 'Rocio', true, 'Adelanto'), ISO);
  const g = await leer(A, 'caja_user_days_v2::ot::ARS');
  ok('J2 y al guardar ahí NO se pierde el historial de esa caja', g && g.length === 3 && g.some(d => d.iso === '2026-11-02') && g.some(d => d.iso === ISO), JS(g && g.map(d => d.iso)));
  await c.close();
}

// ── K. El saldo inicial del PRIMER día (lo tipea una persona) entra en la unión ──
{
  const base = () => [mk(D1, 1000, [{ imp: 500, cpt: 'Venta', ref: '' }]), mk(D2, 1500, [{ imp: 100, cpt: 'x', ref: '' }])];
  let c = await contexto(semD(base())); let A = await abrir(c); let B = await abrir(c); await congelar(B);
  await A.evaluate(([i]) => { openEditor(days.find(d => d.iso === i)); document.getElementById('f_si').value = '5000'; saveDay(); }, [D1]); await A.waitForTimeout(300);
  await B.evaluate(([i]) => aplicarAjusteCreditoHoy(i, 10, 'Rocio', true, 'Adelanto'), [D2]); await B.waitForTimeout(250);
  let g = await leer(B);
  ok('K1 el saldo inicial que corrigió A no lo pisa B (ventana vieja) al guardar otro día', g[0].si === 5000 && g[0].sf === 5500 && g[1].si === 5500, JS(g.map(d => [d.iso, d.si, d.sf])));
  await c.close();
  c = await contexto(semD(base())); A = await abrir(c); B = await abrir(c); await congelar(B);
  await A.evaluate(([i]) => aplicarAjusteCreditoHoy(i, 10, 'Rocio', true, 'Adelanto'), [D1]); await A.waitForTimeout(250);
  await B.evaluate(([i]) => { openEditor(days.find(d => d.iso === i)); document.getElementById('f_si').value = '7000'; saveDay(); }, [D1]); await B.waitForTimeout(300);
  g = await leer(B); const d1 = g.find(d => d.iso === D1);
  ok('K2 si yo cambié el saldo inicial y la otra tocó un movimiento de ese día: quedan las dos cosas', d1.si === 7000 && d1.credMovs.length === 1 && d1.movs.length === 2, JS(d1));
  c = await contexto(semD(base())); A = await abrir(c); B = await abrir(c); await congelar(B);
  await A.evaluate(([i]) => { openEditor(days.find(d => d.iso === i)); document.getElementById('f_si').value = '5000'; saveDay(); }, [D1]); await A.waitForTimeout(300);
  await B.evaluate(([i]) => aplicarAjusteCreditoHoy(i, 10, 'Rocio', true, 'Adelanto'), [D1]); await B.waitForTimeout(300);
  g = await leer(B); const d1b = g.find(d => d.iso === D1);
  ok('K3 el saldo inicial que cambió la otra ventana y un movimiento mío en el MISMO día: quedan los dos', d1b.si === 5000 && d1b.credMovs.length === 1 && g[1].si === d1b.sf, JS(g.map(d => [d.iso, d.si, d.sf])));
  await c.close();
}

// ── L. Un guardado que falla: lo que no se pudo escribir NO se pierde ni se pisa, y el aviso es honesto ──
{
  let c = await contexto(); let A = await abrir(c); let B = await abrir(c);
  await A.evaluate(() => { window.__romper = true; const o = localStorage.setItem; localStorage.setItem = function (k, v) { if (window.__romper && /^caja_user_days_v2::fk::ARS/.test(k)) { const e = new Error('quota'); e.name = 'QuotaExceededError'; throw e; } return o.call(localStorage, k, v); }; });
  await devolucion(A);
  await B.evaluate(iso => aplicarAjusteCreditoHoy(iso, 1000, 'Otra', true, 'x'), ISO);     // la otra ventana guarda mientras A no puede
  await A.waitForTimeout(500);
  const mem = await A.evaluate(iso => { const d = userDays.find(x => x.iso === iso); return d ? d.credMovs.map(x => x.imp) : null; }, ISO);
  ok('L1 con un guardado fallido pendiente, un cambio de la otra ventana NO pisa lo que A tiene en pantalla', mem && mem.includes(-5218500), JS(mem));
  await A.evaluate(() => { window.__romper = false; saveUser(); });
  await A.waitForTimeout(300);
  const d = await diaG(A, ISO);
  ok('L2 cuando A vuelve a poder guardar, se une con lo de la otra: quedan la devolución y lo de la otra, y el aviso se va', d && d.credMovs.some(x => x.imp === -5218500) && d.credMovs.some(x => x.imp === 1000) && await A.evaluate(() => !document.getElementById('noGuardoBar') && storageOK === true), JS(d && d.credMovs));
  await c.close();

  c = await contexto(semD([mk(D1, 1000000, [{ imp: 500, cpt: 'x', ref: '' }])], [CTX_FK, CTX_OT], { 'caja_user_days_v2::ot::ARS': [mk(D1, 0, [{ imp: 70, cpt: 'y', ref: '' }])] }));
  A = await abrir(c);
  await A.evaluate(() => { const o = localStorage.setItem; localStorage.setItem = function (k, v) { if (/^caja_user_days_v2::(fk::USD|ot::ARS)|^caja_loans_v1/.test(k)) { const e = new Error('quota'); e.name = 'QuotaExceededError'; throw e; } return o.call(localStorage, k, v); }; });
  await A.evaluate(iso => { registerExchange(activeContext(), 'compra', 100, 120000, 'compra de dólares', iso); registerLoan(activeContext(), contexts[1], 'ARS', 50000, 'prestamo', iso); }, ISO);
  ok('L3 si falla la escritura de OTRA caja o de los préstamos, también avisa (antes callaba)', await A.evaluate(() => !!document.getElementById('noGuardoBar') && Object.keys(_pendientes).length >= 2));
  const [desc] = await Promise.all([A.waitForEvent('download', { timeout: 5000 }), A.evaluate(() => descargarRespaldoPantalla())]);
  const resp = JSON.parse(fs.readFileSync(await desc.path(), 'utf8'));
  ok('L4 el respaldo de pantalla trae también lo que no se pudo escribir en la otra moneda, la otra empresa y los préstamos', (resp.data.fk.USD || []).some(x => (x.movs || []).some(m => m.imp === 100)) && (resp.data.ot.ARS || []).some(x => (x.movs || []).some(m => m.imp === 50000)) && resp.loans.length === 1, JS({ usd: resp.data.fk.USD && resp.data.fk.USD.length, ot: resp.data.ot.ARS && resp.data.ot.ARS.length, loans: resp.loans.length }));
  ok('L5 el barrido de préstamos «huérfanos» NO borra las patas mientras la lista de préstamos no se pudo guardar', await A.evaluate(() => _barrerPrestamosHuerfanos() === false) && await A.evaluate(iso => userDays.some(d => d.iso === iso && d.movs.some(m => /^PRESTAMO#/.test(m.ref || ''))), ISO));
  ok('L5b aun con la lista de préstamos vacía en memoria, el barrido no corre mientras la de préstamos esté sin guardar', await A.evaluate(() => { const guardada = loans; loans = []; const r = _barrerPrestamosHuerfanos(); loans = guardada; return r === false; }) && await A.evaluate(iso => userDays.some(d => d.iso === iso && d.movs.some(m => /^PRESTAMO#/.test(m.ref || ''))), ISO));
  await A.evaluate(() => document.querySelector('#noGuardoBar button[aria-label="Cerrar este aviso"]').click());   // por DOM: con el candado de cuenta visible un clic real caería sobre él
  ok('L6 el aviso se puede cerrar con la ✕', await A.evaluate(() => !document.getElementById('noGuardoBar')));
  await A.evaluate(iso => registerExchange(activeContext(), 'compra', 10, 12000, 'otra', iso), ISO);
  ok('L7 y vuelve a salir si otro guardado falla', await A.evaluate(() => !!document.getElementById('noGuardoBar')));
  await c.close();
}

// ── L8. Un guardado que «anda» (no tira error) pero no queda leíble también es una pérdida: se detecta releyendo ──
{
  const c = await contexto(); const A = await abrir(c);
  await A.evaluate(() => { const o = localStorage.setItem; localStorage.setItem = function (k, v) { if (/^caja_user_days_v2::fk::ARS/.test(k)) return; return o.call(localStorage, k, v); }; });   // descarta sin avisar
  await devolucion(A);
  ok('L8 si el navegador descarta la escritura sin error, igual avisa en rojo', await A.evaluate(() => !!document.getElementById('noGuardoBar') && storageOK === false));
  await c.close();
}

// ── M. Cambiar la FECHA de un día deja lápida en la vieja: una ventana desactualizada no lo devuelve (el movimiento no queda en dos fechas) ──
{
  const base = () => [mk(D1, 0, [{ imp: 1000, cpt: 'Venta', ref: '' }]), mk(D2, 1000, [{ imp: 2000, cpt: 'Cobro grande', ref: '' }])];
  const c = await contexto(semD(base())); const A = await abrir(c); const B = await abrir(c); await congelar(B);
  await A.evaluate(([i]) => { openEditor(days.find(d => d.iso === i)); document.getElementById('f_date').value = '2026-12-04'; saveDay(); }, [D2]); await A.waitForTimeout(300);
  let g = await leer(A);
  ok('M1 el día viejo queda como lápida y el movimiento figura sólo en la fecha nueva', g.some(d => d.iso === D2 && d.empty) && g.find(d => d.iso === '2026-12-04').movs.length === 1, JS(g.map(d => [d.iso, d.empty, d.movs.length])));
  await B.evaluate(([i]) => aplicarAjusteCreditoHoy(i, 10, 'Rocio', true, 'Adelanto'), [D1]); await B.waitForTimeout(250);
  g = await leer(B);
  ok('M2 una ventana vieja que guarda otra cosa no devuelve el día viejo', JS(g.filter(d => !d.empty).map(d => d.iso)) === JS([D1, '2026-12-04']), JS(g.map(d => [d.iso, d.empty])));
  await c.close();
}

// ── N. Préstamos y proyectos también se unen por id (antes se guardaba la lista entera y una ventana pisaba la de la otra) ──
{
  const sem = semD([mk(D1, 1000000, [{ imp: 500, cpt: 'x', ref: '' }])], [CTX_FK, CTX_OT], { 'caja_user_days_v2::ot::ARS': [mk(D1, 0, [{ imp: 70, cpt: 'y', ref: '' }])] });
  const c = await contexto(sem); const A = await abrir(c); const B = await abrir(c); await congelar(B);
  await A.evaluate(iso => registerLoan(activeContext(), contexts[1], 'ARS', 50000, 'de A', iso), ISO); await A.waitForTimeout(200);
  await B.evaluate(iso => registerLoan(activeContext(), contexts[1], 'ARS', 70000, 'de B', iso), ISO); await B.waitForTimeout(250);
  const loans = await leer(B, 'caja_loans_v1');
  ok('N1 los dos préstamos quedan (el de la ventana que no se había enterado no pisa al otro)', loans && loans.length === 2 && JS(loans.map(l => l.amount).sort()) === JS([50000, 70000]), JS(loans));
  const patas = await B.evaluate(() => ['fk', 'ot'].map(id => JSON.parse(localStorage.getItem('caja_user_days_v2::' + id + '::ARS')).flatMap(d => d.movs.filter(m => /^PRESTAMO#/.test(m.ref || ''))).length));
  ok('N2 y las patas de los dos siguen en las dos cajas', JS(patas) === JS([2, 2]), JS(patas));
  await A.evaluate(() => { contexts.push({ id: 'n1', empresa: 'Nueva 1', proyecto: 'P', mod: Date.now() }); saveContexts(); });
  await B.evaluate(() => { contexts.push({ id: 'n2', empresa: 'Nueva 2', proyecto: 'P', mod: Date.now() }); saveContexts(); });
  const ctxs = await leer(B, 'caja_contexts_v1');
  ok('N3 los proyectos nuevos que crearon las dos ventanas quedan los dos', ctxs && ['fk', 'ot', 'n1', 'n2'].every(id => ctxs.some(x => x.id === id)), JS(ctxs && ctxs.map(x => x.id)));
  await c.close();
}

// ── O. Dos ventanas tocando DÍAS DISTINTOS que ya existían: cada cambio se adopta (rama «adoptar») ──
{
  const base = () => [mk(D1, 0, [{ imp: 1000, cpt: 'Venta', ref: '' }]), mk(D2, 1000, [{ imp: 200, cpt: 'x', ref: '' }])];
  const c = await contexto(semD(base())); const A = await abrir(c); const B = await abrir(c); await congelar(B);
  await A.evaluate(([i]) => aplicarAjusteCreditoHoy(i, 300, 'A', true, 'de A'), [D1]); await A.waitForTimeout(250);
  const antesMod = await diaG(B, D1);
  await B.evaluate(([i]) => aplicarAjusteCreditoHoy(i, 40, 'B', true, 'de B'), [D2]); await B.waitForTimeout(250);
  const g = await leer(B);
  ok('O1 queda el cambio de A en el día 1 y el de B en el día 2', g[0].credMovs.length === 1 && g[0].credMovs[0].note === 'A' && g[1].credMovs.length === 1 && g[1].credMovs[0].note === 'B', JS(g.map(d => d.credMovs)));
  ok('O2 los saldos en cadena cierran (el saldo inicial del día 2 es el final del día 1)', g[1].si === g[0].sf && Math.abs(g[0].sf - (g[0].si + g[0].ing + g[0].egr)) < 0.005, JS(g.map(d => [d.iso, d.si, d.sf])));
  ok('O3 el sello `mod` del día adoptado/unido es un número reciente (la fusión con la nube lo usa)', typeof g[0].mod === 'number' && g[0].mod >= (antesMod.mod || 0), JS(g.map(d => d.mod)));
  await c.close();
}

// ── P. El detalle de créditos que ya estaba abierto se repinta cuando la otra ventana cambia algo (y no queda con filas viejas) ──
{
  const c = await contexto(); const A = await abrir(c); const B = await abrir(c);
  await A.evaluate(() => renderCreditDetailModal(null));
  const lee = () => A.evaluate(() => { const card = [...document.querySelectorAll('.credcard')].find(x => x.querySelector('.credname').textContent.trim() === 'E'); return card ? card.querySelectorAll('.credmov').length : null; });
  const antes = await lee();
  await B.evaluate(iso => aplicarAjusteCreditoHoy(iso, -5218500, 'E', true, 'Devolucion'), ISO);
  await A.waitForTimeout(600);
  ok('P1 el detalle abierto en A pasa solo de 11 a 12 renglones (sin tocar nada)', antes === 11 && (await lee()) === 12, JS([antes, await lee()]));
  await c.close();
}

// ── Q. Sin unión no hay aviso de unión; con unión sí ──
{
  let c = await contexto(); let A = await abrir(c);
  await espiarToasts(A); await devolucion(A); await A.waitForTimeout(250);
  ok('Q1 una sola ventana: no aparece el aviso «Se sumó lo que cargaste en otra ventana»', !(await A.evaluate(() => window.__t)).some(t => /Se sumó/.test(t)));
  await c.close();
  c = await contexto(); A = await abrir(c); const B = await abrir(c); await congelar(B); await espiarToasts(B);
  await A.evaluate(iso => aplicarAjusteCreditoHoy(iso, 10, 'A', true, 'de A'), ISO); await A.waitForTimeout(250);
  await B.evaluate(iso => aplicarAjusteCreditoHoy(iso, 20, 'B', true, 'de B'), ISO); await B.waitForTimeout(400);
  ok('Q2 con unión SÍ avisa', (await B.evaluate(() => window.__t)).some(t => /Se sumó lo que cargaste en otra ventana/.test(t)));
  await c.close();
}


// ───────────────────────── v132 · segunda revisión independiente ─────────────────────────
const lap = iso => mk(iso, 0, [], { empty: true });
const real3 = (iso = D1) => mk(iso, 0, [{ imp: 100, cpt: 'a', ref: '' }, { imp: 200, cpt: 'b', ref: '' }, { imp: 300, cpt: 'c', ref: '' }]);
const trampaConfirm = p => p.evaluate(() => { window.__conf = []; window.confirm = m => { window.__conf.push(String(m)); return true; }; });
const romper = (p, re) => p.evaluate(r => { window.__romper = true; const o = localStorage.setItem; localStorage.setItem = function (k, v) { if (window.__romper && new RegExp(r).test(k)) { const e = new Error('quota'); e.name = 'QuotaExceededError'; throw e; } return o.call(localStorage, k, v); }; }, re.source);
const D3 = '2026-12-03';

// ── R. Datos viejos con DOS entradas de la misma fecha (lápida + día real): abrir y guardar en UNA ventana no vacía el día ni avisa de más ──
{
  for (const [nom, orden] of [['lápida antes', () => [lap(D1), real3()]], ['día antes', () => [real3(), lap(D1)]]]) {
    let c = await contexto(semD(orden())); let A = await abrir(c); await trampaConfirm(A);
    await A.evaluate(iso => editDay(iso), D1); await A.evaluate(() => saveDay()); await A.waitForTimeout(300);
    let g = await leer(A); let d = g.find(x => x.iso === D1);
    ok('R1 (' + nom + ') guardar sin tocar nada conserva los 3 movimientos, queda UNA entrada por fecha y no pregunta nada', d && !d.empty && d.movs.length === 3 && g.filter(x => x.iso === D1).length === 1 && (await A.evaluate(() => window.__conf)).length === 0, JS({ g: g.length, n: d && d.movs.length, conf: await A.evaluate(() => window.__conf) }));
    await c.close();
  }
  let c = await contexto(semD([lap(D1), real3()])); let A = await abrir(c); await trampaConfirm(A);
  await A.evaluate(iso => { editDay(iso); edState.movs.push({ type: 'in', amt: '50', cpt: 'nuevo', ref: '' }); }, D1); await A.evaluate(() => saveDay()); await A.waitForTimeout(300);
  let d = await diaG(A, D1);
  ok('R2 agregar un movimiento a ese día lo suma a los 3 de antes (no los reemplaza)', d && JS(imps(d)) === JS([50, 100, 200, 300]), JS(d && imps(d)));
  await c.close();
  c = await contexto(semD([lap(D1), real3()])); A = await abrir(c); await trampaConfirm(A);
  await A.evaluate(iso => { editDay(iso); document.getElementById('f_date').value = '2026-12-03'; }, D1); await A.evaluate(() => saveDay()); await A.waitForTimeout(300);
  const g = await leer(A);
  ok('R3 cambiarle la fecha mueve el día (3 movimientos en la nueva) y la vieja queda sólo como lápida', g.filter(x => x.iso === D1).length === 1 && g.find(x => x.iso === D1).empty === true && g.find(x => x.iso === D3) && g.find(x => x.iso === D3).movs.length === 3 && (await A.evaluate(() => window.__conf)).length === 0, JS(g.map(x => [x.iso, x.empty, (x.movs || []).length])));
  await c.close();
}

// ── R4. Aunque la memoria tenga una lápida ANTES del día real (otro camino que no sea cargar), guardar el editor no pregunta ni vacía el día ──
{
  const c = await contexto(semD([real3()])); const A = await abrir(c); await trampaConfirm(A);
  await A.evaluate(iso => { editDay(iso); userDays.unshift(_diaLapida(iso)); }, D1);
  await A.evaluate(() => saveDay()); await A.waitForTimeout(300);
  const d = await diaG(A, D1);
  ok('R4 con una lápida delante del día real en memoria, guardar el editor conserva los 3 movimientos y no pregunta (usa la entrada CON datos, no la primera)', d && !d.empty && d.movs.length === 3 && (await A.evaluate(() => window.__conf)).length === 0, JS({ n: d && d.movs.length, conf: await A.evaluate(() => window.__conf) }));
  await c.close();
}

// ── S. El vínculo crédito ↔ efectivo (`cid`) no queda huérfano ni se lo come otro crédito ──
{
  const dCred = () => mk(D1, 0, [{ imp: 1000, cpt: 'Venta', ref: '' }, { imp: -100, cpt: 'Crédito otorgado — Juan', ref: 'Crédito', cid: 'C1' }], { credMovs: [{ imp: 100, note: 'Juan', cid: 'C1' }], credAdj: 100, cred: 100 });
  let c = await contexto(semD([dCred()])); let A = await abrir(c); await trampaConfirm(A);
  await A.evaluate(iso => { editDay(iso); edState.credMovs.splice(0, 1); edState.credMovs.push({ type: 'in', amt: '100', note: 'Juan', cpt: '' }); }, D1); await A.evaluate(() => saveDay()); await A.waitForTimeout(300);
  let d = await diaG(A, D1);
  ok('S1 se borra la fila del crédito y se carga otra igual: el egreso no se duplica y ya no lleva un `cid` que ningún crédito tiene', d && d.credMovs.length === 1 && !d.credMovs[0].cid && d.movs.filter(m => m.imp === -100).length === 1 && !d.movs.some(m => m.cid), JS(d));
  ok('S2 «borrar/corregir ese crédito» encuentra su efectivo (antes decía «la caja no cambia» y lo dejaba)', d && await A.evaluate(([dia]) => _movDeCredito(dia, dia.credMovs[0]) >= 0, [d]));
  await c.close();
  c = await contexto(semD([dCred()])); A = await abrir(c); await trampaConfirm(A);
  await A.evaluate(iso => { editDay(iso); edState.credMovs[0].amt = '120'; edState.credMovs.push({ type: 'in', amt: '100', note: 'Juan', cpt: '' }); }, D1); await A.evaluate(() => saveDay()); await A.waitForTimeout(300);
  d = await diaG(A, D1);
  ok('S3 se edita un crédito (100→120) y se agrega otro de 100 del mismo nombre: el nuevo tiene SU propio egreso (antes se quedaba con el del editado)', d && d.credMovs.length === 2 && d.movs.filter(m => m.imp < 0).length === 2, JS(d && d.movs));
  await c.close();
}

// ── T. Con un guardado fallido pendiente, un préstamo / cambio de divisa NO pisa lo que la otra ventana guardó mientras ──
{
  const sem = semD([mk(D1, 0, [{ imp: 500, cpt: 'x', ref: '' }])], [CTX_FK, CTX_OT], { 'caja_user_days_v2::ot::ARS': [mk(D1, 0, [{ imp: 70, cpt: 'y', ref: '' }])] });
  const c = await contexto(sem); const A = await abrir(c); const B = await abrir(c);
  await romper(A, /^caja_user_days_v2::fk::ARS/);
  await A.evaluate(iso => aplicarAjusteCreditoHoy(iso, 10, 'A', true, 'de A'), ISO);                 // falla: queda pendiente en A
  await B.evaluate(iso => aplicarAjusteCreditoHoy(iso, 5218500, 'B-importante', true, 'de B'), D2);   // la otra ventana guarda otro día
  await A.waitForTimeout(400);
  await A.evaluate(() => { window.__romper = false; });
  await A.evaluate(iso => registerLoan(activeContext(), contexts[1], 'ARS', 1000, 'prestamo-T', iso), ISO);
  const g = await leer(A);
  ok('T1 el préstamo se escribe CON lo pendiente de A y con lo que guardó B (el día de B no se pierde)', g && g.some(x => x.iso === D2 && (x.credMovs || []).some(cm => cm.note === 'B-importante')) && g.some(x => x.iso === ISO && (x.credMovs || []).some(cm => cm.note === 'A') && (x.movs || []).some(m => /^PRESTAMO#/.test(m.ref || ''))), JS(g && g.map(x => [x.iso, (x.credMovs || []).length, (x.movs || []).length])));
  ok('T2 y la barra roja se va (ya se pudo guardar todo)', await A.evaluate(() => !document.getElementById('noGuardoBar') && Object.keys(_pendientes).length === 0));
  await c.close();
}

// ── T3. Lo mismo con una caja que NO es la activa (el destino de un préstamo): su pendiente también se une con lo que guardó la otra ventana ──
{
  const sem = semD([mk(D1, 0, [{ imp: 500, cpt: 'x', ref: '' }])], [CTX_FK, CTX_OT], { 'caja_user_days_v2::ot::ARS': [mk(D1, 0, [{ imp: 70, cpt: 'y', ref: '' }])] });
  const c = await contexto(sem); const A = await abrir(c); const B = await abrir(c);
  await romper(A, /^caja_user_days_v2::ot::ARS/);
  await A.evaluate(iso => registerLoan(activeContext(), contexts[1], 'ARS', 1000, 'A-uno', iso), ISO);     // la pata en «ot» no se puede escribir: queda pendiente
  await B.evaluate(iso => registerLoan(activeContext(), contexts[1], 'ARS', 500, 'B-uno', iso), D2);        // la otra ventana escribe en «ot» mientras
  await A.waitForTimeout(500);
  await A.evaluate(() => { window.__romper = false; });
  await A.evaluate(iso => registerLoan(activeContext(), contexts[1], 'ARS', 200, 'A-dos', iso), ISO);
  const g = await leer(A, 'caja_user_days_v2::ot::ARS');
  const patas = (g || []).reduce((n, d) => n + (d.movs || []).filter(m => /^PRESTAMO#/.test(m.ref || '')).length, 0);
  ok('T3 en la caja de destino quedan las 3 patas (las dos de A, también la pendiente, y la de B): lo de la otra ventana no se pierde', patas === 3 && (g || []).some(d => d.iso === D2), JS((g || []).map(d => [d.iso, (d.movs || []).map(m => m.imp)])));
  await c.close();
}

// ── U. Las lápidas (días movidos de fecha o borrados) no cuentan como días: ni en el pie, ni en el Excel, ni en el respaldo ──
{
  const c = await contexto(semD([mk(D1, 0, [{ imp: 100, cpt: 'a', ref: '' }]), mk(D2, 100, [{ imp: 50, cpt: 'b', ref: '' }])])); const A = await abrir(c); await trampaConfirm(A);
  await A.evaluate(iso => { editDay(iso); document.getElementById('f_date').value = '2026-12-03'; }, D2); await A.evaluate(() => saveDay()); await A.waitForTimeout(300);
  const e = await A.evaluate(() => { window.__sheets = null; const b = window.buildXlsx, dl = window.dlBytes; window.buildXlsx = sh => { window.__sheets = sh; return new Uint8Array(0); }; window.dlBytes = () => {}; try { downloadExcel(); } finally { window.buildXlsx = b; window.dlBytes = dl; } return { pie: document.getElementById('savedCount').textContent, dias: allDaysFor('fk', 'ARS').length, reales: typeof _nReales === 'function' ? _nReales('fk', 'ARS') : -1, filas: window.__sheets && window.__sheets[0].rows.length - 1 }; });
  ok('U1 el pie dice «2 día(s) guardado(s)» (no 3: la lápida de la fecha vieja no es un día)', /\b2 día\(s\)/.test(e.pie), JS(e));
  ok('U2 el Excel lista 2 días en «Resumen diario» (antes sumaba una fila con todo en 0) y se cuentan 2 para el respaldo', e.filas === 2 && e.dias === 2 && e.reales === 2, JS(e));
  await c.close();
}

// ── V. Cerrar o recargar con cambios que NO se pudieron guardar pregunta antes (y sin ellos no molesta) ──
{
  const c = await contexto(); const A = await abrir(c);
  const sale = () => A.evaluate(() => { const ev = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(ev); return ev.defaultPrevented; });
  ok('V1 sin nada pendiente, cerrar no pregunta', (await sale()) === false);
  await romper(A, /^caja_user_days_v2::fk::ARS/); await devolucion(A);
  ok('V2 con un guardado fallido pendiente, cerrar pregunta (aunque se haya cerrado la barra roja)', (await sale()) === true && await A.evaluate(() => { _ocultarAvisoNoGuardo(); return true; }) && (await sale()) === true);
  await A.evaluate(() => { window.__subidas = 0; const o = window.schedulePush; window.schedulePush = function () { window.__subidas++; return o.apply(this, arguments); }; window.__romper = true; });
  await devolucion(A);
  ok('V3 cuando el guardado local falla igual se pide subir a la nube (la única otra copia de lo que no entró)', (await A.evaluate(() => window.__subidas)) >= 1);
  await c.close();
}

// ── W. El listener repinta lo que estaba abierto y avisa de verdad ──
{
  const dOt = [mk(D1, 0, [{ imp: 70, cpt: 'y', ref: '' }])];
  let c = await contexto(semD([mk(D1, 0, [{ imp: 500, cpt: 'x', ref: '' }])], [CTX_FK, CTX_OT], { 'caja_user_days_v2::ot::ARS': dOt })); let A = await abrir(c); let B = await abrir(c);
  await B.evaluate(() => goToView('loans'));
  await A.evaluate(iso => registerLoan(activeContext(), contexts[1], 'ARS', 1000, 'prestamo-W1', iso), ISO); await B.waitForTimeout(600);
  ok('W1 la vista Préstamos abierta en B muestra el préstamo que registró A (si no, se lo volvía a cargar y se duplicaba la plata)', await B.evaluate(() => document.getElementById('loanTable').textContent.includes('prestamo-W1')));
  await c.close();

  c = await contexto(semD([mk(D1, 0, [], { credMovs: [{ imp: 100, note: 'Ana' }, { imp: 200, note: 'Beto' }], credAdj: 300, cred: 300 })])); A = await abrir(c); B = await abrir(c);
  await B.evaluate(() => openAuditCreditos());
  const antes = await B.evaluate(() => document.getElementById('modal').textContent);
  await A.evaluate(iso => { const d = userDays.find(x => x.iso === iso); d.credMovs.splice(0, 1); d.credAdj = 200; d.cred = 200; saveUser(); }, D1); await B.waitForTimeout(600);
  const desp = await B.evaluate(() => document.getElementById('modal').textContent);
  ok('W2 el modal «Créditos sin movimiento de caja» abierto en B se repinta (ya no ofrece a Ana, cuyo botón por posición actuaría sobre Beto)', /Ana/.test(antes) && /Beto/.test(antes) && !/Ana/.test(desp) && /Beto/.test(desp), JS({ antes: /Ana/.test(antes), desp: /Ana/.test(desp) }));
  await c.close();

  c = await contexto(semD([mk(D1, 0, [{ imp: 500, cpt: 'x', ref: '' }])])); A = await abrir(c); B = await abrir(c);
  await B.evaluate(() => { openQuickAdd(last.iso); document.getElementById('qaCpt').value = 'Venta mostrador'; document.getElementById('qaAmt').value = '15000'; });
  await A.evaluate(iso => aplicarAjusteCreditoHoy(iso, 10, 'Z', true, 'cualquier cosa'), D1); await B.waitForTimeout(600);
  ok('W3 el «Agregar movimiento» a medio tipear en B sobrevive a un cambio de la otra ventana', await B.evaluate(() => { const q = document.getElementById('qaCpt'), m = document.getElementById('qaAmt'); return !!q && q.value === 'Venta mostrador' && m.value === '15000'; }));
  await c.close();

  c = await contexto(semD([mk(D1, 0, [{ imp: 500, cpt: 'x', ref: '' }])], [CTX_FK, CTX_OT], { 'caja_user_days_v2::ot::ARS': dOt })); A = await abrir(c); B = await abrir(c);
  await espiarToasts(A);
  await A.evaluate(() => { openEditor(null); });
  await B.evaluate(() => { document.getElementById('ctxProyectoDel').onclick(); });
  await A.waitForTimeout(600);
  const est = await A.evaluate(() => ({ editor: document.getElementById('edOverlay').classList.contains('on'), activo: activeContextId, clave: localStorage.getItem(ACTIVE_CTX_KEY), t: window.__t }));
  ok('W4 si otra ventana borra el proyecto en el que estás: se cierra el editor, se pasa a la otra caja (y se recuerda) y se AVISA con un cartel que lo dice', !est.editor && est.activo === 'ot' && est.clave === 'ot' && est.t.some(t => /eliminó el proyecto/.test(t) && /Se cerró lo que estabas editando/.test(t)), JS(est));
  ok('W5 el conflicto de edición sale como AVISO (sin el tilde de éxito) — ver H1 —', await A.evaluate(() => { const t = document.getElementById('toastAviso'); return !!t && /⚠️/.test(t.textContent) && !/^✓/.test(t.textContent); }));
  await c.close();
}

// ── W6. Si la otra ventana borró un proyecto, ESTA lo sabe (lápida) y no reusa su id para uno nuevo ──
{
  const CTX_P = { id: 'otra-sa__principal', empresa: 'Otra SA', proyecto: 'Principal' };
  const c = await contexto(semD([mk(D1, 0, [{ imp: 500, cpt: 'x', ref: '' }])], [CTX_FK, CTX_P])); const A = await abrir(c); const B = await abrir(c);
  await A.evaluate(() => { delContexts['otra-sa__principal'] = Date.now(); saveDelMaps(); contexts = contexts.filter(c => c.id !== 'otra-sa__principal'); saveContexts(); });
  await B.waitForTimeout(600);
  ok('W6 la otra ventana se entera del borrado (el listener trae las lápidas): un proyecto nuevo con ese nombre recibe otro id', await B.evaluate(() => newContextId('Otra SA', 'Principal') === 'otra-sa__principal-2'));
  await c.close();
}

// ── X. Borrar un proyecto limpia lo pendiente y la base recordada de sus cajas (la barra roja no queda prendida por algo que ya no existe) ──
{
  const c = await contexto(semD([mk(D1, 0, [{ imp: 500, cpt: 'x', ref: '' }])], [CTX_FK, CTX_OT], { 'caja_user_days_v2::ot::ARS': [mk(D1, 0, [{ imp: 70, cpt: 'y', ref: '' }])] })); const A = await abrir(c);
  await A.evaluate(() => { _pendientes['caja_user_days_v2::ot::ARS'] = JSON.stringify([{ iso: '2026-12-03', empty: false, movs: [] }]); storageOK = false; _avisoNoGuardo(new Error('x')); });
  ok('X0 (control) hay barra roja y un pendiente', await A.evaluate(() => !!document.getElementById('noGuardoBar') && Object.keys(_pendientes).length === 1));
  await A.evaluate(() => removeContextStorage('ot'));
  ok('X1 al borrar el proyecto se va el pendiente, la base recordada y la barra roja', await A.evaluate(() => Object.keys(_pendientes).length === 0 && !_baseDias['caja_user_days_v2::ot::ARS'] && !document.getElementById('noGuardoBar') && storageOK === true));
  ok('X2 y un proyecto NUEVO con el mismo nombre no abre con esos días', await A.evaluate(() => loadUserDaysFor('ot', 'ARS').length === 0));
  await c.close();
}

// ── Y. La nube: no resucita proyectos borrados ni pisa lo que otra ventana cambió, y un guardado a medias no borra patas válidas ──
{
  const dOt = [mk(D1, 0, [{ imp: 70, cpt: 'y', ref: '' }])];
  let c = await contexto(semD([mk(D1, 0, [{ imp: 500, cpt: 'x', ref: '' }])])); let A = await abrir(c);
  await A.evaluate(() => { delContexts['ot'] = Date.now() + 5; saveDelMaps(); });
  await A.evaluate(([ot, dia]) => applyRemote({ contexts: [{ id: 'fk', empresa: 'FEKOMP', proyecto: 'Alquileres' }, ot], data: { ot: { ARS: [dia], USD: [] }, fk: { ARS: [], USD: [] } }, loans: [] }), [CTX_OT, dOt[0]]);
  ok('Y1 la nube todavía guarda los días de un proyecto borrado: no se vuelven a crear sus claves en este equipo', await A.evaluate(() => localStorage.getItem('caja_user_days_v2::ot::ARS') === null && !contexts.some(c => c.id === 'ot')));
  ok('Y2 un proyecto nuevo con el nombre de uno BORRADO recibe otro id (no hereda sus días de la nube)', await A.evaluate(() => { delContexts['otra-sa__principal'] = 1; return newContextId('Otra SA', 'Principal') === 'otra-sa__principal-2'; }));
  await c.close();

  c = await contexto(semD([mk(D1, 0, [{ imp: 500, cpt: 'x', ref: '' }])])); A = await abrir(c);
  await A.evaluate(ot => { localStorage.setItem('caja_contexts_v1', JSON.stringify([{ id: 'fk', empresa: 'FEKOMP', proyecto: 'Alquileres' }, ot])); }, CTX_OT);   // otra ventana creó «ot»: esta todavía no procesó el evento
  await A.evaluate(() => applyRemote({ contexts: [{ id: 'fk', empresa: 'FEKOMP', proyecto: 'Alquileres' }], data: {}, loans: [] }));
  ok('Y3 un snapshot de la nube más viejo NO borra el proyecto que creó la otra ventana (se parte de lo guardado, no de la memoria de esta)', await A.evaluate(() => JSON.parse(localStorage.getItem('caja_contexts_v1')).some(c => c.id === 'ot') && contexts.some(c => c.id === 'ot')));
  await c.close();

  c = await contexto({ caja_active_currency_v1: 'ARS' }); A = await abrir(c); let B2 = await abrir(c); await congelar(B2);
  await A.waitForTimeout(400);
  await A.evaluate(() => { contexts.push({ id: 'pa', empresa: 'E', proyecto: 'PA', mod: Date.now() }); saveContexts(); });
  await B2.waitForTimeout(300);
  await B2.evaluate(() => { contexts.push({ id: 'pb', empresa: 'E', proyecto: 'PB', mod: Date.now() }); saveContexts(); });
  await A.waitForTimeout(400);
  ok('Y6 sin `caja_contexts_v1` guardado (instalación nueva): los proyectos que crean las dos ventanas quedan los dos', await A.evaluate(() => { const l = JSON.parse(localStorage.getItem('caja_contexts_v1') || '[]').map(c => c.id).sort(); return l.includes('pa') && l.includes('pb'); }));
  await c.close();

  const pata = (imp, dir) => mk(D1, 0, [{ imp, cpt: 'Préstamo ' + dir, ref: 'PRESTAMO#L1' }]);
  c = await contexto(semD([], [CTX_FK, CTX_OT])); A = await abrir(c);
  await romper(A, /^caja_user_days_v2::ot::ARS/);
  const remoto = { contexts: [CTX_FK, CTX_OT], data: { fk: { ARS: [pata(-1000, 'a')], USD: [] }, ot: { ARS: [pata(1000, 'de')], USD: [] } }, loans: [{ id: 'L1', iso: D1, from: CTX_FK, to: CTX_OT, cur: 'ARS', amount: 1000, note: '' }] };
  await A.evaluate(r => applyRemote(r), remoto);
  const gf = await leer(A);
  ok('Y4 si una clave no se puede escribir, el resto SÍ (la lista de préstamos) y el barrido no borra la pata válida de la otra caja', await A.evaluate(() => JSON.parse(localStorage.getItem('caja_loans_v1') || '[]').length === 1) && gf && gf.some(d => (d.movs || []).some(m => m.ref === 'PRESTAMO#L1')), JS(gf));
  ok('Y5 y lo que no entró queda PENDIENTE y avisado en vez de perderse', await A.evaluate(() => Object.keys(_pendientes).some(k => /ot::ARS/.test(k)) && !!document.getElementById('noGuardoBar')));
  await c.close();
}

// ── Z. Restaurar un respaldo recupera lo que se había borrado (día, proyecto, préstamo) y el aviso es honesto ──
{
  const c = await contexto(semD([mk(D1, 0, [{ imp: 500, cpt: 'x', ref: '' }, { imp: 100, cpt: 'y', ref: '' }])], [CTX_FK, CTX_OT], { 'caja_user_days_v2::ot::ARS': [mk(D1, 0, [{ imp: 70, cpt: 'z', ref: '' }])] })); const A = await abrir(c); await trampaConfirm(A);
  const resp = await A.evaluate(() => JSON.stringify(fullBackupPayload()));
  await A.evaluate(iso => deleteDay(iso), D1);                                                 // borra el día
  await A.evaluate(() => { delContexts['ot'] = Date.now() + 5; contexts = contexts.filter(c => c.id !== 'ot'); saveDelMaps(); saveContexts(); removeContextStorage('ot'); });   // borra el proyecto «ot»
  await A.setInputFiles('#importFile', { name: 'caja.json', mimeType: 'application/json', buffer: Buffer.from(resp) });
  await A.waitForTimeout(500);
  await A.evaluate(() => applyRemote({}));                                                    // el siguiente cruce con la nube no debe volver a borrarlo
  const e = await A.evaluate(() => ({ dia: (JSON.parse(localStorage.getItem('caja_user_days_v2::fk::ARS') || '[]').find(d => d.iso === '2026-12-01') || {}), ot: contexts.some(c => c.id === 'ot'), otDias: JSON.parse(localStorage.getItem('caja_user_days_v2::ot::ARS') || '[]').length }));
  ok('Z0 el día borrado vuelve con sus 2 movimientos al importar el respaldo (la lápida ya no lo vuelve a borrar)', !e.dia.empty && (e.dia.movs || []).length === 2, JS(e));
  ok('Z0b el proyecto borrado vuelve con sus días y SOBREVIVE al siguiente cruce con la nube', e.ot && e.otDias === 1, JS(e));
  await c.close();
}

// ───────────────────────── Retoques de la tercera revisión independiente (v133) ─────────────────────────
const addMov = (p, iso, imp, k) => p.evaluate(([iso, imp, k]) => { const ud = k ? loadUserDaysFor(k, 'ARS') : userDays; let d = ud.find(x => x.iso === iso); d.movs.push({ imp, cpt: 'm' + imp, ref: '' }); d.nmov = d.movs.length; if (k) saveUserDaysFor(k, 'ARS', ud); else saveUser(); }, [iso, imp, k || null]);
const cuantos = (d, imp) => ((d && d.movs) || []).filter(m => m.imp === imp).length;

// ── AA. Tras un guardado FALLIDO, lo que trajo la otra ventana no se vuelve a sumar en cada guardado siguiente (antes aparecía N veces: saldo inflado) ──
{
  let c = await contexto(semD([mk(D1, 0, [{ imp: 100, cpt: 'x', ref: '' }])])); let A = await abrir(c); let B = await abrir(c);
  await romper(A, /^caja_user_days_v2::fk::ARS/);
  await addMov(A, D1, 11);                           // falla: queda pendiente
  await addMov(B, D1, 777);                          // la otra ventana guarda (A ignora el evento: tiene la clave pendiente)
  await A.waitForTimeout(300);
  await addMov(A, D1, 22); await addMov(A, D1, 33);  // siguen fallando
  await A.evaluate(() => { window.__romper = false; });
  await addMov(A, D1, 44);
  const g = await diaG(A, D1);
  ok('AA1 el movimiento de la otra ventana queda UNA vez (aunque A haya guardado 3 veces con la escritura fallando)', cuantos(g, 777) === 1 && cuantos(g, 11) === 1 && cuantos(g, 44) === 1 && cuantos(g, 100) === 1, JS(imps(g)));
  await c.close();

  // Caja que NO es la activa (destino de un préstamo): cada operación vuelve a cargarla y unirla (las patas caen en el MISMO día que el movimiento de la otra ventana)
  const dOt = [mk(D1, 0, [{ imp: 70, cpt: 'y', ref: '' }])];
  c = await contexto(semD([mk(D1, 0, [{ imp: 500, cpt: 'x', ref: '' }])], [CTX_FK, CTX_OT], { 'caja_user_days_v2::ot::ARS': dOt })); A = await abrir(c); B = await abrir(c);
  await romper(A, /^caja_user_days_v2::ot::ARS/);
  await A.evaluate(iso => registerLoan(activeContext(), contexts[1], 'ARS', 1000, 'p1', iso), D1);
  await addMov(B, D1, 7777, 'ot');
  await A.waitForTimeout(300);
  await A.evaluate(iso => { registerLoan(activeContext(), contexts[1], 'ARS', 2000, 'p2', iso); registerLoan(activeContext(), contexts[1], 'ARS', 3000, 'p3', iso); }, D1);
  await A.evaluate(() => { window.__romper = false; });
  await A.evaluate(iso => registerLoan(activeContext(), contexts[1], 'ARS', 4000, 'p4', iso), D1);
  const go = await diaG(A, D1, 'caja_user_days_v2::ot::ARS');
  ok('AA2 en la caja de destino (no activa) lo de la otra ventana también queda UNA vez (v132 lo repetía 3)', cuantos(go, 7777) === 1 && cuantos(go, 70) === 1, JS(imps(go)));
  await c.close();

  // Control: una lectura de sólo lectura con la clave activa pendiente NO apaga la unión del próximo guardado
  c = await contexto(semD([mk(D1, 0, [{ imp: 100, cpt: 'x', ref: '' }])])); A = await abrir(c); B = await abrir(c);
  await romper(A, /^caja_user_days_v2::fk::ARS/);
  await addMov(A, D1, 11);
  await addMov(B, D1, 777);
  await A.waitForTimeout(300);
  await A.evaluate(() => { loadUserDaysFor('fk', 'ARS'); _nReales('fk', 'ARS'); loadUserDaysFor('fk', 'ARS'); window.__romper = false; });
  await addMov(A, D1, 44);
  const g3 = await diaG(A, D1);
  ok('AA3 (control) tras lecturas de sólo lectura, el siguiente guardado igual trae lo de la otra ventana, una vez', cuantos(g3, 777) === 1 && cuantos(g3, 11) === 1 && cuantos(g3, 44) === 1, JS(imps(g3)));
  await c.close();
}

// ── AA4. Idem con el SALDO INICIAL del primer día (lo tipea una persona): el último valor de la otra ventana gana aunque A haya guardado varias veces con la escritura fallando ──
{
  const c = await contexto(semD([mk(D1, 0, [{ imp: 100, cpt: 'x', ref: '' }])])); const A = await abrir(c); const B = await abrir(c);
  await romper(A, /^caja_user_days_v2::fk::ARS/);
  await addMov(A, D1, 11);                                                                          // falla
  await B.evaluate(() => { userDays[0].si = 1000; saveUser(); });
  await A.waitForTimeout(300);
  await addMov(A, D1, 22);                                                                          // falla otra vez: adopta si=1000
  await B.evaluate(() => { userDays[0].si = 2000; saveUser(); });
  await A.waitForTimeout(300);
  await A.evaluate(() => { window.__romper = false; });
  await addMov(A, D1, 33);
  const g = await diaG(A, D1);
  ok('AA4 el saldo inicial que cambió la otra ventana por SEGUNDA vez (2000) no se pierde ni vuelve al primero (1000), y los movimientos de A siguen', g && g.si === 2000 && cuantos(g, 11) === 1 && cuantos(g, 22) === 1 && cuantos(g, 33) === 1, JS(g && [g.si, imps(g)]));
  await c.close();
}

// ── AB. Un préstamo que se RESTAURÓ (sello nuevo, posterior a su lápida) no lo borra el guardado de préstamos de una ventana desactualizada ──
{
  const c = await contexto(semD([mk(D1, 0, [{ imp: 500, cpt: 'x', ref: '' }])], [CTX_FK, CTX_OT])); const A = await abrir(c); const B = await abrir(c);
  await congelar(B);                                                                // B no procesa los eventos: sigue creyendo que no hay préstamos
  const LX = { id: 'ln_X', iso: D1, from: CTX_FK, to: CTX_OT, cur: 'ARS', amount: 1000, note: '', mod: Date.now() };
  await A.evaluate(l => { localStorage.setItem('caja_del_loans_v1', JSON.stringify({ ln_X: Date.now() - 5000 })); localStorage.setItem('caja_loans_v1', JSON.stringify([l])); }, LX);
  await B.evaluate(iso => registerLoan(activeContext(), contexts[1], 'ARS', 50, 'otro-AB', iso), ISO);
  const ids = (await leer(B, 'caja_loans_v1') || []).map(l => l.id);
  ok('AB1 el préstamo restaurado (más nuevo que su lápida) sobrevive al guardado de la ventana vieja, y el nuevo también', ids.includes('ln_X') && ids.length === 2, JS(ids));
  await c.close();
}

// ── AC. Restaurar un respaldo devuelve el préstamo CON sus dos movimientos de caja (no sólo el registro) ──
{
  const c = await contexto(semD([mk(D1, 0, [{ imp: 500, cpt: 'x', ref: '' }])], [CTX_FK, CTX_OT], { 'caja_user_days_v2::ot::ARS': [mk(D1, 0, [{ imp: 70, cpt: 'y', ref: '' }])] })); const A = await abrir(c); await trampaConfirm(A); await espiarToasts(A);
  await A.evaluate(iso => registerLoan(activeContext(), contexts[1], 'ARS', 1000, 'prestamo-AC', iso), D1);
  const resp = await A.evaluate(() => JSON.stringify(fullBackupPayload()));
  await A.evaluate(() => deleteLoan(loans[0].id));
  const patasDe = async k => (await leer(A, k) || []).reduce((n, d) => n + (d.movs || []).filter(m => /^PRESTAMO#/.test(m.ref || '')).length, 0);
  ok('AC0 (control) al borrar el préstamo se van sus dos patas', (await patasDe('caja_user_days_v2::fk::ARS')) === 0 && (await patasDe('caja_user_days_v2::ot::ARS')) === 0);
  await A.setInputFiles('#importFile', { name: 'caja.json', mimeType: 'application/json', buffer: Buffer.from(resp) });
  await A.waitForTimeout(500);
  const nl = await A.evaluate(() => loans.length);
  ok('AC1 el préstamo vuelve con su pata de egreso en el origen y la de ingreso en el destino (los saldos de préstamos cuadran con la caja)', nl === 1 && (await patasDe('caja_user_days_v2::fk::ARS')) === 1 && (await patasDe('caja_user_days_v2::ot::ARS')) === 1, JS({ nl, fk: await patasDe('caja_user_days_v2::fk::ARS'), ot: await patasDe('caja_user_days_v2::ot::ARS') }));
  const dfk = await diaG(A, D1), dot = await diaG(A, D1, 'caja_user_days_v2::ot::ARS');
  ok('AC2 con los importes correctos (-1000 / +1000) y sin duplicar lo que ya había', cuantos(dfk, -1000) === 1 && cuantos(dot, 1000) === 1 && cuantos(dfk, 500) === 1 && cuantos(dot, 70) === 1, JS([imps(dfk), imps(dot)]));
  await A.setInputFiles('#importFile', { name: 'caja.json', mimeType: 'application/json', buffer: Buffer.from(resp) });
  await A.waitForTimeout(400);
  ok('AC3 restaurar el mismo respaldo otra vez no duplica las patas', (await patasDe('caja_user_days_v2::fk::ARS')) === 1 && (await patasDe('caja_user_days_v2::ot::ARS')) === 1 && await A.evaluate(() => loans.length === 1));
  await c.close();

  // AC4. El registro del préstamo se perdió pero las patas siguen en las cajas: al restaurar vuelve el préstamo SIN duplicar las patas que ya estaban
  const c2 = await contexto(semD([mk(D1, 0, [{ imp: 500, cpt: 'x', ref: '' }])], [CTX_FK, CTX_OT], { 'caja_user_days_v2::ot::ARS': [mk(D1, 0, [{ imp: 70, cpt: 'y', ref: '' }])] })); const A2 = await abrir(c2); await trampaConfirm(A2);
  await A2.evaluate(iso => registerLoan(activeContext(), contexts[1], 'ARS', 1000, 'prestamo-AC4', iso), D1);
  const resp2 = await A2.evaluate(() => JSON.stringify(fullBackupPayload()));
  await A2.evaluate(() => { loans = []; saveLoans(); });                      // sólo el registro: las patas quedan
  await A2.setInputFiles('#importFile', { name: 'caja.json', mimeType: 'application/json', buffer: Buffer.from(resp2) });
  await A2.waitForTimeout(500);
  const pf = await diaG(A2, D1), po = await diaG(A2, D1, 'caja_user_days_v2::ot::ARS');
  ok('AC4 el préstamo vuelve y sus patas, que ya estaban, NO se duplican (-1000 y +1000 una sola vez)', await A2.evaluate(() => loans.length === 1) && cuantos(pf, -1000) === 1 && cuantos(po, 1000) === 1, JS([imps(pf), imps(po)]));
  await c2.close();
}

// ── AD. Si LA NUBE elimina el proyecto activo, se cierra el editor y se avisa (antes «Guardar día» asentaba la plata en el proyecto de al lado) ──
{
  const c = await contexto(semD([mk(D1, 0, [{ imp: 500, cpt: 'x', ref: '' }])], [CTX_FK, CTX_OT], { 'caja_user_days_v2::ot::ARS': [mk(D1, 0, [{ imp: 70, cpt: 'y', ref: '' }])] })); const A = await abrir(c); await espiarToasts(A);
  await A.evaluate(() => { openEditor(null); });
  await A.evaluate(ot => applyRemote({ delContexts: { fk: Date.now() + 5 }, contexts: [ot], data: { ot: { ARS: [], USD: [] } }, loans: [] }), CTX_OT);
  const e = await A.evaluate(() => ({ editor: document.getElementById('edOverlay').classList.contains('on'), activo: activeContextId, clave: localStorage.getItem(ACTIVE_CTX_KEY), ta: window.__ta, dias: userDays.map(d => d.iso) }));
  ok('AD1 el editor se cierra, se pasa a la otra caja (y se recuerda) y se avisa con un cartel que dice que se cerró lo que se estaba editando', !e.editor && e.activo === 'ot' && e.clave === 'ot' && e.ta.some(t => /Otro dispositivo eliminó el proyecto/.test(t) && /Se cerró lo que estabas editando/.test(t)), JS(e));
  ok('AD2 y la pantalla tiene los días de la caja nueva (no los del proyecto borrado)', e.dias.length === 1 && e.dias[0] === D1 && await A.evaluate(() => userDays.every(d => (d.movs || []).every(m => m.imp !== 500))), JS(e));
  await c.close();
}

// ── AE. Respaldo del formato VIEJO (un solo arreglo de días): recupera lo borrado y el aviso cuenta sólo lo que entró ──
{
  const c = await contexto(semD([mk(D1, 0, [{ imp: 500, cpt: 'x', ref: '' }]), mk(D2, 0, [{ imp: 300, cpt: 'y', ref: '' }])])); const A = await abrir(c); await trampaConfirm(A); await espiarToasts(A);
  const viejo = await A.evaluate(() => JSON.stringify(userDays));
  await A.evaluate(iso => deleteDay(iso), D1);
  await A.setInputFiles('#importFile', { name: 'caja-vieja.json', mimeType: 'application/json', buffer: Buffer.from(viejo) });
  await A.waitForTimeout(400);
  const d1 = await diaG(A, D1);
  ok('AE1 el día borrado vuelve al importar el respaldo viejo (la lápida ya no gana)', d1 && !d1.empty && cuantos(d1, 500) === 1, JS(d1));
  ok('AE2 el aviso dice cuántos días ENTRARON de verdad (1: el borrado; el otro ya estaba igual y no cuenta)', await A.evaluate(() => window.__t.some(t => /^1 día\(s\) importado\(s\)$/.test(t))), JS(await A.evaluate(() => window.__t)));
  await c.close();
}

// ── AF. La vista Préstamos NO pisa el formulario cuando otra ventana cambia algo (ni el de alta ni el de edición) ──
{
  const c = await contexto(semD([mk(D1, 0, [{ imp: 500, cpt: 'x', ref: '' }])], [CTX_FK, CTX_OT])); const A = await abrir(c); const B = await abrir(c);
  await B.evaluate(() => goToView('loans'));
  await B.evaluate(iso => { document.getElementById('loanFrom').value = 'ot'; document.getElementById('loanTo').value = 'fk'; document.getElementById('loanCur').value = 'USD'; document.getElementById('loanDate').value = iso; document.getElementById('loanAmt').value = '1000'; document.getElementById('loanNote').value = 'a medio escribir'; }, D2);
  await A.evaluate(iso => registerLoan(activeContext(), contexts[1], 'ARS', 10, 'de A', iso), ISO);
  await B.waitForTimeout(700);
  const f = await B.evaluate(() => ({ from: loanFrom.value, to: loanTo.value, cur: loanCur.value, date: loanDate.value, amt: loanAmt.value, nota: loanNote.value, tabla: document.getElementById('loanTable').textContent.includes('de A') }));
  ok('AF1 origen, destino, moneda y fecha que se estaban eligiendo siguen igual (y la tabla muestra lo de A)', f.from === 'ot' && f.to === 'fk' && f.cur === 'USD' && f.date === D2 && f.amt === '1000' && f.nota === 'a medio escribir' && f.tabla, JS(f));
  // edición de un préstamo existente
  await A.evaluate(iso => registerLoan(contexts[1], contexts[0], 'USD', 500, 'L1', iso), D1);
  await B.waitForTimeout(600);
  await B.evaluate(() => { const l = loans.find(x => x.note === 'L1'); editLoan(l.id); document.getElementById('loanAmt').value = '600'; });
  await A.evaluate(iso => registerLoan(activeContext(), contexts[1], 'ARS', 11, 'otro de A', iso), ISO);
  await B.waitForTimeout(700);
  const g = await B.evaluate(() => ({ from: loanFrom.value, to: loanTo.value, cur: loanCur.value, date: loanDate.value, amt: loanAmt.value, editando: editingLoanId }));
  ok('AF2 con un préstamo EN EDICIÓN el formulario conserva su origen, destino, moneda y fecha (guardar no lo convierte en otro préstamo)', g.from === 'ot' && g.to === 'fk' && g.cur === 'USD' && g.date === D1 && g.amt === '600' && !!g.editando, JS(g));
  await B.evaluate(() => loanSubmit.click()); await B.waitForTimeout(300);
  const L = await B.evaluate(() => loans.filter(x => x.note === 'L1').map(l => [l.from.id, l.to.id, l.cur, l.amount]));
  ok('AF3 al guardar la edición queda ot→fk USD 600', L.length === 1 && JS(L[0]) === JS(['ot', 'fk', 'USD', 600]), JS(L));
  await c.close();
}

// ── AF4. Un evento de «contextos» que llega entre las patas y la lista de préstamos de otra ventana NO hace que se borren las patas (el barrido ya no corre desde el listener) ──
{
  const CTX_TR = { id: 'tr', empresa: 'Tercera SA', proyecto: 'Principal' };
  const c = await contexto(semD([mk(D1, 0, [{ imp: 500, cpt: 'x', ref: '' }])], [CTX_FK, CTX_OT, CTX_TR], { 'caja_user_days_v2::ot::ARS': [mk(D1, 0, [{ imp: 70, cpt: 'y', ref: '' }])], 'caja_user_days_v2::tr::ARS': [mk(D1, 0, [{ imp: 80, cpt: 'z', ref: '' }])] })); const A = await abrir(c); const B = await abrir(c);
  await B.evaluate(() => goToView('loans'));
  await A.evaluate(iso => { applyLoanMovement('ot', 'ARS', iso, -1000, 'Préstamo a Tercera SA', 'PRESTAMO#LZ'); applyLoanMovement('tr', 'ARS', iso, 1000, 'Préstamo de Otra SA', 'PRESTAMO#LZ'); }, D1);
  await A.evaluate(() => { contexts.push({ id: 'zz', empresa: 'Zeta SA', proyecto: 'Principal', mod: Date.now() }); saveContexts(); });
  await B.waitForTimeout(700);
  await A.evaluate(iso => { loans.push({ id: 'LZ', iso, from: { id: 'ot', empresa: 'Otra SA', proyecto: 'Principal' }, to: { id: 'tr', empresa: 'Tercera SA', proyecto: 'Principal' }, cur: 'ARS', amount: 1000, note: '' }); saveLoans(); }, D1);
  await B.waitForTimeout(500);
  const pot = await diaG(A, D1, 'caja_user_days_v2::ot::ARS'), ptr = await diaG(A, D1, 'caja_user_days_v2::tr::ARS');
  ok('AF4 las dos patas del préstamo siguen en sus cajas (la ventana que mira Préstamos no las barrió por llegarle antes la lista de proyectos)', cuantos(pot, -1000) === 1 && cuantos(ptr, 1000) === 1, JS([imps(pot), imps(ptr)]));
  ok('AF5 y B ve el proyecto nuevo en los selectores (se repinta la lista sin tocar lo elegido)', await B.evaluate(() => [...document.getElementById('loanFrom').options].some(o => o.value === 'zz')));
  await c.close();
}

// ── AG. Los avisos: el rojo no tapa a la confirmación, y los invisibles no interceptan toques ──
{
  const c = await contexto(); const A = await abrir(c);
  await A.evaluate(() => { toastAviso('Otra ventana modificó el día que estás editando'); toast('Día actualizado'); });
  await A.waitForTimeout(500);
  const r = await A.evaluate(() => { const t = document.getElementById('toast').getBoundingClientRect(), a = document.getElementById('toastAviso').getBoundingClientRect(); return { tb: t.bottom, at: a.top, ta: t.top, aa: a.bottom }; });
  ok('AG1 la confirmación se apila ENCIMA del aviso rojo (no queda tapada: sus rectángulos no se solapan)', r.tb <= r.at + 1, JS(r));
  ok('AG2 los dos son transparentes a los toques (`pointer-events:none`): invisibles no tapan el botón «Guardar» del celular', await A.evaluate(() => ['toast', 'toastAviso'].every(id => getComputedStyle(document.getElementById(id)).pointerEvents === 'none')));
  await A.evaluate(() => toast('solo'));
  await A.waitForTimeout(3600);
  await A.evaluate(() => { toastAviso('otro aviso'); });
  await A.waitForTimeout(400);
  await A.evaluate(() => toast('nuevo'));
  await A.waitForTimeout(400);
  const r2 = await A.evaluate(() => { const t = document.getElementById('toast').getBoundingClientRect(), a = document.getElementById('toastAviso').getBoundingClientRect(); return { tb: t.bottom, at: a.top }; });
  ok('AG3 también si la confirmación llega DESPUÉS de que el aviso ya estaba a la vista', r2.tb <= r2.at + 1, JS(r2));
  await c.close();
}

// ── AH. La barra roja de «no se pudo guardar» no tapa el menú ☰ ni el selector de proyecto, y no sale en el papel ──
{
  const c = await contexto(); const A = await abrir(c);
  for (const [w, h] of [[390, 844], [320, 568], [1400, 900]]) {
    await A.setViewportSize({ width: w, height: h });
    await romper(A, /^caja_user_days_v2::fk::ARS/);
    await devolucion(A);
    await A.waitForTimeout(300);
    const m = await A.evaluate(() => { const b = document.getElementById('noGuardoBar').getBoundingClientRect(), tb = document.querySelector('.topbar').getBoundingClientRect(), mt = document.querySelector('.menu-toggle').getBoundingClientRect(), sd = document.querySelector('.side').getBoundingClientRect(); return { barra: b.bottom, topbar: tb.top, toggle: mt.top, toggleVisible: getComputedStyle(document.querySelector('.menu-toggle')).display !== 'none', side: sd.top, ngb: getComputedStyle(document.documentElement).getPropertyValue('--ngb').trim() }; });
    ok(`AH1 a ${w}px el topbar${w < 1000 ? ' y el botón ☰' : ''} quedan DEBAJO de la barra roja (no tapados)`, m.topbar >= m.barra - 1 && (!m.toggleVisible || m.toggle >= m.barra - 1) && m.ngb !== '', JS(m));
    await A.evaluate(() => { window.__romper = false; });
    await A.evaluate(() => { _ocultarAvisoNoGuardo(); });
    ok(`AH2 a ${w}px al cerrar la barra se libera el espacio (la variable --ngb se va)`, await A.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ngb').trim() === '' && !document.getElementById('noGuardoBar')));
  }
  await A.setViewportSize({ width: 1400, height: 900 });
  await romper(A, /^caja_user_days_v2::fk::ARS/); await devolucion(A);
  await A.evaluate(() => _ocultarAvisoNoGuardo());
  ok('AH5 la reserva de espacio (--ngb) se fija en el mismo instante en que aparece la barra (no espera a un observador)', await A.evaluate(() => { _avisoNoGuardo(new Error('x')); const v = getComputedStyle(document.documentElement).getPropertyValue('--ngb').trim(); return /^[1-9]\d*(\.\d+)?px$/.test(v); }));
  await A.evaluate(() => _ocultarAvisoNoGuardo());
  await romper(A, /^caja_user_days_v2::fk::ARS/); await devolucion(A);
  await A.emulateMedia({ media: 'print' });
  const imp = await A.evaluate(() => ({ barra: getComputedStyle(document.getElementById('noGuardoBar')).display, pad: getComputedStyle(document.querySelector('.app')).paddingTop }));
  ok('AH3 al imprimir la barra no sale y la app no queda corrida hacia abajo', imp.barra === 'none' && imp.pad === '0px', JS(imp));
  await A.emulateMedia({ media: 'screen' });
  await A.setViewportSize({ width: 390, height: 844 });
  const alto = await A.evaluate(() => document.getElementById('noGuardoBar').getBoundingClientRect().height);
  ok('AH4 en celular la barra es compacta (ajuste móvil: menos de 110 px)', alto < 110, String(alto));
  await c.close();
}

// ── AI. Lo pendiente de un proyecto que OTRA ventana borró se descarta (la barra roja y el aviso al cerrar no quedan para siempre) ──
{
  const c = await contexto(semD([mk(D1, 0, [{ imp: 500, cpt: 'x', ref: '' }])], [CTX_FK, CTX_OT], { 'caja_user_days_v2::ot::ARS': [mk(D1, 0, [{ imp: 70, cpt: 'y', ref: '' }])] })); const A = await abrir(c); const B = await abrir(c);
  await romper(B, /^caja_user_days_v2::ot::ARS/);
  await B.evaluate(iso => registerLoan(activeContext(), contexts[1], 'ARS', 1000, 'pend', iso), ISO);
  ok('AI0 (control) B tiene una clave pendiente de «ot» y la barra roja', await B.evaluate(() => Object.keys(_pendientes).some(k => /ot::ARS/.test(k)) && !!document.getElementById('noGuardoBar')));
  await A.evaluate(() => { delContexts['ot'] = Date.now() + 5; saveDelMaps(); contexts = contexts.filter(c => c.id !== 'ot'); saveContexts(); });
  await B.waitForTimeout(700);
  const e = await B.evaluate(() => ({ pend: Object.keys(_pendientes), barra: !!document.getElementById('noGuardoBar'), base: Object.keys(_baseDias).filter(k => /::ot::/.test(k)), baseSi: Object.keys(_baseSi).filter(k => /::ot::/.test(k)) }));
  ok('AI1 se va el pendiente, la base recordada (días y saldo inicial) y la barra roja', e.pend.length === 0 && !e.barra && e.base.length === 0 && e.baseSi.length === 0, JS(e));
  await c.close();
}

// ── AI2. Lo mismo cuando el borrado llega por la NUBE ──
{
  const c = await contexto(semD([mk(D1, 0, [{ imp: 500, cpt: 'x', ref: '' }])], [CTX_FK, CTX_OT], { 'caja_user_days_v2::ot::ARS': [mk(D1, 0, [{ imp: 70, cpt: 'y', ref: '' }])] })); const A = await abrir(c);
  await romper(A, /^caja_user_days_v2::ot::ARS/);
  await A.evaluate(iso => registerLoan(activeContext(), contexts[1], 'ARS', 1000, 'pend', iso), ISO);
  await A.evaluate(([f]) => applyRemote({ delContexts: { ot: Date.now() + 5 }, contexts: [f], data: {}, loans: [] }), [CTX_FK]);
  ok('AI2 el borrado que llega por la nube también descarta lo pendiente de ese proyecto y apaga la barra roja', await A.evaluate(() => Object.keys(_pendientes).length === 0 && !document.getElementById('noGuardoBar') && !contexts.some(c => c.id === 'ot')));
  await c.close();
}

// ── AJ. Ramas de la v132 que antes no tenían red ──
{
  // M1: el «Agregar movimiento» abierto de un proyecto NO sobrevive a pasar a otro proyecto (misma fecha)
  const dOt = [mk(D1, 0, [{ imp: 70, cpt: 'y', ref: '' }])];
  let c = await contexto(semD([mk(D1, 0, [{ imp: 500, cpt: 'x', ref: '' }])], [CTX_FK, CTX_OT], { 'caja_user_days_v2::ot::ARS': dOt })); let A = await abrir(c); let B = await abrir(c);
  await B.evaluate(() => { openQuickAdd(last.iso); document.getElementById('qaCpt').value = 'Venta'; });
  await A.evaluate(() => { delContexts['fk'] = Date.now() + 5; saveDelMaps(); contexts = contexts.filter(c => c.id !== 'fk'); saveContexts(); });
  await B.waitForTimeout(700);
  ok('AJ1 si el proyecto activo desaparece, el «Agregar movimiento» a medio tipear NO queda abierto contra la otra caja (misma fecha, otro proyecto)', await B.evaluate(() => activeContextId === 'ot' && !document.getElementById('qaCpt')));
  await c.close();

  // M3: el selector de respaldo no cuenta lápidas
  c = await contexto(semD([mk(D1, 0, [{ imp: 500, cpt: 'x', ref: '' }]), lap(D2), lap(D3)])); A = await abrir(c);
  await A.evaluate(() => openBackupPicker());
  const txt = await A.evaluate(() => document.getElementById('bk_list').textContent.replace(/\s+/g, ' '));
  ok('AJ2 el selector de respaldo cuenta 1 día (las 2 lápidas no son días)', /\(1 día\(s\)\)/.test(txt), txt);
  await c.close();

  // M4: el listener repinta el detalle de créditos cuando cambian proyectos/préstamos
  c = await contexto(semD([mk(D1, 0, [], { credMovs: [{ imp: 100, note: 'Ana' }], credAdj: 100, cred: 100 })], [CTX_FK, CTX_OT])); A = await abrir(c); B = await abrir(c);
  await B.evaluate(() => { renderCreditDetailModal(null); window.__rep = 0; const o = renderCreditDetailModal; window.renderCreditDetailModal = function () { window.__rep++; return o.apply(this, arguments); }; });
  await A.evaluate(() => { contexts.push({ id: 'zz', empresa: 'Zeta SA', proyecto: 'Principal', mod: Date.now() }); saveContexts(); });
  await B.waitForTimeout(700);
  ok('AJ3 un cambio de proyectos/préstamos en otra ventana repinta el detalle de créditos abierto', await B.evaluate(() => window.__rep >= 1), String(await B.evaluate(() => window.__rep)));
  await c.close();

  // M5: la nube no resucita un préstamo que este equipo borró (lápida local)
  c = await contexto(semD([mk(D1, 0, [{ imp: 500, cpt: 'x', ref: '' }])], [CTX_FK, CTX_OT])); A = await abrir(c);
  await A.evaluate(() => { delLoans['LDEL'] = Date.now() + 5; saveDelMaps(); });
  await A.evaluate(([f, o]) => applyRemote({ contexts: [f, o], data: {}, loans: [{ id: 'LDEL', iso: '2026-12-01', from: f, to: o, cur: 'ARS', amount: 5, note: '' }] }), [CTX_FK, CTX_OT]);
  ok('AJ4 un préstamo borrado en este equipo no vuelve cuando la nube todavía lo trae', await A.evaluate(() => !loans.some(l => l.id === 'LDEL') && !JSON.parse(localStorage.getItem('caja_loans_v1') || '[]').some(l => l.id === 'LDEL')));
  await c.close();

  // M7: una caja que NO es la activa con una lápida y un día real de la misma fecha se lee como UN día
  c = await contexto(semD([mk(D1, 0, [{ imp: 500, cpt: 'x', ref: '' }])], [CTX_FK, CTX_OT], { 'caja_user_days_v2::ot::ARS': [lap(D1), mk(D1, 0, [{ imp: 70, cpt: 'y', ref: '' }, { imp: 80, cpt: 'z', ref: '' }])] })); A = await abrir(c);
  const ot = await A.evaluate(() => loadUserDaysFor('ot', 'ARS').filter(d => d.iso === '2026-12-01').map(d => [d.empty, (d.movs || []).length]));
  ok('AJ5 en una caja que no es la activa, una lápida y un día real de la misma fecha se leen como UN día (el real)', ot.length === 1 && !ot[0][0] && ot[0][1] === 2, JS(ot));
  await c.close();

  // M8: el aviso de importar cuenta sólo los días que entraron (uno que pierde contra lo de acá no cuenta)
  c = await contexto(semD([mk(D1, 0, [{ imp: 500, cpt: 'x', ref: '' }], { mod: Date.now() + 100000 })])); A = await abrir(c); await trampaConfirm(A); await espiarToasts(A);
  const viejoD1 = mk(D1, 0, [{ imp: 9, cpt: 'viejo', ref: '' }], { mod: 1000 });
  const resp = JSON.stringify({ exportedAt: ISO, contexts: [CTX_FK], data: { fk: { ARS: [viejoD1, viejoD1], USD: [] } }, loans: [] });
  await A.setInputFiles('#importFile', { name: 'caja.json', mimeType: 'application/json', buffer: Buffer.from(resp) });
  await A.waitForTimeout(400);
  ok('AJ6 importar un día más VIEJO que el de acá no cuenta como importado (0 días), y lo de acá no se pisa', await A.evaluate(() => window.__t.some(t => /importado: 0 día\(s\)/.test(t))) && cuantos(await diaG(A, D1), 500) === 1 && cuantos(await diaG(A, D1), 9) === 0, JS(await A.evaluate(() => window.__t)));
  await c.close();
}

const errs = errores.filter(e => !/net::|Failed to load/.test(e));
ok('Z1 sin errores de página', errs.length === 0, JS(errs));
console.log(res.map(r => r.join(' ')).join('\n'));
const malos = res.filter(r => r[0] !== 'OK ').length;
console.log(malos ? `\n${malos} FALLAS de ${res.length}` : `\n${res.length}/${res.length} OK`);
await b.close();
if (malos) process.exitCode = 1;
