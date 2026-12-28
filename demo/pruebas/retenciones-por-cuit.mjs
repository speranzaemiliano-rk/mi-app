// Retenciones e IVA por EMPRESA (mismo CUIT), no por proyecto (v606).
// Cubre: qué proyectos forman el grupo (empresa activa + otras empresas con el mismo CUIT, sin CUIT = la empresa sola),
// el acumulado mensual de Ganancias sumando lo pagado al mismo proveedor desde otro proyecto (mismo día y mismo mes;
// otro mes u otro CUIT no cuentan), la nota del cálculo, el aviso mientras los otros proyectos se están leyendo,
// SUSS sin cambios, los Reportes (retenciones, total, Libro de Compras) con alcance «Toda la empresa» / «Solo este
// proyecto», la marca de proyecto en cada fila, que nada se escriba en la base y que los datos del proyecto activo
// no queden marcados.
// Como mover-facturas.mjs, NO usa Playwright: extrae las funciones del index.html y las corre en un `vm`.
// Uso: node demo/pruebas/retenciones-por-cuit.mjs   (ROOT = raíz del repo, opcional)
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
const nombres = ['_cuitDig', '_cuitDeEmpresa', '_proyectosMismoCuit', '_cuitHermanosLista', '_cuitHermanosPendientes', '_cuitALista',
  '_cuitSuscribirHermanos', '_cuitColeccion', '_cuitProyDe', '_soloPresupuestos', '_baseRegDePago', 'acumuladoMensual', 'calcularRetenciones',
  'rptEnPeriodo', '_rptFilasRetenciones', '_esRetSUSS', '_rptAlcance', 'rptCambiarAlcance', '_rptCol', '_rptVariosProy', '_rptTagProy',
  '_rptProyTxt', '_rptEmpresaTitulo', '_rptRenderAlcance', 'escHtml'];
const codigo = 'var _cuitHermanos = {}; var _cuitHermanosBase = ""; var RPT_CORTE_RET = 15;\n' + nombres.map(fn).join('\n');

let ok = 0, mal = 0;
const t = (cond, msg) => { if (cond) ok++; else { mal++; console.log('  ✗ ' + msg); } };
const cerca = (a, b) => Math.abs(a - b) < 0.005;

// ── base en memoria con listeners; `diferir` deja las respuestas pendientes hasta soltar() ──
function mkDB(root, diferir) {
  const pend = []; const escrituras = [];
  const leer = p => { let n = root; for (const k of String(p).split('/').filter(Boolean)) { if (n == null) return null; n = n[k]; } return n === undefined ? null : JSON.parse(JSON.stringify(n)); };
  const mkRef = (p, filtroDocs) => ({
    toString: () => p,
    orderByChild: () => ({ startAt: () => mkRef(p, true) }),
    on(ev, cb) {
      const dar = () => { let v = leer(p); if (filtroDocs && v) { const o = {}; for (const k of Object.keys(v)) if (v[k] && v[k].proveedor) o[k] = v[k]; v = o; } cb({ val: () => v }); };
      if (diferir) pend.push(dar); else dar();
    },
    off() {}, set() { escrituras.push(p); }, update() { escrituras.push(p); }, transaction() { escrituras.push(p); }
  });
  return { ref: p => mkRef(p), soltar: () => { while (pend.length) pend.shift()(); }, escrituras };
}

const pago = (fecha, base, ret, extra) => Object.assign({ fecha, modalidad: 'A', pagoId: 'p' + fecha + base, baseImponible: base, monto: base * 1.21,
  retenciones: ret ? [{ codigo: '94', desc: 'Ganancias Reg.94', monto: ret }] : [] }, extra || {});
