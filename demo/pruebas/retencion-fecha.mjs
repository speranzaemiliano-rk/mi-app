// Fecha de los papeles al REIMPRIMIR (v600). El encabezado «Fecha de emisión» del certificado de retención (y de los recibos de cobro de una UF,
// de alquiler, de honorarios y del ingreso/egreso general) salía con la fecha de HOY aunque se reimprimiera un papel de hace meses: la fecha
// buena sólo figuraba en el recuadro «Fecha de pago». Ahora el encabezado lleva la fecha del pago/cobro/movimiento y la fecha de impresión
// queda en el pie («Generado el» / «Impreso el»). Corre contra la demo (base en memoria). Uso: node retencion-fecha.mjs
import { abrirDemo, entrarAlSistema, irA } from './demo-lib.mjs';
const { b, p, red, errores } = await abrirDemo();
const res = [];
const ok = (n, c, x) => { res.push([c ? 'OK ' : 'FALLA', n, c ? '' : x]); };
const _volcar = e => { console.log(res.map(r => r.join(' ')).join('\n')); console.log('ABORTÓ:', String((e && e.message) || e).split('\n')[0]); process.exit(1); };
process.on('uncaughtException', _volcar); process.on('unhandledRejection', _volcar);
await entrarAlSistema(p);
await p.evaluate(() => {
  window.__open = []; window.__html = [];
  window.alert = () => {}; window.confirm = () => true;
  window.open = () => ({ document: { open() {}, write: h => window.__open.push(h), close() {} } });
  window._imprimirDocHTML = h => window.__html.push(h);
});
await irA(p, 'Ventas');
const JS = x => JSON.stringify(x);
const papel = async (codigo, arg) => {
  await p.evaluate(() => { window.__open = []; window.__html = []; });
  await p.evaluate(codigo, arg);
  return await p.evaluate(() => (window.__open[0] || window.__html[0] || ''));
};
// «Fecha de emisión» del encabezado (cada hoja del papel) y la fecha de impresión del pie
const cabs = h => [...h.matchAll(/Fecha de emisión:&nbsp;<\/span><span class="mv">([^<]*)<\/span>/g)].map(m => m[1]);
const pie = h => { const m = h.match(/(Generado el|Impreso el|Emitido el) (\d+\/\d+\/\d+)/); return m ? [m[1], m[2]] : null; };
const hoy = await p.evaluate(() => new Date().toLocaleDateString('es-AR'));
const fmt = f => p.evaluate(x => formatearFecha(x), f);
const PASADA = '2025-03-10';
const pasadaTxt = await fmt(PASADA);
ok('0 la fecha de prueba NO es hoy (si no, la prueba no distingue)', pasadaTxt !== hoy, pasadaTxt + ' / ' + hoy);

// ── A. Certificado de retención ──────────────────────────────────────────────
const pagoG = { fecha: PASADA, monto: 100000, modalidad: 'A', pagoId: 'PAG-1', nroCorrelativo: 'OP-1', retenciones: [{ codigo: '78', desc: 'Ganancias Reg. 78', monto: 2000 }] };
const hg = await papel(pg => imprimirComprobanteRetencion('Proveedor de Prueba', pg, 'A 0001-00000007', 'ganancias'), pagoG);
ok('A1 el encabezado del certificado lleva la fecha del PAGO', JS(cabs(hg)) === JS([pasadaTxt]), JS(cabs(hg)));
ok('A2 el recuadro «Fecha de pago» dice lo mismo', hg.includes('Fecha de pago: <strong>' + pasadaTxt + '</strong>'));
ok('A3 la fecha de impresión queda en el pie («Generado el hoy»)', JS(pie(hg)) === JS(['Generado el', hoy]), JS(pie(hg)));
ok('A4 el papel sigue siendo el certificado de Ganancias con su retención', /Comprobante de Retención de Ganancias/.test(hg) && /Reg\. 78/.test(hg));

// Ganancias + SUSS en una sola impresión: las dos hojas llevan la fecha del pago
const pagoGS = { fecha: PASADA, monto: 200000, modalidad: 'A', pagoId: 'PAG-2', nroCorrelativo: 'OP-2', retenciones: [{ codigo: '78', desc: 'Ganancias', monto: 2000 }, { codigo: 'SUSS-Ing', desc: 'SUSS', monto: 1500 }] };
const ht = await papel(pg => imprimirRetencionesTodas('Proveedor de Prueba', pg, 'A 0001-1'), pagoGS);
ok('A5 «imprimir todas» (Ganancias y SUSS): las dos hojas con la fecha del pago', JS(cabs(ht)) === JS([pasadaTxt, pasadaTxt]), JS(cabs(ht)));

