const express = require('express');
const cors    = require('cors');
const crypto  = require('crypto');
const Afip    = require('@afipsdk/afip.js');
const admin   = require('firebase-admin');

// ═══════════════════════════════════════════════════════════════════════
//  MODELOS DE IA — la misma tabla que el frontend (index.html → _iaPensarMinimo)
// ═══════════════════════════════════════════════════════════════════════
// El backend decide dos cosas: qué modelo usan los asistentes que viven acá
// (WhatsApp y mail, que no pasan por el navegador) y cuánto «piensa» CUALQUIER
// pedido que entre por /gemini, incluso si el navegador que lo mandó es una
// versión vieja guardada en la caché del celular.
//
// ⚠️ Bajas de Google: `gemini-2.5-flash` y `gemini-2.5-pro` se dan de baja el
// 1/12/2026 y los pedidos se redirigen SOLOS a `gemini-3.5-flash-lite` y a
// `gemini-3.8-flash`. El pedido no falla: el cambio sólo se nota en la velocidad
// (el modelo nuevo piensa antes de contestar) y en la tarifa. Por eso no alcanza
// con dejar el nombre viejo y confiar en el redirect.
const IA_MODELO_LECTURA = 'gemini-3.6-flash';      // leer un PDF (default de /gemini)
const IA_MODELO_BOT     = 'gemini-3.6-flash';      // asistente de WhatsApp y de mail

// Pensamiento MÍNIMO que acepta cada familia. Mandar el campo de otra familia es
// un error que deja al asistente sin responder, así que la tabla es explícita y
// un modelo desconocido no recibe nada (decide Google).
//   2.5                  → thinkingBudget: 0   (apagado)
//   3.x flash/flash-lite → thinkingLevel 'minimal'
//   3.8, 4.x y los pro   → thinkingLevel 'low' (no aceptan «minimal»)
// GEMINI_THINKING (Railway) la pisa: un nivel ('minimal'|'low'|'medium'|'high')
// para forzarlo, o 'default'/'off' para no mandar nada y dejar que decida Google.
function _iaPensarMinimo(modelo) {
    const forzado = String(process.env.GEMINI_THINKING || '').trim().toLowerCase();
    const m = String(modelo || '').toLowerCase();
    const es25 = /^gemini-2\.5/.test(m);
    if (forzado === 'off' || forzado === 'default') return null;
    if (forzado) return es25 ? { thinkingBudget: forzado === 'minimal' ? 0 : 1024 } : { thinkingLevel: forzado };
    if (es25) return { thinkingBudget: 0 };
    if (/^gemini-4/.test(m) || /^gemini-3\.8/.test(m) || /^gemini-3[^ ]*pro/.test(m)) return { thinkingLevel: 'low' };
    if (/^gemini-3/.test(m)) return { thinkingLevel: 'minimal' };
    return null;
}

// Deja el `generationConfig.thinkingConfig` que corresponda a ESE modelo y devuelve
// un texto corto para el log. Respeta lo que mandó el navegador cuando es del campo
// correcto; si mandó el de otra familia (un `thinkingBudget` a un Gemini 3, lo que
// hacía la app hasta la v597) lo TRADUCE en vez de dejarlo pasar sin efecto.
function _iaAjustarPensar(modelo, body) {
    const minimo = _iaPensarMinimo(modelo);
    const gc = body.generationConfig || (body.generation_config || null);
    if (!gc) {
        if (!minimo) return 'por defecto';
        body.generationConfig = { thinkingConfig: minimo };
        return _iaPensarTxt(minimo) + ' (lo puso el servidor)';
    }
    const pedido = gc.thinkingConfig || gc.thinking_config || null;
    const es25 = /^gemini-2\.5/.test(String(modelo || '').toLowerCase());
    if (pedido) {
        const campoOk = es25 ? (pedido.thinkingBudget !== undefined) : (pedido.thinkingLevel !== undefined);
        if (campoOk) return _iaPensarTxt(pedido) + ' (lo pidió la app)';
        // Campo de otra familia: si pedía «nada de pensar» le damos el mínimo; si
        // pedía un presupuesto de pensamiento, el nivel más bajo que igual piensa.
        if (!minimo) { delete gc.thinkingConfig; delete gc.thinking_config; return 'por defecto'; }
        const pedia = Number(pedido.thinkingBudget);
        const trad = (!es25 && pedia > 0) ? { thinkingLevel: 'low' } : minimo;
        delete gc.thinking_config;
        gc.thinkingConfig = trad;
        return _iaPensarTxt(trad) + ' (traducido: la app mandó el campo de otro modelo)';
    }
    if (!minimo) return 'por defecto';
    gc.thinkingConfig = minimo;
    return _iaPensarTxt(minimo) + ' (lo puso el servidor)';
}
function _iaPensarTxt(p) {
    if (!p) return 'por defecto';
    if (p.thinkingLevel) return 'nivel ' + p.thinkingLevel;
    return Number(p.thinkingBudget) === 0 ? 'apagado' : ('presupuesto ' + p.thinkingBudget);
}
// ¿El error de Gemini es por el campo del pensamiento? Entonces se reintenta sin él:
// lento es mejor que roto (y pasa si Google le cambia el nombre al campo).
// El motivo que dio Google, para el log de Railway: sin esto un «error 402» (o 429, o 503) no dice
// POR QUÉ falló, y hay que adivinar si es la cuenta, la cuota o el modelo. Una línea, sin saltos,
// 200 caracteres como mucho y SIN ninguna API key (por si Google la repitiera en el texto).
function _iaMsgLog(data) {
    var m = data && data.error && (data.error.message || (typeof data.error === 'string' ? data.error : ''));
    if (!m) return '';
    m = String(m).replace(/AIza[0-9A-Za-z_\-]{20,}/g, '[key]').replace(/key=[^&\s"']+/gi, 'key=[key]').replace(/\s+/g, ' ').trim();
    return m ? ' · «' + m.slice(0, 200) + '»' : '';
}

function _iaEsErrorDePensar(data) {
    const msg = (data && data.error && data.error.message) || '';
    return /thinking|thinking_?level|thinking_?budget|unknown name/i.test(msg);
}

// Firebase Admin — se inicializa con service account (base64 del JSON) o con las
// variables individuales FIREBASE_PROJECT_ID + FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY.
var _fbInit = { metodo: 'ninguno', error: null }; // diagnóstico (sin secretos)
// Convierte un valor (JSON crudo del archivo, o base64 de ese JSON) en el objeto
// service account. El más infalible: pegar el archivo entero como JSON.
function _parseServiceAccount(str) {
    var v = (str || '').trim();
    if (!v) return null;
    // 1) ¿Es el JSON crudo pegado directamente?
    if (v.charAt(0) === '{') {
        try { return JSON.parse(v); } catch (_) {}
    }
    // 2) ¿Es base64 del JSON?
    try {
        var dec = Buffer.from(v, 'base64').toString('utf8').trim();
        if (dec.charAt(0) === '{') return JSON.parse(dec);
    } catch (_) {}
    return null;
}
(function initFirebaseAdmin() {
    if (admin.apps.length) return;
    var DB_URL = 'https://modo-prueba-bb8c2-default-rtdb.firebaseio.com';
    // Acepta el JSON completo (crudo o base64) en FIREBASE_SERVICE_ACCOUNT o el nombre viejo _BASE64.
    var saStr = process.env.FIREBASE_SERVICE_ACCOUNT || process.env.FIREBASE_SERVICE_ACCOUNT_BASE64;
    _fbInit.tieneBase64      = !!saStr;
    _fbInit.tieneProjectId   = !!process.env.FIREBASE_PROJECT_ID;
    _fbInit.tieneClientEmail = !!process.env.FIREBASE_CLIENT_EMAIL;
    _fbInit.tienePrivateKey  = !!process.env.FIREBASE_PRIVATE_KEY;

    // Intento 1: JSON completo (crudo o base64). Si está pero es inválido, NO cortamos:
    // caemos a las variables individuales (así un valor viejo/roto no bloquea todo).
    if (saStr) {
        try {
            var sa = _parseServiceAccount(saStr);
            if (!sa) throw new Error('no es un JSON válido ni base64 de un JSON');
            admin.initializeApp({ credential: admin.credential.cert(sa), databaseURL: DB_URL });
            _fbInit.metodo = 'json/base64';
            console.log('[Firebase Admin] Inicializado con FIREBASE_SERVICE_ACCOUNT (JSON/base64).');
            return;
        } catch (e) {
            _fbInit.error = 'FIREBASE_SERVICE_ACCOUNT inválido: ' + e.message + '. Probando variables individuales…';
            console.warn('[Firebase Admin] service account inválido, uso variables individuales:', e.message);
        }
    }

    // Intento 2: variables individuales (project_id + client_email + private_key).
    if (process.env.FIREBASE_PROJECT_ID && process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PRIVATE_KEY) {
        try {
            var _limpiar = function(x) {
                x = (x || '').trim();
                if (x.length > 1 && ((x.charAt(0) === '"' && x.charAt(x.length - 1) === '"') ||
                                     (x.charAt(0) === "'" && x.charAt(x.length - 1) === "'"))) x = x.slice(1, -1).trim();
                return x;
            };
            var _pk = leerPem(process.env.FIREBASE_PRIVATE_KEY);
            _fbInit.privateKeyEmpiezaBien = _pk.indexOf('-----BEGIN') === 0;
            _fbInit.privateKeyTerminaBien = _pk.trim().indexOf('-----END') !== -1;
            _fbInit.privateKeyLargo = _pk.length;
            admin.initializeApp({
                credential: admin.credential.cert({
                    projectId: _limpiar(process.env.FIREBASE_PROJECT_ID),
                    clientEmail: _limpiar(process.env.FIREBASE_CLIENT_EMAIL),
                    privateKey: _pk
                }),
                databaseURL: DB_URL
            });
            _fbInit.metodo = 'vars';
            _fbInit.error = null; // se recuperó del base64 roto
            console.log('[Firebase Admin] Inicializado con variables individuales (project/client/private key).');
            return;
        } catch (e) {
            _fbInit.error = e.message;
            console.error('[Firebase Admin] Error al inicializar con variables individuales:', e.message);
        }
    } else if (!saStr) {
        console.warn('[Firebase Admin] No se configuró service account — los endpoints /usuarios/* no van a funcionar.');
    }
})();

const app  = express();

// Express 4 no atrapa los errores de un handler async: sin esto, un pedido mal formado
// (ej. {"model":{"toString":null}}) tira un rechazo sin atrapar y Node 22 BAJA el proceso.
process.on('unhandledRejection', function(e) {
    console.error('[proceso] promesa rechazada sin atrapar:', (e && e.message) || e);
});

// CORS: por defecto abierto (compat con lo de antes). Si se define ALLOWED_ORIGINS
// (lista separada por comas) en el entorno, se restringe a esos orígenes.
const _allowedOrigins = (process.env.ALLOWED_ORIGINS || '').split(',').map(function(s){ return s.trim(); }).filter(Boolean);
app.use(cors({ origin: _allowedOrigins.length ? _allowedOrigins : true }));

// Marca (white-label): configurable por variables de entorno, con RK por defecto.
// Para otro cliente, seteá BRAND_NOMBRE / BRAND_ASISTENTE / BRAND_ALERTAS en Railway.
const BRAND_NOMBRE    = process.env.BRAND_NOMBRE    || 'RK · Gestión Multiempresa';
const BRAND_ASISTENTE = process.env.BRAND_ASISTENTE || 'Asistente RK';
const BRAND_ALERTAS   = process.env.BRAND_ALERTAS   || 'RK Alertas';

// Rate limiting básico en memoria (sin dependencias): límite generoso por IP para
// frenar abuso/DoS sin molestar el uso normal. Configurable con RATE_LIMIT_MAX y
// RATE_LIMIT_WINDOW_MS. Va antes de autenticar: los 401 también cuentan.
const _RL_MAX    = parseInt(process.env.RATE_LIMIT_MAX || '240', 10);        // req por ventana
const _RL_WINDOW = parseInt(process.env.RATE_LIMIT_WINDOW_MS || '60000', 10); // 60s por defecto
const _rlHits = new Map(); // ip -> { count, reset }
app.use(function(req, res, next) {
    var ip = (req.get('x-real-ip') || req.get('x-forwarded-for') || req.ip || 'desconocida').split(',')[0].trim();
    var ahora = Date.now();
    var e = _rlHits.get(ip);
    if (!e || ahora > e.reset) { e = { count: 0, reset: ahora + _RL_WINDOW }; _rlHits.set(ip, e); }
    e.count++;
    if (e.count > _RL_MAX) {
        res.set('Retry-After', String(Math.ceil((e.reset - ahora) / 1000)));
        return res.status(429).json({ error: 'Demasiadas solicitudes. Esperá un momento y reintentá.' });
    }
    next();
});
// Limpieza periódica del mapa de rate limiting (evita crecer sin límite)
var _rlCleanup = setInterval(function() {
    var ahora = Date.now();
    _rlHits.forEach(function(v, k) { if (ahora > v.reset) _rlHits.delete(k); });
}, 5 * 60 * 1000);
if (_rlCleanup.unref) _rlCleanup.unref();

// Autenticación por token compartido (X-App-Token).
// Modo compatibilidad: mientras no se defina APP_API_TOKEN en el entorno, el
// backend sigue aceptando pedidos sin autenticar (como hasta ahora), pero avisa
// en el log en cada request para que no pase desapercibido antes de producción.
// El webhook de WhatsApp queda afuera porque lo llama Meta directamente (no
// puede mandar nuestro header) y ya se valida con WHATSAPP_VERIFY_TOKEN aparte.
// /diag/seguridad es público a propósito: sólo devuelve booleanos de configuración
// (nunca secretos) y sirve para verificar el estado del backend desde el navegador,
// incluso después de cerrarlo con APP_API_TOKEN.
const _RUTAS_SIN_TOKEN = ['/', '/whatsapp/webhook', '/diag/seguridad'];
// Modo estricto (opt-in): con REQUIRE_AUTH=true el backend NUNCA cae en modo
// compatibilidad — si no hay token compartido ni idToken válido, rechaza (fail-closed).
// Recomendado para un despliegue de cliente. Por defecto apagado para no cambiar el
// comportamiento actual de RK.
const _AUTH_ESTRICTA = /^(1|true|yes|si|sí)$/i.test(process.env.REQUIRE_AUTH || '');
// ── Cuentas del tablero de final de obra ────────────────────────────────
// El tablero (final-obra/) vive en OTRO proyecto de Firebase que el sistema,
// a propósito: ahí entran la dirección de obra y los contratistas, y no tienen
// por qué estar cerca de los sueldos ni de la contabilidad. Consecuencia: sus
// idToken NO los puede verificar el Admin SDK de acá, que está atado al
// proyecto del sistema.
//
// Se verifican contra su propio proyecto con Identity Toolkit, usando la apiKey
// —que es pública, viaja igual al navegador de cualquiera que abra la página—.
// Que el token sea válido PARA ESA apiKey es justamente la prueba de que la
// cuenta es de ese proyecto.
//
// Y sólo habilita las rutas de esta lista: un usuario del tablero no toca ARCA,
// ni los bancos, ni /usuarios.
const _RUTAS_OBRA = ['/gemini', '/final-obra/avisar', '/final-obra/diag'];
const _OBRA_API_KEY = process.env.FINAL_OBRA_API_KEY || 'AIzaSyDtv8_e6vWKPeCsAj5-SuuRzIwSJM5fZMI';
const _OBRA_PERMITIDOS = String(process.env.FINAL_OBRA_ALLOWED || '')
    .split(',').map(function(x){ return x.trim().toLowerCase(); }).filter(Boolean);
// Verificar contra Google en cada request agregaría un salto de red por mensaje
// del asistente. Se cachea un rato, con el token hasheado (nunca en claro).
const _obraCache = new Map();   // sha256(idToken) -> { email, vence }
const _OBRA_TTL = 5 * 60 * 1000;

async function _verificarObra(idToken) {
    const clave = crypto.createHash('sha256').update(idToken).digest('hex');
    const hit = _obraCache.get(clave);
    if (hit && hit.vence > Date.now()) return hit.email;
    const r = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + encodeURIComponent(_OBRA_API_KEY), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: idToken })
    });
    if (!r.ok) return null;
    const d = await r.json().catch(function(){ return {}; });
    const u = d && Array.isArray(d.users) ? d.users[0] : null;
    const email = u && u.email ? String(u.email).toLowerCase() : null;
    if (!email) return null;
    if (_obraCache.size > 500) _obraCache.clear();
    _obraCache.set(clave, { email: email, vence: Date.now() + _OBRA_TTL });
    return email;
}

