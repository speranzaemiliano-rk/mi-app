// Rendición de fondos de administración y reserva al administrador (v610). Corre en jsdom (ver demo-jsdom.mjs), con la base en memoria de la demo.
import { abrirApp, esperar } from './demo-jsdom.mjs';
const { w, errores, $, js } = await abrirApp();
let bien = 0, mal = 0;
const ok = (n, c, x) => { if (c) { bien++; console.log('OK    ' + n); } else { mal++; console.log('FALLA ' + n + '  → ' + JSON.stringify(x)); } };
js('var __al=[],__co=[],__pr=[],__si=true; window.alert=function(m){__al.push(String(m))}; window.confirm=function(m){__co.push(String(m));return __si}; _imprimirDocHTML=function(h){__pr.push(h)}; void 0');
const limpiar = () => js('__al=[];__co=[];__pr=[];__si=true;void 0');
const al = () => js('__al.join("|")'), base = js('getBasePath()');
const leer = async r => { const s = await js('db.ref(' + JSON.stringify(base + '/' + r) + ').once("value")'); return s.val(); };
const poner = async (r, v) => { await js('db.ref(' + JSON.stringify(base + '/' + r) + ').set(' + JSON.stringify(v) + ')'); await esperar(60); };
const elegir = (s, v) => { $(s).value = v; $(s).dispatchEvent(new w.Event('change')); };
const clic = async s => { $(s).click(); await esperar(80); };
const cajaARS = () => js('_consEfectivoARS({ingGeneral:ingGeneral,ventas:ventas,alquileres:alquileres,servicios:servicios,datos:datos,facturas:facturas,documentos:documentos})');
js("mostrarTab('DocumentosEmitidos')"); await esperar(300);

// ── A. Reconocer el fondo y la unidad (textos como los que se cargan de verdad)
const F = t => js('_rendFondoDe(' + JSON.stringify(t) + ')'), U = t => js('_rendUFde(' + JSON.stringify(t) + ')');
for (const [t, k] of [['Fondo de Administracion', 'adm'], ['Fondo Administrativo', 'adm'], ['Fondo Administración', 'adm'], ['Fondo de Reserva', 'res'], ['Fondo Reserva', 'res'], ['FDO. RES', 'res'],
  ['Fondo Alhajamiento', ''], ['Por cuenta y orden Administracion Norte', ''], ['Reserva UF 302', ''], ['Suscripción fondos comunes de inversión', ''], ['Fondo de reparo', ''],
  ['Fondo de administración y reserva', 'amb'], ['Fondo de reserva y fondo de administración', 'amb'], ['Fondo de reserva - Administración Norte', 'amb']]) ok('A fondo «' + t + '» → ' + (k || 'ninguno'), F(t) === k, F(t));
for (const [t, u] of [['Ana Gómez  102', '102'], ['701 C6 Juan Pérez', '701'], ['1004', '1004'], ['UF 6A — Los Álamos', '6A'], ['Unidad 12', '12'], ['3B', '3B'], ['PB', 'PB'], ['Diciembre 2026', ''], ['DNI 28.456.123', ''], ['$ 216.834,98', ''], ['Fondo de Reserva', '']]) ok('A unidad «' + t + '» → ' + (u || 'ninguna'), U(t) === u, U(t));

// ── B. Sin cobros
ok('B1 el botón está', !!$('#btnRendicion')); limpiar(); js('abrirRendicion()');
ok('B2 sin cobros explica y no abre', /no hay cobros de fondos/.test(al()) && !$('#modalRendicion').classList.contains('active'), al());

