// «🔀 Mover a otro proyecto» de Facturas (v602): pasar facturas cargadas en el proyecto equivocado a otro, con sus pagos,
// retenciones, N° de OP y archivos, en UN update multi-path (escribe en destino y borra del origen). Cubre: destino por defecto,
// búsqueda, cuenta bancaria sugerida (CBU / alias / banco y moneda), avisos (OP partida, presupuesto, otra empresa), el update
// (facturas, archivos copiados y borrados sólo si nadie más los usa, pago-espejo fuera del presupuesto de origen), id repetido
// en destino, base que rechaza, cancelar, lector y escapado.
// A diferencia del resto de esta carpeta NO usa Playwright: extrae las funciones del index.html y las corre en un `vm` con una
// base en memoria y un DOM mínimo, así se puede correr en cualquier máquina con Node.
// Uso: node demo/pruebas/mover-facturas.mjs   (ROOT = raíz del repo, opcional)
import fs from 'fs'; import vm from 'vm'; import path from 'path'; import { fileURLToPath } from 'url';
const ROOT = process.env.ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const src = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
function fn(name) {
  const re = new RegExp('\\n    (async )?function ' + name + '\\(');
  const m = re.exec(src); if (!m) throw new Error('no ' + name);
  let i = src.indexOf('{', m.index), d = 0, j = i;
  for (; j < src.length; j++) { if (src[j] === '{') d++; else if (src[j] === '}') { d--; if (d === 0) break; } }
  return src.slice(m.index, j + 1);
}
const blkIni = src.indexOf('    var _mvFactSel = {};');
const blkFin = src.indexOf('    function persistirServicios()');
const codigo = ['_txtNorm','_txtTerminos','_txtCoincideTodo','escHtml','_cbFmt','_archivosDePago','_vinculoLocal','_colUidItem','formatearFecha'].map(fn).join('\n')
  + '\n' + src.slice(src.indexOf('    var VEP_DOCS = {'), src.indexOf('};', src.indexOf('    var VEP_DOCS = {')) + 2)
  + '\n' + src.slice(blkIni, blkFin);