app.use(function(req, res, next) {
    if (_RUTAS_OBRA.indexOf(req.path) === -1) return next();
    const m = (req.get('Authorization') || '').match(/^Bearer\s+(.+)$/i);
    if (!m) return next();                       // sin token: que siga el middleware de siempre
    _verificarObra(m[1].trim()).then(function(email) {
        if (!email) return next();               // no es del tablero: que lo resuelva el de siempre
        if (_OBRA_PERMITIDOS.length && _OBRA_PERMITIDOS.indexOf(email) === -1) {
            return res.status(403).json({ error: 'Tu cuenta no está habilitada para usar el asistente. Hay que agregar tu mail a FINAL_OBRA_ALLOWED.' });
        }
        if (!_OBRA_PERMITIDOS.length) {
            console.warn('[seguridad] FINAL_OBRA_ALLOWED no configurado — ' + req.path + ' aceptado para cualquier cuenta del proyecto del tablero (' + email + ').');
        }
        req.obraEmail = email;
        req._obraOk = true;
        next();
    }).catch(function(){ next(); });
});

app.use(function(req, res, next) {
    if (req._obraOk) return next();                  // ya lo autenticó el bloque de arriba
    if (_RUTAS_SIN_TOKEN.indexOf(req.path) !== -1) return next();
    const esperado = process.env.APP_API_TOKEN;
    // 1) Token compartido (X-App-Token): camino rápido y retrocompatible.
    const recibido = req.get('X-App-Token');   // ya no se acepta ?token= (quedaba en los logs)
    // Con Firebase Admin configurado NO se acepta: lo tuvieron guardado todos los equipos y las copias de la base,
    // y no dice quién llama. Queda sólo para instalaciones sin Firebase Admin.
    if (!admin.apps.length && esperado && recibido && _tokenIgual(recibido, esperado)) return next();
    // 2) Sesión de Firebase: si el usuario está logueado en la app y manda un idToken válido
    //    (Authorization: Bearer <idToken>), lo aceptamos como autenticación. Así la app no
    //    depende de que el token compartido coincida — alcanza con estar logueado.
    const authHeader = req.get('Authorization') || '';
    const m = authHeader.match(/^Bearer\s+(.+)$/i);
    if (m && m[1] && admin && admin.apps && admin.apps.length) {
        admin.auth().verifyIdToken(m[1])
            .then(function(dec) { return admin.database().ref('roles/' + dec.uid).once('value'); })
            .then(function(snap) {
                // Tener cuenta no alcanza: hace falta un rol. A quien le sacaron el acceso se le corta también acá.
                if (ROLES_VALIDOS.indexOf(snap.val()) === -1) return res.status(403).json({ error: 'Tu cuenta no tiene permiso para usar el sistema.' });
                next();
            })
            .catch(function() {
                if (!esperado && !_AUTH_ESTRICTA) return next(); // sin token compartido → modo compat (salvo estricto)
                return res.status(401).json({ error: 'No autorizado. Falta o es inválido el header X-App-Token.' });
            });
        return;
    }
    // 3) Sin idToken verificable: modo compatibilidad si no hay APP_API_TOKEN y no es estricto; si no, rechazar.
    if (!esperado && !_AUTH_ESTRICTA) {
        console.warn('[seguridad] APP_API_TOKEN no configurado — ' + req.method + ' ' + req.path + ' se aceptó SIN autenticar. Configurá APP_API_TOKEN (o REQUIRE_AUTH=true) o usá la sesión de la app (idToken).');
        return next();
    }
    return res.status(401).json({ error: 'No autorizado. Falta o es inválido el header X-App-Token.' });
});

function _tokenIgual(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string') return false;
    var ba = Buffer.from(a);
    var bb = Buffer.from(b);
    if (ba.length !== bb.length) return false;
    return crypto.timingSafeEqual(ba, bb);
}

// El cuerpo se lee recién ACÁ, con el pedido ya autenticado: antes cualquiera podía hacer
// que el servidor leyera y parseara 20 MB por pedido sin credenciales. El webhook (público)
// va con un tope chico y guarda el cuerpo crudo para verificar la firma de Meta.
app.use('/whatsapp/webhook', express.json({ limit: '256kb', verify: function(req, _res, buf) { req.rawBody = buf; } }));
app.use(express.json({ limit: '20mb' }));

// Variables de entorno:
//   AFIP_CUIT       → tu CUIT sin guiones
//   AFIP_CERT       → contenido del archivo .crt (con \n reales)
//   AFIP_KEY        → contenido del archivo .key (con \n reales)
//   AFIP_ENV        → "production" o "testing" (default: testing)
//   APP_API_TOKEN   → token secreto que debe mandar el frontend (X-App-Token) en cada request
//   REQUIRE_AUTH    → "true" para modo estricto (fail-closed): rechaza todo lo no autenticado
//                     aunque falte APP_API_TOKEN. Recomendado en un despliegue de cliente.
//                     Verificá el estado con GET /diag/seguridad.
//   ALLOWED_ORIGINS → orígenes permitidos para CORS, separados por comas (opcional)
//   PORT            → puerto (Railway/Render lo inyectan automático)

// Lee un PEM de una env var. Acepta 3 formatos:
//  1) PEM con saltos de línea reales
//  2) PEM con \n literales (Railway/Firebase a veces los guarda así)
//  3) base64 del archivo completo (lo más robusto, sin problemas de saltos)
function leerPem(valor) {
    if (!valor) return '';
    var v = valor.trim();
    // Sacar comillas envolventes si se copiaron por error al pegar el valor del JSON.
    if (v.length > 1 && ((v.charAt(0) === '"' && v.charAt(v.length - 1) === '"') ||
                         (v.charAt(0) === "'" && v.charAt(v.length - 1) === "'"))) {
        v = v.slice(1, -1).trim();
    }
    if (v.indexOf('-----BEGIN') !== -1) {
        return v.replace(/\\n/g, '\n');
    }
    // Tal vez es base64 del PEM completo: decodificar SOLO si el resultado parece un PEM
    // (si no, devolvemos el valor tal cual para no generar basura binaria).
    try {
        var dec = Buffer.from(v, 'base64').toString('utf8');
        if (dec.indexOf('-----BEGIN') !== -1) return dec.replace(/\\n/g, '\n');
    } catch (_) {}
    return v;
}

// Crea la instancia de Afip con las credenciales de entorno. Lanza si faltan.
function crearAfip() {
    const cuit = process.env.AFIP_CUIT;
    const cert = leerPem(process.env.AFIP_CERT);
    const key  = leerPem(process.env.AFIP_KEY);
    const env  = process.env.AFIP_ENV || 'testing';
    const token = process.env.AFIP_ACCESS_TOKEN || '';
    if (!cuit || !cert || !key) {
        const err = new Error('Faltan credenciales. Configurá AFIP_CUIT, AFIP_CERT y AFIP_KEY.');
        err.faltanCreds = true;
        throw err;
    }
    const afipOpts = { CUIT: cuit, cert, key, production: env === 'production' };
    if (token) afipOpts.access_token = token;
    return new Afip(afipOpts);
}

function detalleError(e) {
    var detalle = '';
    var fuente = e.data || (e.response && e.response.data);
    if (fuente) {
        detalle = typeof fuente === 'string' ? fuente : JSON.stringify(fuente);
    }
    if (e.status) detalle = '[HTTP ' + e.status + '] ' + detalle;
    return detalle;
}

// Es la ÚNICA ruta que se abre desde el navegador sin token, así que dice qué modelo
// de IA está usando: es la forma de saber de un vistazo si Railway ya redesplegó la
// versión nueva. No lleva ningún dato secreto (ni la key, ni datos de nadie).
app.get('/', (req, res) => res.json({
    status: 'ok',
    service: 'RK AFIP Backend',
    ia: {
        modelo: String(process.env.GEMINI_MODEL || '').trim() || IA_MODELO_LECTURA,
        razonamiento: _iaPensarTxt(_iaPensarMinimo(String(process.env.GEMINI_MODEL || '').trim() || IA_MODELO_LECTURA)),
        modeloFijadoEnRailway: !!String(process.env.GEMINI_MODEL || '').trim()
    }
}));

// Diagnóstico de Firebase Admin (protegido por el token). NO devuelve secretos:
// solo qué variables están presentes, el método usado, si el private key tiene la
// forma correcta, y el mensaje de error de init si hubo. Para depurar el service account.
app.get('/diag/firebase', soloOperador, (req, res) => {
    res.json({
        inicializado: admin.apps.length > 0,
        metodo: _fbInit.metodo,
        tieneBase64: !!_fbInit.tieneBase64,
        tieneProjectId: !!_fbInit.tieneProjectId,
        tieneClientEmail: !!_fbInit.tieneClientEmail,
        tienePrivateKey: !!_fbInit.tienePrivateKey,
        privateKeyEmpiezaBien: !!_fbInit.privateKeyEmpiezaBien,
        privateKeyTerminaBien: !!_fbInit.privateKeyTerminaBien,
        privateKeyLargo: _fbInit.privateKeyLargo || 0,
        error: _fbInit.error || null
    });
});

// Diagnóstico de SEGURIDAD del backend. Solo devuelve booleanos / config no sensible
// (nunca el valor de los tokens ni claves). Sirve para verificar de un vistazo si el
// despliegue quedó CERRADO antes de entregarlo a un cliente.
app.get('/diag/seguridad', (req, res) => {
    const tieneToken   = !!process.env.APP_API_TOKEN;
    const tieneAdmin   = !!(admin && admin.apps && admin.apps.length);
    const corsRestrict = _allowedOrigins.length > 0;
    // El backend está "cerrado" a pedidos sin autenticar si hay token compartido, o si
    // está el modo estricto (que exige token o idToken válido siempre).
    const cerrado = tieneToken || _AUTH_ESTRICTA;
    const advertencias = [];
    if (!cerrado) advertencias.push('El backend acepta pedidos SIN autenticar (modo compatibilidad). Configurá APP_API_TOKEN o REQUIRE_AUTH=true para cerrarlo.');
    if (_AUTH_ESTRICTA && !tieneToken && !tieneAdmin) advertencias.push('Modo estricto activo pero no hay forma de autenticar (falta APP_API_TOKEN y el service account de Firebase): el backend rechazará todo.');
    if (!corsRestrict) advertencias.push('CORS abierto a cualquier origen. Definí ALLOWED_ORIGINS con el/los dominios del cliente.');
    if ((process.env.AFIP_ENV || 'testing') !== 'production') advertencias.push('ARCA en modo TESTING (las facturas no van a AFIP real).');
    res.json({
        cerrado,
        appApiTokenConfigurado:   tieneToken,
        modoEstricto:             _AUTH_ESTRICTA,
        firebaseAdminConfigurado: tieneAdmin,     // permite validar la sesión (idToken) de la app
        corsRestringido:          corsRestrict,
        rateLimit:                { max: _RL_MAX, ventanaMs: _RL_WINDOW },
        afipEnv:                  process.env.AFIP_ENV || 'testing',
        advertencias
    });
});

// Importa todos los comprobantes emitidos.
// Si se pasan ptoVta y tipoComp como query params, filtra por ellos.
// Sin parámetros: trae TODOS los puntos de venta activos y todos los tipos habituales.
// GET /afip/importar
// GET /afip/importar?ptoVta=3&tipoComp=1
const TIPOS_COMP_HABITUALES = [1, 2, 3, 6, 7, 8, 11, 12, 13]; // FA, NDA, NCA, FB, NDB, NCB, FC, NDC, NCC

async function importarComprobantes(afip, ptoVta, tipoComp) {
    const lista = [];
    const ultimo = await afip.ElectronicBilling.getLastVoucher(ptoVta, tipoComp);
    if (!ultimo) return lista;
    for (let nro = 1; nro <= ultimo; nro++) {
        try {
            const v = await afip.ElectronicBilling.getVoucherInfo(nro, ptoVta, tipoComp);
            if (v && v.CodAutorizacion) {
                lista.push({
                    tipoComp, ptoVta, nro,
                    fecha:     String(v.CbteFch || ''),
                    moneda:    v.MonId || 'PES',
                    cuitRecep: String(v.DocNro || ''),
                    condIva:   v.CondicionIVAReceptorId || 5,
                    razon: '', dom: '',
                    impNeto:  v.ImpNeto  || 0,
                    impIVA:   v.ImpIVA   || 0,
                    impTotal: v.ImpTotal || 0,
                    descripcion: '',
                    cae:    v.CodAutorizacion,
                    caeVto: v.FchVto || '',
                    emitidaEn: 0,
                    importada: true
                });
            }
        } catch (_) { /* comprobante sin info, saltar */ }
    }
    return lista;
}

app.get('/afip/importar', async (req, res) => {
    if (!(await requireRol(req, res, ROL_OPERADOR))) return;
    try {
        const afip = crearAfip();
        const ptoVtaParam  = parseInt(req.query.ptoVta)  || 0;
        const tipoCompParam = parseInt(req.query.tipoComp) || 0;

        // Si se especificó punto de venta y tipo, importar solo eso
        if (ptoVtaParam && tipoCompParam) {
            const lista = await importarComprobantes(afip, ptoVtaParam, tipoCompParam);
            return res.json(lista);
        }

        // Sin parámetros: traer todos los puntos de venta activos
        const puntosDeVenta = await afip.ElectronicBilling.getSalesPoints();
        const ptosActivos = (puntosDeVenta || [])
            .filter(p => p.Bloqueado === 'N')
            .map(p => p.Nro);

        if (!ptosActivos.length) return res.json([]);

        const tipos = tipoCompParam ? [tipoCompParam] : TIPOS_COMP_HABITUALES;
        const lista = [];
        for (const pto of ptosActivos) {
            for (const tipo of tipos) {
                try {
                    const parcial = await importarComprobantes(afip, pto, tipo);
                    lista.push(...parcial);
                } catch (_) { /* tipo sin comprobantes, ignorar */ }
            }
        }
        return res.json(lista);
    } catch (e) {
        return res.status(500).json({ error: e.message, detalle: detalleError(e) });
    }
});

// ──────────────────────────────────────────────────────────────────────
// COMPROBANTES RECIBIDOS — automatización "mis-comprobantes" de AFIP SDK
// ──────────────────────────────────────────────────────────────────────
// A diferencia de los emitidos (web service con certificado), los recibidos
// se obtienen automatizando el portal "Mis Comprobantes" de ARCA. Eso requiere:
//   AFIP_SDK_TOKEN   → access token de tu cuenta AFIP SDK (o reutiliza AFIP_ACCESS_TOKEN)
//   ARCA_USER        → usuario de clave fiscal (default: AFIP_CUIT)
//   ARCA_PASS        → contraseña de clave fiscal
// La automatización es asíncrona: se crea con POST y se consulta con GET hasta
// que deja de estar "in_process".
const AFIPSDK_BASE = 'https://app.afipsdk.com/api/v1';

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function fechaDMY(iso) {
    // 'YYYY-MM-DD' → 'DD/MM/YYYY'
    if (!iso) return '';
    const p = String(iso).split('-');
    return p.length === 3 ? (p[2] + '/' + p[1] + '/' + p[0]) : iso;
}