// ── C. Cobros como los reales + ruido
const ig = (id, o) => poner('ingGeneral/' + id, Object.assign({ id, fecha: '2026-12-04', tipo: 'otro', moneda: 'ARS', tipoAB: 'B', obs: 'Por cuenta y orden Administracion Norte' }, o));
const caja0 = cajaARS();
await ig('f1', { origen: '1004', referencia: 'Fondo Administrativo', monto: 300000.10, nroCorrelativo: 'X-B-00001' });
await ig('f2', { origen: '1004', referencia: 'Fondo Reserva', monto: 300000.20, tipo: 'aporte_socio' });
await ig('f3', { origen: 'Ana Gómez  102', referencia: 'Fondo de Administracion', monto: 216835 });
await ig('f4', { origen: 'Ana Gómez 102', referencia: 'Fondo de Reserva', monto: 216834.98 });
await ig('f5', { origen: 'Fondo Administración', referencia: '202', monto: 100000 });
await ig('f6', { origen: 'Fondo Reserva', referencia: '202', monto: 100000 });
await ig('n1', { origen: '801', referencia: 'Fondo Alhajamiento', monto: 3500, moneda: 'USD' });
await ig('n2', { origen: 'Banco', referencia: 'Fondo de administración 102', monto: 999, tipo: 'mov_egreso_caja', esEgreso: true });
await ig('n3', { origen: '<img src=x onerror=1>', referencia: 'Fondo de reserva', monto: 50000 });
await ig('n4', { origen: '305', referencia: 'Fondo de administración y reserva', monto: 80000 });
const caja1 = cajaARS();
ok('C1 los pendientes son sólo adm y reserva', js('_rendPendientes().map(function(c){return c.key}).sort().join()') === 'ig:f1,ig:f2,ig:f3,ig:f4,ig:f5,ig:f6,ig:n3', js('_rendPendientes().map(function(c){return c.key}).join()'));
ok('C2 el resumen de la pantalla dice lo pendiente', /Pendiente de rendir: \$ 1\.283\.670,28/.test($('#rendPendiente').textContent), $('#rendPendiente').textContent);
limpiar(); await clic('#btnRendicion');
ok('C3 abre', $('#modalRendicion').classList.contains('active'), al());
const filas = () => [...w.document.querySelectorAll('#rendFilas tr')].map(t => t.children[0].textContent.trim() || '(input)');
ok('C4 ordenadas 102 → 1004 y al final la que no dice unidad', filas().join() === '102,202,1004,(input)', filas());
ok('C5 titular sin el número de unidad', w.document.querySelector('#rendFilas tr').children[1].textContent === 'Ana Gómez', w.document.querySelector('#rendFilas tr').children[1].textContent);
ok('C6 texto libre escapado', !$('#rendFilas img'));
ok('C7 totales por fondo y general', $('#rendTotAdm').textContent === '$ 616.835,10' && $('#rendTotRes').textContent === '$ 666.835,18' && $('#rendTotal').textContent === '$ 1.283.670,28', [$('#rendTotAdm').textContent, $('#rendTotRes').textContent, $('#rendTotal').textContent]);
ok('C8 avisa el cobro que junta los dos fondos', /305/.test($('#rendMixtos').textContent), $('#rendMixtos').textContent);
ok('C9 una sola moneda: no pregunta', $('#rendMonedaWrap').style.display === 'none');
ok('C10 al firmar: no pide de dónde sale', $('#rendMedioWrap').style.display === 'none');

// ── D. Validaciones
await clic('#rendGuardar'); ok('D1 pide el administrador', /nombre del administrador/.test(al()), al());
$('#rendAdmin').value = 'Administración <b>Norte</b>'; limpiar(); await clic('#rendGuardar'); ok('D2 pide la unidad que falta', /sin unidad/.test(al()), al());
ok('D3 nada guardado', (await leer('rendicionesFondos')) === null);
const inp = $('#rendFilas input[type=text]'); inp.value = '301'; inp.dispatchEvent(new w.Event('input'));
const c202 = $('#rendFilas input[data-rend="ig:f6"]'); c202.checked = false; c202.dispatchEvent(new w.Event('change'));
ok('D4 destildar baja el total y dice lo que queda', $('#rendTotal').textContent === '$ 1.183.670,28' && /quedan sin rendir \$ 100\.000,00/.test($('#rendTotalSub').textContent), $('#rendTotalSub').textContent);

