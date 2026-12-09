// Planilla de Final de obra → solapa «Entrega de posesiones» con el listado de departamentos (v601 de final-obra).
// Se recorre cada unidad con su propietario y de ahí salen tareas (pendientes → hechas) y comentarios: la solapa ahora trae sub-solapa
// «Departamentos» (por piso, con lo que falta de la revisión de cada uno) y «Temas generales» (lo de siempre). Cada tarea es un ítem común
// de la unidad bajo el rubro «Revisión con el propietario» (cuenta en el semáforo, se ve en Departamentos y Por rubro) con un comentario
// del propietario por tarea (`com`) y otro general por unidad (`cp`). El tablero corre sin Firebase (guarda en el equipo): lo que se
// prueba acá es la pantalla, la persistencia al recargar —que pasa por normItem / normEnt— y el escapado.
// Uso: node final-obra-entrega.mjs   (ROOT=<carpeta> para probar otra copia del repo)
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import fs from 'fs';
import path from 'path';
const _req = createRequire(import.meta.url);
const _pwRuta = process.env.PLAYWRIGHT_MODULE || (() => { try { return _req.resolve('playwright'); } catch (e) { return '/opt/node22/lib/node_modules/playwright/index.mjs'; } })();
const _pw = await import(_pwRuta.replace(/index\.js$/, 'index.mjs'));
const { chromium } = _pw.chromium ? _pw : (_pw.default || {});
const AQUI = path.dirname(fileURLToPath(import.meta.url));
const ROOT = process.env.ROOT || path.resolve(AQUI, '../..');
const MIME = { '.html': 'text/html', '.js': 'application/javascript', '.json': 'application/json', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' };
const ORIGEN = 'http://localhost:8099';

const res = [];
const ok = (n, c, x) => { res.push([c ? 'OK ' : 'FALLA', n, c ? '' : x]); };
const JS = x => JSON.stringify(x);
const _volcar = e => { console.log(res.map(r => r.join(' ')).join('\n')); console.log('ABORTÓ:', String((e && e.message) || e).split('\n')[0]); process.exit(1); };
process.on('uncaughtException', _volcar); process.on('unhandledRejection', _volcar);

const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
const c = await b.newContext({ viewport: { width: 1000, height: 900 } });   // (en 420 px los filtros quedan plegados detrás del botón «Filtros»)
const p = await c.newPage();
const errores = [], red = [];
p.on('pageerror', e => errores.push('pageerror: ' + e.message));
p.on('console', m => { if (m.type() === 'error') errores.push('console.error: ' + m.text().slice(0, 200)); });
await p.route('**/*', r => {
  const u = r.request().url();
  if (u.startsWith(ORIGEN)) {
    const rel = decodeURIComponent(new URL(u).pathname).replace(/^\/(mi-app\/)?/, '');
    const f = path.join(ROOT, rel);
    if (fs.existsSync(f) && fs.statSync(f).isFile()) return r.fulfill({ status: 200, contentType: MIME[path.extname(f)] || 'application/octet-stream', body: fs.readFileSync(f) });
    return r.fulfill({ status: 404, body: '' });
  }
  if (/^data:|^blob:/.test(u)) return r.continue();
  red.push(r.request().method() + ' ' + u);
  return r.abort();
});
await p.addInitScript(() => { window.__alerts = []; window.alert = m => window.__alerts.push(String(m)); window.confirm = () => true; });

const abrir = async () => {
  await p.goto(ORIGEN + '/final-obra/index.html');
  await p.waitForSelector('.tarjeta');
};
const irEntrega = async () => { await p.click('button.tab[data-vista="entrega"]'); await p.waitForSelector('.sub-tabs'); };
const txt = sel => p.evaluate(s => { const e = document.querySelector(s); return e ? e.textContent.replace(/\s+/g, ' ').trim() : null; }, sel);
const filaTxt = (i, sub) => p.evaluate(([i, sub]) => { const f = document.querySelectorAll('#dCuerpo .item')[i]; const e = f && (sub ? f.querySelector(sub) : f); return e ? e.textContent.replace(/\s+/g, ' ').trim() : null; }, [i, sub || '']);
const n = sel => p.evaluate(s => document.querySelectorAll(s).length, sel);
const guardado = () => p.evaluate(() => JSON.parse(localStorage.getItem('finalObra_v1') || '{}'));
await abrir();

// ── A. La solapa muestra el listado de departamentos ─────────────────────────
await irEntrega();
const nTotal = await p.evaluate(() => window.FINAL_OBRA_SEED && Object.keys(window.FINAL_OBRA_SEED.entidades || {}).filter(k => window.FINAL_OBRA_SEED.entidades[k].tipo === 'unidad').length);
ok('A0 la carga inicial trae departamentos', nTotal > 0, JS(nTotal));
ok('A1 abre en «Departamentos» (y no en los temas)', (await n('.sub-tabs .bt.pri')) === 1 && /Departamentos/.test(await txt('.sub-tabs .bt.pri')), await txt('.sub-tabs'));
const nTarj = await n('.tarjeta[data-rev]');
ok('A2 hay una tarjeta por departamento', nTarj === nTotal, JS([nTarj, nTotal]));
ok('A3 están agrupados por piso', (await n('#lista .grupo')) >= 2 && /^Piso/.test(await txt('#lista .grupo')), await txt('#lista .grupo'));
ok('A4 el resumen dice que todavía no hay tareas de la revisión', new RegExp('^0 de ' + nTotal + ' departamentos con tareas de la revisión').test(await txt('#revResumen')), await txt('#revResumen'));
ok('A5 cada tarjeta dice «Sin tareas» y 0 pendientes', /Sin tareas/.test(await txt('.tarjeta[data-rev]')) && (await txt('.tarjeta[data-rev] .t-num b')) === '0', await txt('.tarjeta[data-rev]'));
ok('A6 en «Departamentos» no está el botón «+ Tema»', !(await p.evaluate(() => [...document.querySelectorAll('#acciones .bt')].some(x => /\+ Tema/.test(x.textContent)))));
// los filtros de arriba están escondidos en esta solapa: lo filtrado antes no recorta la lista
await p.click('button.tab[data-vista="unidad"]');
await p.click('.fbtn[data-sev="crit"]');
await irEntrega();
ok('A7 un filtro puesto en otra solapa no recorta los departamentos', (await n('.tarjeta[data-rev]')) === nTotal, JS(await n('.tarjeta[data-rev]')));
await p.click('button.tab[data-vista="unidad"]');
await p.click('.fbtn[data-sev="todas"]');

// Temas generales: lo de siempre
await irEntrega();
await p.click('.sub-tabs [data-sub="temas"]');
ok('A8 «Temas generales» ofrece cargar el listado y trae «+ Tema»', /Cargar el listado de la obra/.test(await txt('#lista')) && await p.evaluate(() => [...document.querySelectorAll('#acciones .bt')].some(x => /\+ Tema/.test(x.textContent))), await txt('#lista'));
await p.click('.sub-tabs [data-sub="deptos"]');
ok('A9 se vuelve a los departamentos', (await n('.tarjeta[data-rev]')) === nTotal);

// ── B. Cargar tareas de la revisión de un departamento ──────────────────────
const eid1 = await p.evaluate(() => document.querySelector('.tarjeta[data-rev]').getAttribute('data-rev'));
const nom1 = await txt('.tarjeta[data-rev] .t-nom');
await p.click('.tarjeta[data-rev]');
await p.waitForSelector('#detalle.open');
ok('B1 se abre el panel de la unidad', (await txt('#dTitulo')) === nom1 && /Revisión con el propietario · sin tareas cargadas/.test(await txt('#dSub')), JS([await txt('#dTitulo'), await txt('#dSub')]));
ok('B2 tiene «+ Tarea», el campo de comentarios del propietario y avisa que no hay tareas', (await n('#dCuerpo [data-acc="nuevoItem"]')) === 1 && (await n('#dCP')) === 1 && /Todavía no hay tareas/.test(await txt('#dCuerpo')), await txt('#dCuerpo'));
const antesRubros = await p.evaluate(() => (JSON.parse(localStorage.getItem('finalObra_v1')).rubros || {}).revprop || null);
ok('B3 el rubro «Revisión con el propietario» no existe hasta cargar la primera tarea', antesRubros === null, JS(antesRubros));

const cargarTarea = async texto => {
  await p.click('#dCuerpo [data-acc="nuevoItem"]');
  await p.fill('#mItem', texto);
  await p.click('#mGuardar');
  await p.waitForFunction(() => !document.querySelector('#mItem'));
};
await cargarTarea('La puerta del balcón roza el marco');
await cargarTarea('Falta un enchufe en el living');
await cargarTarea('Mancha en el cielorraso del baño');
ok('B4 las tres tareas quedan en el panel, pendientes y en orden', (await n('#dCuerpo .item')) === 3 && (await n('#dCuerpo .item.ok')) === 0 && /balcón/.test(await filaTxt(0)) , await txt('#dCuerpo'));
const stor1 = await guardado();
ok('B5 el rubro se crea con su nombre y las tareas quedan en la unidad', stor1.rubros.revprop && stor1.rubros.revprop.nombre === 'Revisión con el propietario' && Object.values(stor1.items).filter(i => i.ent === eid1 && i.rubro === 'revprop').length === 3, JS(stor1.rubros.revprop));
ok('B6 el subtítulo cuenta los pendientes', /3 de 3 pendientes/.test(await txt('#dSub')), await txt('#dSub'));

// tildar / destildar
await p.click('#dCuerpo .item >> nth=0 >> [data-acc="tick"]');
ok('B7 tildar marca la tarea como hecha y baja los pendientes', (await n('#dCuerpo .item.ok')) === 1 && /2 de 3 pendientes/.test(await txt('#dSub')), await txt('#dSub'));
await p.click('#dCuerpo [data-acc="verHechos"]');
ok('B8 «Ocultar hechas» esconde la tarea hecha', (await n('#dCuerpo .item')) === 2, JS(await n('#dCuerpo .item')));
await p.click('#dCuerpo [data-acc="verHechos"]');
ok('B9 «Ver hechas» la vuelve a mostrar', (await n('#dCuerpo .item')) === 3);
await p.click('#dCuerpo .item.ok [data-acc="tick"]');
ok('B10 destildar la deja pendiente otra vez', (await n('#dCuerpo .item.ok')) === 0 && /3 de 3 pendientes/.test(await txt('#dSub')));
await p.click('#dCuerpo .item >> nth=0 >> [data-acc="tick"]');   // queda una hecha

// ── C. Comentarios del propietario ──────────────────────────────────────────
// por tarea
await p.click('#dCuerpo .item >> nth=1 >> [data-acc="comentario"]');
await p.waitForSelector('#mCom');
await p.fill('#mCom', 'Dice que ya lo pidió dos veces\nQuiere que lo resuelvan antes de mudarse');
await p.click('#mGuardar');
await p.waitForFunction(() => !document.querySelector('#mCom'));
ok('C1 el comentario de la tarea se ve debajo de ella (con sus renglones)', /Dice que ya lo pidió dos veces/.test(await filaTxt(1, '.item-com')) && (await p.evaluate(() => getComputedStyle(document.querySelectorAll('#dCuerpo .item')[1].querySelector('.item-com')).whiteSpace)) === 'pre-wrap');
ok('C2 las tareas sin comentario siguen mostrando el botón «Comentario»', /Comentario/.test(await filaTxt(2, '[data-acc="comentario"]')));
// general de la unidad
await p.fill('#dCP', 'Muy conforme con la terraza. Pide que el administrador lo llame el lunes.');
await p.click('#dTitulo');   // sale del campo: se guarda
await p.waitForTimeout(250);
const stor2 = await guardado();
ok('C3 el comentario general se guarda al salir del campo', stor2.entidades[eid1].cp === 'Muy conforme con la terraza. Pide que el administrador lo llame el lunes.', JS(stor2.entidades[eid1]));
ok('C4 el comentario de la tarea queda en la tarea', Object.values(stor2.items).filter(i => i.com && /pidió dos veces/.test(i.com)).length === 1);

// escapado: un comentario con HTML no se ejecuta
await p.click('#dCuerpo .item >> nth=2 >> [data-acc="comentario"]');
await p.fill('#mCom', '<img src=x onerror="window.__PWNED=1">');
await p.click('#mGuardar');
await p.waitForFunction(() => !document.querySelector('#mCom'));
ok('C5 un comentario con HTML se muestra como texto y no se ejecuta', /<img src=x/.test(await filaTxt(2, '.item-com')) && (await p.evaluate(() => window.__PWNED)) === undefined && (await n('#dCuerpo .item-com img')) === 0);

// ── D. La lista se actualiza ────────────────────────────────────────────────
await p.click('#btnVolver');
await p.waitForFunction(() => !document.querySelector('#detalle.open'));
const tarj = '.tarjeta[data-rev="' + eid1 + '"]';
ok('D1 la tarjeta del departamento cuenta 2 pendientes y 1 resuelta de 3', (await txt(tarj + ' .t-num b')) === '2' && /1 de 3 resueltas/.test(await txt(tarj)), await txt(tarj));
ok('D2 y avisa que tiene comentarios del propietario', /con comentarios del propietario/.test(await txt(tarj)));
ok('D3 el resumen de arriba suma', new RegExp('^1 de ' + nTotal + ' departamentos con tareas de la revisión · 2 pendientes · 1 resuelta · 1 con comentarios').test(await txt('#revResumen')), await txt('#revResumen'));
ok('D4 las demás tarjetas siguen sin tareas', (await n('.tarjeta[data-rev] .t-com')) === 1 && /Sin tareas/.test(await txt('.tarjeta[data-rev]:not([data-rev="' + eid1 + '"])')));

// las tareas son pendientes de la unidad: se ven en «Departamentos», en «Por rubro» y cuentan en el semáforo
await p.click('button.tab[data-vista="unidad"]');
const tagU = await p.evaluate(id => { const t = document.querySelector('.tarjeta[data-ent="' + id + '"]'); return t ? t.textContent.replace(/\s+/g, ' ') : ''; }, eid1);
ok('D5 en «Departamentos» la unidad muestra el rubro «Revisión con el propietario» con sus 2 pendientes', /Revisión con el propietario\s*2/.test(tagU), tagU);
await p.click('button.tab[data-vista="rubro"]');
ok('D6 «Por rubro» lista el rubro nuevo', /Revisión con el propietario/.test(await txt('#lista')));
await p.click('button.tab[data-vista="unidad"]');
await p.click('.tarjeta[data-ent="' + eid1 + '"]');
await p.waitForSelector('#detalle.open');
ok('D7 la unidad completa muestra las tareas bajo su rubro, con el comentario', /Revisión con el propietario/.test(await txt('#dCuerpo')) && (await n('#dCuerpo .item-com')) === 2, await txt('#dCuerpo'));
await p.click('#btnVolver');

// ── E. Persistencia: recargar el tablero ────────────────────────────────────
await abrir(); await irEntrega();
ok('E1 después de recargar la tarjeta sigue igual', (await txt(tarj + ' .t-num b')) === '2' && /con comentarios del propietario/.test(await txt(tarj)), await txt(tarj));
await p.click(tarj);
await p.waitForSelector('#detalle.open');
ok('E2 se conservan las tareas, su estado y los comentarios (normItem / normEnt los copian)', (await n('#dCuerpo .item')) === 3 && (await n('#dCuerpo .item.ok')) === 1 && (await n('#dCuerpo .item-com')) === 2 && (await p.evaluate(() => document.getElementById('dCP').value)) === 'Muy conforme con la terraza. Pide que el administrador lo llame el lunes.');

// sacar un comentario no deja claves vacías
await p.click('#dCuerpo .item >> nth=1 >> [data-acc="comentario"]');
await p.waitForSelector('#mQuitar');
await p.click('#mQuitar');
await p.waitForFunction(() => !document.querySelector('#mCom'));
await p.fill('#dCP', '');
await p.click('#dTitulo'); await p.waitForTimeout(250);
const stor3 = await guardado();
ok('E3 quitar un comentario saca la clave (no queda «com»/«cp» vacío)', !Object.values(stor3.items).some(i => 'com' in i && /pidió dos veces/.test(i.com)) && !('cp' in stor3.entidades[eid1]), JS(stor3.entidades[eid1]));
ok('E4 el panel ya no muestra ese comentario', (await n('#dCuerpo .item-com')) === 1);
await p.click('#btnVolver');

// ── F. Otras pantallas y navegación ─────────────────────────────────────────
await irEntrega();
await p.click('.sub-tabs [data-sub="temas"]');
await p.click('#lista [data-acc="cargarEntrega"]');
await p.waitForSelector('.tarjeta[data-ent]');
ok('F1 «Temas generales»: el listado de siempre se carga y se abre como antes', (await n('#lista .tarjeta[data-ent]')) >= 5, JS(await n('#lista .tarjeta[data-ent]')));
await p.click('#lista .tarjeta[data-ent]');
await p.waitForSelector('#detalle.open');
ok('F2 el tema abre el detalle común (con «Renombrar»), no el de la revisión', (await n('#dCuerpo [data-acc="editarEnt"]')) === 1 && (await n('#dCP')) === 0);
await p.click('#btnVolver');
await p.click('.sub-tabs [data-sub="deptos"]');
await p.click(tarj);
await p.waitForSelector('#detalle.open');
await p.click('#dCuerpo [data-acc="verUnidad"]');
ok('F3 «Ver toda la unidad» abre el detalle completo de esa unidad', (await n('#dCuerpo [data-acc="nuevoRubro"]')) === 1 && /Revisión con el propietario/.test(await txt('#dCuerpo')));

// (el registro del service worker pide sw.js al navegador, no a esta prueba: no hay servidor real y lo avisa en consola)
const errs = errores.filter(e => !/net::|Failed to load|fetching the script/.test(e));
ok('Z1 sin errores de página', errs.length === 0, JS(errs));
const salidas = red.filter(x => !/fonts\.(googleapis|gstatic)|gstatic\.com\/firebasejs/.test(x));
ok('Z2 no sale nada a la red (el tablero corre en el equipo)', salidas.length === 0, JS(salidas));
console.log(res.map(r => r.join(' ')).join('\n'));
console.log('errores de página:', errs);
const malos = res.filter(r => r[0] !== 'OK ').length;
console.log(malos ? `\n${malos} FALLAS de ${res.length}` : `\n${res.length}/${res.length} OK`);
await b.close();
if (malos || errs.length) process.exitCode = 1;