// ── base en memoria ──
function mkDB(root) {
  const partes = p => String(p || '').split('/').filter(Boolean);
  const leer = ps => { let n = root; for (const k of ps) { if (n == null || typeof n !== 'object') return null; n = n[k]; } return n === undefined ? null : n; };
  const escribir = (ps, v) => { let n = root; for (let i = 0; i < ps.length - 1; i++) { if (n[ps[i]] == null || typeof n[ps[i]] !== 'object') n[ps[i]] = {}; n = n[ps[i]]; } if (v === null) delete n[ps.at(-1)]; else n[ps.at(-1)] = JSON.parse(JSON.stringify(v)); };
  const db = { fallar: false, updates: [], ref(p) { const ps = partes(p); return {
    once: async () => { const v = leer(ps); return { val: () => v == null ? null : JSON.parse(JSON.stringify(v)) }; },
    update: async (u) => { if (db.fallar) throw new Error('permission_denied'); db.updates.push(u); for (const k of Object.keys(u)) { const sub = ps.concat(partes(k)); if (u[k] === undefined) throw new Error('undefined en ' + k); } for (const k of Object.keys(u)) escribir(ps.concat(partes(k)), u[k]); }
  }; } };
  db.leer = p => leer(partes(p)); return db;
}
// ── DOM mínimo ──
function mkDoc() {
  const els = {};
  const el = id => els[id] || (els[id] = { id, value: '', _h: '', get innerHTML() { return this._h; }, set innerHTML(v) { this._h = v; this.options = []; }, textContent: '', disabled: false, classList: { add() { this.on = true; }, remove() { this.on = false; } }, options: [], _opts: [],
    appendChild(o) { this.options.push(o); }, querySelectorAll(s) { return doc.querySelectorAll('#' + id + ' ' + s); } });
  const doc = {
    els,
    getElementById: el,
    createElement: () => ({ value: '', textContent: '', disabled: false }),
    querySelectorAll(sel) {
      if (sel === '#mvFactCuentas select[data-orig]') {
        const h = el('mvFactCuentas').innerHTML, out = [];
        const re = /<select data-orig="([^"]*)"[^>]*>([\s\S]*?)<\/select>/g; let m;
        while ((m = re.exec(h))) { const s = /<option value="([^"]*)" selected>/.exec(m[2]); const k = m[1]; const o = { _orig: k, value: (s ? s[1] : ''), getAttribute: () => k }; out.push(o); }
        return out;
      }
      if (sel === '#mvFactLista .mvFactChk') {
        const h = el('mvFactLista').innerHTML, out = []; const re = /data-id="([^"]*)"/g; let m;
        while ((m = re.exec(h))) { const id = m[1]; out.push({ checked: false, getAttribute: () => id }); }
        return out;
      }
      return [];
    }
  };
  return doc;
}
// el <select> de proyectos: value = el que se elige
function correr(estado) {
  const db = mkDB(estado.root);
  const document = mkDoc();
  const ctx = { console, Promise, JSON, Object, Array, String, Math, Date, Number, RegExp, document, db,
    alerts: [], confirms: [], respConfirm: true,
    facturas: estado.facturas, datos: estado.datos || [], documentos: estado.documentos || [], cuentasBancarias: estado.cuentas || [],
    empresas: estado.empresas, empresaActual: estado.empresas[0], proyectoActual: estado.empresas[0].proyectos[0],
    puedeEditar: true, _docsCargados: estado.docsCargados !== false, auth: { currentUser: { email: 'prueba@x' } },
    getBasePath: () => 'empresas/' + estado.empresas[0].id + '/proyectos/' + estado.empresas[0].proyectos[0].id };
  ctx.alert = m => ctx.alerts.push(String(m)); ctx.confirm = m => { ctx.confirms.push(String(m)); return ctx.respConfirm; };
  vm.createContext(ctx);
  vm.runInContext(codigo + '\nthis.API={abrirMoverFacturas,cerrarMoverFacturas,_mvFactPintarLista,_mvFactTildadas,_mvFactDestinoCambio,confirmarMoverFacturas,_mvFactPoblarProyectos,get sel(){return _mvFactSel;},set sel(v){_mvFactSel=v;},_mvFactContar,_mvFactCuentaSugerida};', ctx);
  return { ctx, db, document, API: ctx.API };
}

