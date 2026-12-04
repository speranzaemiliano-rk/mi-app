// Quién recibe en cada papel de dinero (v599). Regla del dueño: cuando LE PAGAN a la empresa («Recibí conforme» lo firma la EMPRESA y la otra
// parte «Entregó»); cuando PAGA la empresa, recibe la otra parte. Antes los cobros de una UF, de alquiler y de honorarios decían «Recibí
// conforme — el que pagó», los egresos generales de caja se imprimían como «Orden de Recibo / Total ingresado / Recibió — empresa» y varios
// papeles de cobro dejaban el rótulo «Pagar a / Proveedor». Corre contra la demo (base en memoria). Uso: node recibos-firmas.mjs
import { abrirDemo, entrarAlSistema, irA } from './demo-lib.mjs';
const { b, p, red, errores } = await abrirDemo();
const res = [];
const ok = (n, c, x) => { res.push([c ? 'OK ' : 'FALLA', n, c ? '' : x]); };
const _volcar = e => { console.log(res.map(r => r.join(' ')).join('\n')); console.log('ABORTÓ:', String((e && e.message) || e).split('\n')[0]); process.exit(1); };
process.on('uncaughtException', _volcar); process.on('unhandledRejection', _volcar);
await entrarAlSistema(p);
await p.evaluate(() => {
  window.__alerts = []; window.__open = []; window.__html = [];
  window.alert = m => window.__alerts.push(String(m));
  window.confirm = () => true;
  window.open = () => ({ document: { write: h => window.__open.push(h), close() {} } });
  window._imprimirDocHTML = h => window.__html.push(h);
});
await irA(p, 'Ventas');
const JS = x => JSON.stringify(x);
// Imprime con la función indicada y devuelve el HTML del papel
const papel = async (codigo, arg) => {
  await p.evaluate(() => { window.__open = []; window.__html = []; });
  await p.evaluate(codigo, arg);
  return await p.evaluate(() => (window.__open[0] || window.__html[0] || ''));
};
// Texto de la firma y del rótulo de la contraparte, sin etiquetas
const firmas = h => { const m = h.match(/<div class="firmas">([\s\S]*?)<\/div><\/div>/); return m ? m[1].replace(/<[^>]+>/g, '|').replace(/\|+/g, '|').replace(/^\||\|$/g, '') : ''; };
const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');   // los nombres salen escapados en el papel
const rotulo = h => { const m = h.match(/<div class="parte-label">([\s\S]*?)<\/div>/); return m ? m[1].replace(/<[^>]+>/g, '') : ''; };
const emp = await p.evaluate(() => getEmpresaParaRecibo().nombre);

// ── A. COBROS (le pagan a la empresa): recibe la EMPRESA ─────────────────────
const hv = await papel(() => { const v = ventas.find(x => x.comprador) || ventas[0]; window.__comp = v.comprador; imprimirReciboCobroVenta(v, 1000, '2026-11-05', 'usd', 0, '', 'R-1', null, ''); });
const comprador = await p.evaluate(() => window.__comp);
ok('A1 cobro de una UF: recibe la empresa y el comprador «Entregó»', firmas(hv) === 'Recibí conforme — ' + emp + '|Entregó — ' + comprador, firmas(hv));
ok('A2 el rótulo dice «Recibido de», no «Pagar a»', /Recibido de/.test(rotulo(hv)) && !/Pagar a/.test(hv), rotulo(hv));

const ha = await papel(() => { const a = alquileres.find(x => x.inquilino) || alquileres[0]; window.__inq = a.inquilino; imprimirComprobanteAlquiler(a, 100000, '2026-11-05', '2026-11', 'alquiler', '', 'R-2', null); });
const inq = await p.evaluate(() => window.__inq);
ok('A3 cobro de alquiler: recibe la empresa (locador) y el inquilino «Entregó»', firmas(ha) === 'Recibí conforme — Locador / ' + emp + '|Entregó — ' + inq, firmas(ha));
ok('A4 el rótulo dice «Recibido de / Inquilino»', /Recibido de \/ Inquilino/.test(rotulo(ha)) && !/Pagar a/.test(ha), rotulo(ha));

const hs = await papel(() => imprimirComprobanteServicio({ cliente: 'Cliente de Prueba', descripcion: 'Honorarios de obra' }, 5000, '2026-11-05', 'honorarios', '', 'R-3'));
ok('A5 cobro de honorarios: recibe la empresa y el cliente «Entregó»', firmas(hs) === 'Recibí conforme — ' + emp + '|Entregó — Cliente de Prueba', firmas(hs));
ok('A6 el rótulo dice «Recibido de / Cliente»', /Recibido de \/ Cliente/.test(rotulo(hs)) && !/Pagar a/.test(hs), rotulo(hs));