// ── E. Emitir (queda esperando la firma) — doble clic
limpiar(); $('#rendGuardar').click(); $('#rendGuardar').click(); await esperar(300);
let R = Object.values(await leer('rendicionesFondos') || {});
ok('E1 doble clic: una sola rendición', R.length === 1 && R[0].nro === 'RF-0001', R.map(r => r.nro));
const r1 = R[0];
ok('E2 pendiente, 6 cobros, totales', r1.estado === 'pendiente' && r1.items.length === 6 && r1.total === 1183670.28 && Math.abs(r1.totAdm + r1.totRes - r1.total) < 0.001, r1);
ok('E3 la unidad escrita a mano quedó', r1.items.find(i => i.key === 'ig:n3').uf === '301');
ok('E4 la caja no se movió', cajaARS() === caja1 && !(await leer('ingGeneral/rendmov_' + r1.id)));
ok('E5 imprimió una vez', js('__pr.length') === 1, js('__pr.length'));
const papel = js('__pr[0]'), txt = new w.DOMParser().parseFromString(papel, 'text/html');
ok('E6 papel: título, número, no fiscal', /Rendición de fondos/.test(txt.body.textContent) && /RF-0001/.test(txt.body.textContent) && /No es un comprobante fiscal/.test(txt.body.textContent));
ok('E7 papel: fila por unidad en orden', [...txt.querySelectorAll('tbody tr')].map(t => t.children[0].textContent).join() === '102,202,301,1004');
ok('E8 papel: cada fondo en su columna y total', [...txt.querySelectorAll('tbody tr')][0].textContent.includes('$ 216.835,00$ 216.834,98$ 433.669,98'), [...txt.querySelectorAll('tbody tr')][0].textContent);
ok('E9 papel: pie con los tres totales', /4 unidades.*616\.835,10.*566\.835,18.*1\.183\.670,28/.test(txt.querySelector('tfoot').textContent), txt.querySelector('tfoot').textContent);
ok('E10 firma quien recibe: el administrador; entrega la empresa', /Recibí conforme — Administración <b>Norte<\/b>/.test(txt.querySelectorAll('.fi')[0].textContent) && /Entregó/.test(txt.querySelectorAll('.fi')[1].textContent), txt.querySelector('.fi').textContent);
ok('E11 papel escapado', !txt.querySelector('img[onerror]') && !txt.querySelector('.fi b'));
ok('E12 la lista dice que falta la firma', /Falta la firma/.test($('#rendLista').textContent) && /Firmada: registrar egreso/.test($('#rendLista').textContent));
ok('E13 pendiente: sólo lo destildado', js('_rendPendientes().map(function(c){return c.key}).join()') === 'ig:f6', js('_rendPendientes().map(function(c){return c.key}).join()'));

// ── F. Dos personas a la vez: la segunda no rinde lo mismo
await js(`(async function(){ abrirRendicion(); document.getElementById('rendAdmin').value='Otra'; })()`);
await js(`db.ref(${JSON.stringify(base)} + '/rendicionesFondos/REND-otra').set({id:'REND-otra',nro:'RF-0002',administrador:'X',moneda:'ARS',estado:'pendiente',total:100000,totAdm:0,totRes:100000,items:[{key:'ig:f6',k:'res',uf:'202',monto:100000}]})`);
limpiar(); await clic('#rendGuardar'); await esperar(150);
ok('F1 si otro ya lo rindió, avisa y no guarda', /Cambió alguno de los cobros/.test(al()) && Object.keys(await leer('rendicionesFondos')).length === 2, al());
js('cerrarRendicion()');
// la memoria todavía no se enteró: frena la transacción
await js(`(function(){ window.__rf=rendicionesFondos; rendicionesFondos=rendicionesFondos.filter(function(r){return r.id!=='REND-otra'}); abrirRendicion(); document.getElementById('rendAdmin').value='Otra'; })()`);
limpiar(); await clic('#rendGuardar'); await esperar(200);
ok('F2 la transacción nombra la rendición que ganó', /ya está en la rendición RF-0002/.test(al()) && Object.keys(await leer('rendicionesFondos')).length === 2, al());
js('cerrarRendicion(); rendicionesFondos=window.__rf; void 0');

