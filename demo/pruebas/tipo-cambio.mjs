// Tipo de cambio (v601). «No actualiza el tipo de cambio»: el dólar blue sólo se bajaba si el proyecto NO tenía ninguno guardado; una vez
// cargado (a mano o la primera vez) quedaba congelado para siempre y las conversiones («≈ USD … (dólar hoy)») usaban un valor viejo. Ahora:
//  · la PRIMERA vez que alguien con permiso de edición abre el proyecto en el día se trae el de hoy (guarda <base>/tipoCambioInfo = {fecha, origen});
//  · lo cargado a mano rige ese día (no se pisa hasta el día siguiente);
//  · el botón «↻ Hoy» lo trae cuando se quiera, pisando lo que haya;
//  · un lector no escribe, una API caída / con basura no toca nada, la demo conserva su dólar de ejemplo.
// El dólar de la API se simula (la demo deja pasar la lectura real, que sería distinta cada día). Uso: node tipo-cambio.mjs
import { abrirDemo, entrarAlSistema, irA } from './demo-lib.mjs';
const { b, p, red, errores } = await abrirDemo();
const res = [];
const ok = (n, c, x) => { res.push([c ? 'OK ' : 'FALLA', n, c ? '' : x]); };
const _volcar = e => { console.log(res.map(r => r.join(' ')).join('\n')); console.log('ABORTÓ:', String((e && e.message) || e).split('\n')[0]); process.exit(1); };
process.on('uncaughtException', _volcar); process.on('unhandledRejection', _volcar);
await entrarAlSistema(p);
await irA(p, 'Ventas');   // la barra con el dólar no se ve en la pantalla de inicio
const JS = x => JSON.stringify(x);
await p.evaluate(() => {
  window.__alerts = []; window.alert = m => window.__alerts.push(String(m)); window.confirm = () => true;
  window.__tc = { llamadas: 0, modo: 'ok', valor: 1660 };
  const orig = window.fetch;
  window.fetch = function (u, init) {
    if (/dolarapi\.com\/v1\/dolares\/blue/.test(String(u))) {
      const t = window.__tc; t.llamadas++;
      const json = (o, st) => new Response(JSON.stringify(o), { status: st || 200 });
      if (t.modo === 'ok') return Promise.resolve(json({ casa: 'blue', compra: t.valor - 20, venta: t.valor }));
      if (t.modo === 'soloCompra') return Promise.resolve(json({ casa: 'blue', compra: t.valor }));
      if (t.modo === '500') return Promise.resolve(json({}, 500));
      if (t.modo === 'red') return Promise.reject(new TypeError('Failed to fetch'));
      if (t.modo === 'cero') return Promise.resolve(json({ compra: 0, venta: 0 }));
      if (t.modo === 'basura') return Promise.resolve(json({ compra: 'x', venta: 'abc' }));
      if (t.modo === 'lento') return new Promise(r => setTimeout(() => r(json({ casa: 'blue', venta: t.valor })), 400));
      if (t.modo === 'colgado') return new Promise((_, rej) => { if (init && init.signal) init.signal.addEventListener('abort', () => rej(new DOMException('abort', 'AbortError'))); });
    }
    return orig.apply(this, arguments);
  };
});
const modo = (m, valor) => p.evaluate(([m, v]) => { window.__tc.modo = m; window.__tc.llamadas = 0; if (v) window.__tc.valor = v; window.__alerts = []; }, [m, valor || 0]);
const llamadas = () => p.evaluate(() => window.__tc.llamadas);
const hoy = await p.evaluate(() => _hoyLocalISO());
const ayer = await p.evaluate(() => { const d = new Date(); d.setDate(d.getDate() - 1); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); });
// Deja el proyecto con ese dólar y esa info (info null = proyecto anterior a la v601, sin dato)
const fijar = async (tc, info) => {
  // (se iguala también el valor en memoria: si la base ya tenía ese número no hay evento y exchangeRate se quedaría con el de una prueba anterior)
  await p.evaluate(([tc, info]) => { exchangeRate = tc; return db.ref(getBasePath()).update({ tipoCambio: tc, tipoCambioInfo: info }); }, [tc, info]);
  await p.waitForFunction(t => exchangeRate === t, tc, { timeout: 5000 });
};
const leer = () => p.evaluate(async () => {
  const b = getBasePath();
  return { t: (await db.ref(b + '/tipoCambio').once('value')).val(), i: (await db.ref(b + '/tipoCambioInfo').once('value')).val(), er: exchangeRate,
    disp: document.getElementById('exchangeRateDisplay').textContent, inp: document.getElementById('exchangeRateInput').value, title: document.querySelector('.tc-chip').title };
});
const auto = () => p.evaluate(() => cargarTipoCambio());   // lo que corre al abrir el proyecto