// Un pago sin fecha (dato viejo) no rompe: queda la de hoy
const hsf = await papel(() => imprimirComprobanteRetencion('Prov', { monto: 1000, modalidad: 'B', pagoId: 'X', retenciones: [{ codigo: '78', desc: 'G', monto: 20 }] }, '', 'ganancias'));
ok('A6 pago sin fecha: el encabezado dice hoy (no «undefined» ni «Invalid Date»)', JS(cabs(hsf)) === JS([hoy]) && !/Invalid Date|undefined/.test(hsf), JS(cabs(hsf)));

// La reimpresión REAL desde un pago ya guardado (el camino de los botones 🏛️ de Pagos y de la cuenta corriente)
const real = await p.evaluate(() => {
  for (var fi = 0; fi < facturas.length; fi++) {
    var ph = facturas[fi].pagosHistorial || [];
    for (var pi = 0; pi < ph.length; pi++) if (ph[pi].retenciones && ph[pi].retenciones.length && !ph[pi].grupoPagoId) return { fi: fi, pi: pi, fecha: ph[pi].fecha, tipo: _esRetSUSS(ph[pi].retenciones[0].codigo) ? 'suss' : 'ganancias' };
  }
  return null;
});
ok('A7 hay un pago de la demo con retenciones para reimprimir', !!real, 'sin datos');
if (real) {
  // se lo lleva a una fecha pasada para que no coincida con hoy (las de la demo son relativas a hoy)
  await p.evaluate(r => { facturas[r.fi].pagosHistorial[r.pi].fecha = '2025-03-10'; }, real);
  const hr = await papel(r => imprimirRetFact(r.fi, r.pi, r.tipo), real);
  ok('A8 reimprimir desde el pago guardado: el encabezado lleva la fecha del pago', JS(cabs(hr)) === JS([pasadaTxt]) && JS(pie(hr)) === JS(['Generado el', hoy]), JS(cabs(hr)) + ' ' + JS(pie(hr)));
}

// ── B. Recibos de cobro y del movimiento general: misma regla ────────────────
const hv = await papel(() => { const v = ventas.find(x => x.comprador) || ventas[0]; imprimirReciboCobroVenta(v, 1000, '2025-03-10', 'usd', 0, '', 'R-1', null, ''); });
ok('B1 cobro de una UF: el encabezado lleva la fecha del cobro y el pie la de impresión', JS(cabs(hv)) === JS([pasadaTxt]) && JS(pie(hv)) === JS(['Generado el', hoy]), JS(cabs(hv)) + ' ' + JS(pie(hv)));
const ha = await papel(() => { const a = alquileres.find(x => x.inquilino) || alquileres[0]; imprimirComprobanteAlquiler(a, 100000, '2025-03-10', '2025-03', 'alquiler', '', 'R-2', null); });
ok('B2 cobro de alquiler: fecha del cobro arriba, «Impreso el hoy» abajo', JS(cabs(ha)) === JS([pasadaTxt]) && JS(pie(ha)) === JS(['Impreso el', hoy]), JS(cabs(ha)) + ' ' + JS(pie(ha)));
const hs = await papel(() => imprimirComprobanteServicio({ cliente: 'Cliente', descripcion: 'Honorarios' }, 5000, '2025-03-10', 'honorarios', '', 'R-3'));
ok('B3 cobro de honorarios: fecha del cobro arriba, «Impreso el hoy» abajo', JS(cabs(hs)) === JS([pasadaTxt]) && JS(pie(hs)) === JS(['Impreso el', hoy]), JS(cabs(hs)) + ' ' + JS(pie(hs)));
const hi = await papel(() => imprimirComprobanteIngGeneral({ tipo: 'aporte_socio', origen: 'Socio', monto: 10, moneda: 'ARS', fecha: '2025-03-10', nroCorrelativo: 'N-1' }));
ok('B4 ingreso general: fecha del movimiento arriba, «Impreso el hoy» abajo', JS(cabs(hi)) === JS([pasadaTxt]) && JS(pie(hi)) === JS(['Impreso el', hoy]), JS(cabs(hi)) + ' ' + JS(pie(hi)));
const he = await papel(() => imprimirComprobanteIngGeneral({ tipo: 'mov_egreso_caja', esEgreso: true, origen: 'Milena', monto: 10, moneda: 'ARS', fecha: '2025-03-10', nroCorrelativo: 'N-2' }));
ok('B5 egreso general (Orden de Pago): también con la fecha del movimiento', JS(cabs(he)) === JS([pasadaTxt]) && /Orden de Pago/.test(he), JS(cabs(he)));
// sin fecha → hoy (primera impresión de un dato incompleto)
const hn = await papel(() => imprimirComprobanteIngGeneral({ tipo: 'otro', origen: 'X', monto: 1, moneda: 'ARS' }));
ok('B6 movimiento sin fecha: el encabezado dice hoy', JS(cabs(hn)) === JS([hoy]) && !/Invalid Date/.test(hn), JS(cabs(hn)));
const hf = await papel(() => { const v = ventas.find(x => x.comprador) || ventas[0]; imprimirReciboCobroVenta(v, 1, '', 'usd', 0, '', 'R', null, ''); });
ok('B7 cobro de UF sin fecha: el encabezado dice hoy', JS(cabs(hf)) === JS([hoy]) && !/Invalid Date/.test(hf), JS(cabs(hf)));

