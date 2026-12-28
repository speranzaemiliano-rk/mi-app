// La app (index.html): cuando Google responde 402 «pago requerido» (la cuenta de la API key se quedó sin
// crédito) la lectura de PDF con IA NO reintenta con los otros modelos —falla igual con cualquiera— y le
// dice al usuario qué pasó y dónde arreglarlo. Antes (v608) probaba los cuatro modelos, esperando 3-4 s
// entre uno y otro, y terminaba con un «Error 402» sin explicación; además la lista de lectura tenía el
// mismo modelo dos veces. Corre contra la demo (base en memoria) con `_geminiProxy` simulado.
// Uso: node demo/pruebas/ia-sin-saldo.mjs    (ver README: hace falta bajar-cdn.sh antes)
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { abrirDemo, entrarAlSistema } from './demo-lib.mjs';
const AQUI = path.dirname(fileURLToPath(import.meta.url));
const ROOT = process.env.ROOT || path.resolve(AQUI, '../..');
const { b, p, errores } = await abrirDemo();
const res = [];
const ok = (n, c, x) => res.push([c ? 'OK ' : 'FALLA', n, c ? '' : x]);
await entrarAlSistema(p);
await p.evaluate(() => { window.__alerts = []; window.alert = m => window.__alerts.push(String(m)); window.confirm = () => true; });

// Las esperas entre un modelo y el siguiente (3-4 s) no hacen falta para probar: se corren al toque.
await p.evaluate(() => { const st = window.setTimeout; window.setTimeout = (f, ms, ...a) => st(f, (ms || 0) > 1000 ? 0 : ms, ...a); });

// ═════════ A: cómo se reconoce un error de cuenta (y cuál NO lo es) ═════════
const f = (fn, arg) => p.evaluate(({ fn, arg }) => window[fn](arg), { fn, arg });
const sinSaldo = [
  'Error 402',
  'Error 402 (pago requerido): ',
  'Payment Required',
  'Your prepayment credits are depleted. Please go to AI Studio to manage your project and billing.',
  'prepaid balance is zero',
  'Insufficient credits',
  'insufficient funds',
  'The billing account is disabled for this project',
  'billing account is not active',
];
for (const m of sinSaldo) ok('A1 «' + m.slice(0, 55) + '» es un error de cuenta', await f('geminiEsErrorSinSaldo', m) === true, m);
// Estos SÍ pueden andar con otro modelo (o no son de la cuenta): no se cortan.
const reintentables = [
  'Error 429',
  'You exceeded your current quota, please check your plan and billing details.',   // el 429 de cuota por minuto: «billing» aparece igual
  'Resource has been exhausted (e.g. check quota).',
  'The model is overloaded. Please try again later.',
  'Error 503',
  'Error 500',
  'El servidor no respondió en 150 segundos.',
  'models/gemini-3.6-flash is not found for API version v1beta',
  'Error 4020',            // 402 como parte de otro número no cuenta
  '',
];
for (const m of reintentables) ok('A2 «' + (m || '(vacío)').slice(0, 55) + '» NO es un error de cuenta', await f('geminiEsErrorSinSaldo', m) === false, m);
ok('A3 geminiNoReintentar: la key inválida (como antes)', await f('geminiNoReintentar', 'API key not valid. Please pass a valid API key.') === true, '');
ok('A4 geminiNoReintentar: la cuenta sin saldo', await f('geminiNoReintentar', 'Error 402') === true, '');
ok('A5 geminiNoReintentar: una saturación sí se reintenta', await f('geminiNoReintentar', 'Error 503') === false, '');
ok('A6 geminiNoReintentar: una cuota por minuto sí se reintenta', await f('geminiNoReintentar', 'You exceeded your current quota, please check your plan and billing details.') === false, '');

const msg = (status, ed) => p.evaluate(({ status, ed }) => _geminiErrMsg({ status }, ed), { status, ed });
ok('A7 un 402 sin texto se rotula', await msg(402, {}) === 'Error 402 (pago requerido)', await msg(402, {}));
ok('A8 un 402 con el texto de Google lo conserva y lo rotula si no dice 402', (await msg(402, { error: { message: 'Algo de Google' } })).startsWith('Error 402 (pago requerido): Algo de Google'), await msg(402, { error: { message: 'Algo de Google' } }));
ok('A9 un 402 cuyo texto ya dice «prepayment credits are depleted» queda tal cual', await msg(402, { error: { message: 'Your prepayment credits are depleted.' } }) === 'Your prepayment credits are depleted.', await msg(402, { error: { message: 'Your prepayment credits are depleted.' } }));
ok('A10 otros errores quedan como siempre', await msg(429, { error: { message: 'Quota exceeded' } }) === 'Quota exceeded' && await msg(503, {}) === 'Error 503', await msg(503, {}));
ok('A11 un error que viene como texto del backend (no como objeto) también se lee', await msg(400, { error: 'Falta body con el request de Gemini.' }) === 'Falta body con el request de Gemini.', await msg(400, { error: 'Falta body con el request de Gemini.' }));
const hint402 = await f('geminiHintError', 'Error 402 (pago requerido): Error 402');
ok('A12 el cartel explica qué pasó y dónde arreglarlo', /falta de saldo/.test(hint402) && /aistudio\.google\.com/.test(hint402) && /Facturaci/.test(hint402), hint402.slice(0, 120));
ok('A13 y NO dice que la key es inválida (era el diagnóstico equivocado)', !/inválida|revocada/.test(hint402), hint402.slice(0, 120));
ok('A14 una key inválida sigue con su propio cartel', /inválida o fue revocada/.test(await f('geminiHintError', 'API key not valid')), '');
ok('A15 una saturación sigue con el suyo', /saturado/.test(await f('geminiHintError', 'The model is overloaded')), '');