ok('0 el proyecto tiene la referencia al origen del dólar', await p.evaluate(() => typeof REF_TC_INFO !== 'undefined' && !!REF_TC_INFO && /\/tipoCambioInfo$/.test(REF_TC_INFO.toString())));

// ── A. Automático al abrir el proyecto ───────────────────────────────────────
// A0. la demo conserva su dólar de ejemplo (nada de lo que diga la API de hoy)
await fijar(1545, { fecha: ayer, origen: 'auto' }); await modo('ok', 1660);
const a0 = await auto();
ok('A0 en la demo no se actualiza solo (conserva el dólar de ejemplo y ni consulta la API)', a0 === 0 && (await llamadas()) === 0 && (await leer()).er === 1545, JS([a0, await llamadas()]));
await p.evaluate(() => { window.__RK_DEMO = false; });   // desde acá se prueba como la instalación real

// A1. el caso del reclamo: el dólar guardado es de otro día → se trae el de hoy
await fijar(1545, { fecha: ayer, origen: 'auto' }); await modo('ok', 1660);
let r = await auto(), l = await leer();
ok('A1 dólar de ayer: se trae el de hoy y se aplica', r === 1660 && l.er === 1660 && l.t === 1660, JS([r, l]));
ok('A2 se anota el día y que fue automático', JS(l.i) === JS({ fecha: hoy, origen: 'auto' }), JS(l.i));
ok('A3 la barra muestra el dólar nuevo', l.disp === '$1660.00' && l.inp === '1660.00', JS([l.disp, l.inp]));
ok('A4 el tooltip dice de dónde salió y de cuándo', /autom/i.test(l.title) && l.title.includes(hoy.split('-').reverse().join('/')), l.title);

// A5. proyecto anterior a este cambio (sin info): también se actualiza
await fijar(1545, null); await modo('ok', 1700);
r = await auto(); l = await leer();
ok('A5 dólar viejo SIN dato de origen (el caso real de hoy): se actualiza', r === 1700 && l.t === 1700 && l.i && l.i.fecha === hoy, JS([r, l]));

// A6. ya se actualizó hoy → no vuelve a consultar ni a escribir
await modo('ok', 1800);
r = await auto(); l = await leer();
ok('A6 ya actualizado hoy: no consulta la API ni cambia nada', r === 0 && (await llamadas()) === 0 && l.t === 1700, JS([r, await llamadas(), l.t]));

// A7. lo cargado a mano HOY rige: no se pisa
await fijar(1500, { fecha: hoy, origen: 'manual' }); await modo('ok', 1660);
r = await auto(); l = await leer();
ok('A7 dólar cargado a mano hoy: no se pisa', r === 0 && (await llamadas()) === 0 && l.t === 1500 && l.i.origen === 'manual', JS([r, l]));
ok('A8 el tooltip lo dice «a mano»', /mano/i.test(l.title), l.title);

// A9. lo cargado a mano AYER ya no rige
await fijar(1500, { fecha: ayer, origen: 'manual' }); await modo('ok', 1660);
r = await auto(); l = await leer();
ok('A9 dólar a mano de ayer: se trae el de hoy', r === 1660 && l.t === 1660 && l.i.origen === 'auto', JS([r, l]));