// ═══════════════ pruebas ═══════════════
const res = []; const ok = (n, c, x) => res.push([c ? 'OK ' : 'FALLA', n, c ? '' : (x || '')]);
const tick = () => new Promise(r => setTimeout(r, 20));
const B1 = 'empresas/e1/proyectos/kasa2', B2 = 'empresas/e1/proyectos/kasa1', B3 = 'empresas/e2/proyectos/otro';
function base() {
  const pago = (x) => Object.assign({ pagoId: 'P' + Math.random(), fecha: '2026-12-09', modalidad: 'A', cuentaId: 'cb_k2_gal', monto: 100, retenciones: [], totalRet: 0 }, x);
  const facturas = [
    { id: 'f1', proveedor: 'Rego Roberto', numero: '0003-00041242', fecha: '2026-12-09', importe: 264312.87, moneda: 'ARS', pagado: 264312.87, docId: 'DOC-f1', pagosHistorial: [pago({ monto: 264312.87, comprobanteId: 'TRF-1', nroOP: 'OP-7' })] },
    { id: 'f2', proveedor: 'GERLING MARTIN SEBASTIAN', numero: '00100-00002568', fecha: '2026-12-09', importe: 459800, moneda: 'ARS', pagado: 459800, presupuestoIdx: 0, pagosHistorial: [pago({ monto: 459800, totalRet: 6256.6, retenciones: [{ codigo: '94', monto: 6256.6 }] })] },
    { id: 'f3', proveedor: 'GRUPO ECO S A', numero: '0006-00003319', fecha: '2026-12-09', importe: 719753.06, moneda: 'ARS', pagado: 719753.06, pagosHistorial: [pago({ monto: 719753.06, grupoPagoId: 'G1', comprobanteId: 'TRF-G1' })] },
    { id: 'f4', proveedor: 'GRUPO ECO S A', numero: '0006-00003320', fecha: '2026-12-09', importe: 10, moneda: 'ARS', pagado: 10, pagosHistorial: [pago({ monto: 10, grupoPagoId: 'G1', comprobanteId: 'TRF-G1' })] },
    { id: 'f5', proveedor: 'OTRO', numero: '1', fecha: '2026-11-01', importe: 5, moneda: 'ARS', pagado: 0, pagosHistorial: [] },
  ];
  const datos = [{ id: 'pr1', concepto: 'Pintura', pagado: 459800 + 50, pagadoPresupuesto: 459800 + 50, pagadoMayores: 0, pagosHistorial: [{ origenFacturaId: 'f2', capital: 459800 }, { pagoId: 'dir', capital: 50 }] }];
  const root = { empresas: {
    e1: { proyectos: {
      kasa2: { banco: { cb_k2_gal: { id: 'cb_k2_gal', banco: 'Galicia', cbu: '0070 0001', moneda: 'ARS' } }, documentos: { 'DOC-f1': { nombre: 'f1.pdf', contenido: 'x' }, 'TRF-1': { nombre: 't.pdf', contenido: 'y' }, 'TRF-G1': { nombre: 'g.pdf', contenido: 'z' } },
        facturas: Object.fromEntries(facturas.map(f => [f.id, f])), datos: { pr1: datos[0] } },
      kasa1: { banco: { cb_k1_x: { id: 'cb_k1_x', banco: 'Santander', moneda: 'ARS' }, cb_k1_gal: { id: 'cb_k1_gal', banco: 'Galicia Cta 2', cbu: '00700001', moneda: 'ARS' } } } } },
    e2: { proyectos: { otro: { } } } } };
  const empresas = [{ id: 'e1', nombre: 'RK', proyectos: [{ id: 'kasa2', nombre: 'KASA2' }, { id: 'kasa1', nombre: 'KASA1' }] }, { id: 'e2', nombre: 'Otra SA', proyectos: [{ id: 'otro', nombre: 'Otro' }] }];
  return { root, facturas: JSON.parse(JSON.stringify(facturas)), datos: JSON.parse(JSON.stringify(datos)), empresas, cuentas: [{ id: 'cb_k2_gal', banco: 'Galicia', cbu: '0070 0001', moneda: 'ARS' }] };
}
// ── M1: abrir, destino por defecto, lista, búsqueda, cuentas sugeridas ──
{
  const e = base(); const { ctx, db, document: d, API } = correr(e);
  API.abrirMoverFacturas(); await tick();
  ok('M1 abre el modal', d.els.modalMoverFact.classList.on === true);
  ok('M1 destino por defecto: el otro proyecto (no el actual)', d.els.mvFactProyecto.value === 'kasa1', d.els.mvFactProyecto.value);
  ok('M1 el actual figura deshabilitado', d.els.mvFactProyecto.options.some(o => o.value === 'kasa2' && o.disabled));
  ok('M1 lista las 5 facturas', (d.els.mvFactLista.innerHTML.match(/mvFactChk/g) || []).length === 5);
  d.els.mvFactBuscar.value = 'gerling'; API._mvFactPintarLista();
  ok('M1 la búsqueda filtra (sin tildes/mayúsculas)', (d.els.mvFactLista.innerHTML.match(/mvFactChk/g) || []).length === 1);
  d.els.mvFactBuscar.value = '9/12/2026 eco'; API._mvFactPintarLista();
  ok('M1 busca por fecha dd/mm/aaaa y proveedor', (d.els.mvFactLista.innerHTML.match(/mvFactChk/g) || []).length === 2, d.els.mvFactLista.innerHTML.slice(0, 300));
  d.els.mvFactBuscar.value = ''; API._mvFactPintarLista();
  API.sel = { f1: true, f2: true, f3: true }; API._mvFactContar();
  ok('M1 cuenta sugerida por CBU (Galicia → Galicia Cta 2)', /<option value="cb_k1_gal" selected>/.test(d.els.mvFactCuentas.innerHTML), d.els.mvFactCuentas.innerHTML);
  ok('M1 avisa la OP partida (f4 no tildada)', /misma Orden de Pago/.test(d.els.mvFactAvisos.innerHTML) && /0006-00003320/.test(d.els.mvFactAvisos.innerHTML));
  ok('M1 avisa el presupuesto', /presupuesto/.test(d.els.mvFactAvisos.innerHTML));
  ok('M1 misma empresa: sin aviso de otra empresa', !/otra empresa/.test(d.els.mvFactAvisos.innerHTML));
  // ── M2: mover ──
  ctx.respConfirm = true;
  await API.confirmarMoverFacturas(); await tick();
  ok('M2 un solo update', db.updates.length === 1, db.updates.length);
  ok('M2 confirmación lista proveedor y N°', /GERLING MARTIN SEBASTIAN N° 00100-00002568/.test(ctx.confirms[0]) && /KASA1/.test(ctx.confirms[0]));
  ok('M2 confirmación avisa la OP partida', /misma Orden de Pago/.test(ctx.confirms[0]));
  ok('M2 las 3 están en KASA1 y no en KASA2', ['f1', 'f2', 'f3'].every(id => db.leer(B2 + '/facturas/' + id) && !db.leer(B1 + '/facturas/' + id)));
  ok('M2 las no tildadas siguen en KASA2', db.leer(B1 + '/facturas/f4') && db.leer(B1 + '/facturas/f5') && !db.leer(B2 + '/facturas/f4'));
  const f2 = db.leer(B2 + '/facturas/f2');
  ok('M2 conserva pagos, retenciones e importes', f2.pagosHistorial[0].totalRet === 6256.6 && f2.pagosHistorial[0].retenciones[0].monto === 6256.6 && f2.pagado === 459800);
  ok('M2 N° de OP intacto', db.leer(B2 + '/facturas/f1').pagosHistorial[0].nroOP === 'OP-7');
  ok('M2 cuenta reasignada a la del destino', f2.pagosHistorial[0].cuentaId === 'cb_k1_gal', f2.pagosHistorial[0].cuentaId);
  ok('M2 sin vínculo de presupuesto', !('presupuestoIdx' in f2));
  ok('M2 deja constancia de dónde vino', f2.movidoDe && f2.movidoDe.proyectoNombre === 'KASA2' && f2.movidoDe.por === 'prueba@x');
  const pr = db.leer(B1 + '/datos/pr1');
  ok('M2 el espejo sale del presupuesto de KASA2 y el pago directo queda', pr.pagosHistorial.length === 1 && pr.pagosHistorial[0].pagoId === 'dir' && pr.pagado === 50 && pr.pagadoPresupuesto === 50, JSON.stringify(pr));
  ok('M2 PDF y comprobante de f1: copiados y borrados del origen', db.leer(B2 + '/documentos/DOC-f1') && db.leer(B2 + '/documentos/TRF-1') && !db.leer(B1 + '/documentos/DOC-f1') && !db.leer(B1 + '/documentos/TRF-1'));
  ok('M2 comprobante compartido con f4 (que se queda): copiado pero NO borrado', db.leer(B2 + '/documentos/TRF-G1') && db.leer(B1 + '/documentos/TRF-G1'));
  ok('M2 el original en memoria no se tocó (cuentaId)', e.facturas[1].pagosHistorial[0].cuentaId === 'cb_k2_gal' && e.facturas[1].presupuestoIdx === 0);
  ok('M2 avisa y cierra', /3 facturas movidas a RK · KASA1/.test(ctx.alerts.at(-1) || '') && d.els.modalMoverFact.classList.on === false, ctx.alerts.at(-1));
}
// ── M3: cancelar la confirmación no escribe ──
{
  const e = base(); const { ctx, db, API } = correr(e);
  API.abrirMoverFacturas(); await tick(); API.sel = { f1: true }; API._mvFactContar();
  ctx.respConfirm = false; await API.confirmarMoverFacturas();
  ok('M3 cancelar no escribe nada', db.updates.length === 0);
}
// ── M4: sin tildar / mismo proyecto / falla la base ──
{
  const e = base(); const { ctx, db, document: d, API } = correr(e);
  API.abrirMoverFacturas(); await tick();
  await API.confirmarMoverFacturas();
  ok('M4 sin tildar: avisa y no escribe', /No tildaste/.test(d.els.mvFactEstado.textContent) && db.updates.length === 0);
  API.sel = { f5: true }; d.els.mvFactProyecto.value = 'kasa2';
  await API.confirmarMoverFacturas();
  ok('M4 mismo proyecto: no deja', /mismo proyecto/.test(d.els.mvFactEstado.textContent) && db.updates.length === 0);
  d.els.mvFactProyecto.value = 'kasa1'; db.fallar = true;
  await API.confirmarMoverFacturas();
  ok('M4 la base rechaza: avisa, no cambia nada y el botón vuelve', /No se pudo mover/.test(d.els.mvFactEstado.textContent) && d.els.mvFactBtn.disabled === false && db.leer(B1 + '/facturas/f5'));
}
// ── M5: otra empresa con retenciones, id repetido en destino, comprobantes X sin cargar ──
{
  const e = base();
  e.root.empresas.e2.proyectos.otro.facturas = { f2: { id: 'f2', proveedor: 'ya estaba' } };
  e.docsCargados = false;
  const { ctx, db, document: d, API } = correr(e);
  API.abrirMoverFacturas(); await tick();
  d.els.mvFactEmpresa.value = 'e2'; API._mvFactPoblarProyectos(); API._mvFactDestinoCambio(); await tick();
  API.sel = { f2: true, f1: true }; API._mvFactContar();
  ok('M5 avisa que es otra empresa (retenciones)', /otra empresa/.test(d.els.mvFactAvisos.innerHTML));
  ok('M5 destino sin cuentas: lo dice', /no tiene cuentas bancarias/.test(d.els.mvFactCuentas.innerHTML));
  await API.confirmarMoverFacturas(); await tick();
  ok('M5 confirma avisando la cuenta sin equivalente', /sin equivalente/.test(ctx.confirms[0]));
  const fs = db.leer(B3 + '/facturas');
  ok('M5 no pisa la factura que ya existía con ese id', fs.f2.proveedor === 'ya estaba' && Object.values(fs).some(f => f.proveedor === 'GERLING MARTIN SEBASTIAN' && f.id !== 'f2'));
  ok('M5 pago sin cuenta en el destino', Object.values(fs).find(f => f.proveedor === 'GERLING MARTIN SEBASTIAN').pagosHistorial[0].cuentaId === '');
  ok('M5 sin comprobantes X cargados: copia los archivos pero no borra del origen', db.leer(B3 + '/documentos/DOC-f1') && db.leer(B1 + '/documentos/DOC-f1'));
}
// ── M6: lector ──
{
  const e = base(); const { ctx, document: d, API } = correr(e); ctx.puedeEditar = false;
  API.abrirMoverFacturas();
  ok('M6 un lector no puede', /No tenés permisos/.test(ctx.alerts[0] || '') && !(d.els.modalMoverFact && d.els.modalMoverFact.classList.on));
}
// ── M7: escapado ──
{
  const e = base(); e.facturas[4].proveedor = '<img src=x onerror=alert(1)>'; e.facturas[4].id = 'f5"x';
  const { document: d, API } = correr(e); API.abrirMoverFacturas(); await tick();
  ok('M7 texto libre escapado en la lista', !/<img/.test(d.els.mvFactLista.innerHTML) && /&lt;img/.test(d.els.mvFactLista.innerHTML) && /data-id="f5&quot;x"/.test(d.els.mvFactLista.innerHTML));
}
const malos = res.filter(x => x[0] === 'FALLA');
res.forEach(x => console.log(x.join(' ')));
console.log(`\n${res.length - malos.length}/${res.length} OK`);
process.exit(malos.length ? 1 : 0);