// ── B. Ingresos y egresos generales de caja/banco: depende del sentido ───────
const hi = await papel(() => imprimirComprobanteIngGeneral({ tipo: 'aporte_socio', origen: 'Socio Uno', monto: 1000, moneda: 'ARS', fecha: '2026-11-01', nroCorrelativo: 'N-1' }));
ok('B1 ingreso general: «Orden de Recibo», recibe la empresa y el socio «Entregó»', /Orden de Recibo/.test(hi) && firmas(hi) === 'Recibí conforme — ' + emp + '|Entregó — Socio Uno', firmas(hi));
ok('B2 ingreso: «Recibido de», «Origen / Referencia» y «Total ingresado»', /Recibido de/.test(rotulo(hi)) && /Origen \/ Referencia/.test(hi) && /Total ingresado/.test(hi), rotulo(hi));
for (const tipo of ['mov_egreso_caja', 'mov_banco_salida']) {
  const he = await papel(`imprimirComprobanteIngGeneral({ tipo: '${tipo}', esEgreso: true, origen: 'Milena', monto: 250000, moneda: 'ARS', fecha: '2026-11-20', nroCorrelativo: 'N-2' })`);
  ok('B3 egreso (' + tipo + '): «Orden de Pago» y recibe la OTRA parte', /Orden de Pago/.test(he) && !/Orden de Recibo/.test(he) && firmas(he) === 'Recibí conforme — Milena|Entregó — ' + emp, firmas(he));
  ok('B4 egreso (' + tipo + '): «Pagado a», «Destino / Referencia», «Total pagado» y sin «Total ingresado»', /Pagado a/.test(rotulo(he)) && /Destino \/ Referencia/.test(he) && /Total pagado/.test(he) && !/Total ingresado/.test(he), rotulo(he));
  ok('B5 egreso (' + tipo + '): el tipo sale con su nombre y no con el código interno', !/mov_(egreso|banco)/.test(he) && /(Egreso de caja|Salida bancaria)/.test(he));
}
// un egreso que viene sólo con la marca esEgreso (sin tipo de movimiento)
const he2 = await papel(() => imprimirComprobanteIngGeneral({ tipo: 'otro', esEgreso: true, origen: 'Proveedor Dos', monto: 10, moneda: 'USD', fecha: '2026-11-01' }));
ok('B6 con sólo esEgreso también es un pago', /Orden de Pago/.test(he2) && firmas(he2) === 'Recibí conforme — Proveedor Dos|Entregó — ' + emp, firmas(he2));
ok('B7 el importe sigue en su moneda', /USD 10/.test(he2));

// ── C. Recibos EMITIDOS: ingreso o egreso ────────────────────────────────────
const em = await p.evaluate(() => { const e = comprobantesEmitidos.find(x => x.tipoDoc === 'recibo'); return e ? e.id : null; });
const heiH = await p.evaluate(id => { const e = comprobantesEmitidos.find(x => x.id === id); return _emitReciboPagina(Object.assign({}, e, { movTipo: 'ingreso' })).pagina; }, em);
const heeH = await p.evaluate(id => { const e = comprobantesEmitidos.find(x => x.id === id); return _emitReciboPagina(Object.assign({}, e, { movTipo: 'egreso' })).pagina; }, em);
const heT = await p.evaluate(id => { const e = comprobantesEmitidos.find(x => x.id === id); return [_emitReciboPagina(Object.assign({}, e, { movTipo: 'ingreso' })).titulo, _emitReciboPagina(Object.assign({}, e, { movTipo: 'egreso' })).titulo]; }, em);
ok('C1 recibo emitido como ingreso: «Recibo de Cobro» y rótulo «Cliente»', heT[0] === 'Recibo de Cobro' && rotulo(heiH) === 'Cliente', heT[0] + ' / ' + rotulo(heiH));
ok('C2 recibo emitido como EGRESO: «Recibo de Pago» y rótulo «Pagado a»', heT[1] === 'Recibo de Pago' && rotulo(heeH) === 'Pagado a', heT[1] + ' / ' + rotulo(heeH));
ok('C3 en el egreso recibe la otra parte (como desde la v595)', /Recibí conforme — [^|]*\|?/.test(firmas(heeH)) && !firmas(heeH).startsWith('Recibí conforme — ' + emp), firmas(heeH));
ok('C4 en el ingreso recibe la empresa (como desde la v595)', firmas(heiH).startsWith('Recibí conforme — ' + emp), firmas(heiH));