// ═════════ B: las listas de modelos no repiten ═════════
const listas = await p.evaluate(() => ({ lectura: IA_MODELOS_LECTURA.slice(), chat: IA_MODELOS_CHAT.slice(), efectiva: _iaModelos(IA_MODELOS_LECTURA), efectivaChat: _iaModelos(IA_MODELOS_CHAT) }));
const unicos = a => new Set(a).size === a.length;
ok('B1 la lista de lectura no tiene un modelo repetido', unicos(listas.lectura), listas.lectura.join(' '));
ok('B2 la del asistente tampoco', unicos(listas.chat), listas.chat.join(' '));
ok('B3 lo que la app usa de verdad (_iaModelos) tampoco', unicos(listas.efectiva) && unicos(listas.efectivaChat), listas.efectiva.join(' '));
ok('B4 sigue habiendo plan B (más de un modelo) y el último es el que no se da de baja', listas.lectura.length >= 2 && listas.lectura[listas.lectura.length - 1] === 'gemini-2.5-flash-lite', listas.lectura.join(' '));
const dedupe = await p.evaluate(() => { localStorage.removeItem('rk_ia_modelo'); return _iaModelos(['a', 'b', 'a', 'c', 'b']).join(','); });
ok('B5 _iaModelos quita los repetidos aunque la lista los traiga', dedupe === 'a,b,c', dedupe);
const conElegido = await p.evaluate(() => { localStorage.setItem('rk_ia_modelo', 'b'); const r = _iaModelos(['a', 'b', 'a', 'c']).join(','); localStorage.removeItem('rk_ia_modelo'); return r; });
ok('B6 con un modelo elegido a mano va primero y tampoco se repite', conElegido === 'b,a,c', conElegido);

// ═════════ C: las pantallas de lectura con la cuenta sin saldo ═════════
// `_geminiProxy` simulado: devuelve el error que se le pida y anota cada pedido.
const armar = (modo) => p.evaluate((modo) => {
  window.__ia = [];
  window.__ok = JSON.stringify({ proveedor: 'Probando IA SRL', numero: '0001-00000001', fecha: '2026-11-20', importe: 1210, moneda: 'ARS', tipoComprobante: 'A', items: [] });
  window._geminiProxy = function (model, body) {
    window.__ia.push(model);
    const mk = (status, error) => Promise.resolve({ ok: false, status: status, json: () => Promise.resolve(error === undefined ? {} : { error: error }) });
    if (modo === '402') return mk(402);                                               // Google sin cuerpo
    if (modo === '402-texto') return mk(402, { code: 402, message: 'Your prepayment credits are depleted. Please go to AI Studio to manage your project and billing.' });
    if (modo === '503') return mk(503, { code: 503, message: 'The model is overloaded. Please try again later.' });
    if (modo === '429-billing') return mk(429, { code: 429, message: 'You exceeded your current quota, please check your plan and billing details.' });
    if (modo === 'auth') return mk(400, { code: 400, message: 'API key not valid. Please pass a valid API key.' });
    if (modo === '402-luego-ok') {   // el primero falla por saldo, el segundo andaría: NO se llega a probarlo
      if (window.__ia.length === 1) return mk(402);
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ candidates: [{ content: { parts: [{ text: window.__ok }] } }] }) });
    }
    if (modo === '503-luego-ok') {   // el primero se satura, el segundo anda: SÍ se reintenta
      if (window.__ia.length === 1) return mk(503, { code: 503, message: 'The model is overloaded.' });
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ candidates: [{ content: { parts: [{ text: window.__ok }] } }] }) });
    }
    return mk(500);
  };
}, modo);