// ── G. Firma → egreso
limpiar(); js(`rendAbrirFirma('${r1.id}')`);
ok('G1 pide fecha y de dónde sale', $('#modalRendFirma').classList.contains('active') && $('#rendFirmaFecha').value && /1\.183\.670,28/.test($('#rendFirmaTxt').textContent));
$('#rendFirmaFecha').value = '2026-12-29'; $('#rendFirmaBtn').click(); $('#rendFirmaBtn').click(); await esperar(200);
const movs = () => js('ingGeneral.filter(function(m){return m.rendicionId}).length'), m1 = await leer('ingGeneral/rendmov_' + r1.id);
ok('G2 un solo egreso, de caja, con el importe y la fecha de entrega', movs() === 1 && m1.tipo === 'mov_egreso_caja' && m1.esEgreso === true && m1.monto === 1183670.28 && m1.fecha === '2026-12-29' && m1.moneda === 'ARS', m1);
ok('G3 la caja bajó exactamente ese importe', Math.abs(caja1 - cajaARS() - 1183670.28) < 0.005, [caja1, cajaARS()]);
ok('G4 estado entregada', (await leer('rendicionesFondos/' + r1.id + '/estado')) === 'entregada' && /Entregada el 29\/12\/2026/.test($('#rendLista').textContent), $('#rendLista').textContent.slice(0, 200));
limpiar(); await js(`_rendRegistrarEgreso(getBasePath(),'${r1.id}','2026-12-30','B','').catch(function(e){__al.push(e.message)})`);
ok('G5 registrarlo otra vez no hace nada', /ya estaba registrada/.test(al()) && movs() === 1 && (await leer('ingGeneral/rendmov_' + r1.id + '/fecha')) === '2026-12-29', al());
js("mostrarTab('CajaGeneral')"); await esperar(300); ok('G6 se ve en Caja General', /Rendición RF-0001/.test($('#panelCajaGeneral').textContent));
js("mostrarTab('EfectivoPesos')"); await esperar(300); ok('G7 y en Efectivo en pesos', /Rendición RF-0001/.test($('#panelEfectivoPesos').textContent));

// ── H. No es un gasto en Resumen Egresos
js("mostrarTab('Egresos')"); await esperar(300);
const totCon = $('#egresosTotalARS').textContent; js(`window.__ig=ingGeneral; ingGeneral=ingGeneral.filter(function(m){return !m.rendicionId}); renderEgresos()`);
ok('H1 el total de egresos es el mismo con y sin la rendición', $('#egresosTotalARS').textContent === totCon, [totCon, $('#egresosTotalARS').textContent]);
js('ingGeneral=window.__ig; renderEgresos()');
ok('H2 pero lo dice aparte', /sin contar los fondos rendidos al administrador: \$1\.183\.670,28/.test($('#egresosSubARS').textContent) && /Fondos rendidos al administrador \(no suma como gasto\)/.test($('#egresosBody').textContent), $('#egresosSubARS').textContent);
ok('H3 y en el detalle', /Fondos rendidos \(no es gasto\)/.test($('#egresosDetalleBody').textContent));

// ── I. El egreso no se toca suelto; ver el comprobante imprime la rendición
const im = js('ingGeneral.findIndex(function(m){return m.rendicionId})');
for (const f of ['editarMovCaja', 'eliminarMovCaja', 'editarMovBanco', 'borrarMovBanco']) { limpiar(); js(`${f}(${im})`); ok('I ' + f + ' frena', /anulá la rendición/.test(al()) && movs() === 1, al()); }
limpiar(); js(`imprimirComprobanteIngGeneral(ingGeneral[${im}])`); ok('I ver comprobante → la rendición', /Rendición de fondos/.test(js('__pr[0]||""')));

// ── J. Avisos si después cambia un cobro
js("mostrarTab('DocumentosEmitidos')"); await poner('ingGeneral/f3/monto', 1); ok('J1 avisa el cobro corregido', /cambió o se borró el cobro de UF 102/.test($('#rendLista').textContent), $('#rendLista').textContent.slice(0, 300));
await poner('ingGeneral/f3/monto', 216835); ok('J2 y deja de avisar', !/cambió o se borró/.test($('#rendLista').textContent));