// Ejecuta la automatización "mis-comprobantes" para un tipo ('R' recibidos /
// 'E' emitidos) y un rango de fechas. Devuelve el array crudo de comprobantes.
// Lanza un Error con .httpStatus y .faltanCreds según corresponda.
async function misComprobantes(tipo, desde, hasta) {
    const token = process.env.AFIP_SDK_TOKEN || process.env.AFIP_ACCESS_TOKEN || '';
    const cuit  = process.env.AFIP_CUIT || '';
    const user  = process.env.ARCA_USER || cuit;
    const pass  = process.env.ARCA_PASS || '';
    if (!token || !cuit || !pass) {
        const err = new Error('Configurá en Railway: AFIP_SDK_TOKEN (o AFIP_ACCESS_TOKEN), ARCA_USER (o se usa AFIP_CUIT) y ARCA_PASS (contraseña de clave fiscal).');
        err.httpStatus = 400; err.faltanCreds = true;
        throw err;
    }

    // fechaEmision es obligatorio para el SDK — si no viene, usar el último mes
    if (!desde && !hasta) {
        const hoy = new Date();
        const hace30 = new Date(hoy); hace30.setDate(hoy.getDate() - 30);
        const pad = n => String(n).padStart(2,'0');
        desde = hace30.getFullYear() + '-' + pad(hace30.getMonth()+1) + '-' + pad(hace30.getDate());
        hasta = hoy.getFullYear() + '-' + pad(hoy.getMonth()+1) + '-' + pad(hoy.getDate());
    }
    const filters = { t: tipo, fechaEmision: (fechaDMY(desde) || '') + ' - ' + (fechaDMY(hasta) || '') };
    const headers = { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' };

    // 1) Crear la automatización
    const crear = await fetch(AFIPSDK_BASE + '/automations', {
        method: 'POST',
        headers,
        body: JSON.stringify({ automation: 'mis-comprobantes', params: { cuit: user, username: user, password: pass, filters } })
    });
    const crearJson = await crear.json().catch(() => ({}));
    if (!crear.ok) {
        const err = new Error('AFIP SDK rechazó la solicitud: ' + JSON.stringify(crearJson));
        err.httpStatus = crear.status;
        throw err;
    }
    const id = crearJson.id || crearJson._id || (crearJson.data && crearJson.data.id);
    if (!id) { const err = new Error('AFIP SDK no devolvió un id de automatización: ' + JSON.stringify(crearJson)); err.httpStatus = 502; throw err; }

    // 2) Poll hasta que termine (máx ~3 min)
    let resultado = null;
    for (let intento = 0; intento < 36; intento++) {
        await sleep(5000);
        const r = await fetch(AFIPSDK_BASE + '/automations/' + id, { headers });
        const j = await r.json().catch(() => ({}));
        const status = (j.status || (j.data && j.data.status) || '').toLowerCase();
        if (status && status !== 'in_process' && status !== 'pending' && status !== 'processing') {
            resultado = j;
            break;
        }
    }
    if (!resultado) { const err = new Error('La automatización tardó demasiado. Probá de nuevo o reducí el rango de fechas.'); err.httpStatus = 504; throw err; }

    const status = (resultado.status || (resultado.data && resultado.data.status) || '').toLowerCase();
    if (status === 'error' || status === 'failed') {
        const err = new Error('La automatización falló (¿usuario/contraseña de ARCA correctos?): ' + JSON.stringify(resultado));
        err.httpStatus = 502;
        throw err;
    }

    // 3) Extraer el array de comprobantes (la forma exacta puede variar)
    let data = resultado.data;
    if (data && !Array.isArray(data) && Array.isArray(data.data)) data = data.data;
    if (!Array.isArray(data)) data = resultado.result || resultado.comprobantes || [];
    if (!Array.isArray(data)) data = [];
    return data;
}

function handlerMisComprobantes(tipo) {
    return async (req, res) => {
        if (!(await requireRol(req, res, ROL_OPERADOR))) return;
        try {
            const data = await misComprobantes(tipo, req.query.desde || '', req.query.hasta || '');
            return res.json(data);
        } catch (e) {
            return res.status(e.httpStatus || 500).json({ error: e.message, faltanCreds: !!e.faltanCreds });
        }
    };
}

// GET /afip/recibidos?desde=YYYY-MM-DD&hasta=YYYY-MM-DD  (comprobantes recibidos)
app.get('/afip/recibidos', handlerMisComprobantes('R'));
// GET /afip/emitidos?desde=YYYY-MM-DD&hasta=YYYY-MM-DD   (emitidos, incluye los del portal)
app.get('/afip/emitidos', handlerMisComprobantes('E'));

// ═══════════════════════════════════════════════════════════════════════════
// ROBOT PROPIO (experimental) — importar recibidos sin AFIP SDK.
// PASO 1: solo diagnóstico de login. Intenta entrar a AFIP con clave fiscal
// (ARCA_USER/AFIP_CUIT + ARCA_PASS, las mismas que ya usa la automatización) y
// devuelve a dónde llegó + una captura, SIN exponer la contraseña. Sirve para
// saber si el login headless es viable antes de construir el resto del scraping.
// Requiere el navegador (Playwright): ver functions/Dockerfile.
// GET /afip/robot/login-test
// ═══════════════════════════════════════════════════════════════════════════
function _robotCreds() {
    const cuit = String(process.env.ARCA_USER || process.env.AFIP_CUIT || '').replace(/\D/g, '');
    const pass = process.env.ARCA_PASS || '';
    return { cuit, pass };
}

// Login de clave fiscal en AFIP. Lanza error si no logra pasar el login.
async function _robotLogin(page, cuit, pass) {
    await page.goto('https://auth.afip.gob.ar/contribuyente_/login.xhtml', { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.fill('#F1\\:username', cuit);
    await page.click('#F1\\:btnSiguiente');
    await page.waitForSelector('#F1\\:password', { timeout: 20000 });
    await page.fill('#F1\\:password', pass);
    await page.click('#F1\\:btnIngresar');
    await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(function(){});
    if (/login\.xhtml|auth\.afip/i.test(page.url())) throw new Error('No se pudo pasar el login (clave, captcha o bloqueo).');
}

// PASO 2 (diag): tras el login, intenta llegar a Mis Comprobantes y devuelve una
// captura + los textos/tablas visibles, para escribir los selectores de extracción.
// GET /afip/robot/recibidos-test
app.get('/afip/robot/recibidos-test', async (req, res) => {
    if (!(await requireRol(req, res, ROL_OPERADOR))) return;
    let chromium;
    try { chromium = require('playwright-core').chromium; }
    catch (e) { return res.status(500).json({ ok:false, etapa:'sin-navegador', error:'Falta el navegador (Dockerfile). ' + (e && e.message || e) }); }
    const { cuit, pass } = _robotCreds();
    if (!cuit || !pass) return res.status(400).json({ ok:false, etapa:'sin-credenciales', error:'Faltan ARCA_USER/AFIP_CUIT o ARCA_PASS.' });
    const tipoRobot = (req.query.tipo === 'emitidos') ? 'emitidos' : 'recibidos'; // qué solapa: Emitidos o Recibidos
    let browser;
    const pasos = [];
    try {
        browser = await chromium.launch({ args: ['--no-sandbox', '--disable-setuid-sandbox'] });
        const ctx = await browser.newContext({ locale: 'es-AR', acceptDownloads: true });
        const page = await ctx.newPage();
        await _robotLogin(page, cuit, pass);
        pasos.push('login-ok: ' + page.url());

        // Tras el login estamos en el portal (portalcf). Buscar el servicio "Mis Comprobantes"
        // (NO "Constatación de Comprobantes"), abrirlo y quedarnos en su pestaña.
        let target = page;
        try {
            await page.waitForTimeout(2500);
            pasos.push('post-login: ' + page.url());
            const buscador = page.locator('input[placeholder*="Busc"], input#buscadorInput, input[type="search"], input[type="text"]').first();
            if (await buscador.count()) {
                await buscador.click().catch(function(){});
                await buscador.fill('Mis Comprobantes');
                await page.waitForTimeout(2500);
                await page.waitForTimeout(2500);
                pasos.push('busco-servicio');
                // El resultado del portal es una tarjeta con el subtítulo único de Mis Comprobantes.
                // Clickeamos por ese subtítulo (o el título) para abrir el servicio.
                let opt = page.getByText('Consulta de Comprobantes Electrónicos Emitidos y Recibidos', { exact: false }).first();
                if (!(await opt.count())) opt = page.getByText('Mis Comprobantes', { exact: true }).first();
                if (await opt.count()) {
                    const popupPromise = ctx.waitForEvent('page', { timeout: 12000 }).catch(function(){ return null; });
                    // Click en el ancestro clickeable de la tarjeta (sube hasta el <a>/tarjeta si hace falta).
                    await opt.click({ timeout: 8000 }).catch(async function(){
                        await opt.evaluate(function(el){ var c = el.closest('a,button,[role="button"],.card,li,div[onclick]'); (c || el).click(); }).catch(function(){});
                    });
                    const popup = await popupPromise;
                    if (popup) {
                        target = popup;
                        await popup.waitForLoadState('domcontentloaded', { timeout: 30000 }).catch(function(){});
                        await popup.waitForTimeout(3500);
                        pasos.push('nueva-pestaña: ' + popup.url());
                    } else {
                        await page.waitForLoadState('domcontentloaded', { timeout: 15000 }).catch(function(){});
                        await page.waitForTimeout(3500);
                        pasos.push('misma-pestaña: ' + page.url());
                    }
                } else {
                    pasos.push('no-encontre-tile-mis-comprobantes');
                }
            } else {
                pasos.push('no-hay-buscador');
            }
        } catch (e) { pasos.push('portal-error: ' + (e.message || e)); }

        // Mis Comprobantes puede pedir "Elegí una persona para ingresar" (representado).
        // Seleccionamos la empresa por su CUIT (query ?cuit= o AFIP_CUIT del entorno).
        try {
            const targetCuit = String(req.query.cuit || process.env.AFIP_CUIT || '').replace(/\D/g, '');
            if (targetCuit && targetCuit.length === 11) {
                const fmt = targetCuit.slice(0, 2) + '-' + targetCuit.slice(2, 10) + '-' + targetCuit.slice(10);
                await target.waitForTimeout(1500);
                let rep = target.getByText(fmt, { exact: false }).first();
                if (!(await rep.count())) rep = target.getByText(targetCuit, { exact: false }).first();
                if (await rep.count()) {
                    await rep.click({ timeout: 6000 }).catch(async function(){
                        await rep.evaluate(function(el){ var c = el.closest('a,button,[role="button"],.card,li,div[onclick]'); (c || el).click(); }).catch(function(){});
                    });
                    await target.waitForLoadState('domcontentloaded', { timeout: 15000 }).catch(function(){});
                    await target.waitForTimeout(3000);
                    pasos.push('represento: ' + fmt + ' → ' + target.url());
                } else {
                    pasos.push('no-encontre-representado: ' + fmt);
                }
            } else {
                pasos.push('sin-cuit-para-representar');
            }
        } catch (e) { pasos.push('representar-error: ' + (e.message || e)); }

        // Entrar a "Recibidos" o "Emitidos" (la tarjeta del menú), según el tipo pedido.
        try {
            var lblFull = tipoRobot === 'emitidos' ? 'Comprobantes Emitidos' : 'Comprobantes Recibidos';
            var lblCard = tipoRobot === 'emitidos' ? 'Emitidos' : 'Recibidos';
            await target.waitForTimeout(1500);
            let rec = target.getByText(lblFull, { exact: false }).first();
            if (!(await rec.count())) rec = target.getByText(lblCard, { exact: true }).first();
            if (await rec.count()) {
                await rec.click({ timeout: 6000 }).catch(async function(){
                    await rec.evaluate(function(el){ var c = el.closest('a,button,[role="button"],.card,li,div[onclick]'); (c || el).click(); }).catch(function(){});
                });
                await target.waitForLoadState('domcontentloaded', { timeout: 15000 }).catch(function(){});
                await target.waitForTimeout(3000);
                pasos.push(tipoRobot + ': ' + target.url());
            } else {
                pasos.push('no-encontre-' + tipoRobot);
            }
        } catch (e) { pasos.push(tipoRobot + '-error: ' + (e.message || e)); }

        // En la pantalla de Recibidos: setear el rango de fechas, consultar y leer la tabla.
        let filasResultado = [];
        try {
            function _pad(n){ return (n < 10 ? '0' : '') + n; }
            function _toAr(s){ var p = String(s || '').split('-'); return (p.length === 3) ? (p[2] + '/' + p[1] + '/' + p[0]) : ''; }
            var hoy = new Date();
            var hace30 = new Date(hoy.getTime() - 30 * 24 * 3600 * 1000);
            var hastaAr = _toAr(req.query.hasta) || (_pad(hoy.getDate()) + '/' + _pad(hoy.getMonth() + 1) + '/' + hoy.getFullYear());
            var desdeAr = _toAr(req.query.desde) || (_pad(hace30.getDate()) + '/' + _pad(hace30.getMonth() + 1) + '/' + hace30.getFullYear());
            var rango = desdeAr + ' - ' + hastaAr;

            // Buscar el input de fecha por su valor con formato "DD/MM/YYYY - DD/MM/YYYY".
            var inputs = await target.locator('input[type="text"], input:not([type])').all();
            var dateInput = null;
            for (var k = 0; k < inputs.length; k++) {
                var v = await inputs[k].inputValue().catch(function(){ return ''; });
                if (/\d{2}\/\d{2}\/\d{4}\s*-\s*\d{2}\/\d{2}\/\d{4}/.test(v)) { dateInput = inputs[k]; break; }
            }
            if (dateInput) {
                await dateInput.click().catch(function(){});
                await dateInput.fill(rango).catch(function(){});
                await dateInput.evaluate(function(el, val){ el.value = val; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); el.dispatchEvent(new Event('blur', { bubbles: true })); }, rango).catch(function(){});
                await target.keyboard.press('Escape').catch(function(){});
                pasos.push('fechas: ' + rango);
            } else {
                pasos.push('no-encontre-input-fecha');
            }

            // Botón Consultar / Buscar.
            var btnC = target.getByRole('button', { name: /consultar|buscar/i }).first();
            if (!(await btnC.count())) btnC = target.locator('button:has-text("Consultar"), a:has-text("Consultar"), button:has-text("Buscar")').first();
            if (await btnC.count()) {
                await btnC.click({ timeout: 8000 }).catch(function(){});
                await target.waitForTimeout(5000);
                pasos.push('consulté');
            } else {
                pasos.push('no-encontre-boton-consultar');
            }

            // Ir a la pestaña Resultados si no se abrió sola.
            var tabRes = target.getByText('Resultados', { exact: false }).first();
            if (await tabRes.count()) { await tabRes.click().catch(function(){}); await target.waitForTimeout(2500); }

            // Leer la tabla de resultados (crudo, para escribir el mapeo con datos reales).
            filasResultado = await target.evaluate(function(){
                var out = [];
                var tablas = document.querySelectorAll('table');
                var tabla = null;
                for (var t = 0; t < tablas.length; t++) { if (tablas[t].querySelectorAll('tbody tr').length) { tabla = tablas[t]; break; } }
                if (!tabla) return out;
                var head = Array.prototype.map.call(tabla.querySelectorAll('thead th'), function(th){ return (th.innerText || '').trim(); });
                out.push(head);
                var trs = tabla.querySelectorAll('tbody tr');
                for (var i = 0; i < trs.length && i < 60; i++) {
                    var tds = trs[i].querySelectorAll('td'); var row = [];
                    for (var j = 0; j < tds.length; j++) row.push((tds[j].innerText || '').trim());
                    if (row.length) out.push(row);
                }
                return out;
            }).catch(function(){ return []; });
            pasos.push('filas leídas: ' + Math.max(0, filasResultado.length - 1));
        } catch (e) { pasos.push('consulta-error: ' + (e.message || e)); }

        // Mapear las filas a comprobantes recibidos (parte ARCA), por nombre de columna.
        let comprobantes = [];
        try {
            var header = (filasResultado[0] || []).map(function(h){ return String(h || '').toLowerCase(); });
            function colIdx(names){ for (var n = 0; n < names.length; n++) for (var h = 0; h < header.length; h++) if (header[h].indexOf(names[n]) !== -1) return h; return -1; }
            var iF = colIdx(['fecha']), iT = colIdx(['tipo']), iN = colIdx(['número', 'numero', 'nro']),
                iE = colIdx(['emisor', 'denomin', 'proveedor', 'razón', 'razon']),
                iTot = colIdx(['imp. total', 'total', 'importe']),
                iCuit = colIdx(['cuit', 'doc. emisor', 'documento', 'nro. doc']),
                iNeto = colIdx(['neto grav', 'neto']), iIva = colIdx(['iva']), iPv = colIdx(['punto de venta', 'pto']);
            function parseNum(s){ s = String(s || '').replace(/[^\d.,-]/g, '').replace(/\./g, '').replace(',', '.'); var n = parseFloat(s); return isNaN(n) ? 0 : n; }
            function toIso(s){ var p = String(s || '').trim().split('/'); return (p.length === 3) ? (p[2] + '-' + p[1] + '-' + p[0]) : String(s || ''); }
            for (var r = 1; r < filasResultado.length; r++) {
                var row = filasResultado[r]; if (!row || !row.length) continue;
                var numFull = iN >= 0 ? String(row[iN] || '').replace(/\s+/g, '') : '';
                var partes = numFull.split('-');
                var ptoVta = iPv >= 0 ? String(row[iPv] || '').trim() : (partes.length > 1 ? partes[0] : '');
                var numero = partes.length > 1 ? partes.slice(1).join('-') : numFull;
                comprobantes.push({
                    fecha: iF >= 0 ? toIso(row[iF]) : '',
                    tipo: iT >= 0 ? String(row[iT] || '').trim() : '',
                    ptoVta: ptoVta,
                    numero: numero,
                    proveedor: iE >= 0 ? String(row[iE] || '').trim() : '',
                    cuit: iCuit >= 0 ? String(row[iCuit] || '').replace(/\D/g, '') : '',
                    netoGravado: iNeto >= 0 ? parseNum(row[iNeto]) : 0,
                    iva: iIva >= 0 ? parseNum(row[iIva]) : 0,
                    total: iTot >= 0 ? parseNum(row[iTot]) : 0,
                    importadoRobot: true
                });
            }
        } catch (e) { pasos.push('mapeo-error: ' + (e.message || e)); }

        // Estado final (idealmente ya la pantalla de Recibidos con filtro de fechas + tabla).
        const shot = await target.screenshot({ fullPage: false }).catch(function(){ return null; });
        const info = await target.evaluate(function(){
            var txt = Array.prototype.slice.call(document.querySelectorAll('a,button,h1,h2,h3,label,th,option,input')).map(function(el){
                return ((el.innerText || el.textContent || el.value || el.placeholder || '') + (el.id ? (' #' + el.id) : '')).trim();
            }).filter(Boolean).slice(0, 80);
            return { textos: txt, tablas: document.querySelectorAll('table').length };
        }).catch(function(){ return { textos: [], tablas: 0 }; });

        res.json({
            ok: true, etapa: 'navegacion-diag',
            urlFinal: target.url(),
            titulo: await target.title().catch(function(){ return ''; }),
            pasos: pasos,
            tipo: tipoRobot,
            tablasEnPagina: info.tablas,
            textosVisibles: info.textos,
            filasResultado: filasResultado,
            comprobantes: comprobantes,
            screenshot: shot ? ('data:image/png;base64,' + shot.toString('base64')) : null
        });
    } catch (e) {
        res.status(500).json({ ok:false, etapa:'excepcion', error: String(e && e.message || e), pasos: pasos });
    } finally {
        if (browser) await browser.close().catch(function(){});
    }
});

app.get('/afip/robot/login-test', async (req, res) => {
    if (!(await requireRol(req, res, ROL_OPERADOR))) return;
    let chromium;
    try {
        chromium = require('playwright-core').chromium;
    } catch (e) {
        return res.status(500).json({
            ok: false, etapa: 'sin-navegador',
            error: 'El navegador (playwright-core) no está disponible en este deploy. El backend tiene que construirse con functions/Dockerfile (imagen de Playwright). Detalle: ' + (e && e.message || e)
        });
    }
    const cuit = String(process.env.ARCA_USER || process.env.AFIP_CUIT || '').replace(/\D/g, '');
    const pass = process.env.ARCA_PASS || '';
    if (!cuit || !pass) {
        return res.status(400).json({ ok: false, etapa: 'sin-credenciales', error: 'Faltan ARCA_USER/AFIP_CUIT o ARCA_PASS en Railway.' });
    }
    let browser;
    try {
        browser = await chromium.launch({ args: ['--no-sandbox', '--disable-setuid-sandbox'] });
        const page = await browser.newPage({ locale: 'es-AR' });
        await page.goto('https://auth.afip.gob.ar/contribuyente_/login.xhtml', { waitUntil: 'domcontentloaded', timeout: 45000 });
        // Paso 1: CUIT
        await page.fill('#F1\\:username', cuit);
        await page.click('#F1\\:btnSiguiente');
        // Paso 2: contraseña (el campo aparece tras el "Siguiente")
        await page.waitForSelector('#F1\\:password', { timeout: 20000 });
        await page.fill('#F1\\:password', pass);
        await page.click('#F1\\:btnIngresar');
        await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(function(){});
        const url = page.url();
        const titulo = await page.title().catch(function(){ return ''; });
        const sigueEnLogin = /login\.xhtml|auth\.afip/i.test(url);
        let posibleError = null;
        if (sigueEnLogin) {
            posibleError = await page.locator('.ui-messages-error, .msg-error, text=/clave o usuario|incorrecta|inv[aá]lid|bloque/i')
                .first().textContent({ timeout: 2000 }).catch(function(){ return null; });
            if (!posibleError) posibleError = 'Sigue en la pantalla de login — puede ser clave incorrecta, captcha o bloqueo anti-bot.';
        }
        const shot = await page.screenshot({ fullPage: false }).catch(function(){ return null; });
        res.json({
            ok: !sigueEnLogin,
            etapa: sigueEnLogin ? 'login-fallo' : 'login-ok',
            urlFinal: url,
            titulo: titulo,
            posibleError: posibleError,
            screenshot: shot ? ('data:image/png;base64,' + shot.toString('base64')) : null
        });
    } catch (e) {
        res.status(500).json({ ok: false, etapa: 'excepcion', error: String(e && e.message || e) });
    } finally {
        if (browser) await browser.close().catch(function(){});
    }
});

// Diagnóstico: abrí esta URL en el navegador para ver qué puntos de venta
// tenés habilitados y si la conexión con ARCA funciona.
app.get('/diag', soloOperador, async (req, res) => {
    const env  = process.env.AFIP_ENV || 'testing';
    const cuit = process.env.AFIP_CUIT || '(no configurado)';
    const out  = {
        modo:            env === 'production' ? 'PRODUCCION' : 'TESTING/HOMOLOGACION',
        cuit,
        afipEnvVar:      env,
        certCargado:     !!(process.env.AFIP_CERT),
        keyCargada:      !!(process.env.AFIP_KEY),
        advertencia:     env !== 'production' ? 'ATENCION: estás en modo TESTING. Las facturas NO aparecen en AFIP real.' : null,
        recibidos: {
            sdkTokenCargado: !!(process.env.AFIP_SDK_TOKEN || process.env.AFIP_ACCESS_TOKEN),
            arcaUserCargado: !!(process.env.ARCA_USER || process.env.AFIP_CUIT),
            arcaPassCargada: !!(process.env.ARCA_PASS),
            listoParaUsar:   !!((process.env.AFIP_SDK_TOKEN || process.env.AFIP_ACCESS_TOKEN) && (process.env.ARCA_USER || process.env.AFIP_CUIT) && process.env.ARCA_PASS)
        }
    };
    try {
        const afip = crearAfip();
        try {
            out.serverStatus = await afip.ElectronicBilling.getServerStatus();
        } catch (e) { out.serverStatusError = e.message + ' ' + detalleError(e); }
        try {
            out.puntosDeVenta = await afip.ElectronicBilling.getSalesPoints();
        } catch (e) { out.puntosDeVentaError = e.message + ' ' + detalleError(e); }
    } catch (e) {
        out.errorCredenciales = e.message;
    }
    return res.json(out);
});

// Verifica el último comprobante emitido para un punto de venta y tipo
// GET /afip/ultimo?ptoVta=3&tipoComp=1
app.get('/afip/ultimo', soloOperador, async (req, res) => {
    try {
        const afip    = crearAfip();
        const ptoVta  = parseInt(req.query.ptoVta)  || 1;
        const tipoComp = parseInt(req.query.tipoComp) || 1;
        const ultimo  = await afip.ElectronicBilling.getLastVoucher(ptoVta, tipoComp);
        return res.json({ ptoVta, tipoComp, ultimoNro: ultimo });
    } catch (e) {
        return res.status(500).json({ error: e.message, detalle: detalleError(e) });
    }
});

app.post('/afip', async (req, res) => {
    if (!(await requireRol(req, res, ROL_OPERADOR))) return;
    try {
        const afip = crearAfip();

        const {
            tipoComp, ptoVta, concepto, fecha, moneda, cotizacion,
            cuitRecep, condIva, razon, dom,
            impNeto, impIVA, impTotal, alicId, descripcion,
            cbtesAsoc
        } = req.body;

        const ultimoCbte = await afip.ElectronicBilling.getLastVoucher(ptoVta, tipoComp);
        const nroCbte    = ultimoCbte + 1;

        const alicuotas = [];
        if (impIVA > 0) {
            alicuotas.push({
                Id:      parseInt(alicId),
                BaseImp: impNeto,
                Importe: impIVA
            });
        }

        // En moneda extranjera ARCA exige la cotización real (pesos por unidad). Estaba fija en 1,
        // así que un comprobante en dólares se emitía como si 1 USD = 1 ARS. Se valida acá también
        // y no sólo en el navegador: es un dato fiscal, un comprobante mal emitido no se deshace.
        const _cotiz = (moneda && moneda !== 'PES') ? Number(cotizacion) : 1;
        if (!(_cotiz > 0)) {
            return res.status(400).json({
                ok: false,
                error: 'Falta la cotización para emitir en moneda extranjera (' + moneda + '). ' +
                       'Informá cuántos pesos vale una unidad de esa moneda.'
            });
        }

        const data = {
            CantReg:    1,
            PtoVta:     ptoVta,
            CbteTipo:   tipoComp,
            Concepto:   concepto,
            DocTipo:    80,
            DocNro:     parseInt(cuitRecep),
            CbteDesde:  nroCbte,
            CbteHasta:  nroCbte,
            CbteFch:    fecha,
            ImpTotal:   impTotal,
            ImpTotConc: 0,
            ImpNeto:    impNeto,
            ImpOpEx:    0,
            ImpIVA:     impIVA,
            ImpTrib:    0,
            MonId:      moneda,
            MonCotiz:   _cotiz,
            CondicionIVAReceptorId: parseInt(condIva) || 5, // obligatorio desde RG 5616 (1=RI,4=Exento,5=CF,6=Monotributo)
            // afip.js envuelve este array en {AlicIva:...} internamente; pasar el array pelado
            Iva: alicuotas.length ? alicuotas : null
        };

        // Notas de crédito y débito requieren CbtesAsoc (comprobante original)
        if (cbtesAsoc && cbtesAsoc.length) {
            data.CbtesAsoc = cbtesAsoc;
        }

        // Concepto 2 (Servicios) o 3 (Productos y Servicios) exige fechas de servicio.
        // Si el frontend no las manda, usamos la fecha del comprobante como período.
        if (parseInt(concepto) === 2 || parseInt(concepto) === 3) {
            data.FchServDesde = req.body.fchServDesde || fecha;
            data.FchServHasta = req.body.fchServHasta || fecha;
            data.FchVtoPago   = req.body.fchVtoPago   || fecha;
        }

        const result = await afip.ElectronicBilling.createVoucher(data);

        return res.json({
            cae:       result.CAE,
            caeFchVto: result.CAEFchVto,
            cbteDesde: nroCbte,
            ptoVta,
            tipoComp
        });

    } catch (e) {
        console.error('AFIP Error:', e);
        if (e.faltanCreds) {
            return res.status(500).json({ error: e.message });
        }
        return res.status(500).json({
            error: e.message || String(e),
            detalle: detalleError(e)
        });
    }
});

// ═══════════════════════════════════════════════════════════════════
//  BELVO — Open Banking (conexión automática a bancos, ej: Santander AR)
//  Variables de entorno:
//    BELVO_SECRET_ID        → Secret Key ID del dashboard de Belvo
//    BELVO_SECRET_PASSWORD  → Secret Key Password (se muestra una sola vez)
//    BELVO_ENV              → "sandbox" (default), "development" o "production"
// ═══════════════════════════════════════════════════════════════════
function belvoBase() {
    var env = (process.env.BELVO_ENV || 'sandbox').toLowerCase();
    if (env === 'production')  return 'https://api.belvo.com';
    if (env === 'development') return 'https://development.belvo.com';
    return 'https://sandbox.belvo.com';
}

function belvoCreds() {
    var id = process.env.BELVO_SECRET_ID;
    var pw = process.env.BELVO_SECRET_PASSWORD;
    if (!id || !pw) {
        var err = new Error('Faltan credenciales de Belvo. Configurá BELVO_SECRET_ID y BELVO_SECRET_PASSWORD en Railway.');
        err.faltanCreds = true;
        throw err;
    }
    return { id: id, pw: pw, auth: 'Basic ' + Buffer.from(id + ':' + pw).toString('base64') };
}

// Llama a la API de Belvo con autenticación Basic (Node 22 trae fetch nativo).
async function belvoFetch(path, opts) {
    opts = opts || {};
    var c = belvoCreds();
    var resp = await fetch(belvoBase() + path, {
        method: opts.method || 'GET',
        headers: Object.assign({ 'Authorization': c.auth, 'Content-Type': 'application/json' }, opts.headers || {}),
        body: opts.body ? JSON.stringify(opts.body) : undefined
    });
    var text = await resp.text();
    var json;
    try { json = text ? JSON.parse(text) : null; } catch (_) { json = text; }
    if (!resp.ok) {
        var err = new Error('Belvo respondió HTTP ' + resp.status);
        err.status = resp.status;
        err.data = json;
        throw err;
    }
    return json;
}

// Diagnóstico: confirma que las credenciales están cargadas.
app.get('/belvo/diag', soloOperador, (req, res) => {
    try {
        belvoCreds();
        res.json({ ok: true, env: (process.env.BELVO_ENV || 'sandbox'), base: belvoBase() });
    } catch (e) {
        res.status(500).json({ ok: false, error: e.message });
    }
});

// Token de acceso para abrir el Widget de conexión (Belvo Connect).
// El endpoint /api/token/ recibe id+password en el cuerpo (no usa Basic).
app.post('/belvo/widget-token', async (req, res) => {
    if (!(await requireRol(req, res, ROL_OPERADOR))) return;
    try {
        var c = belvoCreds();
        var resp = await fetch(belvoBase() + '/api/token/', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                id: c.id,
                password: c.pw,
                scopes: 'read_institutions,write_links',
                fetch_resources: ['ACCOUNTS', 'TRANSACTIONS']
            })
        });
        var json = await resp.json().catch(function () { return null; });
        if (!resp.ok) return res.status(resp.status).json({ error: 'No se pudo generar el token de Belvo', detalle: json });
        res.json({ access: json.access, refresh: json.refresh });
    } catch (e) {
        if (e.faltanCreds) return res.status(500).json({ error: e.message });
        res.status(500).json({ error: e.message || String(e) });
    }
});