const root = { empresas: {
  fek: { proyectos: {
    k1: { facturas: {} },
    k2: { facturas: {
      f1: { proveedor: 'Grupo Eco SA', numero: '0006-00003319', fecha: '2026-12-09', importe: 605000, netoGravado: 500000,
            pagosHistorial: [pago('2026-12-09', 500000, 8656.6)] },
      f2: { proveedor: 'Grupo Eco SA', numero: '0006-00003000', fecha: '2026-11-20', importe: 121000, netoGravado: 100000,
            pagosHistorial: [pago('2026-11-20', 100000, 1000)] },          // otro mes: no cuenta
      f3: { proveedor: 'Otro Proveedor', numero: '1-1', fecha: '2026-12-02', importe: 1210000, netoGravado: 1000000,
            pagosHistorial: [pago('2026-12-02', 1000000, 18656.6)] }       // otro proveedor: no cuenta
    }, datos: { d1: { proveedor: 'grupo  eco sa', recibo: 'P-9', pagosHistorial: [pago('2026-12-01', 50000, 0)] }, nombre: 'texto suelto' } },
    k3: { facturas: {} } } },
  fek2: { proyectos: { v1: { facturas: {
      g1: { proveedor: 'Grupo Eco SA', numero: '0006-00002000', fecha: '2026-12-10', importe: 121000, netoGravado: 100000,
            pagosHistorial: [pago('2026-12-10', 100000, 2000)] } } } } },
  otra: { proyectos: { o1: { facturas: {
      h1: { proveedor: 'Grupo Eco SA', numero: '9-9', fecha: '2026-12-09', importe: 1210000, netoGravado: 1000000,
            pagosHistorial: [pago('2026-12-09', 1000000, 18656.6)] } } } } }
} };
const empresas = [
  { id: 'fek', nombre: 'Fekomp S.A', datos: { cuit: '30-71234567-8' }, proyectos: [{ id: 'k1', nombre: 'Kasa 1' }, { id: 'k2', nombre: 'Kasa2' }, { id: 'k3', nombre: 'Kasa 3' }] },
  { id: 'fek2', nombre: 'Fekomp (alquileres)', datos: { cuit: '30712345678' }, proyectos: [{ id: 'v1', nombre: 'Varela' }] },
  { id: 'otra', nombre: 'Osro S.A', datos: { cuit: '30-99999999-1' }, proyectos: [{ id: 'o1', nombre: 'Obra Osro' }] }
];
// el proyecto activo (Kasa 1): una factura ya pagada este mes al mismo proveedor (sin retención todavía)
const facturasK1 = [{ id: 'a1', proveedor: 'Grupo Eco SA', numero: '0006-00004000', fecha: '2026-12-05', importe: 12100, netoGravado: 10000,
  pagosHistorial: [pago('2026-12-05', 10000, 0)] },
  { id: 'a2', proveedor: 'Pinturerías Minuto', numero: '00066-1', fecha: '2026-12-12', importe: 177009.21, netoGravado: 146288.6,
  pagosHistorial: [{ fecha: '2026-12-12', modalidad: 'A', monto: 177009.21, baseImponible: 146288.6, retenciones: [{ codigo: 'SUSS-Const', desc: 'SUSS', monto: 3657.22 }] }] }];

function correr(opc) {
  opc = opc || {};
  const db = mkDB(root, opc.diferir);
  const ls = {}; const els = {};
  const document = { getElementById: id => els[id] || (els[id] = { id, value: '', innerHTML: '', style: {} }) };
  const ctx = { console: { warn() {}, log: console.log }, Promise, JSON, Object, Array, String, Math, Date, Number, RegExp, document, db,
    localStorage: { getItem: k => (k in ls ? ls[k] : null), setItem: (k, v) => { ls[k] = String(v); } },
    empresas: JSON.parse(JSON.stringify(opc.empresas || empresas)),
    facturas: JSON.parse(JSON.stringify(facturasK1)), datos: [], documentos: [], activeListeners: [],
    _tabActivo: 'Home', rptActualizar() { ctx._repintes = (ctx._repintes || 0) + 1; },
    _estadoFactDoc: () => 'pagada', _chequearIndiceDocs: async () => ({ ok: !!opc.indice }) };
  ctx.empresaActual = ctx.empresas.find(e => e.id === (opc.emp || 'fek'));
  ctx.proyectoActual = ctx.empresaActual.proyectos.find(p => p.id === (opc.proy || 'k1'));
  ctx.getBasePath = () => 'empresas/' + ctx.empresaActual.id + '/proyectos/' + ctx.proyectoActual.id;
  vm.createContext(ctx); vm.runInContext(codigo, ctx);
  ctx._db = db; ctx._ls = ls; ctx._els = els;
  return ctx;
}
const prov = { razonSocial: 'Grupo Eco SA', ret94: true, retSUSSConst: true };