// A10. sin «venta» se usa «compra» (como antes)
await fijar(1545, { fecha: ayer, origen: 'auto' }); await modo('soloCompra', 1650);
r = await auto();
ok('A10 si la API no trae «venta» usa «compra»', r === 1650, JS(r));

// A11. un lector no escribe ni consulta
await fijar(1545, { fecha: ayer, origen: 'auto' }); await modo('ok', 1660);
await p.evaluate(() => { window.__pe = puedeEditar; puedeEditar = false; aplicarPermisos(); });
r = await auto(); l = await leer();
const grupoLector = await p.evaluate(() => getComputedStyle(document.getElementById('exchangeInputGroup')).display);
await p.evaluate(() => { puedeEditar = window.__pe; aplicarPermisos(); });
ok('A11 sin permiso de edición: no consulta ni escribe', r === 0 && (await llamadas()) === 0 && l.t === 1545 && l.i.fecha === ayer, JS([r, await llamadas(), l]));
ok('A11b y no ve el grupo de carga (ni el botón «↻ Hoy»)', grupoLector === 'none', grupoLector);

// A12-15. la API falla o devuelve basura → no se toca nada y no hay errores
for (const m of ['500', 'red', 'cero', 'basura']) {
  await fijar(1545, { fecha: ayer, origen: 'auto' }); await modo(m);
  r = await auto(); l = await leer();
  ok('A12 API «' + m + '»: queda el dólar anterior y su info', r === 0 && l.t === 1545 && l.er === 1545 && l.i.fecha === ayer, JS([r, l]));
}

// A16. se cambia de proyecto mientras se esperaba la API: no se escribe en el otro
await fijar(1545, { fecha: ayer, origen: 'auto' }); await modo('lento', 1660);
const baseOrig = await p.evaluate(() => getBasePath());
const pend = p.evaluate(() => cargarTipoCambio());
await p.evaluate(() => { window.__gbp = getBasePath; getBasePath = function () { return 'empresas/otra_empresa/proyectos/otro_proyecto'; }; });
r = await pend;
await p.evaluate(() => { getBasePath = window.__gbp; });
l = await leer();
const enOtro = await p.evaluate(async () => (await db.ref('empresas/otra_empresa/proyectos/otro_proyecto/tipoCambio').once('value')).val());
ok('A16 si cambió de proyecto mientras esperaba, no escribe en ninguno', r === 0 && l.t === 1545 && enOtro === null, JS([r, l.t, enOtro, baseOrig]));

// A17. lo cargado a mano MIENTRAS el automático esperaba la API no se pisa (la lectura de «hoy ya se actualizó» se repite antes de escribir)
await fijar(1545, { fecha: ayer, origen: 'auto' }); await modo('lento', 1660);
const pend17 = p.evaluate(() => cargarTipoCambio());
await p.waitForTimeout(100);
await p.evaluate(() => { document.getElementById('exchangeRateInput').value = '1500'; actualizarTipoCambio(); });
r = await pend17; l = await leer();
ok('A17 cargado a mano mientras esperaba la API: el automático no lo pisa', r === 0 && l.t === 1500 && l.er === 1500 && l.i.origen === 'manual' && l.i.fecha === hoy, JS([r, l]));
await modo('ok', 1660);

// A18. otro editor lo actualizó mientras esperaba: tampoco se pisa
await fijar(1545, { fecha: ayer, origen: 'auto' }); await modo('lento', 1660);
const pend18 = p.evaluate(() => cargarTipoCambio());
await p.waitForTimeout(100);
await p.evaluate(() => db.ref(getBasePath()).update({ tipoCambio: 1661, tipoCambioInfo: { fecha: _hoyLocalISO(), origen: 'auto' } }));
r = await pend18; l = await leer();
ok('A18 otro editor lo actualizó mientras esperaba: no se pisa', r === 0 && l.t === 1661, JS([r, l]));
await modo('ok', 1660);