// Cuentas asociadas a un link (POST trae la info fresca del banco).
// GET /belvo/accounts?link=<id>
app.get('/belvo/accounts', async (req, res) => {
    if (!(await requireRol(req, res, ROL_OPERADOR))) return;
    try {
        var link = req.query.link;
        if (!link) return res.status(400).json({ error: 'Falta el parámetro link.' });
        var data = await belvoFetch('/api/accounts/', { method: 'POST', body: { link: link } });
        res.json(data);
    } catch (e) {
        if (e.faltanCreds) return res.status(500).json({ error: e.message });
        res.status(e.status || 500).json({ error: e.message, detalle: e.data });
    }
});

// Movimientos de un link. GET /belvo/transactions?link=<id>&date_from=&date_to=
app.get('/belvo/transactions', async (req, res) => {
    if (!(await requireRol(req, res, ROL_OPERADOR))) return;
    try {
        var link = req.query.link;
        if (!link) return res.status(400).json({ error: 'Falta el parámetro link.' });
        var body = { link: link };
        if (req.query.date_from) body.date_from = req.query.date_from;
        if (req.query.date_to)   body.date_to   = req.query.date_to;
        var data = await belvoFetch('/api/transactions/', { method: 'POST', body: body });
        res.json(data);
    } catch (e) {
        if (e.faltanCreds) return res.status(500).json({ error: e.message });
        res.status(e.status || 500).json({ error: e.message, detalle: e.data });
    }
});

// ═══════════════════════════════════════════════════════════════════
//  PROMETEO — Open Banking (plan B). Login directo con usuario/clave del
//  banco (no usa widget). Las credenciales del banco NO se guardan: viajan
//  una sola vez para abrir la sesión y se obtiene una "key" de sesión.
//  Variables de entorno:
//    PROMETEO_API_KEY  → API key del panel de Prometeo
//    PROMETEO_ENV      → "sandbox" (default) o "production"
// ═══════════════════════════════════════════════════════════════════
function prometeoBase() {
    var env = (process.env.PROMETEO_ENV || 'sandbox').toLowerCase();
    return env === 'production'
        ? 'https://banking.prometeoapi.net'
        : 'https://banking.sandbox.prometeoapi.net';
}

function prometeoApiKey() {
    var k = process.env.PROMETEO_API_KEY;
    if (!k) {
        var err = new Error('Falta la credencial de Prometeo. Configurá PROMETEO_API_KEY en Railway.');
        err.faltanCreds = true;
        throw err;
    }
    return k;
}

// Llama a la API de Prometeo. Para login usa form-urlencoded; el resto, query.
async function prometeoFetch(path, opts) {
    opts = opts || {};
    var resp = await fetch(prometeoBase() + path, {
        method: opts.method || 'GET',
        headers: Object.assign({ 'X-API-Key': prometeoApiKey() }, opts.headers || {}),
        body: opts.body || undefined
    });
    var text = await resp.text();
    var json;
    try { json = text ? JSON.parse(text) : null; } catch (_) { json = text; }
    if (!resp.ok) {
        var err = new Error('Prometeo respondió HTTP ' + resp.status);
        err.status = resp.status;
        err.data = json;
        throw err;
    }
    return json;
}

// Diagnóstico
app.get('/prometeo/diag', soloOperador, (req, res) => {
    try {
        prometeoApiKey();
        res.json({ ok: true, env: (process.env.PROMETEO_ENV || 'sandbox'), base: prometeoBase() });
    } catch (e) {
        res.status(500).json({ ok: false, error: e.message });
    }
});

// Lista de bancos disponibles
app.get('/prometeo/providers', soloOperador, async (req, res) => {
    try {
        var data = await prometeoFetch('/provider/');
        res.json(data);
    } catch (e) {
        if (e.faltanCreds) return res.status(500).json({ error: e.message });
        res.status(e.status || 500).json({ error: e.message, detalle: e.data });
    }
});

// Login al banco. body JSON { provider, username, password }
// Devuelve { status, key }. status puede pedir interacción (OTP) en algunos bancos.
app.post('/prometeo/login', async (req, res) => {
    if (!(await requireRol(req, res, ROL_OPERADOR))) return;
    try {
        var b = req.body || {};
        if (!b.provider || !b.username || !b.password) {
            return res.status(400).json({ error: 'Faltan provider, username o password.' });
        }
        var params = new URLSearchParams();
        params.set('provider', b.provider);
        params.set('username', b.username);
        params.set('password', b.password);
        if (b.type) params.set('type', b.type);
        if (b.otp)  params.set('otp', b.otp);
        var data = await prometeoFetch('/login/', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: params.toString()
        });
        res.json(data);
    } catch (e) {
        if (e.faltanCreds) return res.status(500).json({ error: e.message });
        res.status(e.status || 500).json({ error: e.message, detalle: e.data });
    }
});

