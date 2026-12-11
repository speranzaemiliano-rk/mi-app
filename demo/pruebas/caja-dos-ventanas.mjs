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
async function contexto() {
  const c = await b.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true });
  await c.route('**/*', r => { const u = r.request().url(); if (u.startsWith('http://localhost:8099')) { const f = path.join(ROOT, decodeURIComponent(new URL(u).pathname)); if (fs.existsSync(f) && fs.statSync(f).isFile()) return r.fulfill({ status: 200, contentType: MIME[path.extname(f)] || 'text/plain', body: fs.readFileSync(f) }); return r.fulfill({ status: 404, body: '' }); } return r.fulfill({ status: 200, contentType: /\.js(\?|$)/.test(u) ? 'application/javascript' : 'text/plain', body: '' }); });
  await c.addInitScript(s => { if (!localStorage.getItem('__seeded')) { Object.keys(s).forEach(k => localStorage.setItem(k, typeof s[k] === 'string' ? s[k] : JSON.stringify(s[k]))); localStorage.setItem('__seeded', '1'); } }, semilla);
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
  const f = m ? new Function(m[1] + '; return {_unirListas, _unirDia, _firmaDia};')() : null;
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
  }
}

const errs = errores.filter(e => !/net::|Failed to load/.test(e));
ok('Z1 sin errores de página', errs.length === 0, JS(errs));
console.log(res.map(r => r.join(' ')).join('\n'));
const malos = res.filter(r => r[0] !== 'OK ').length;
console.log(malos ? `\n${malos} FALLAS de ${res.length}` : `\n${res.length}/${res.length} OK`);
await b.close();
if (malos) process.exitCode = 1;