// A19. un lector con el proyecto SIN dólar guardado usa el de hoy en memoria (como antes), sin escribir nada
await p.evaluate(() => { window.__pe = puedeEditar; puedeEditar = false; return db.ref(getBasePath()).update({ tipoCambio: null, tipoCambioInfo: null }); });
await modo('ok', 1688);
const antesL = await p.evaluate(() => exchangeRate);
r = await auto(); l = await leer();
await p.evaluate(() => { puedeEditar = window.__pe; });
ok('A19 lector sin dólar guardado: usa el de hoy en memoria y no escribe', r === 1688 && l.er === 1688 && l.t === null && l.i === null && antesL !== 1688, JS([r, l, antesL]));
await fijar(1545, { fecha: ayer, origen: 'auto' }); await modo('ok', 1660);

// A20. el origen del proyecto anterior no queda colgado al cambiar de proyecto
await p.evaluate(() => { _tcInfo = { fecha: '2026-01-05', origen: 'manual' }; actualizarRefs(); });
ok('A20 al cambiar de proyecto se descarta el origen del anterior', await p.evaluate(() => _tcInfo === null));
await p.evaluate(() => db.ref(getBasePath() + '/tipoCambioInfo').once('value').then(sn => { _tcInfo = sn.val() || null; }));

// A21. al cambiar el dólar se repinta la pantalla que está a la vista (Ventas, Egresos…), no sólo Presupuestos; sin cambio, no
await fijar(1545, { fecha: ayer, origen: 'auto' }); await modo('ok', 1660);
await p.evaluate(() => { window.__rv = 0; window.__rvOrig = renderVentas; renderVentas = function () { window.__rv++; return window.__rvOrig.apply(this, arguments); }; });
const tab = await p.evaluate(() => _tabActivo);
r = await auto();
const rv1 = await p.evaluate(() => window.__rv);
await fijar(1660, { fecha: ayer, origen: 'auto' });   // mismo valor que ya tiene exchangeRate: sin cambio
await p.evaluate(() => { window.__rv = 0; });
r = await auto();
const rv2 = await p.evaluate(() => window.__rv);
await p.evaluate(() => { renderVentas = window.__rvOrig; });
ok('A21 el dólar cambió: se repinta la pantalla activa (' + tab + ')', tab === 'Ventas' && rv1 >= 1, JS([tab, rv1]));
ok('A21b si el dólar quedó igual no se repinta de más', rv2 === 0, JS(rv2));

// ── B. Botón «↻ Hoy» ─────────────────────────────────────────────────────────
const btn = await p.evaluate(() => { const e = document.getElementById('btnTcHoy'); return e ? { texto: e.textContent.trim(), visible: !!(e.offsetParent), padre: e.parentElement && e.parentElement.id } : null; });
ok('B1 hay un botón «↻ Hoy» junto al ✓ (dentro del grupo que sólo ve quien edita)', !!btn && /Hoy/.test(btn.texto) && btn.visible && btn.padre === 'exchangeInputGroup', JS(btn));

// B1b. a ningún ancho el botón ni el ✓ se salen de la pantalla (con el texto entero se salían entre 540–605, 780–838 y 905–975 px)
const anchos = [];
for (const w of [430, 540, 600, 780, 820, 905, 940, 1100, 1400]) {
  await p.setViewportSize({ width: w, height: 900 }); await p.waitForTimeout(100);
  anchos.push(await p.evaluate(w => { const r = id => document.getElementById(id).getBoundingClientRect().right; const ok = document.querySelector('#exchangeInputGroup button').getBoundingClientRect().right;
    const txt = getComputedStyle(document.querySelector('#btnTcHoy .tc-hoy-txt')).display; return { w, hoy: Math.round(r('btnTcHoy')), ok: Math.round(ok), txt }; }, w));
}
await p.setViewportSize({ width: 1400, height: 900 }); await p.waitForTimeout(100);
const fuera = anchos.filter(a => a.hoy > a.w || a.ok > a.w);
ok('B1b el botón y el ✓ quedan dentro de la pantalla a todos los anchos medidos', fuera.length === 0, JS(fuera));
ok('B1c el rótulo «Hoy» se ve en pantallas anchas y en las chicas queda sólo el ícono (con tooltip)', anchos.find(a => a.w === 1400).txt !== 'none' && anchos.find(a => a.w === 905).txt === 'none' && /dólar blue de hoy/.test(await p.evaluate(() => document.getElementById('btnTcHoy').title)), JS(anchos));