// ── K. Anular
limpiar(); js('__si=false'); await js(`rendAnular('${r1.id}')`); ok('K1 cancelar no anula', (await leer('rendicionesFondos/' + r1.id + '/estado')) === 'entregada');
js('__si=true'); await js(`rendAnular('${r1.id}')`); await esperar(100);
ok('K2 se va el egreso y la caja vuelve', movs() === 0 && Math.abs(cajaARS() - caja1) < 0.005, [movs(), cajaARS(), caja1]);
ok('K3 los cobros vuelven a estar pendientes y queda anulada', js('_rendPendientes().length') === 6 && /Anulada/.test($('#rendLista').textContent), js('_rendPendientes().length'));
limpiar(); js(`imprimirRendicion('${r1.id}')`); ok('K4 reimpresa dice ANULADA', /ANULADA/.test(js('__pr[0]')));

// ── L. «Ahora», por banco, y numeración que no se reutiliza. Recibos de conceptos de la unidad como origen
await poner('banco/ctaT', { id: 'ctaT', banco: 'Banco T', tipo: 'CC', moneda: 'ARS' }); await poner('banco/ctaU', { id: 'ctaU', banco: 'Banco U', tipo: 'CA', moneda: 'USD' });
await poner('comprobantesEmitidos/emX', { id: 'emX', tipoDoc: 'recibo', nro: 'X-B-00077', fecha: '2026-12-10', cliente: 'Luis', ventaUF: '401', moneda: 'ARS', total: 700, afectaCaja: true, movTipo: 'ingreso', tipoAB: 'B', conceptosUF: [{ k: 'adm', desc: 'Fondo de administración', monto: 300 }, { k: 'res', desc: 'Fondo de reserva', monto: 250 }, { k: 'gan', desc: 'G', monto: 150 }] });
await poner('ingGeneral/emitmov_emX', { id: 'emitmov_emX', fecha: '2026-12-10', tipo: 'mov_ingreso_caja', moneda: 'ARS', monto: 700, origen: 'Recibo — Luis · Fondo de administración — UF 401', origenEmitidoId: 'emX', tipoAB: 'B' });
await poner('comprobantesEmitidos/emN', { id: 'emN', tipoDoc: 'recibo', nro: 'X-B-00078', fecha: '2026-12-10', cliente: 'Luis', ventaUF: '402', moneda: 'ARS', total: 300, afectaCaja: false, conceptosUF: [{ k: 'adm', desc: 'Fondo de administración', monto: 300 }] });
ok('L1 el recibo aporta sus dos fondos una sola vez; el que no movió caja, no', js(`_rendPendientes().filter(function(c){return c.uf==='401'||c.uf==='402'}).map(function(c){return c.key+'='+c.monto}).join()`) === 'em:emX:adm=300,em:emX:res=250', js(`_rendPendientes().filter(function(c){return c.uf==='401'||c.uf==='402'}).map(function(c){return c.key}).join()`));
limpiar(); js('abrirRendicion(); rendTildarTodos(false)'); ok('L2 sin nada tildado no se puede guardar', $('#rendGuardar').disabled);
for (const k of ['em:emX:adm', 'em:emX:res']) { const x = $(`#rendFilas input[data-rend="${k}"]`); x.checked = true; x.dispatchEvent(new w.Event('change')); }
ok('L3 recuerda al administrador anterior', $('#rendAdmin').value !== '', $('#rendAdmin').value);
$('#rendAlEmitir').checked = true; $('#rendAlEmitir').dispatchEvent(new w.Event('change')); elegir('#rendMedio', 'A');
ok('L4 sólo cuentas de la moneda', /Banco T/.test($('#rendCuenta').textContent) && !/Banco U/.test($('#rendCuenta').textContent), $('#rendCuenta').textContent);
await clic('#rendGuardarSolo'); ok('L5 pide la cuenta', /cuenta bancaria/.test(al()), al());
$('#rendCuenta').value = 'ctaT'; limpiar(); await clic('#rendGuardarSolo'); await esperar(250);
R = Object.values(await leer('rendicionesFondos')); const r3 = R.find(r => r.total === 550), m3 = r3 && await leer('ingGeneral/rendmov_' + r3.id);
ok('L6 número siguiente, entregada, con su salida del banco', r3 && r3.nro === 'RF-0003' && r3.estado === 'entregada' && m3.tipo === 'mov_banco_salida' && m3.esBancario === true && m3.cuentaId === 'ctaT' && m3.monto === 550, [r3, m3]);
ok('L7 confirmó antes de sacar la plata y no imprimió', js('__co.length') === 1 && js('__pr.length') === 0);
ok('L8 la caja en efectivo no cambió por una salida de banco', Math.abs(cajaARS() - caja1 - 700) < 0.005, [cajaARS(), caja1]);

