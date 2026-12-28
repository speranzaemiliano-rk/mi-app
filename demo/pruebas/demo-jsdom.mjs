// Arnés SIN navegador: levanta la app real (index.html + demo/*.js) en jsdom, para probar la lógica donde no hay Playwright.
// No dibuja nada: sirve para datos, pantallas (texto/DOM) y papeles, no para ver cómo queda. Hace falta jsdom 26:
//   npm i --prefix /tmp/jsd jsdom@26   y   JSDOM_MODULE=/tmp/jsd/node_modules/jsdom/lib/api.js node demo/pruebas/<prueba>.mjs
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import fs from 'fs';
import path from 'path';
const { JSDOM, VirtualConsole, ResourceLoader } = createRequire(import.meta.url)(process.env.JSDOM_MODULE || 'jsdom');
const ROOT = process.env.ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const leer = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
class SinRed extends ResourceLoader { fetch() { return Promise.resolve(Buffer.from('')); } }
// La demo se carga con document.write de <script src>, que en jsdom no frena el resto de la página: acá van en línea y en el mismo orden.
function pagina() {
  const h = leer('index.html'), esc = t => t.replace(/<\/script/gi, '<\\/script');
  let core = leer('demo/demo-core.js'); core = core.slice(0, core.indexOf("    ['demo-seed-base'")) + '})();';
  const js = [core, ...['demo-seed-base', 'demo-seed-egresos', 'demo-seed-ingresos', 'demo-seed-alquileres', 'demo-seed-obra', 'demo-post'].map(f => leer('demo/' + f + '.js')), '__demoDB.sembrar();'];
  const a = h.indexOf('<script>if (/(^|[?&])demo('), z = h.indexOf('</script>', a) + 9;
  return h.slice(0, a) + js.map(t => '<script>' + esc(t) + '</script>').join('\n') + h.slice(z);
}
export const esperar = ms => new Promise(r => setTimeout(r, ms));
export async function abrirApp() {
  const vc = new VirtualConsole(), errores = [];
  vc.on('jsdomError', e => errores.push(String(e.message).slice(0, 300)));
  vc.on('error', (...x) => errores.push(x.map(String).join(' ').slice(0, 300)));
  const dom = new JSDOM(pagina(), {
    url: 'http://localhost:8099/?demo=1', runScripts: 'dangerously', resources: new SinRed(), pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      const nada = class { observe() {} unobserve() {} disconnect() {} };
      w.matchMedia = () => ({ matches: false, addListener() {}, addEventListener() {}, removeEventListener() {} });
      w.HTMLCanvasElement.prototype.getContext = () => null; w.Element.prototype.scrollIntoView = () => {}; w.scrollTo = () => {};
      w.fetch = () => Promise.reject(new Error('sin red')); w.IntersectionObserver = nada; w.ResizeObserver = nada;
      w.Response = Response; w.Headers = Headers; w.Request = Request;
      w.Chart = class { static register() {} destroy() {} update() {} }; w.Chart.defaults = { font: {}, plugins: {} };   // los gráficos no se dibujan
      w.Sortable = class { static create() { return new w.Sortable(); } destroy() {} option() {} };
    }
  });
  const w = dom.window, $ = s => w.document.querySelector(s);
  const hasta = async f => { for (let i = 0; i < 80; i++) { if (f()) return true; await esperar(150); } return false; };
  await hasta(() => $('#sp-enter')); $('#sp-enter').click();
  await hasta(() => $('#obEnterBtn').classList.contains('ready')); $('#obEnterBtn').click();
  if (!await hasta(() => !$('#app').classList.contains('app-hidden'))) throw new Error('la app no entró');
  await esperar(1500);
  return { w, errores, $, js: c => w.eval(c) };
}