await fijar(1500, { fecha: hoy, origen: 'manual' }); await modo('lento', 1660);
await p.click('#btnTcHoy');
const durante = await p.evaluate(() => { const e = document.getElementById('btnTcHoy'); return { dis: e.disabled, txt: e.textContent.trim() }; });
await p.waitForFunction(() => window.__alerts.length > 0, null, { timeout: 5000 });
l = await leer();
const alerts1 = await p.evaluate(() => window.__alerts);
const despues = await p.evaluate(() => { const e = document.getElementById('btnTcHoy'); return { dis: e.disabled, txt: e.textContent.trim() }; });
ok('B2 mientras trae el dólar el botón queda trabado', durante.dis === true, JS(durante));
ok('B3 pisa incluso lo cargado a mano hoy y lo anota como automático', l.t === 1660 && l.i.origen === 'auto' && l.i.fecha === hoy, JS(l));
ok('B4 avisa el valor traído (en pesos argentinos)', alerts1.length === 1 && /1\.660,00/.test(alerts1[0]), JS(alerts1));
ok('B5 el botón vuelve a quedar como estaba', despues.dis === false && /Hoy/.test(despues.txt), JS(despues));

await fijar(1545, { fecha: ayer, origen: 'auto' }); await modo('500');
await p.click('#btnTcHoy');
await p.waitForFunction(() => window.__alerts.length > 0, null, { timeout: 5000 });
l = await leer();
const alerts2 = await p.evaluate(() => window.__alerts);
ok('B6 si la API falla avisa y no toca el dólar', alerts2.length === 1 && /No se pudo traer/.test(alerts2[0]) && l.t === 1545 && l.i.fecha === ayer, JS([alerts2, l]));
ok('B7 después de fallar el botón se puede volver a usar', await p.evaluate(() => !document.getElementById('btnTcHoy').disabled));

// B8. una API colgada no deja el botón esperando para siempre (corta a los 10 s)
await modo('colgado');
const t0 = Date.now();
await p.click('#btnTcHoy');
await p.waitForFunction(() => window.__alerts.length > 0, null, { timeout: 20000 });
const seg = (Date.now() - t0) / 1000;
ok('B8 una API que no responde se corta sola (≈10 s) y avisa', seg >= 9 && seg < 16 && /No se pudo traer/.test(await p.evaluate(() => window.__alerts[0])) && !(await p.evaluate(() => document.getElementById('btnTcHoy').disabled)), 'tardó ' + seg + ' s');

// B9. sin conexión con la base el guardado queda pendiente: el botón no queda trabado esperando (corta a los 8 s) y el dólar ya se ve
await fijar(1545, { fecha: ayer, origen: 'auto' }); await modo('ok', 1660);
await p.evaluate(() => { window.__tcg = _tcGuardar; _tcGuardar = function () { _tcInfo = { fecha: _hoyLocalISO(), origen: 'auto' }; return new Promise(function () {}); }; });
const t9 = Date.now();
await p.click('#btnTcHoy');
await p.waitForFunction(() => window.__alerts.length > 0, null, { timeout: 20000 });
const seg9 = (Date.now() - t9) / 1000;
const bt9 = await p.evaluate(() => ({ dis: document.getElementById('btnTcHoy').disabled, er: exchangeRate, a: window.__alerts[0] }));
await p.evaluate(() => { _tcGuardar = window.__tcg; });
ok('B9 guardado que no confirma: el botón se libera (≈8 s), el dólar ya se ve y se avisa', seg9 >= 7 && seg9 < 14 && bt9.dis === false && bt9.er === 1660 && /1\.660,00/.test(bt9.a), JS([seg9, bt9]));