console.log('1. Qué proyectos son la misma empresa');
{
  const c = correr();
  const l = c._proyectosMismoCuit();
  t(l.map(x => x.proyId).join(',') === 'k1,k2,k3,v1', 'grupo = k1,k2,k3 (Fekomp) + v1 (otra empresa, mismo CUIT sin guiones): ' + l.map(x => x.proyId));
  t(l.filter(x => x.activo).length === 1 && l[0].activo, 'el activo es Kasa 1');
  const sinCuit = correr({ empresas: empresas.map(e => e.id === 'fek' ? Object.assign({}, e, { datos: {} }) : e) });
  t(sinCuit._proyectosMismoCuit().map(x => x.proyId).join(',') === 'k1,k2,k3', 'sin CUIT cargado: sólo los proyectos de la empresa');
  const osro = correr({ emp: 'otra', proy: 'o1' });
  t(osro._proyectosMismoCuit().length === 1, 'Osro (otro CUIT, un proyecto): sola');
  osro._cuitSuscribirHermanos();
  t(osro.activeListeners.length === 0 && osro._cuitHermanosLista().length === 0, 'sin otros proyectos no se engancha nada');
}

console.log('2. Ganancias: lo pagado desde Kasa2 el mismo día cuenta al pagar desde Kasa 1');
{
  const c = correr();
  const antes = c.calcularRetenciones(300000, prov, 'Grupo Eco SA', '2026-12')[0];
  // sin los otros proyectos: sólo lo del activo (10.000 de base sin retención)
  t(cerca(antes.monto, (310000 - 67170) * 0.02), 'antes de leer los hermanos: sólo Kasa 1 → ' + antes.monto);
  c._cuitSuscribirHermanos();
  t(c.activeListeners.length === 2 * 3, 'dos listeners (datos y facturas) por cada uno de los 3 proyectos hermanos: ' + c.activeListeners.length);
  const r = c.calcularRetenciones(300000, prov, 'Grupo Eco SA', '2026-12')[0];
  // base del mes: 10.000 (k1) + 500.000 (k2, 9/12) + 50.000 (presupuesto k2, nombre con otra escritura) + 100.000 (v1) + 300.000 (este pago)
  const baseMes = 10000 + 500000 + 50000 + 100000 + 300000;
  t(cerca(r.baseTotalMes, baseMes), 'base del mes de toda la empresa: ' + r.baseTotalMes + ' (esperado ' + baseMes + ')');
  t(cerca(r.retAcum, 8656.6 + 2000), 'ya retenido en el mes (Kasa2 + Varela): ' + r.retAcum);
  t(cerca(r.monto, (baseMes - 67170) * 0.02 - 10656.6), 'retención de este pago: ' + r.monto);
  t(/Kasa2/.test(r.nota) && /Varela/.test(r.nota) && /misma empresa/.test(r.nota), 'la nota dice de qué proyectos salió: ' + r.nota);
  t(!/Obra Osro/.test(r.nota), 'Osro (otro CUIT) no entra');
  const ac = c.acumuladoMensual('Grupo Eco SA', '2026-11', '94');
  t(cerca(ac.baseAcum, 100000) && cerca(ac.retAcum, 1000), 'noviembre se acumula aparte: ' + JSON.stringify(ac));
  const susses = c.calcularRetenciones(300000, prov, 'Grupo Eco SA', '2026-12').filter(x => x.codigo === 'SUSS-Const');
  t(susses.length === 1 && cerca(susses[0].monto, 7500), 'SUSS sigue siendo 2,5% de cada pago: ' + (susses[0] && susses[0].monto));
  t(c._db.escrituras.length === 0, 'no se escribió nada en la base: ' + c._db.escrituras);
  t(c.facturas.every(f => !f._cuitProy), 'las facturas del proyecto activo no quedan marcadas (se guardarían)');
}

console.log('3. Mientras se leen los otros proyectos, el cálculo avisa');
{
  const c = correr({ diferir: true });
  c._cuitSuscribirHermanos();
  const r = c.calcularRetenciones(300000, prov, 'Grupo Eco SA', '2026-12')[0];
  t(/Todavía se están leyendo/.test(r.nota) && /Kasa2/.test(r.nota), 'aviso de lectura pendiente: ' + r.nota);
  c._db.soltar();
  const r2 = c.calcularRetenciones(300000, prov, 'Grupo Eco SA', '2026-12')[0];
  t(!/Todavía/.test(r2.nota), 'cuando llegan, el aviso se va');
  // una respuesta que llega después de cambiar de proyecto se descarta
  const d = correr({ diferir: true });
  d._cuitSuscribirHermanos();
  vm.runInContext('_cuitHermanosBase = "empresas/otra/proyectos/o1";', d);
  d._db.soltar();
  t(d._cuitColeccion('facturas').length === facturasK1.length, 'respuesta vieja (otro proyecto activo) descartada');
}