// ── B2. Recibos de ENTREGA (sin dinero): llevan la fecha de la entrega ───────
const hea = await papel(() => { const a = alquileres.find(x => x.inquilino) || alquileres[0]; a.entregas = [{ id: 'E-t', nro: 'E-901', fecha: '2025-03-10', tipo: 'entrega', items: [{ desc: 'Llaves', cant: 2 }], entrega: 'Locador', recibe: 'Inquilino' }]; imprimirEntregaAlq(alquileres.indexOf(a), 0); });
ok('B8 recibo de entrega de alquiler: encabezado con la fecha de la entrega, pie «Impreso el hoy»', JS(cabs(hea)) === JS([pasadaTxt]) && JS(pie(hea)) === JS(['Impreso el', hoy]), JS(cabs(hea)) + ' ' + JS(pie(hea)));
const hed = await papel(() => { entregasDoc.push({ id: 'ENTDOC-t', nro: 'ED-9901', fecha: '2025-03-10', destinatario: 'Destinatario', doc: '20-1', items: [{ desc: 'Escritura', cant: 1, formato: 'Original' }] }); imprimirEntregaDoc('ENTDOC-t'); });
ok('B9 recibo de entrega de documentación: encabezado con la fecha de la entrega, pie «Impreso el hoy»', JS(cabs(hed)) === JS([pasadaTxt]) && JS(pie(hed)) === JS(['Impreso el', hoy]), JS(cabs(hed)) + ' ' + JS(pie(hed)));
const hed2 = await papel(() => { entregasDoc.push({ id: 'ENTDOC-s', nro: 'ED-9902', destinatario: 'Sin fecha', items: [{ desc: 'Plano', cant: 1 }] }); imprimirEntregaDoc('ENTDOC-s'); });
ok('B10 entrega sin fecha: el encabezado dice hoy', JS(cabs(hed2)) === JS([hoy]) && !/Invalid Date/.test(hed2), JS(cabs(hed2)));

// ── C. Lo que NO cambia: papeles que no son de una fecha propia ──────────────
const hop = await papel(() => { const f = facturas[0]; imprimirReciboFactura(f, 1000, '2025-03-10', 'B', [], 0, 'X-1'); });
ok('C1 la Orden de Pago de un proveedor sigue con la fecha del pago (como siempre)', JS(cabs(hop)) === JS([pasadaTxt]), JS(cabs(hop)));

const errs = errores.filter(e => !/net::|Failed to load/.test(e));
ok('Z1 sin errores de página', errs.length === 0, JS(errs));
ok('Z2 ningún pedido que envíe datos a la red', red.filter(x => !/^GET /.test(x)).length === 0, JS(red.filter(x => !/^GET /.test(x))));
console.log(res.map(r => r.join(' ')).join('\n'));
console.log('errores de página:', errs);
const malos = res.filter(r => r[0] !== 'OK ').length;
console.log(malos ? `\n${malos} FALLAS de ${res.length}` : `\n${res.length}/${res.length} OK`);
await b.close();
if (malos || errs.length) process.exitCode = 1;