// Cuentas de la sesión. GET /prometeo/accounts?key=<session>
app.get('/prometeo/accounts', async (req, res) => {
    if (!(await requireRol(req, res, ROL_OPERADOR))) return;
    try {
        var key = req.query.key;
        if (!key) return res.status(400).json({ error: 'Falta el parámetro key (sesión).' });
        var data = await prometeoFetch('/account/?key=' + encodeURIComponent(key));
        res.json(data);
    } catch (e) {
        if (e.faltanCreds) return res.status(500).json({ error: e.message });
        res.status(e.status || 500).json({ error: e.message, detalle: e.data });
    }
});

// Movimientos. GET /prometeo/movements?key=&account=&currency=&date_start=&date_end=
// Fechas en formato DD/MM/YYYY (lo que pide Prometeo).
app.get('/prometeo/movements', async (req, res) => {
    if (!(await requireRol(req, res, ROL_OPERADOR))) return;
    try {
        var key = req.query.key, account = req.query.account;
        if (!key || !account) return res.status(400).json({ error: 'Faltan key y/o account.' });
        var qs = '?key=' + encodeURIComponent(key) +
            '&currency=' + encodeURIComponent(req.query.currency || 'ARS') +
            '&date_start=' + encodeURIComponent(req.query.date_start || '') +
            '&date_end=' + encodeURIComponent(req.query.date_end || '');
        var data = await prometeoFetch('/account/' + encodeURIComponent(account) + '/movement/' + qs);
        res.json(data);
    } catch (e) {
        if (e.faltanCreds) return res.status(500).json({ error: e.message });
        res.status(e.status || 500).json({ error: e.message, detalle: e.data });
    }
});

// Cierra la sesión del banco. GET /prometeo/logout?key=<session>
app.get('/prometeo/logout', soloOperador, async (req, res) => {
    try {
        var key = req.query.key;
        if (!key) return res.status(400).json({ error: 'Falta el parámetro key.' });
        var data = await prometeoFetch('/logout/?key=' + encodeURIComponent(key));
        res.json(data);
    } catch (e) {
        if (e.faltanCreds) return res.status(500).json({ error: e.message });
        res.status(e.status || 500).json({ error: e.message, detalle: e.data });
    }
});

// ═══════════════════════════════════════════════════════════════════
//  WHATSAPP — Asistente RK por WhatsApp (WhatsApp Business Cloud API de Meta)
//  Variables de entorno:
//    WHATSAPP_TOKEN            → access token permanente de la app de Meta
//    WHATSAPP_PHONE_NUMBER_ID  → ID del número de teléfono (Meta for Developers)
//    WHATSAPP_VERIFY_TOKEN     → string que vos elegís, para el handshake del webhook
//    GEMINI_API_KEY            → API key de Gemini, para que el asistente responda solo
// ═══════════════════════════════════════════════════════════════════

// Envía un mensaje de texto por WhatsApp. Se usa tanto para responder mensajes
// entrantes como para avisos que dispare la app (ej. "avisame cuando venza una factura").
async function whatsappEnviarMensaje(to, texto) {
    const token   = process.env.WHATSAPP_TOKEN;
    const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
    if (!token || !phoneId) {
        const err = new Error('Faltan credenciales de WhatsApp. Configurá WHATSAPP_TOKEN y WHATSAPP_PHONE_NUMBER_ID en Railway.');
        err.faltanCreds = true;
        throw err;
    }
    const resp = await fetch('https://graph.facebook.com/v20.0/' + phoneId + '/messages', {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({
            messaging_product: 'whatsapp',
            to: String(to),
            type: 'text',
            text: { body: String(texto || '').slice(0, 4096) } // WhatsApp corta mensajes más largos
        })
    });
    const json = await resp.json().catch(() => ({}));
    if (!resp.ok) {
        const err = new Error('WhatsApp API respondió HTTP ' + resp.status);
        err.data = json;
        throw err;
    }
    return json;
}

// Genera la respuesta del asistente con Gemini. Sin acceso a los datos de la app
// (facturas, proveedores, etc.) — eso queda para una vuelta siguiente si hace falta.
async function whatsappGenerarRespuesta(textoUsuario) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) return '⚠️ El asistente todavía no está configurado del lado del servidor (falta GEMINI_API_KEY en Railway).';
    const systemPrompt = 'Sos el ' + BRAND_ASISTENTE + ', el mismo asistente de la app "' + BRAND_NOMBRE + '", ahora respondiendo por WhatsApp. '
        + 'Respondé en español argentino, de forma clara y breve (es un chat de WhatsApp: evitá formato markdown pesado, tablas o listas largas). '
        + 'Si te preguntan algo puntual sobre los datos cargados en la app (facturas, proveedores, aportantes, saldos, etc.) explicá que '
        + 'por WhatsApp todavía no tenés acceso a esos datos en tiempo real, y sugerí consultarlo desde el ' + BRAND_ASISTENTE + ' dentro de la app. '
        + 'Para cualquier otra pregunta (general, cálculos, consejos, etc.) respondé con solvencia, como asistente de uso general.';
    try {
        const cuerpoWa = {
            system_instruction: { parts: [{ text: systemPrompt }] },
            contents: [{ role: 'user', parts: [{ text: textoUsuario }] }],
            generationConfig: { maxOutputTokens: 1024, temperature: 0.7 }
        };
        _iaAjustarPensar(IA_MODELO_BOT, cuerpoWa);
        const resp = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + IA_MODELO_BOT + ':generateContent?key=' + apiKey, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(cuerpoWa)
        });
        const data = await resp.json().catch(() => ({}));
        const texto = data.candidates && data.candidates[0] && data.candidates[0].content &&
            data.candidates[0].content.parts && data.candidates[0].content.parts[0] && data.candidates[0].content.parts[0].text;
        return (texto && texto.trim()) || 'No pude generar una respuesta, probá de nuevo en un momento.';
    } catch (e) {
        return '⚠️ Error al conectar con Gemini: ' + (e.message || e);
    }
}

// Diagnóstico: confirma qué credenciales están cargadas.
app.get('/whatsapp/diag', soloOperador, (req, res) => {
    const tokenCargado       = !!process.env.WHATSAPP_TOKEN;
    const phoneIdCargado     = !!process.env.WHATSAPP_PHONE_NUMBER_ID;
    const verifyTokenCargado = !!process.env.WHATSAPP_VERIFY_TOKEN;
    const geminiKeyCargada   = !!process.env.GEMINI_API_KEY;
    res.json({
        ok: true,
        tokenCargado, phoneIdCargado, verifyTokenCargado, geminiKeyCargada,
        listoParaUsar: tokenCargado && phoneIdCargado && verifyTokenCargado
    });
});

// Handshake de verificación que pide Meta al registrar la URL del webhook.
app.get('/whatsapp/webhook', (req, res) => {
    const mode      = req.query['hub.mode'];
    const token     = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];
    if (mode === 'subscribe' && token && token === process.env.WHATSAPP_VERIFY_TOKEN) {
        return res.status(200).send(challenge);
    }
    return res.sendStatus(403);
});

// Recibe los mensajes entrantes de WhatsApp y responde con Gemini.
// Se responde 200 enseguida (Meta reintenta si no recibe respuesta rápido) y se
// procesa/envía la respuesta después, sin bloquear el webhook.
// La ruta es pública: sin credenciales de WhatsApp no hace nada (antes igual llamaba a Gemini
// y gastaba la key), y con credenciales exige la firma de Meta (X-Hub-Signature-256, que se
// calcula con el App Secret: variable WHATSAPP_APP_SECRET).
app.post('/whatsapp/webhook', (req, res) => {
    const secreto = process.env.WHATSAPP_APP_SECRET;
    if (!process.env.WHATSAPP_TOKEN || !process.env.WHATSAPP_PHONE_NUMBER_ID || !secreto) return res.sendStatus(404);
    const firma = 'sha256=' + crypto.createHmac('sha256', secreto).update(req.rawBody || '').digest('hex');
    if (!_tokenIgual(req.get('X-Hub-Signature-256') || '', firma)) return res.sendStatus(403);
    res.sendStatus(200);
    (async () => {
        try {
            const entry  = req.body && req.body.entry && req.body.entry[0];
            const change = entry && entry.changes && entry.changes[0];
            const value  = change && change.value;
            const msg    = value && value.messages && value.messages[0];
            if (!msg || msg.type !== 'text') return; // ignora confirmaciones de entrega, no-texto, etc.
            const texto = (msg.text && msg.text.body || '').trim();
            if (!texto) return;
            const respuesta = await whatsappGenerarRespuesta(texto);
            await whatsappEnviarMensaje(msg.from, respuesta);
        } catch (e) {
            console.error('[WhatsApp webhook] error:', e.message);
        }
    })();
});

// Envío manual/disparado por la app (ej. futuros avisos de vencimientos).
// POST /whatsapp/send  body: { "to": "5491122334455", "mensaje": "..." }
app.post('/whatsapp/send', async (req, res) => {
    if (!(await requireRol(req, res, ROL_OPERADOR))) return;
    try {
        const b = req.body || {};
        if (!b.to || !b.mensaje) return res.status(400).json({ error: 'Faltan to y/o mensaje.' });
        const data = await whatsappEnviarMensaje(b.to, b.mensaje);
        res.json({ ok: true, data });
    } catch (e) {
        if (e.faltanCreds) return res.status(500).json({ error: e.message });
        res.status(500).json({ error: e.message, detalle: e.data });
    }
});

// ═══════════════════════════════════════════════════════════════════
//  MAIL BOT — Asistente RK por email (recibir por IMAP, responder por SMTP)
//  Le mandás un mail a la casilla del asistente y te responde solo con Gemini.
//  Variables de entorno:
//    MAIL_BOT_USER          → dirección Gmail dedicada del asistente (ej. asistente.rk@gmail.com)
//    MAIL_BOT_APP_PASSWORD  → "contraseña de aplicación" de Google (NO la contraseña normal)
//    MAIL_BOT_ALLOWED       → (opcional) mails autorizados a usarlo, separados por coma.
//                             Si se deja vacío, responde a cualquiera (no recomendado).
//    GEMINI_API_KEY         → API key de Gemini (la misma que WhatsApp)
//  Nota: en Gmail hay que activar la verificación en 2 pasos y generar una
//  "contraseña de aplicación" (https://myaccount.google.com/apppasswords). IMAP
//  viene habilitado por defecto en Gmail.
// ═══════════════════════════════════════════════════════════════════

function mailBotConfigurado() {
    return !!(process.env.MAIL_BOT_USER && process.env.MAIL_BOT_APP_PASSWORD);
}

// Genera la respuesta del asistente para un mail entrante.
async function mailGenerarRespuesta(asunto, cuerpo) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) return 'El asistente todavía no está configurado del lado del servidor (falta GEMINI_API_KEY en Railway).';
    const systemPrompt = 'Sos el ' + BRAND_ASISTENTE + ', el mismo asistente de la app "' + BRAND_NOMBRE + '", respondiendo por email. '
        + 'Respondé en español argentino, claro y cordial, con el largo que amerite la consulta. Es un mail, podés usar párrafos pero evitá markdown pesado. '
        + 'Si te preguntan por datos puntuales cargados en la app (facturas, proveedores, aportantes, saldos, etc.) aclarás que por mail todavía no tenés acceso a esos datos en tiempo real, y sugerís consultarlo desde el ' + BRAND_ASISTENTE + ' dentro de la app. '
        + 'Para cualquier otra consulta (general, cálculos, redacción, consejos) respondé con solvencia. Cerrá el mail con una firma breve tipo "— ' + BRAND_ASISTENTE + '".';
    const entrada = 'Asunto: ' + (asunto || '(sin asunto)') + '\n\nMensaje:\n' + (cuerpo || '');
    try {
        const cuerpoMail = {
            system_instruction: { parts: [{ text: systemPrompt }] },
            contents: [{ role: 'user', parts: [{ text: entrada }] }],
            generationConfig: { maxOutputTokens: 1500, temperature: 0.7 }
        };
        _iaAjustarPensar(IA_MODELO_BOT, cuerpoMail);
        const resp = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + IA_MODELO_BOT + ':generateContent?key=' + apiKey, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(cuerpoMail)
        });
        const data = await resp.json().catch(() => ({}));
        const texto = data.candidates && data.candidates[0] && data.candidates[0].content &&
            data.candidates[0].content.parts && data.candidates[0].content.parts[0] && data.candidates[0].content.parts[0].text;
        return (texto && texto.trim()) || ('No pude generar una respuesta, probá de nuevo en un momento.\n\n— ' + BRAND_ASISTENTE);
    } catch (e) {
        return 'Tuve un problema al procesar tu consulta (' + (e.message || e) + '). Probá de nuevo más tarde.\n\n— ' + BRAND_ASISTENTE;
    }
}

const MAIL_MAX_BYTES      = 5 * 1024 * 1024;
const MAIL_MAX_POR_VUELTA = 10;

// El «De:» se puede falsificar. Gmail agrega arriba de todo su propio Authentication-Results;
// sólo vale ESE (el primero, de mx.google.com): los de más abajo los puede escribir el que manda.
function _mailAutenticado(parsed, from) {
    const ar = (parsed.headerLines || []).find(function(h) { return h.key === 'authentication-results'; });
    const txt = ar ? String(ar.line).replace(/\s+/g, ' ').toLowerCase() : '';
    if (!/^authentication-results: ?mx\.google\.com;/.test(txt)) return false;
    if (/\bdmarc=pass\b/.test(txt)) return true;
    if (/\bdmarc=fail\b/.test(txt)) return false;
    const dom = '@' + from.split('@').pop();
    return txt.split(';').some(function(p) {
        const m = p.match(/^ ?(dkim|spf)=pass\b.*?(?:header\.i|smtp\.mailfrom)=([^\s;]+)/);
        return !!m && ('@' + m[2].split('@').pop()) === dom;
    });
}
function _mailAutomatico(parsed) {
    const v = function(k) { const h = parsed.headers && parsed.headers.get(k); return String((h && h.value) || h || '').toLowerCase(); };
    return (v('auto-submitted') && v('auto-submitted') !== 'no') || /^(bulk|junk|list|auto_reply)$/.test(v('precedence'));
}

let _mailBotCorriendo = false;
let _mailPaso = '';        // en qué paso iba la última revisión (para el log de errores)
let _mailUltimoError = null; // { fecha, detalle, veces } — lo muestra /mail/diag

// Revisa la casilla por mails sin leer y responde cada uno. Devuelve cuántos procesó.
async function mailBotRevisar() {
    if (!mailBotConfigurado()) { const e = new Error('Faltan MAIL_BOT_USER y MAIL_BOT_APP_PASSWORD en Railway.'); e.faltanCreds = true; throw e; }
    if (_mailBotCorriendo) return { yaCorriendo: true, procesados: 0 };
    _mailBotCorriendo = true;

    const { ImapFlow }   = require('imapflow');
    const { simpleParser } = require('mailparser');
    const nodemailer     = require('nodemailer');

    const user = process.env.MAIL_BOT_USER;
    const pass = process.env.MAIL_BOT_APP_PASSWORD;
    const permitidos = (process.env.MAIL_BOT_ALLOWED || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);

    const client = new ImapFlow({ host: 'imap.gmail.com', port: 993, secure: true, auth: { user, pass }, logger: false });
    const transporter = nodemailer.createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, auth: { user, pass } });

    let procesados = 0, respondidos = 0;
    try {
        _mailPaso = 'conectar e iniciar sesión (IMAP)';
        await client.connect();
        _mailPaso = 'abrir la bandeja INBOX';
        const lock = await client.getMailboxLock('INBOX');
        try {
            // Solo los no leídos. Primero se BAJAN todos y recién después se procesan:
            // imapflow no deja mandar otros comandos (como marcar leído) mientras el
            // fetch está abierto — hacerlo adentro del loop lo cuelga.
            _mailPaso = 'leer los mails sin leer';
            const pendientes = [];
            // Primero sólo remitente y tamaño: el cuerpo se baja DESPUÉS de saber que es de un
            // autorizado. Antes se cargaban en memoria todos los mails sin leer, enteros, de
            // cualquiera: con unos pocos adjuntos grandes se caía el backend.
            for await (const msg of client.fetch({ seen: false }, { uid: true, envelope: true, size: true })) {
                pendientes.push({ uid: msg.uid, size: msg.size || 0, envelope: msg.envelope });
            }
            for (const msg of pendientes) {
                const de = msg.envelope && msg.envelope.from && msg.envelope.from[0];
                const deMail = String((de && de.address) || '').toLowerCase();
                if (!deMail || deMail === user.toLowerCase() || msg.size > MAIL_MAX_BYTES ||
                    (permitidos.length && permitidos.indexOf(deMail) === -1)) continue;   // queda sin leer, para una persona
                if (respondidos >= MAIL_MAX_POR_VUELTA) break;
                procesados++;
                _mailPaso = 'bajar un mail';
                const entero = await client.fetchOne(String(msg.uid), { source: true }, { uid: true });
                msg.source = entero && entero.source;
                let parsed;
                try { parsed = await simpleParser(msg.source); } catch (_) { parsed = null; }
                _mailPaso = 'marcar un mail como leído';
                await client.messageFlagsAdd(msg.uid, ['\\Seen'], { uid: true }); // marcar leído para no reprocesar

                if (!parsed) continue;
                const from = (parsed.from && parsed.from.value && parsed.from.value[0] && parsed.from.value[0].address || '').toLowerCase();
                if (!from || from === user.toLowerCase()) continue;               // evitar loops con uno mismo
                if (permitidos.length && permitidos.indexOf(from) === -1) continue; // no autorizado: ignorar
                if (!_mailAutenticado(parsed, from)) { console.warn('[MailBot] mail ignorado: el remitente no pasó DMARC/DKIM/SPF.'); continue; }
                if (_mailAutomatico(parsed)) continue;                            // respuesta automática: no contestar (loop)

                const asunto = parsed.subject || '';
                const cuerpo = parsed.text || (parsed.html ? String(parsed.html).replace(/<[^>]+>/g, ' ') : '');
                const respuesta = await mailGenerarRespuesta(asunto, cuerpo);

                _mailPaso = 'enviar la respuesta (SMTP)';
                await transporter.sendMail({
                    from: '"' + BRAND_ASISTENTE + '" <' + user + '>',
                    to: from,
                    subject: /^re:/i.test(asunto) ? asunto : ('Re: ' + (asunto || 'tu consulta')),
                    text: respuesta,
                    inReplyTo: parsed.messageId || undefined,
                    references: parsed.messageId || undefined
                });
                respondidos++;
            }
        } finally {
            lock.release();
        }
        await client.logout();
    } catch (e) {
        e.mailPaso = _mailPaso;
        try { await client.logout(); } catch (_) {}
        _mailBotCorriendo = false;
        throw e;
    }
    _mailBotCorriendo = false;
    return { procesados, respondidos };
}