console.log('4. Reportes: toda la empresa por defecto, o sólo el proyecto');
{
  const c = correr(); c._cuitSuscribirHermanos();
  const f = { anio: 2026, mes: 11, quin: 0 };
  t(c._rptAlcance() === 'empresa', 'alcance por defecto: empresa');
  const rows = c._rptFilasRetenciones(f, '');
  const proys = rows.map(r => r.proyecto).sort().join(',');
  // SUSS de Kasa 1 + Reg.94 de Kasa2 (Grupo Eco y Otro Proveedor; la de noviembre no) + Reg.94 de Varela
  t(rows.length === 4, 'retenciones de diciembre de toda la empresa: ' + rows.length + ' (' + proys + ')');
  t(proys === 'Kasa 1,Kasa2,Kasa2,Varela', 'cada fila dice de qué proyecto viene: ' + proys);
  t(!rows.some(r => r.proyecto === 'Obra Osro'), 'Osro no entra en los reportes de Fekomp');
  t(/· Kasa2/.test(c._rptTagProy('Kasa2')), 'marca de proyecto en pantalla');
  const titulo = c._rptEmpresaTitulo();
  t(/Fekomp S\.A/.test(titulo) && /30-71234567-8/.test(titulo) && /Kasa 1 \+ Kasa2 \+ Kasa 3 \+ Varela/.test(titulo), 'título de los papeles: ' + titulo);
  t(c._rptCol('facturas').length === 2 + 3 + 1, 'Libro de Compras de la empresa: facturas de k1 + k2 + v1 = ' + c._rptCol('facturas').length);
  c._rptRenderAlcance();
  t(/Kasa 1 \+ Kasa2/.test(c._els.rptAlcanceNota.innerHTML) && c._els.rptAlcance.style.display === '', 'nota y selector visibles');
  c.rptCambiarAlcance('proyecto'); c._rptRenderAlcance();
  t(c._ls.rk_rpt_alcance === 'proyecto', 'la elección queda guardada');
  const solo = c._rptFilasRetenciones(f, '');
  t(solo.length === 1 && solo[0].proyecto === 'Kasa 1', 'sólo este proyecto: la SUSS de Kasa 1 (' + solo.length + ')');
  t(c._rptTagProy('Kasa 1') === '', 'con un solo proyecto no se marca la fila');
  t(c._rptCol('facturas').length === 2, 'Libro de Compras sólo del proyecto');
  t(/sólo/.test(c._els.rptAlcanceNota.innerHTML), 'la nota dice que se ve sólo el proyecto');
  const osro = correr({ emp: 'otra', proy: 'o1' }); osro._rptRenderAlcance();
  t(osro._els.rptAlcance.style.display === 'none' && osro._els.rptAlcanceNota.innerHTML === '', 'empresa de un solo proyecto: sin selector ni nota');
}

console.log('5. Comprobantes X de los otros proyectos sólo con el índice publicado');
{
  root.empresas.fek.proyectos.k2.documentos = { x1: { proveedor: 'Grupo Eco SA', pagosHistorial: [pago('2026-12-03', 20000, 0)] }, pdf: { nombre: 'a.pdf', contenido: 'AAA' } };
  const sin = correr(); sin._cuitSuscribirHermanos(); await new Promise(r => setTimeout(r, 0));
  t(sin._cuitColeccion('documentos').length === 0, 'sin índice no se piden (bajarían los PDF)');
  const con = correr({ indice: true }); con._cuitSuscribirHermanos(); await new Promise(r => setTimeout(r, 0));
  t(con._cuitColeccion('documentos').length === 1, 'con índice: el comprobante X, no el PDF');
  t(cerca(con.acumuladoMensual('Grupo Eco SA', '2026-12', '94').baseAcum, 10000 + 500000 + 50000 + 100000 + 20000), 'y suma al acumulado');
}

console.log('\n' + ok + ' OK, ' + mal + ' mal');
process.exit(mal ? 1 : 0);