const textoEstado = id => p.evaluate(id => { const e = document.getElementById(id); return e ? (e.innerText || e.textContent || '') : '(sin elemento)'; }, id);
const leerFactura = async (modo) => {
  await armar(modo);
  await p.evaluate(() => { const est = document.getElementById('leerFactEstado') || document.createElement('div'); est.id = 'leerFactEstado'; if (!est.parentNode) document.body.appendChild(est); est.textContent = ''; });
  const t0 = Date.now();
  await p.evaluate(async () => { const f = new File([new Uint8Array([37, 80, 68, 70])], 'factura.pdf', { type: 'application/pdf' }); try { await procesarFacturaPDF(f); } catch (e) {} });
  return { pedidos: await p.evaluate(() => window.__ia.slice()), txt: await textoEstado('leerFactEstado'), ms: Date.now() - t0 };
};

const r402 = await leerFactura('402');
ok('C1 con un 402 «Leer factura con IA» pide UNA sola vez (no prueba los otros modelos)', r402.pedidos.length === 1, r402.pedidos.join(' '));
ok('C2 y le dice al usuario que es falta de saldo, dónde arreglarlo y que reintentar no sirve', /falta de saldo/.test(r402.txt) && /aistudio\.google\.com/.test(r402.txt) && /Reintentar antes no sirve/.test(r402.txt), r402.txt.slice(0, 200));
ok('C3 no queda un «Reintentando con…» en pantalla', !/Reintentando con/.test(r402.txt), r402.txt.slice(0, 120));
ok('C4 ni el diagnóstico equivocado de «key inválida»', !/inválida o fue revocada/.test(r402.txt), r402.txt.slice(0, 120));
const r402t = await leerFactura('402-texto');
ok('C5 con el texto de Google (créditos agotados) también corta en el primero', r402t.pedidos.length === 1 && /falta de saldo/.test(r402t.txt), r402t.pedidos.length + ' · ' + r402t.txt.slice(0, 100));
const r402ok = await leerFactura('402-luego-ok');
ok('C6 aunque el segundo modelo hubiera andado, un 402 no sigue probando', r402ok.pedidos.length === 1, r402ok.pedidos.join(' '));
// Lo que SÍ se reintenta, como siempre.
const r503 = await leerFactura('503');
ok('C7 una saturación (503) sigue probando TODOS los modelos de la lista', r503.pedidos.length === listas.efectiva.length, r503.pedidos.join(' ') + ' / ' + listas.efectiva.length);
ok('C8 y no hay ningún modelo repetido en esos pedidos', unicos(r503.pedidos), r503.pedidos.join(' '));
const r429 = await leerFactura('429-billing');
ok('C9 el 429 de cuota que menciona «billing» también sigue reintentando', r429.pedidos.length === listas.efectiva.length, r429.pedidos.join(' '));
const r503ok = await leerFactura('503-luego-ok');
ok('C10 si el segundo modelo anda, se usa y se lee la factura', r503ok.pedidos.length === 2 && /Datos extra[ií]dos|Revis[aá]/.test(r503ok.txt + ''), r503ok.pedidos.join(' ') + ' · ' + r503ok.txt.slice(0, 100));
const rAuth = await leerFactura('auth');
ok('C11 una key inválida sigue cortando en el primero y con su cartel', rAuth.pedidos.length === 1 && /inválida o fue revocada/.test(rAuth.txt), rAuth.pedidos.length + ' · ' + rAuth.txt.slice(0, 100));

// ═════════ D: las otras pantallas que leen con IA ═════════
// Cada una con su propio bucle: las cinco tienen que cortar igual.
const conArchivo = (inputId) => p.evaluate((inputId) => {
  const i = document.getElementById(inputId);
  if (!i) return false;
  const dt = new DataTransfer(); dt.items.add(new File([new Uint8Array([37, 80, 68, 70])], 'x.pdf', { type: 'application/pdf' }));
  i.files = dt.files; return true;
}, inputId);
const asegurarEstado = (id) => p.evaluate((id) => { let e = document.getElementById(id); if (!e) { e = document.createElement('div'); e.id = id; document.body.appendChild(e); } e.textContent = ''; }, id);