// ── M. Mismo fondo cobrado dos veces; dos monedas; planilla de unidades
await ig('d1', { origen: 'Ana Gómez 102', referencia: 'Fondo de Administracion', monto: 216835, fecha: '2026-12-05' }); await ig('d2', { origen: '102', referencia: 'Fondo de Reserva', monto: 10, moneda: 'USD' });
await js(`db.ref('global/edificios/ed').set({nombre:'Torre',unidades:{a:{n:'101',o:1},b:{n:'102',o:2},c:{n:'202',o:3},d:{n:'401',o:4},e:{n:'1004',o:5},f:{n:'CC 1',o:6},g:{n:'PB',o:0}}})`);
await poner('ingGeneral/n3', null);
limpiar(); js('abrirRendicion()'); await esperar(300);
ok('M1 el segundo cobro del mismo fondo no viene tildado y avisa', $('#rendFilas input[data-rend="ig:f3"]').checked && !$('#rendFilas input[data-rend="ig:d1"]').checked && /más de un cobro/.test($('#rendFilas').textContent));
ok('M2 con dos monedas se elige y no se mezclan', $('#rendMonedaWrap').style.display === '' && !$('#rendFilas input[data-rend="ig:d2"]'));
elegir('#rendMoneda', 'USD'); ok('M3 en dólares sólo los de dólares', filas().join() === '102' && $('#rendTotal').textContent === 'USD 10,00', [filas(), $('#rendTotal').textContent]);
ok('M4 dice qué unidades de la planilla no tienen los fondos', /sin estos fondos cobrados \(1\): 101/.test($('#rendFaltan').textContent) && /Torre/.test($('#rendFaltan').textContent), $('#rendFaltan').textContent);
js('cerrarRendicion()');

// ── N. Pantalla, permisos y cambio de proyecto
elegir('#filtroEmitidoTipo', 'rendicion'); ok('N1 filtro «Rendiciones»', $('#seccionRendiciones').style.display === '' && $('#seccionEntregasDoc').style.display === 'none');
elegir('#filtroEmitidoTipo', 'recibo'); ok('N2 «Recibos» las esconde', $('#seccionRendiciones').style.display === 'none'); elegir('#filtroEmitidoTipo', '');
$('#buscadorEmitido').value = '1004'; js('renderEmitidos()'); ok('N3 se busca por unidad', /RF-0001/.test($('#rendLista').textContent) && !/RF-0003/.test($('#rendLista').textContent)); $('#buscadorEmitido').value = ''; js('renderEmitidos()');
limpiar(); js('elegirEmisionIngreso()'); ok('N4 está en «Emitir Comprobante»', /Rendición de fondos al administrador/.test($('#modalGenerico').textContent)); $('#modalGenerico').remove();
js('puedeEditar=false; aplicarPermisos(); renderRendiciones(); abrirRendicion()'); ok('N5 un lector no emite ni anula', /No tenés permisos/.test(al()) && $('#btnRendicion').style.display === 'none' && !/Anular/.test($('#rendLista').textContent) && /Imprimir/.test($('#rendLista').textContent));
js('puedeEditar=true; aplicarPermisos(); actualizarRefsIngresos()'); limpiar(); js('abrirRendicion()'); ok('N6 con el proyecto a medio cargar no deja emitir', /Todavía se están cargando/.test(al()), al());
ok('Z sin errores de JavaScript', errores.length === 0, errores.slice(0, 5));
console.log('\n' + bien + ' bien, ' + mal + ' mal'); process.exit(mal ? 1 : 0);
