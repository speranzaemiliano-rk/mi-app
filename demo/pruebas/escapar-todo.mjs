// Texto hostil en TODOS los campos de texto libre de la demo: ninguna pantalla ni papel tiene que interpretarlo como HTML (v611). Corre en jsdom (ver demo-jsdom.mjs).
// Recorre las pantallas y las fichas/papeles con los datos de la demo tal cual (sin errores de JS) y después con una etiqueta metida en cada texto libre.
// Con SALIDA=archivo guarda el HTML de cada pantalla con los datos de la demo: sirve para comparar dos versiones y ver que escapar no cambió nada.
import fs from 'fs';
import { abrirApp, esperar } from './demo-jsdom.mjs';
import path from 'path'; import { fileURLToPath } from 'url';
const ROOT = process.env.ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const tabs = [...new Set([...fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').matchAll(/mostrarTab\('([A-Za-z]+)'\)/g)].map(m => m[1]))].sort();
const { w, errores, js } = await abrirApp();
js(`var G=function(n){try{return eval(n)||[]}catch(e){return []}}; var __pr=[]; window.alert=function(){}; window.confirm=function(){return false}; window.prompt=function(){return null}; _imprimirDocHTML=function(h){__pr.push(String(h))};
  window.open=function(){var o={document:{open:function(){},close:function(){},write:function(h){__pr.push(String(h))},title:''},focus:function(){},print:function(){},close:function(){},addEventListener:function(){}};return o}; void 0`);
const COL = ['empresaActual', 'proyectoActual', 'remuneraciones', 'entregasDoc', 'comprobantesEmitidos', 'grupos', 'proveedores', 'facturas', 'documentos', 'datos', 'ventas', 'alquileres', 'servicios', 'desarrollos', 'aportantes', 'tareas', 'prestamos', 'comprobantesEmitidos', 'facturasARCA', 'ingGeneral', 'cuentasBancarias', 'vencimientos', 'metros', 'empleados', 'empresas'];
const papeles = `[
  ...G('proveedores').slice(0,4).map(function(p){return function(){verFichaProveedor(p.razonSocial)}}),
  ...G('proveedores').slice(0,4).map(function(p){return function(){verCtaCteProv(p.razonSocial)}}),
  ...G('facturas').slice(0,5).map(function(f,i){return function(){imprimirReciboFactura(f,100,'2026-12-01','B',null,0,'','',null,'efectivo')}}), ...G('facturas').slice(0,5).map(function(f,i){return function(){editarFactura(i)}}), ...G('facturas').slice(0,5).map(function(f,i){return function(){abrirEnviarFacturaMail(i)}}),
  ...G('datos').slice(0,4).map(function(d,i){return function(){imprimirPresupuestoDoc(i)}}), ...G('datos').slice(0,4).map(function(d,i){return function(){editarFila(i)}}),
  ...G('documentos').slice(0,4).map(function(d){return function(){imprimirDocumento(d.id)}}),
  ...G('comprobantesEmitidos').slice(0,4).map(function(d){return function(){imprimirComprobanteEmitido(d.id)}}),
  ...G('servicios').slice(0,4).map(function(d,i){return function(){imprimirPresupuestoServicio(i)}}), ...G('servicios').slice(0,4).map(function(d,i){return function(){imprimirComprobanteServicio(d,100,'2026-12-01','x','y','1')}}),
  ...G('desarrollos').slice(0,3).map(function(d){return function(){verFichaDesarrollo(0)}}),
  ...G('prestamos').slice(0,3).map(function(d,i){return function(){imprimirPrestamo(i)}}), ...G('prestamos').slice(0,3).map(function(d){return function(){imprimirPrestamo(d.id)}}),
  ...G('facturasARCA').slice(0,3).map(function(d,i){return function(){imprimirFacturaARCA(i)}}), function(){abrirFacturasARCA()}, function(){renderFacturasARCA()}, function(){renderTareas()}, function(){_renderPrestamosTabla()}, function(){abrirModalPrestamo()},
  ...G('ventas').slice(0,4).map(function(d,i){return function(){imprimirReciboCobroVenta(d,100,'2026-12-01','x','','ref','1',1,'F1')}}), ...G('ventas').slice(0,4).map(function(d,i){return function(){_renderEstadoCuenta(i);imprimirEstadoCuenta()}}),
  ...G('alquileres').slice(0,3).map(function(d,i){return function(){abrirHistorialCobrosAlquiler(i)}}), ...G('alquileres').slice(0,3).map(function(d,i){return function(){imprimirContratoAlquiler(i)}}),
  function(){imprimirResumenProv()}, function(){hpFiscalModal(empresaActual.id)}, function(){abrirEditarPago('fact',0,0)}, function(){imprimirEntregaDoc((entregasDoc[0]||{}).id)}, ...G('datos').slice(0,3).map(function(d){return function(){imprimirReciboDato(d,100,'2026-12-01',null,'B',null,0,'','efectivo')}}),
  function(){renderDashboard()}, function(){renderHome&&renderHome()}, function(){rptImprimir('ventas')}, function(){rptImprimir('compras')}, function(){rptImprimir('retenciones')}, function(){renderProveedoresConPresupuestos()}
]`;
const vistos = {}; let mal = 0, hostil = false, impresos = [];
const marcar = (n, raiz) => { raiz.querySelectorAll('i.__hostil').forEach(e => { const t = e.parentElement.innerHTML.replace(/<i class="__hostil"><\/i>("'&gt;)?/g, '⚠').slice(0, 260); if (!Object.values(vistos).includes(t)) vistos[n + ' · ' + Object.keys(vistos).length] = t; });
  raiz.querySelectorAll('[onclick*="__hostil"],[onchange*="__hostil"]').forEach(x => { for (const at of ['onclick', 'onchange']) { const v = x.getAttribute(at); if (v && /__hostil/.test(v)) { try { new w.Function(v); } catch (er) { mal++; vistos['botón en ' + n] = v.slice(0, 220); } } } }); };
const limpiarDom = () => w.document.querySelectorAll('i.__hostil').forEach(e => e.remove());
async function recorrer() {
  const sale = {}; const foto = k => { if (hostil) { marcar(k, w.document); limpiarDom(); } };
  for (const t of tabs) { try { js(`mostrarTab('${t}')`); } catch (e) { sale['ERR ' + t] = String(e.message); } await esperar(20); foto(t);
    if (!hostil && process.env.SALIDA) sale[t] = [...w.document.querySelectorAll('tbody,.tab-content,section,[id^="tab"]')].filter(x => x.style.display !== 'none').map(x => x.innerHTML.length + ':' + x.textContent.replace(/\s+/g, ' ')).join('\n'); }
  js('__pr=[];void 0'); const n = js('window.__papeles=' + papeles + ';__papeles.length');
  for (let i = 0; i < n; i++) { let er = ''; try { const r = js(`__papeles[${i}]()`); if (r && r.then) await Promise.race([r.catch(() => {}), esperar(150)]); } catch (e) { er = String(e.message); } await esperar(4);
    foto('ficha ' + i + ' ' + js(`String(__papeles[${i}])`).slice(0, 70)); if (!hostil) { sale['papel ' + i] = er + [...w.document.querySelectorAll('.active')].filter(x => /modal/i.test(x.className + x.id)).map(x => x.innerHTML).join('\n'); }
    w.document.querySelectorAll('.active').forEach(x => { if (/modal/i.test(x.id)) x.classList.remove('active'); }); }
  impresos = js('__pr.slice()'); sale.impresos = [...impresos].join('\n@@\n');
  if (hostil) [...impresos].forEach((h, i) => marcar('papel impreso ' + i + ' ' + (h.match(/<title>([^<]*)/) || [])[1], new w.DOMParser().parseFromString(h, 'text/html')));
  return sale;
}
const antes = errores.length, limpio = await recorrer(); const errLimpio = errores.slice(antes);
if (process.env.SALIDA) fs.writeFileSync(process.env.SALIDA, JSON.stringify(limpio));
// Texto libre = lo que no es fecha, número, id, moneda ni palabra clave corta.
const tocados = js(`(function(){
  var H='<i class="__hostil"></i>"\\'><i class="__hostil"></i>', n=0, NO=/^(id|uid|moneda|tipo|tipoAB|estado|modalidad|src|origen[A-Z].*|.*Id|.*Fecha|fecha.*|vto.*|mes|periodo|contenido|tipoComp.*|cae|color|icono|categoria|frecuencia|indice|ajuste|rol)$/;
  var ver=function(o,p){ if(!o||typeof o!=='object'||p>5) return; Object.keys(o).forEach(function(k){ var v=o[k];
    if(typeof v==='string'){ if(NO.test(k)||!/[a-záéíóú]{3}/i.test(v)||/^\\d{4}-\\d\\d/.test(v)||v.length>300||/^(https?:|data:)/.test(v)) return; o[k]=v+H; n++; } else ver(v,p+1); }); };
  ${JSON.stringify(COL)}.forEach(function(c){ try{ ver(eval(c),0) }catch(e){} }); return n; })()`);
hostil = true; await recorrer(); const t = Object.keys(vistos);
// Lo que una cuenta de pocos permisos puede escribir y ve el superadmin: su propio mail y el estado de una solicitud de borrado; y lo que llega de afuera: noticias y dirección del servidor.
const directo = (n, h) => { w.document.body.insertAdjacentHTML('beforeend', '<div id="__d"></div>'); const d = w.document.getElementById('__d'); d.innerHTML = h; marcar(n, d); d.remove(); };
const M = `a<i class="__hostil"></i>'); __hostil(); ('`;
await js('Promise.all([db.ref("usuarios/uX").set({email:' + JSON.stringify(M) + '}),db.ref("roles/uX").set("lector")])');
js('cargarListaUsuarios()'); await esperar(150); marcar('Usuarios', w.document); js('cargarUsuariosBackend()'); await esperar(150); marcar('Config → Usuarios', w.document);
if (!/__hostil/.test(w.document.body.textContent)) { vistos['la lista de usuarios no se pintó: la prueba no probó nada'] = ''; }
directo('Solicitud de borrado', js('renderSolicitudCard({id:"1",estado:' + JSON.stringify(M) + ',descripcion:"x"})'));
directo('Noticia', js('typeof _notTxt==="function" ? _notTxt(' + JSON.stringify('Dólar &quot;hoy&quot; &lt;i class="__hostil"&gt; <i class="__hostil">') + ') : ""'));
if (js('_backendUrlPermitida("https://otro.up.railway.app/afip") || _backendUrlPermitida("https://mi-app-production-e1cd.up.railway.app.otro.com") || !_backendUrlPermitida(_backendUrlInstalacion()+"/afip")')) vistos['dirección del servidor'] = 'acepta otra';
js('localStorage.setItem(BACKEND_URL_LS,"https://otro.example/afip")'); if (js('_backendUrl()') !== js('_backendUrlInstalacion()')) vistos['dirección guardada en el equipo'] = js('_backendUrl()');
t.length = 0; t.push(...Object.keys(vistos));
console.log('pantallas', tabs.length, '· papeles impresos', impresos.length, '· textos tocados', tocados, '· errores de JS con los datos de la demo', errLimpio.length);
errLimpio.slice(0, 5).forEach(e => console.log('   ', e.slice(0, 200)));
t.forEach(n => console.log('FALLA', n, '→', vistos[n]));
console.log(t.length ? `✕ ${t.length} lugares interpretan el texto como HTML (${mal} botones cortados)` : '✅ todo bien'); process.exit(t.length ? 1 : 0);