// ── C. Carga a mano ──────────────────────────────────────────────────────────
await fijar(1545, { fecha: ayer, origen: 'auto' }); await modo('ok', 1900);
await p.fill('#exchangeRateInput', '1700');
await p.click('#exchangeInputGroup button:first-of-type');
await p.waitForFunction(() => window.__alerts.length > 0, null, { timeout: 5000 });
l = await leer();
ok('C1 cargar a mano guarda el valor y lo anota como «manual» de hoy', l.t === 1700 && l.er === 1700 && JS(l.i) === JS({ fecha: hoy, origen: 'manual' }), JS(l));
r = await auto(); l = await leer();
ok('C2 al volver a abrir el proyecto el mismo día NO se pisa lo cargado a mano', r === 0 && l.t === 1700 && (await llamadas()) === 0, JS([r, l.t, await llamadas()]));
ok('C3 un valor inválido no se guarda', await (async () => { await modo('ok'); await p.fill('#exchangeRateInput', '0'); await p.click('#exchangeInputGroup button:first-of-type'); await p.waitForFunction(() => window.__alerts.length > 0); const a = await p.evaluate(() => window.__alerts[0]); return /válido/.test(a) && (await leer()).t === 1700; })());

// ── D. Lo que cambia otra persona se ve ──────────────────────────────────────
await p.evaluate(() => db.ref(getBasePath()).update({ tipoCambio: 1777, tipoCambioInfo: { fecha: '2026-01-05', origen: 'manual' } }));
await p.waitForFunction(() => exchangeRate === 1777, null, { timeout: 5000 });
l = await leer();
ok('D1 si otra persona cambia el dólar se ve en la barra y en el tooltip', l.disp === '$1777.00' && l.title.includes('05/01/2026') && /mano/.test(l.title), JS(l));

// ── E. El resto de la app sigue andando con el dólar nuevo ───────────────────
await fijar(1545, { fecha: ayer, origen: 'auto' }); await modo('ok', 1660);
await auto();
const conv = await p.evaluate(() => (120000 / exchangeRate).toLocaleString(undefined, { maximumFractionDigits: 2 }));
ok('E1 las cuentas que usan exchangeRate toman el valor nuevo', conv === (120000 / 1660).toLocaleString(undefined, { maximumFractionDigits: 2 }), conv);

// ── F. Una pestaña que queda abierta de un día para otro ─────────────────────
await fijar(1545, { fecha: ayer, origen: 'auto' }); await modo('ok', 1660);
await p.evaluate(a => { _tcChequeoDia = a; }, ayer);   // como si la última revisión hubiera sido ayer
await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
await p.waitForFunction(() => exchangeRate === 1660, null, { timeout: 5000 }).catch(() => {});
l = await leer();
ok('F1 al volver a la pestaña con el día cambiado se trae el dólar de hoy', l.t === 1660 && l.i.fecha === hoy, JS(l));
const antes = await llamadas();
await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
await p.waitForTimeout(300);
ok('F2 el mismo día no se vuelve a consultar al volver a la pestaña', (await llamadas()) === antes, JS([antes, await llamadas()]));
await p.evaluate(() => { _tcChequeoDia = ''; });
await fijar(1545, { fecha: ayer, origen: 'auto' }); await modo('ok', 1660);
await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
await p.waitForTimeout(300);
ok('F3 si todavía no hubo ninguna revisión (recién abierta, sin proyecto) no actúa sola', (await llamadas()) === 0 && (await leer()).t === 1545, JS([await llamadas(), (await leer()).t]));

const errs = errores.filter(e => !/net::|Failed to load|AbortError/.test(e));
ok('Z1 sin errores de página', errs.length === 0, JS(errs));
ok('Z2 ningún pedido que envíe datos a la red', red.filter(x => !/^GET /.test(x)).length === 0, JS(red.filter(x => !/^GET /.test(x))));
console.log(res.map(r => r.join(' ')).join('\n'));
console.log('errores de página:', errs);
const malos = res.filter(r => r[0] !== 'OK ').length;
console.log(malos ? `\n${malos} FALLAS de ${res.length}` : `\n${res.length}/${res.length} OK`);
await b.close();
if (malos || errs.length) process.exitCode = 1;