// ── D. Pagos a PROVEEDORES (egreso): recibe el proveedor, sin cambios ────────
const hp = await papel(() => { const f = facturas[0]; window.__prov = f.proveedor; imprimirReciboFactura(f, 1000, '2026-11-05', 'B', [], 0, 'X-1'); });
const prov = await p.evaluate(() => window.__prov);
ok('D1 orden de pago de una factura: recibe el proveedor y la empresa «Entregó»', firmas(hp) === 'Recibí conforme — ' + esc(prov) + '|Entregó — ' + esc(emp), firmas(hp));
const hd = await papel(() => { const d = datos[0]; window.__provd = d.proveedor; imprimirReciboDato(d, 1000, '2026-11-05', null, 'B', [], 0, '', ''); });
const provd = await p.evaluate(() => window.__provd);
ok('D2 orden de pago de un presupuesto: recibe el proveedor y la empresa «Entregó»', firmas(hd) === 'Recibí conforme — ' + esc(provd) + '|Entregó — ' + esc(emp), firmas(hd));
ok('D3 el rótulo de un pago sigue siendo «Pagar a / Proveedor»', /Pagar a/.test(rotulo(hp)) && /Pagar a/.test(rotulo(hd)), rotulo(hp) + ' / ' + rotulo(hd));

// ── E. Otros papeles de CLIENTE: ya no dicen «Pagar a / Proveedor» ───────────
const hc = await papel(() => imprimirContratoAlquiler(alquileres.findIndex(x => x.inquilino)));
ok('E1 contrato de locación: «Locatario / Inquilino»', /Locatario \/ Inquilino/.test(rotulo(hc)) && !/Pagar a/.test(rotulo(hc)), rotulo(hc));
await p.evaluate(() => { servicios.push({ id: 'srv_prueba', cliente: 'Cliente Honorarios', descripcion: 'Proyecto', cobrosHistorial: [] }); });
const hh = await papel(() => imprimirPresupuestoServicio(servicios.findIndex(x => x.id === 'srv_prueba')));
await p.evaluate(() => { servicios = servicios.filter(x => x.id !== 'srv_prueba'); });
ok('E2 presupuesto de honorarios: «Cliente»', rotulo(hh) === 'Cliente', rotulo(hh));
// el estado de cuenta se arma desde la ficha de la UF (abrirEstadoCuentaVenta → imprimirEstadoCuenta)
const hec = await papel(() => { abrirEstadoCuentaVenta(ventas.findIndex(x => x.comprador)); imprimirEstadoCuenta(); });
ok('E3 estado de cuenta de una UF: «Comprador / Cliente»', /Comprador \/ Cliente/.test(rotulo(hec)) && !/Pagar a/.test(rotulo(hec)), rotulo(hec) || '(no se pudo imprimir)');

// ── F. Los nombres salen escapados ───────────────────────────────────────────
const mal = '<img src=x onerror="window.__PWNED=1">';
const hx = await papel(m => imprimirComprobanteIngGeneral({ tipo: 'otro', esEgreso: true, origen: m, monto: 1, moneda: 'ARS', fecha: '2026-11-01' }), mal);
ok('F1 el destinatario hostil de un egreso no inyecta HTML', !/<img/i.test(hx) && /&lt;img/.test(hx) && (await p.evaluate(() => window.__PWNED)) === undefined, firmas(hx));
const hx2 = await papel(m => imprimirComprobanteServicio({ cliente: m, descripcion: 'x' }, 1, '2026-11-01', 'honorarios', '', 'R'), mal);
ok('F2 el cliente hostil de un cobro no inyecta HTML en las firmas', !/<img/i.test(firmas(hx2)) && /&lt;img/.test(firmas(hx2)));
const hx3 = await papel(m => { const v = Object.assign({}, ventas.find(x => x.id), { comprador: m }); imprimirReciboCobroVenta(v, 1, '2026-11-01', 'usd', 0, '', 'R', null, ''); }, mal);
ok('F3 el comprador hostil de un cobro de UF no inyecta HTML en las firmas', !/<img/i.test(firmas(hx3)) && /&lt;img/.test(firmas(hx3)));

const errs = errores.filter(e => !/net::|Failed to load/.test(e));
ok('G1 sin errores de página', errs.length === 0, JS(errs));
ok('G2 ningún pedido que envíe datos a la red', red.filter(x => !/^GET /.test(x)).length === 0, JS(red.filter(x => !/^GET /.test(x))));
console.log(res.map(r => r.join(' ')).join('\n'));
console.log('errores de página:', errs);
const malos = res.filter(r => r[0] !== 'OK ').length;
console.log(malos ? `\n${malos} FALLAS de ${res.length}` : `\n${res.length}/${res.length} OK`);
await b.close();
if (malos || errs.length) process.exitCode = 1;