// D1 presupuesto
await armar('402'); await asegurarEstado('leerPresupEstado');
ok('D1a existe el campo de archivo del presupuesto', await conArchivo('leerPresupArchivo'), 'sin #leerPresupArchivo');
await p.evaluate(async () => { try { await procesarPresupuestoArchivo(); } catch (e) {} });
ok('D1 «Leer presupuesto con IA»: un solo pedido y el cartel de saldo', (await p.evaluate(() => window.__ia.length)) === 1 && /falta de saldo/.test(await textoEstado('leerPresupEstado')), (await p.evaluate(() => window.__ia.join(' '))) + ' · ' + (await textoEstado('leerPresupEstado')).slice(0, 80));
// D2 vencimiento
await armar('402'); await asegurarEstado('vencEstado');
ok('D2a existe el campo de archivo del vencimiento', await conArchivo('vencArchivo'), 'sin #vencArchivo');
await p.evaluate(async () => { try { await window.__demoOrig.procesarVencimientoPDF(); } catch (e) {} });
ok('D2 «Leer vencimiento con IA»: un solo pedido y el cartel de saldo', (await p.evaluate(() => window.__ia.length)) === 1 && /falta de saldo/.test(await textoEstado('vencEstado')), (await p.evaluate(() => window.__ia.join(' '))) + ' · ' + (await textoEstado('vencEstado')).slice(0, 80));
// D3 nota de crédito
await armar('402'); await asegurarEstado('ncEstado');
ok('D3a existe el campo de archivo de la nota de crédito', await conArchivo('ncArchivo'), 'sin #ncArchivo');
await p.evaluate(async () => { try { await window.__demoOrig._ncLeerPDF(); } catch (e) {} });
ok('D3 nota de crédito: un solo pedido y el cartel de saldo', (await p.evaluate(() => window.__ia.length)) === 1 && /falta de saldo/.test(await textoEstado('ncEstado')), (await p.evaluate(() => window.__ia.join(' '))) + ' · ' + (await textoEstado('ncEstado')).slice(0, 80));
// D4 constancia de ARCA (el error sale en un alert)
await armar('402'); await asegurarEstado('provConstanciaEstado');
await p.evaluate(async () => { window.__alerts = []; try { await provLeerConstancia({ files: [new File([new Uint8Array([37, 80, 68, 70])], 'c.pdf', { type: 'application/pdf' })], value: '' }); } catch (e) {} });
const alerta = (await p.evaluate(() => window.__alerts.join('\n')));
ok('D4 constancia de ARCA: un solo pedido y el aviso de saldo', (await p.evaluate(() => window.__ia.length)) === 1 && /falta de saldo/.test(alerta), (await p.evaluate(() => window.__ia.join(' '))) + ' · ' + alerta.slice(0, 80));
// D5 Gmail
await armar('402');
const gmail = await p.evaluate(async () => {
  const est = document.getElementById('leerFactEstado') || (function () { const e = document.createElement('div'); e.id = 'leerFactEstado'; document.body.appendChild(e); return e; })();
  est.textContent = '';
  window._leerFactArchivoDB64 = 'JVBERi0='; window._leerFactArchivoTipo = 'application/pdf';
  try { await procesarFacturaPDFDesdeBase64(); } catch (e) {}
  return { n: window.__ia.length, txt: est.innerText || est.textContent || '' };
});
ok('D5 importar de Gmail: un solo pedido y el cartel de saldo', gmail.n === 1 && /falta de saldo/.test(gmail.txt), gmail.n + ' · ' + gmail.txt.slice(0, 100));

// ═════════ E: el asistente (chat) también corta ═════════
// El chat vive dentro de una función anónima del asistente: se prueba por la fuente (la lógica es la del catch).
const fuente = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
ok('E1 el catch del asistente reconoce el 402 y no sigue con otro modelo', /var esSinSaldo = \(err && err\.code === 402\) \|\| geminiEsErrorSinSaldo\(detalle\);\s*if \(!esAuth && !esSinSaldo\) \{/.test(fuente), 'cambió el catch del asistente');
ok('E2 y le explica al usuario del chat que es falta de saldo', /var hint = esSinSaldo\s*\? ' ⚠️ Google rechazó el pedido por falta de saldo/.test(fuente), 'sin hint del asistente');

// ═════════ F: nada de bucles sin cortar ═════════
const bucles = (fuente.match(/resp = await _geminiProxy\(/g) || []).length;
const cortan = (fuente.match(/if \(geminiNoReintentar\(/g) || []).length;
ok('F1 los seis bucles de lectura cortan con geminiNoReintentar (' + bucles + ' bucles / ' + cortan + ' cortes)', bucles === 6 && cortan === 6, bucles + ' / ' + cortan);
ok('F2 ninguno arma el mensaje a mano (todos pasan por _geminiErrMsg)', (fuente.match(/(= |Error\()_geminiErrMsg\(resp,/g) || []).length === 6 && !/\(_ed\.error && _ed\.error\.message\) \|\| \('Error ' \+ resp\.status\)/.test(fuente), '');

const fallas = res.filter(r => r[0] !== 'OK ');
console.log(res.map(r => r[0] + ' · ' + r[1] + (r[2] ? '   → ' + r[2] : '')).join('\n'));
if (errores.length) console.log('\nErrores de JS en la página:\n' + errores.slice(0, 6).join('\n'));
console.log('\n' + res.length + ' chequeos · ' + (fallas.length ? '❌ ' + fallas.length + ' FALLAS' : '✅ todo bien'));
await b.close();
process.exit(fallas.length || errores.length ? 1 : 0);