// Diagnóstico
app.get('/mail/diag', soloOperador, (req, res) => {
    res.json({
        ok: true,
        userCargado: !!process.env.MAIL_BOT_USER,
        appPasswordCargada: !!process.env.MAIL_BOT_APP_PASSWORD,
        geminiKeyCargada: !!process.env.GEMINI_API_KEY,
        permitidos: (process.env.MAIL_BOT_ALLOWED || '').split(',').map(s => s.trim()).filter(Boolean),
        listoParaUsar: mailBotConfigurado() && !!process.env.GEMINI_API_KEY,
        ultimoError: _mailUltimoError
    });
});

// Extrae el motivo real de un error de imapflow/nodemailer (la librería suele tirar
// mensajes genéricos como "Command failed" y guardar el detalle en otras propiedades).
function detalleErrorMail(e) {
    var partes = [];
    if (e.mailPaso) partes.push('Paso: ' + e.mailPaso);
    // Sólo el NOMBRE del comando IMAP (LOGIN, SELECT, FETCH…): nunca el comando entero,
    // que en un LOGIN lleva usuario y contraseña.
    if (e.executedCommand) {
        var verbo = String(e.executedCommand).trim().split(/\s+/)[1];
        if (verbo && /^[A-Za-z]+$/.test(verbo)) partes.push('Comando IMAP: ' + verbo.toUpperCase());
    }
    if (e.responseStatus) partes.push('Estado: ' + e.responseStatus);
    if (e.authenticationFailed) partes.push('Falló la autenticación con Gmail (usuario/contraseña de aplicación incorrectos, o falta habilitar IMAP).');
    if (e.responseText) partes.push('Respuesta del servidor: ' + e.responseText);
    if (e.response && typeof e.response === 'string') partes.push('Respuesta: ' + e.response);
    if (e.serverResponseCode) partes.push('Código: ' + e.serverResponseCode);
    if (e.code) partes.push('Code: ' + e.code);
    if (e.command) partes.push('Comando: ' + e.command);
    return partes.join(' | ');
}

// Disparo manual (además del automático por intervalo).
app.get('/mail/revisar', soloOperador, async (req, res) => {
    try {
        const r = await mailBotRevisar();
        res.json({ ok: true, ...r });
    } catch (e) {
        res.status(e.faltanCreds ? 400 : 500).json({ error: e.message, detalle: detalleErrorMail(e), faltanCreds: !!e.faltanCreds });
    }
});

// Revisión automática cada 2 minutos (solo si está configurado).
if (mailBotConfigurado()) {
    setInterval(function () {
        mailBotRevisar().then(function (r) {
            if (_mailUltimoError && r && !r.yaCorriendo) {
                console.log('[MailBot] volvió a funcionar después de ' + _mailUltimoError.veces + ' error(es).');
                _mailUltimoError = null;
            }
            if (r && r.respondidos) console.log('[MailBot] respondió ' + r.respondidos + ' mail(s).');
        }).catch(function (e) {
            // Antes se logueaba sólo e.message, que en imapflow casi siempre es el genérico
            // «Command failed». Ahora va el detalle (paso, comando, respuesta de Gmail), una vez
            // cuando aparece o cambia, y después un recordatorio por hora para no llenar el log.
            var detalle = detalleErrorMail(e) || '(sin detalle)';
            var previo = _mailUltimoError;
            var mismo = previo && previo.detalle === detalle && previo.mensaje === e.message;
            _mailUltimoError = { fecha: new Date().toISOString(), mensaje: e.message, detalle: detalle, veces: mismo ? previo.veces + 1 : 1, desde: mismo ? previo.desde : new Date().toISOString() };
            if (!mismo) {
                console.error('[MailBot] error: ' + e.message + ' — ' + detalle);
            } else if (_mailUltimoError.veces % 30 === 0) {
                console.error('[MailBot] sigue fallando (' + _mailUltimoError.veces + ' veces desde ' + _mailUltimoError.desde + '): ' + e.message + ' — ' + detalle);
            }
        });
    }, 120000);
    console.log('[MailBot] activo: revisando la casilla cada 2 minutos.');
}

// ═══════════════════════════════════════════════════════════════════
//  AGENDA DE VENCIMIENTOS — alerta por mail de servicios próximos a vencer
//  Lee global/vencimientosServicios (colección plana, cruza todas las
//  empresas — cada registro trae su propio empresaId) y manda un mail
//  (por el mismo SMTP del mail bot) cuando faltan los días indicados en
//  `diasAviso` de cada vencimiento y todavía no se avisó.
// ═══════════════════════════════════════════════════════════════════
let _vencimientosCorriendo = false;

async function revisarVencimientos() {
    if (!admin.apps.length) { const e = new Error('Firebase Admin no está inicializado. Configurá FIREBASE_SERVICE_ACCOUNT_BASE64 en Railway.'); e.faltanCreds = true; throw e; }
    if (!mailBotConfigurado()) { const e = new Error('Faltan MAIL_BOT_USER y MAIL_BOT_APP_PASSWORD en Railway.'); e.faltanCreds = true; throw e; }
    if (_vencimientosCorriendo) return { yaCorriendo: true, avisados: 0 };
    _vencimientosCorriendo = true;

    const nodemailer = require('nodemailer');
    const user = process.env.MAIL_BOT_USER;
    const pass = process.env.MAIL_BOT_APP_PASSWORD;
    const emailDefault = process.env.ALERTAS_EMAIL_DEFAULT || user;
    const transporter = nodemailer.createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, auth: { user, pass } });

    let revisados = 0, avisados = 0;
    try {
        // Sólo los ids, y después cada vencimiento SIN su adjunto en base64.
        const vencIds = await _idsDe('global/vencimientosServicios');
        const cacheEmp = {};
        const hoy = new Date(); hoy.setHours(0, 0, 0, 0);

        for (const vencId of vencIds) {
            const v = await _vencimientoLiviano(vencId);
            if (!v || v.pagado || !v.fechaVencimiento) continue;
            revisados++;
            const fechaVenc = new Date(v.fechaVencimiento + 'T00:00:00');
            if (isNaN(fechaVenc.getTime())) continue;
            const diasRestantes = Math.round((fechaVenc - hoy) / 86400000);
            if (diasRestantes < 0) continue;
            const diasAviso = Array.isArray(v.diasAviso) && v.diasAviso.length ? v.diasAviso : [10, 5];
            const recordatorios = v.recordatorios || {};

            const emp = await _empresaLiviana(v.empresaId, cacheEmp);
            const emailEmpresa = emp.email || '';

            for (const dia of diasAviso) {
                if (diasRestantes > dia || recordatorios[String(dia)]) continue;
                const destino = v.emailAlerta || emailEmpresa || emailDefault;
                if (!destino) continue;

                const asunto = '⏰ Vence "' + (v.alias || v.empresaProveedora || 'un servicio') + '" en ' + diasRestantes + ' día(s)';
                const cuerpo = 'Hola,\n\n' +
                    'El servicio "' + (v.alias || '(sin alias)') + '"' + (v.empresaProveedora ? ' de ' + v.empresaProveedora : '') + '\n' +
                    'vence el ' + v.fechaVencimiento + ' (en ' + diasRestantes + ' día(s)).\n' +
                    (v.monto ? 'Monto: ' + (v.moneda || 'ARS') + ' ' + v.monto + '\n' : '') +
                    '\nEmpresa: ' + (emp.nombre || v.empresaId || 'sin asignar') +
                    '\n\n— Agenda de Vencimientos, ' + BRAND_NOMBRE;

                await transporter.sendMail({ from: '"' + BRAND_ALERTAS + '" <' + user + '>', to: destino, subject: asunto, text: cuerpo });
                await admin.database()
                    .ref('global/vencimientosServicios/' + vencId + '/recordatorios/' + dia)
                    .set(true);
                avisados++;
            }
        }
    } finally {
        _vencimientosCorriendo = false;
    }
    return { revisados, avisados };
}

// Disparo manual (además del automático diario).
app.get('/vencimientos/revisar', soloOperador, async (req, res) => {
    try {
        const r = await revisarVencimientos();
        res.json({ ok: true, ...r });
    } catch (e) {
        res.status(e.faltanCreds ? 400 : 500).json({ error: e.message, detalle: detalleErrorMail(e) });
    }
});

// Revisión automática una vez por día (además de poder dispararla a mano).
if (mailBotConfigurado()) {
    setInterval(function () {
        revisarVencimientos().then(function (r) {
            if (r && r.avisados) console.log('[Vencimientos] avisó ' + r.avisados + ' vencimiento(s) de servicios.');
        }).catch(function (e) {
            console.error('[Vencimientos] error:', e.message);
        });
    }, 24 * 60 * 60 * 1000);
    // Primera revisión a los 2 minutos de levantar el server (para no competir con el mail bot en el boot).
    setTimeout(function () {
        revisarVencimientos().catch(function (e) { console.error('[Vencimientos] error:', e.message); });
    }, 120000);
    console.log('[Vencimientos] activo: revisando la agenda de vencimientos una vez por día.');
}

// ═══════════════════════════════════════════════════════════════════
// RECORDATORIO DE CUOTAS DE ALQUILER
//  Recorre empresas/<eid>/proyectos/<pid>/alquileres y, por cada
//  alquiler activo con día de pago, si la cuota del mes en curso no
//  está cobrada y faltan los días indicados, avisa por mail al inquilino
//  (a.emailInquilino) Y al dueño (empresas/<eid>/datos/email o
//  ALERTAS_EMAIL_DEFAULT). No re-envía: marca recordatoriosPago/<periodo>/<dia>.
// ═══════════════════════════════════════════════════════════════════
let _alquileresCorriendo = false;
const ALQ_DIAS_AVISO = [5, 1, 0]; // días antes del vencimiento en que se avisa

// Primer / último mes PROPORCIONAL de un contrato: si empieza el 20, ese mes se cobran del 20 a fin de mes (días reales del mes, contando
// el de inicio); si termina el 19, el último mes se cobra hasta el 19. Es la MISMA regla que `_alqFraccionPeriodo` de index.html: si se
// cambia una, hay que cambiar la otra. Devuelve null si el período se cobra entero (o el contrato no tiene las marcas).
// IMPORTE PACTADO del primer / último mes (`a.importeInicio` / `a.importeFin`): en vez de prorratear por días se cobra ESE importe (alquiler 1000 que empezó el
// 15 → se acordó cobrar 500). Gana sobre el proporcional y sobre una bonificación parcial de ese mes. Devuelve el importe, o null si el período no es el
// primero/último o no tiene uno pactado. Es la MISMA regla que `_alqImporteFijo` de index.html: si se cambia una, hay que cambiar la otra.
function _alqImporteFijo(a, periodo) {
    if (!a || !/^\d{4}-\d{2}$/.test(String(periodo || ''))) return null;
    const ii = parseFloat(a.importeInicio), iF = parseFloat(a.importeFin);
    if (ii > 0 && a.inicio && String(a.inicio).substring(0, 7) === periodo) return ii;
    if (iF > 0 && a.fin && String(a.fin).substring(0, 7) === periodo) return iF;
    return null;
}
function _alqFraccionPeriodo(a, periodo) {
    if (!a || !a.inicio || !/^\d{4}-\d{2}$/.test(String(periodo || ''))) return null;
    if (_alqImporteFijo(a, periodo) !== null) return null;   // con importe pactado no hay fracción de días: se cobra ese importe
    const y = parseInt(periodo.substring(0, 4), 10), m = parseInt(periodo.substring(5, 7), 10);
    const diasMes = new Date(y, m, 0).getDate();
    let desde = 1, hasta = diasMes;
    if (a.proporcionalInicio && String(a.inicio).substring(0, 7) === periodo) desde = parseInt(String(a.inicio).substring(8, 10), 10) || 1;
    if (a.proporcionalFin && a.fin && String(a.fin).substring(0, 7) === periodo) hasta = Math.min(diasMes, parseInt(String(a.fin).substring(8, 10), 10) || diasMes);
    const diasBase = Math.max(0, hasta - desde + 1);
    // Bonificación PARCIAL del mes (`a.bonifParcial[periodo] = {dias}`: la mitad, una semana…): se cobran esos días de menos. Es la misma regla que
    // `_alqFraccionPeriodo` de index.html; nunca llega a bonificar todos los días (para eso está `mesesBonificados`, el mes entero).
    const bp = a.bonifParcial && a.bonifParcial[periodo];
    const bonif = Math.min(Math.max(0, parseInt(bp && bp.dias, 10) || 0), Math.max(0, diasBase - 1));
    if (diasBase >= diasMes && !bonif) return null;
    const dias = diasBase - bonif;
    return { factor: dias / diasMes, dias, diasMes, desde, hasta, bonif, diasBase };
}

// Canon vigente en un período, según el historial de ajustes (`ajustesCanon`). Es la MISMA regla que `_canonVigenteEnPeriodo` de index.html
// (si se cambia una hay que cambiar la otra): sin ajustes con período vale el canon actual «plano»; con ajustes, un período anterior a todos
// usa el canon inicial. Firebase devuelve la lista como arreglo o como objeto según cómo se haya escrito: se acepta cualquiera.
function _alqCanonVigenteEnPeriodo(a, periodo) {
    const raw = a.ajustesCanon || [];
    const ajustes = (Array.isArray(raw) ? raw : Object.values(raw)).filter((x) => x && x.periodo);
    ajustes.sort((x, y) => (x.periodo < y.periodo ? -1 : x.periodo > y.periodo ? 1 : 0));
    if (!ajustes.length) return Number(a.canonActual) || Number(a.canon) || 0;
    let aplicable = null;
    for (const x of ajustes) { if (x.periodo <= periodo) aplicable = x; else break; }
    return aplicable ? (Number(aplicable.monto) || 0) : (Number(a.canon) || 0);
}

// ═══════════════════════════════════════════════════════════════════
//  Lecturas LIVIANAS de la base (para las tareas programadas)
//
//  Las revisiones diarias hacían admin.database().ref('empresas').once('value'),
//  es decir se bajaban el árbol ENTERO: todas las empresas, todos los proyectos
//  y —lo grave— el nodo 'documentos' de cada proyecto, que guarda los PDF
//  adjuntos en base64. Son varios MB. En un contenedor de 512 MB eso revienta el
//  proceso con SIGABRT (Render lo reporta como "Exited with status 134") a los
//  pocos minutos de arrancar, que es justo cuando disparan estas tareas.
//
//  Estas funciones bajan sólo lo que las tareas usan de verdad: el nombre y el
//  mail de la empresa, y los alquileres de cada proyecto. Los adjuntos no viajan.
// ═══════════════════════════════════════════════════════════════════

// El Admin SDK no soporta "shallow", así que para listar ids sin bajar su
// contenido usamos la API REST de la base con el token del service account.
let _tokBase = { valor: '', vence: 0 };
async function _tokenBaseDatos() {
    if (_tokBase.valor && Date.now() < _tokBase.vence - 60000) return _tokBase.valor;
    const cred = admin.app().options.credential;
    const r = await cred.getAccessToken();
    _tokBase = { valor: r.access_token, vence: Date.now() + (r.expires_in || 3600) * 1000 };
    return _tokBase.valor;
}
async function _idsDe(path) {
    const base = String(admin.app().options.databaseURL || '').replace(/\/+$/, '');
    if (!base) throw new Error('Falta databaseURL en la configuración de Firebase Admin.');
    const tok = await _tokenBaseDatos();
    const r = await fetch(base + '/' + path + '.json?shallow=true&access_token=' + encodeURIComponent(tok));
    if (!r.ok) throw new Error('REST ' + r.status + ' leyendo ' + path);
    const j = await r.json();
    return (j && typeof j === 'object') ? Object.keys(j) : [];
}
// Nombre + mail de una empresa, sin tocar sus proyectos. Cacheado por corrida.
async function _empresaLiviana(eid, cache) {
    if (!eid) return {};
    if (cache && cache[eid]) return cache[eid];
    const [nom, mail] = await Promise.all([
        admin.database().ref('empresas/' + eid + '/nombre').once('value'),
        admin.database().ref('empresas/' + eid + '/datos/email').once('value')
    ]);
    const out = { nombre: nom.val() || '', email: mail.val() || '' };
    if (cache) cache[eid] = out;
    return out;
}
// Un vencimiento sin su adjunto (v.adjunto.contenido es un PDF en base64).
const VENC_CAMPOS = ['alias', 'fechaVencimiento', 'pagado', 'diasAviso', 'recordatorios',
                     'emailAlerta', 'empresaId', 'empresaProveedora', 'monto', 'moneda'];
async function _vencimientoLiviano(vencId) {
    const base = admin.database().ref('global/vencimientosServicios/' + vencId);
    const vals = await Promise.all(VENC_CAMPOS.map(c => base.child(c).once('value')));
    const v = {};
    VENC_CAMPOS.forEach((c, i) => { v[c] = vals[i].val(); });
    return v;
}

async function revisarAlquileres() {
    if (!admin.apps.length) { const e = new Error('Firebase Admin no está inicializado.'); e.faltanCreds = true; throw e; }
    if (!mailBotConfigurado()) { const e = new Error('Faltan MAIL_BOT_USER y MAIL_BOT_APP_PASSWORD en Railway.'); e.faltanCreds = true; throw e; }
    if (_alquileresCorriendo) return { yaCorriendo: true, avisados: 0 };
    _alquileresCorriendo = true;

    const nodemailer = require('nodemailer');
    const user = process.env.MAIL_BOT_USER;
    const pass = process.env.MAIL_BOT_APP_PASSWORD;
    const emailDefault = process.env.ALERTAS_EMAIL_DEFAULT || user;
    const transporter = nodemailer.createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, auth: { user, pass } });

    let revisados = 0, avisados = 0;
    try {
        // Sólo los ids y, de cada proyecto, únicamente su rama 'alquileres'.
        // Nunca se baja 'documentos' (los PDF en base64), que era lo que hacía
        // volar por los aires el proceso.
        const eids = await _idsDe('empresas');
        const cacheEmp = {};
        const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
        const periodo = hoy.getFullYear() + '-' + String(hoy.getMonth() + 1).padStart(2, '0');
        const diasMes = new Date(hoy.getFullYear(), hoy.getMonth() + 1, 0).getDate();

        for (const eid of eids) {
            const emp = await _empresaLiviana(eid, cacheEmp);
            const emailEmpresa = emp.email || '';
            const pids = await _idsDe('empresas/' + eid + '/proyectos');
            for (const pid of pids) {
                const alqSnap = await admin.database()
                    .ref('empresas/' + eid + '/proyectos/' + pid + '/alquileres').once('value');
                const alqs = alqSnap.val() || {};
                const keys = Array.isArray(alqs)
                    ? alqs.map((_, i) => i).filter((i) => alqs[i])
                    : Object.keys(alqs);
                for (const k of keys) {
                    const a = alqs[k];
                    if (!a || a.finalizado || a.disponible || !String(a.inquilino || '').trim() || !a.diaPago) continue;   // finalizado = locación cerrada (ver 🏁 Finalizar en la app)
                    if (a.fin) { const f = new Date(a.fin + 'T00:00:00'); if (!isNaN(f.getTime()) && f < hoy) continue; }
                    revisados++;
                    // ¿La cuota del mes ya está cobrada?
                    const cobrosRaw = a.cobrosHistorial || [];
                    const cobros = Array.isArray(cobrosRaw) ? cobrosRaw : Object.values(cobrosRaw);
                    // Un pago PARCIAL no deja la cuota cobrada: se sigue avisando, por el SALDO. Todo en unidades de canon (el IVA de un cobro con
                    // desglose ANTERIOR viene aparte en `iva`; el nuevo, con `ivaIncluido`, lo trae adentro), igual que `_alqCobroCanon` del frontend. Un mes bonificado (plazo de gracia) no se avisa.
                    if (Array.isArray(a.mesesBonificados) && a.mesesBonificados.includes(periodo)) continue;
                    const delPeriodo = cobros.filter((c) => c && (c.concepto === 'alquiler' || !c.concepto) && c.periodo === periodo);
                    const cobradoCanon = delPeriodo.reduce((s, c) => s + (Number(c.monto) || 0) - (c.ivaIncluido ? 0 : (Number(c.iva) || 0)), 0);   // un recibo con `ivaIncluido` trae el IVA adentro del canon; uno anterior lo cobraba aparte
                    const frEsp = _alqFraccionPeriodo(a, periodo);
                    const fijoEsp = _alqImporteFijo(a, periodo);   // importe pactado del primer/último mes (gana sobre el canon y sobre cualquier fracción)
                    const esperadoCanon = fijoEsp !== null ? fijoEsp : _alqCanonVigenteEnPeriodo(a, periodo) * (frEsp ? frEsp.factor : 1);   // con los ajustes de canon: el esperado de ESE mes
                    if (delPeriodo.length && (esperadoCanon <= 0 || cobradoCanon >= esperadoCanon * 0.98)) continue;   // cobrada completa
                    const saldoParcial = delPeriodo.length ? Math.max(0, esperadoCanon - cobradoCanon) : 0;

                    const dia = Math.min(parseInt(a.diaPago) || 1, diasMes);
                    let vence = new Date(hoy.getFullYear(), hoy.getMonth(), dia); vence.setHours(0, 0, 0, 0);
                    // En el mes en que EMPIEZA un contrato con primer mes proporcional la cuota no vence antes de que empiece (inicio el 20, día de
                    // pago 5 → vence el 20). Los contratos sin la marca siguen como siempre: no se les manda aviso por un mes que ya pasó.
                    if ((a.proporcionalInicio || parseFloat(a.importeInicio) > 0) && a.inicio && String(a.inicio).substring(0, 7) === periodo) {
                        const ini = new Date(a.inicio + 'T00:00:00');
                        if (!isNaN(ini.getTime()) && ini > vence) vence = ini;
                    }
                    const diasRestantes = Math.round((vence - hoy) / 86400000);
                    if (diasRestantes < 0) continue; // ya vencida (el aviso in-app lo cubre)
                    const rec = (a.recordatoriosPago && a.recordatoriosPago[periodo]) || {};

                    for (const d of ALQ_DIAS_AVISO) {
                        if (diasRestantes > d || rec[String(d)]) continue;
                        const destinos = [a.emailInquilino, emailEmpresa || emailDefault]
                            .map((x) => String(x || '').trim()).filter(Boolean);
                        const to = Array.from(new Set(destinos)).join(', ');
                        if (!to) continue;

                        const monSym = a.moneda === 'USD' ? 'USD ' : '$ ';
                        let monto = _alqCanonVigenteEnPeriodo(a, periodo);
                        const fr = _alqFraccionPeriodo(a, periodo);   // primer/último mes proporcional: el monto es el de ese tramo
                        const fijo = _alqImporteFijo(a, periodo);     // o el importe pactado de ese mes
                        if (fijo !== null) monto = fijo;
                        else if (fr) monto = monto * fr.factor;
                        const cuando = diasRestantes === 0 ? 'hoy' : ('en ' + diasRestantes + ' día(s)');
                        const asunto = '⏰ Alquiler ' + (a.unidad || '') + (saldoParcial > 0 ? ': el saldo de la cuota vence ' : ': la cuota vence ') + cuando;
                        const cuerpo = 'Hola,\n\n' +
                            'Te recordamos que la cuota de alquiler de la unidad "' + (a.unidad || '') + '"' +
                            (a.inquilino ? ' (' + a.inquilino + ')' : '') + '\n' +
                            'vence el día ' + vence.getDate() + ' de este mes (' + cuando + ').\n' +
                            (saldoParcial > 0
                                ? 'Ya se cobró ' + monSym + cobradoCanon.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' de la cuota. Saldo pendiente: ' + monSym + saldoParcial.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '\n'
                                : (monto ? 'Monto: ' + monSym + (fijo !== null ? monto.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' (importe acordado para el ' + (String(a.inicio || '').substring(0, 7) === periodo ? 'primer' : 'último') + ' mes)' : fr ? monto.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + (fr.bonif ? ' (con ' + fr.bonif + ' día(s) bonificado(s): se cobran ' + fr.dias + ' de ' + fr.diasMes + ' días)' : ' (período proporcional: ' + fr.dias + ' de ' + fr.diasMes + ' días)') : Math.round(monto)) + '\n' : '')) +
                            (a.direccion ? 'Propiedad: ' + a.direccion + '\n' : '') +
                            '\nEmpresa: ' + (emp.nombre || eid) +
                            '\n\n— ' + BRAND_NOMBRE;

                        await transporter.sendMail({ from: '"' + BRAND_ALERTAS + '" <' + user + '>', to, subject: asunto, text: cuerpo });
                        await admin.database()
                            .ref('empresas/' + eid + '/proyectos/' + pid + '/alquileres/' + k + '/recordatoriosPago/' + periodo + '/' + d)
                            .set(true);
                        avisados++;
                    }
                }
            }
        }
    } finally {
        _alquileresCorriendo = false;
    }
    return { revisados, avisados };
}

// Disparo manual (además del automático diario).
app.get('/alquileres/revisar', soloOperador, async (req, res) => {
    try {
        const r = await revisarAlquileres();
        res.json({ ok: true, ...r });
    } catch (e) {
        res.status(e.faltanCreds ? 400 : 500).json({ error: e.message, detalle: detalleErrorMail(e) });
    }
});

// Revisión automática una vez por día.
if (mailBotConfigurado()) {
    setInterval(function () {
        revisarAlquileres().then(function (r) {
            if (r && r.avisados) console.log('[Alquileres] avisó ' + r.avisados + ' cuota(s) por vencer.');
        }).catch(function (e) {
            console.error('[Alquileres] error:', e.message);
        });
    }, 24 * 60 * 60 * 1000);
    setTimeout(function () {
        revisarAlquileres().catch(function (e) { console.error('[Alquileres] error:', e.message); });
    }, 180000); // a los 3 min del boot (después de vencimientos)
    console.log('[Alquileres] activo: recordatorio de cuotas de alquiler una vez por día.');
}

// ═══════════════════════════════════════════════════════════════════
//  USUARIOS — Gestión de usuarios de Firebase Auth desde la app
//  Requiere Firebase Admin SDK (FIREBASE_SERVICE_ACCOUNT_BASE64 en Railway).
// ═══════════════════════════════════════════════════════════════════
function requireAdmin(res) {
    if (!admin.apps.length) {
        res.status(500).json({ error: 'Firebase Admin no está inicializado. Configurá FIREBASE_SERVICE_ACCOUNT_BASE64 en Railway.' });
        return false;
    }
    return true;
}

// Verificación fuerte para la gestión de usuarios: exige un ID token de Firebase
// (Authorization: Bearer <idToken>) de un usuario con rol 'superadmin' en la base.
// Corta la escalada de privilegios: sin esto, cualquiera con el token compartido podía
// crear un superadmin o borrar usuarios. Devuelve el token decodificado, o null (ya
// respondió con 401/403) si no autoriza.
async function requireSuperadmin(req, res) {
    if (!admin.apps.length) {
        res.status(500).json({ error: 'Firebase Admin no está inicializado. Configurá FIREBASE_SERVICE_ACCOUNT_BASE64 en Railway.' });
        return null;
    }
    var authHeader = req.get('Authorization') || '';
    var m = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!m) {
        res.status(401).json({ error: 'Falta el token de identidad (iniciá sesión de nuevo).' });
        return null;
    }
    try {
        var decoded = await admin.auth().verifyIdToken(m[1].trim(), true);
        var rolSnap = await admin.database().ref('roles/' + decoded.uid).once('value');
        if (rolSnap.val() !== 'superadmin') {
            res.status(403).json({ error: 'Solo un Super Administrador puede gestionar usuarios.' });
            return null;
        }
        return decoded;
    } catch (e) {
        res.status(401).json({ error: 'Token de identidad inválido o vencido. Iniciá sesión de nuevo.' });
        return null;
    }
}

// Roles que pueden OPERAR (acciones sensibles: emitir ARCA, bancos, WhatsApp).
// El asistente (/gemini, /ia/groq) NO usa esto: lo pueden usar todos los roles.
const ROL_OPERADOR = ['superadmin', 'admin', 'editor'];
const ROLES_VALIDOS = ['superadmin', 'admin', 'editor', 'lector', 'posesiones'];

// Control de rol para endpoints sensibles. Devuelve un objeto (autorizado) o null (ya respondió el error).
// SIEMPRE exige la sesión de Firebase (idToken) y el rol en roles/<uid>. El token compartido NO alcanza:
// está en global/config/appToken, que lo lee cualquier rol (incluido `lector`) y no dice quién llama.
// Sin Firebase Admin rechaza (fail-closed), igual que requireSuperadmin.
async function requireRol(req, res, rolesOk) {
    if (!requireAdmin(res)) return null;
    var m = (req.get('Authorization') || '').match(/^Bearer\s+(.+)$/i);
    if (!m) {
        res.status(401).json({ error: 'No autorizado. Falta la sesión: iniciá sesión de nuevo.' });
        return null;
    }
    try {
        // true = verifica también que la cuenta no esté deshabilitada ni la sesión revocada.
        var decoded = await admin.auth().verifyIdToken(m[1].trim(), true);
        var rol = (await admin.database().ref('roles/' + decoded.uid).once('value')).val();
        if (rolesOk.indexOf(rol) === -1) {
            res.status(403).json({ error: 'Tu rol (' + (rol || 'sin rol') + ') no puede realizar esta acción (requiere: ' + rolesOk.join(' / ') + ').' });
            return null;
        }
        return { via: 'firebase', uid: decoded.uid, rol: rol };
    } catch (e) {
        res.status(401).json({ error: 'Sesión inválida o vencida. Iniciá sesión de nuevo.' });
        return null;
    }
}
// Lo mismo como middleware de ruta: app.get('/x', soloOperador, handler).
function soloOperador(req, res, next) {
    requireRol(req, res, ROL_OPERADOR).then(function(ok) { if (ok) next(); }).catch(next);
}

// ═══════════════════════════════════════════════════════════════════
//  IPC (INDEC) — para la calculadora de actualización de alquileres.
//  Proxea el CSV oficial de INDEC (evita CORS desde el navegador) y lo
//  cachea en memoria porque INDEC solo publica un valor nuevo por mes.
// ═══════════════════════════════════════════════════════════════════
const IPC_CSV_URL = 'https://www.indec.gob.ar/ftp/calculadora_ipc/variacion_ipc.csv';
let _ipcCache = null; // { data: [{anio,mes,valor}], fetchedAt: Date }
const IPC_CACHE_MS = 12 * 60 * 60 * 1000; // 12hs

async function obtenerSerieIPC() {
    if (_ipcCache && (Date.now() - _ipcCache.fetchedAt) < IPC_CACHE_MS) return _ipcCache.data;
    const resp = await fetch(IPC_CSV_URL, { headers: { 'User-Agent': 'Mozilla/5.0' } });
    if (!resp.ok) throw new Error('INDEC respondió ' + resp.status);
    const texto = await resp.text();
    const filas = texto.split(/\r?\n/).filter(Boolean);
    const data = [];
    for (let i = 1; i < filas.length; i++) {
        const c = filas[i].split(';');
        if (c.length < 6) continue;
        const region = (c[3] || '').trim();
        const rama   = (c[5] || '').trim();
        if (region !== 'Nacional' || rama !== 'NIVEL GENERAL') continue;
        const anio  = parseInt(c[0], 10);
        const mes   = parseInt(c[1], 10);
        const valor = parseFloat(c[2]);
        if (!anio || !mes || isNaN(valor)) continue;
        data.push({ anio, mes, valor });
    }
    data.sort(function(a, b) { return (a.anio - b.anio) || (a.mes - b.mes); });
    _ipcCache = { data, fetchedAt: Date.now() };
    return data;
}

// GET /ipc/serie — devuelve la serie completa (IPC Nacional, Nivel General) [{anio,mes,valor}]
app.get('/ipc/serie', async (req, res) => {
    try {
        const data = await obtenerSerieIPC();
        res.json({ ok: true, region: 'Nacional', rama: 'NIVEL GENERAL', fuente: IPC_CSV_URL, serie: data });
    } catch (e) {
        res.status(502).json({ ok: false, error: 'No se pudo obtener la serie de IPC de INDEC: ' + e.message });
    }
});

// GET /ipc/variacion?anioIni=&mesIni=&anioFin=&mesFin() — variación % y factor de ajuste entre dos períodos
app.get('/ipc/variacion', async (req, res) => {
    try {
        const anioIni = parseInt(req.query.anioIni, 10);
        const mesIni  = parseInt(req.query.mesIni, 10);
        const anioFin = parseInt(req.query.anioFin, 10);
        const mesFin  = parseInt(req.query.mesFin, 10);
        if (!anioIni || !mesIni || !anioFin || !mesFin) {
            return res.status(400).json({ ok: false, error: 'Faltan anioIni, mesIni, anioFin o mesFin.' });
        }
        const data = await obtenerSerieIPC();
        const ini = data.find(function(d) { return d.anio === anioIni && d.mes === mesIni; });
        const fin = data.find(function(d) { return d.anio === anioFin && d.mes === mesFin; });
        if (!ini || !fin) {
            const ult = data.length ? data[data.length - 1] : null;
            const pri = data.length ? data[0] : null;
            const faltan = [];
            if (!ini) faltan.push(String(mesIni).padStart(2, '0') + '/' + anioIni);
            if (!fin) faltan.push(String(mesFin).padStart(2, '0') + '/' + anioFin);
            const ultTxt = ult ? (String(ult.mes).padStart(2, '0') + '/' + ult.anio) : '—';
            const priTxt = pri ? (String(pri.mes).padStart(2, '0') + '/' + pri.anio) : '—';
            return res.status(404).json({
                ok: false,
                error: 'El INDEC todavía no publicó el IPC de: ' + faltan.join(' y ') +
                    '. Último mes disponible: ' + ultTxt + ' (la serie va de ' + priTxt + ' a ' + ultTxt +
                    '). El IPC de cada mes se publica a mediados del mes siguiente — probá con un mes "hasta" más viejo.',
                ultimoDisponible: ult,
                primeroDisponible: pri
            });
        }
        const variacionPct = ((fin.valor - ini.valor) / ini.valor) * 100;
        const factor = fin.valor / ini.valor;
        res.json({ ok: true, ini, fin, variacionPct, factor });
    } catch (e) {
        res.status(502).json({ ok: false, error: 'No se pudo calcular la variación de IPC: ' + e.message });
    }
});

// ═══════════════════════════════════════════════════════════════════
//  GEMINI PROXY — para que la API key no se exponga en el frontend
//  El frontend manda el body completo de Gemini y el modelo; el backend
//  agrega la key y reenvía. Así la key vive solo en el servidor.
// ═══════════════════════════════════════════════════════════════════
app.post('/gemini', async (req, res) => {
    var apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) return res.status(500).json({ error: 'GEMINI_API_KEY no está configurada en el servidor.' });
    // GEMINI_MODEL (Railway) pisa el modelo que pida la app: sirve para apagar un
    // modelo con problemas sin publicar el sitio, pero OJO que entonces el selector
    // de Config → Modelo de Gemini no tiene efecto (/gemini/diag lo avisa).
    var model = String(process.env.GEMINI_MODEL || '').trim() || (req.body && req.body.model) || IA_MODELO_LECTURA;
    if (typeof model !== 'string' || model.length > 100) return res.status(400).json({ error: 'Modelo inválido.' });
    var geminiBody = req.body && req.body.body;
    if (!geminiBody || typeof geminiBody !== 'object') return res.status(400).json({ error: 'Falta body con el request de Gemini.' });
    // Cuánto piensa antes de contestar. Es lo que más tarda, y leer un dato escrito
    // en un papel no lo necesita. Se ajusta ACÁ además de en el navegador para que
    // también valga para una versión vieja de la app guardada en la caché del celu.
    var pensar = _iaAjustarPensar(model, geminiBody);
    var url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent?key=' + apiKey;
    var pedir = function() {
        return fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(geminiBody)
        });
    };
    try {
        var t0 = Date.now();
        var resp = await pedir();
        var data = await resp.json().catch(function() { return {}; });
        // Si el rechazo es por el campo del pensamiento, una vuelta más sin él:
        // responder lento es mejor que no responder.
        if (!resp.ok && _iaEsErrorDePensar(data)) {
            var gc = geminiBody.generationConfig || {};
            delete gc.thinkingConfig; delete gc.thinking_config;
            pensar = 'por defecto (Gemini rechazó el pedido de pensamiento mínimo)';
            resp = await pedir();
            data = await resp.json().catch(function() { return {}; });
        }
        var ms = Date.now() - t0;
        console.log('[gemini] ' + model + ' · ' + pensar + ' · ' + ms + ' ms · ' + (resp.ok ? 'ok' : ('error ' + resp.status + _iaMsgLog(data))));
        // Datos para medir sin tocar la respuesta de Gemini (la app lee `candidates`).
        res.set('X-Gemini-Modelo', model);
        res.set('X-Gemini-Ms', String(ms));
        if (!resp.ok) return res.status(resp.status).json(data);
        return res.json(data);
    } catch (e) {
        return res.status(502).json({ error: 'Error al conectar con Gemini: ' + e.message });
    }
});

// Diagnóstico de la IA: qué modelo usa de verdad y cuánto piensa. Es lo primero que
// hay que mirar cuando «la IA está muy lenta» o cuando cambiar el modelo en Config
// no cambia nada (ahí casi siempre está seteada GEMINI_MODEL en Railway).
app.get('/gemini/diag', (req, res) => {
    var fijado = String(process.env.GEMINI_MODEL || '').trim();
    var pensarEnv = String(process.env.GEMINI_THINKING || '').trim();
    var muestra = {};
    [IA_MODELO_LECTURA, IA_MODELO_BOT, 'gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-2.5-flash-lite'].forEach(function(m) {
        muestra[m] = _iaPensarTxt(_iaPensarMinimo(m));
    });
    return res.json({
        keyCargada: !!process.env.GEMINI_API_KEY,
        modeloPorDefecto: IA_MODELO_LECTURA,
        modeloDeLosBots: IA_MODELO_BOT,
        modeloFijadoEnRailway: fijado || null,
        avisoModeloFijado: fijado
            ? 'GEMINI_MODEL está seteada: TODOS los pedidos usan ' + fijado + ' y el selector de Config → Modelo de Gemini no tiene efecto. Borrá la variable para que vuelva a decidir la app.'
            : null,
        pensamientoForzado: pensarEnv || null,
        pensamientoPorModelo: muestra
    });
});

// Asistente alternativo GRATIS con Groq (API compatible con OpenAI, modelos Llama).
// Necesita la variable GROQ_API_KEY en Railway (se saca gratis en https://console.groq.com/keys).
// El frontend manda { messages:[{role,content}], model } y devolvemos la respuesta cruda de Groq.
app.post('/ia/groq', async (req, res) => {
    var apiKey = process.env.GROQ_API_KEY;
    if (!apiKey) return res.status(500).json({ error: 'GROQ_API_KEY no está configurada en el servidor.' });
    var messages = req.body && req.body.messages;
    if (!Array.isArray(messages) || !messages.length) return res.status(400).json({ error: 'Faltan mensajes para el asistente.' });
    var model = (req.body && req.body.model) || 'llama-3.3-70b-versatile';
    try {
        var resp = await fetch('https://api.groq.com/openai/v1/chat/completions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + apiKey },
            body: JSON.stringify({
                model: model,
                messages: messages,
                temperature: (typeof (req.body && req.body.temperature) === 'number') ? req.body.temperature : 0.7,
                max_tokens: (req.body && req.body.max_tokens) || 4096
            })
        });
        var data = await resp.json().catch(function() { return {}; });
        if (!resp.ok) return res.status(resp.status).json({ error: (data && data.error && data.error.message) || ('Groq error ' + resp.status), detalle: data });
        return res.json(data);
    } catch (e) {
        return res.status(502).json({ error: 'Error al conectar con Groq: ' + e.message });
    }
});

app.get('/usuarios/listar', async (req, res) => {
    if (!(await requireSuperadmin(req, res))) return;
    try {
        var result = await admin.auth().listUsers(1000);
        var dbRoles = await admin.database().ref('roles').once('value');
        var rolesMap = dbRoles.val() || {};
        var users = result.users.map(function(u) {
            return {
                uid: u.uid,
                email: u.email || '',
                displayName: u.displayName || '',
                disabled: u.disabled,
                createdAt: u.metadata.creationTime,
                lastLogin: u.metadata.lastSignInTime,
                rol: rolesMap[u.uid] || 'sin rol'
            };
        });
        res.json(users);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/usuarios/crear', async (req, res) => {
    if (!(await requireSuperadmin(req, res))) return;
    try {
        var b = req.body || {};
        if (!b.email || !b.password) return res.status(400).json({ error: 'Faltan email y/o password.' });
        if (b.password.length < 6) return res.status(400).json({ error: 'La contraseña debe tener al menos 6 caracteres.' });
        if (b.rol && ROLES_VALIDOS.indexOf(b.rol) === -1) return res.status(400).json({ error: 'Rol inválido.' });
        var user = await admin.auth().createUser({
            email: b.email,
            password: b.password,
            displayName: b.displayName || '',
            disabled: false
        });
        if (b.rol) {
            await admin.database().ref('roles/' + user.uid).set(b.rol);
        }
        res.json({ ok: true, uid: user.uid, email: user.email });
    } catch (e) {
        res.status(e.code === 'auth/email-already-exists' ? 409 : 500).json({ error: e.message });
    }
});

app.post('/usuarios/eliminar', async (req, res) => {
    if (!(await requireSuperadmin(req, res))) return;
    try {
        var b = req.body || {};
        if (!b.uid) return res.status(400).json({ error: 'Falta uid.' });
        // Primero el rol: corta el acceso a los datos aunque después falle algo.
        await admin.database().ref('roles/' + b.uid).remove();
        await admin.auth().deleteUser(b.uid).catch(function(e) { if (e.code !== 'auth/user-not-found') throw e; });
        await admin.database().ref('usuarios/' + b.uid).remove();
        res.json({ ok: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/usuarios/deshabilitar', async (req, res) => {
    if (!(await requireSuperadmin(req, res))) return;
    try {
        var b = req.body || {};
        if (!b.uid) return res.status(400).json({ error: 'Falta uid.' });
        var disabled = b.disabled !== false;
        await admin.auth().updateUser(b.uid, { disabled: disabled });
        res.json({ ok: true, disabled: disabled });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/usuarios/rol', async (req, res) => {
    if (!(await requireSuperadmin(req, res))) return;
    try {
        var b = req.body || {};
        if (!b.uid || !b.rol) return res.status(400).json({ error: 'Faltan uid y/o rol.' });
        var validos = ['superadmin', 'admin', 'editor', 'lector', 'posesiones'];
        if (validos.indexOf(b.rol) === -1) return res.status(400).json({ error: 'Rol inválido. Opciones: ' + validos.join(', ') });
        await admin.database().ref('roles/' + b.uid).set(b.rol);
        res.json({ ok: true, uid: b.uid, rol: b.rol });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/usuarios/reset-password', async (req, res) => {
    if (!(await requireSuperadmin(req, res))) return;
    try {
        var b = req.body || {};
        if (!b.uid || !b.password) return res.status(400).json({ error: 'Faltan uid y/o password.' });
        if (b.password.length < 6) return res.status(400).json({ error: 'La contraseña debe tener al menos 6 caracteres.' });
        await admin.auth().updateUser(b.uid, { password: b.password });
        res.json({ ok: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

/* ═══════════════════════════════════════════════════════════════════════
   TABLERO DE FINAL DE OBRA
   Sólo dos cosas: avisarle por mail al responsable de un pendiente, y un
   diagnóstico para saber por qué no anda cuando no anda.
   ═══════════════════════════════════════════════════════════════════════ */

app.get('/final-obra/diag', function(req, res) {
    res.json({
        ok: true,
        cuentaReconocida: req.obraEmail || null,
        apiKeyDelTablero: !!_OBRA_API_KEY,
        listaDeHabilitados: _OBRA_PERMITIDOS.length ? _OBRA_PERMITIDOS.length + ' mail(s)' : 'sin configurar (entra cualquier cuenta del proyecto)',
        gemini: !!process.env.GEMINI_API_KEY,
        mail: mailBotConfigurado()
    });
});

// Avisarle a alguien que le quedaron pendientes. Usa el mismo SMTP que las
// alertas de vencimientos, así no hay una casilla más que configurar.
app.post('/final-obra/avisar', async (req, res) => {
    // Manda mails a cualquier destinatario desde la casilla de RK: o es una cuenta del tablero,
    // o un rol que puede operar. Con el token compartido o un `lector` no alcanza.
    if (!req._obraOk && !(await requireRol(req, res, ROL_OPERADOR))) return;
    // Primero lo que mandó el cliente: si el pedido está mal, decirle QUÉ está
    // mal, en vez de un "falta configurar el servidor" que no lo ayuda en nada.
    var b = req.body || {};
    var para = String(b.para || '').trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(para)) return res.status(400).json({ error: 'El destinatario no tiene un mail válido.' });
    var pendientes = Array.isArray(b.pendientes) ? b.pendientes.slice(0, 200) : [];
    if (!pendientes.length) return res.status(400).json({ error: 'No hay pendientes para avisar.' });
    if (!mailBotConfigurado()) {
        return res.status(500).json({ error: 'Falta configurar el mail en el servidor (MAIL_BOT_USER y MAIL_BOT_APP_PASSWORD).' });
    }

    var obra   = String(b.obra || 'Final de obra').slice(0, 120);
    var nombre = String(b.nombre || '').slice(0, 120);
    var dePart = req.obraEmail || 'el tablero';

    var lineas = pendientes.map(function(x) {
        var t = String((x && x.texto) || x || '').slice(0, 300);
        var d = String((x && x.donde) || '').slice(0, 120);
        return '• ' + t + (d ? '   [' + d + ']' : '');
    });
    var cuerpo = (nombre ? 'Hola ' + nombre + ',\n\n' : 'Hola,\n\n') +
        'Te quedaron ' + pendientes.length + (pendientes.length === 1 ? ' pendiente' : ' pendientes') +
        ' en ' + obra + ':\n\n' + lineas.join('\n') +
        '\n\nEste aviso lo mandó ' + dePart + ' desde el tablero de final de obra.\n';

    try {
        var nodemailer = require('nodemailer');
        var user = process.env.MAIL_BOT_USER, pass = process.env.MAIL_BOT_APP_PASSWORD;
        var transporter = nodemailer.createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, auth: { user: user, pass: pass } });
        await transporter.sendMail({
            from: '"' + BRAND_ALERTAS + '" <' + user + '>',
            to: para,
            replyTo: req.obraEmail || undefined,
            subject: obra + ' — ' + pendientes.length + (pendientes.length === 1 ? ' pendiente' : ' pendientes') + ' a tu nombre',
            text: cuerpo
        });
        res.json({ ok: true, enviados: pendientes.length });
    } catch (e) {
        res.status(502).json({ error: 'No se pudo mandar el mail: ' + (e && e.message ? e.message : e) });
    }
});

// ── Rol dentro de la sesión (custom claim `rol`) ──────────────────────────────
// Firebase Storage no puede leer `roles` de la base: sólo ve lo que trae la sesión. Acá se copia el rol a la
// cuenta cada vez que cambia, para que las reglas de Storage puedan pedirlo.
function _copiarRolASesion(uid, rol) {
    return admin.auth().getUser(uid).then(function(u) {
        var claims = Object.assign({}, u.customClaims || {});
        if ((claims.rol || null) === (rol || null)) return;
        if (rol) claims.rol = rol; else delete claims.rol;
        return admin.auth().setCustomUserClaims(uid, claims).then(function() {
            if (!rol) return admin.auth().revokeRefreshTokens(uid);   // le sacaron el acceso: se cierra su sesión
        });
    }).catch(function(e) { if (e.code !== 'auth/user-not-found') console.warn('[roles] no se pudo copiar un rol a la sesión:', e.code || e.message); });
}
if (admin.apps.length && process.env.SINCRONIZAR_ROLES !== 'false') {
    var _refRoles = admin.database().ref('roles');
    var _rolValido = function(s) { return ROLES_VALIDOS.indexOf(s.val()) !== -1 ? s.val() : null; };
    var _rolError = function(e) { console.warn('[roles] no se pueden seguir los cambios de rol:', e && e.message); };
    _refRoles.on('child_added',   function(s) { _copiarRolASesion(s.key, _rolValido(s)); }, _rolError);
    _refRoles.on('child_changed', function(s) { _copiarRolASesion(s.key, _rolValido(s)); }, _rolError);
    _refRoles.on('child_removed', function(s) { _copiarRolASesion(s.key, null); }, _rolError);
    // Al arrancar: a quien le sacaron el rol mientras el servidor estaba apagado.
    Promise.all([_refRoles.once('value'), admin.auth().listUsers(1000)]).then(function(r) {
        var roles = r[0].val() || {};
        r[1].users.forEach(function(u) { if ((u.customClaims || {}).rol && ROLES_VALIDOS.indexOf(roles[u.uid]) === -1) _copiarRolASesion(u.uid, null); });
    }).catch(_rolError);
}

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`RK Backend (AFIP + Belvo + Prometeo + WhatsApp + MailBot) corriendo en puerto ${PORT}`));
