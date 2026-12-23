# CLAUDE.md — Documentación, escribanía y contable (`documentacion/`)

Contexto técnico de este módulo. Para el resto del sistema ver el `CLAUDE.md` de la raíz.

## Qué es

`documentacion/index.html` es un **repositorio de papeles por obra**: escrituras en PDF, planillas de Excel, boletos, posesiones, movimientos de fondos, documentación contable. Un solo archivo HTML, JavaScript vanilla sin build, español (Argentina), igual que el resto del repo. Se llega desde «¿A dónde entrás?» (`MODULOS.documentacion` en el `index.html` de la raíz).

## El proyecto de Firebase es el MISMO que el del sistema ⚠️

A diferencia de `obra/` y `final-obra/`, que tienen proyecto propio a propósito, éste usa `modo-prueba-bb8c2` (Sistema RK). El razonamiento que separó a `obra/` —no darle cuenta del sistema a un capataz, porque `empresas` se lee con cualquier rol y eso le abriría la contabilidad— **no aplica acá**: el público es el mismo que ya ve la contabilidad. Y compartir el proyecto trae tres cosas gratis:

- **Las mismas cuentas y los mismos roles** (`roles/<uid>`). Nadie necesita una segunda cuenta.
- **La sesión abierta vale.** Mismo proyecto + mismo origen = el `onAuthStateChanged` ya trae al usuario, así que desde el selector de módulos se entra sin volver a loguearse.
- **El árbol de obras ya existe.** Las empresas y proyectos salen de `empresas`, el mismo nodo que usa el sistema; no hay que duplicarlo ni mantenerlo sincronizado.

## Modelo de datos

Raíz `documentacion`, partida en **dos ramas a propósito**:

```
documentacion/<empresaId>/<proyectoId>/carpetas/<id>
    { nombre, padre, creado, por, porMail }
documentacion/<empresaId>/<proyectoId>/docs/<id>
    { nombre, carpeta, etiqueta, nota, mime, ext, tam, partes, ver,
      origen, creado, por, porMail, mod, modPor,
      msItemId, msWebUrl, msSubido, msPor }

documentacion/archivos/<docId>/v/<n>/partes/<k> = "<pedazo de base64>"
documentacion/versiones/<docId>/<n> = { ver, tam, partes, creado, porMail, origen }
```

⚠️ **El contenido del archivo NUNCA cuelga del índice.** Es la lección que ya dejó el nodo `documentos` del sistema (ver «Rendimiento del arranque» en el `CLAUDE.md` de la raíz): si los adjuntos cuelgan de lo que se escucha al abrir la pantalla, entrar baja todos los PDF del proyecto y la app queda inutilizable. Acá el índice pesa unos bytes por documento y se escucha con `on('value')`; el contenido se busca **sólo** cuando alguien abre o descarga uno (`_leerArchivo`), de a un documento por vez. **Si algún día se agrega un campo al índice, que no sea el archivo.**

**Por qué va en pedazos.** Realtime Database tiene un tope por escritura y base64 infla el archivo cerca de un tercio. Partirlo en pedazos de 512 KB (`PEDAZO`) saca ese tope del medio, deja subir una escritura escaneada entera y permite mostrar el avance real de la subida. Al leer se rearman ordenando las claves **por número**, no alfabéticamente: Firebase puede devolver el nodo como objeto o como array según el caso, y `'10' < '2'` en orden alfabético rompería el archivo.

**Orden de escritura al subir:** primero los pedazos, el índice **al final**. Si la subida se corta a la mitad, el documento no aparece listado como si estuviera completo. Al borrar es al revés —primero el índice, después el archivo—: un archivo huérfano ocupando lugar es mucho menos grave que un documento listado cuyo contenido ya no existe.

## Versiones

Un documento **nunca se pisa**: cada guardado escribe la versión n+1 y la anterior queda entera. `docs/<id>.ver` apunta a la vigente, y el historial vive en `documentacion/versiones/<docId>`, que se lee **sólo** cuando alguien abre el historial — no cuelga del índice.

⚠️ El contenido de una versión sale de `_rutaPartes(docId, ver)`. Los documentos subidos **antes** de que esto existiera no tienen `ver` y su contenido está en la ruta vieja (`archivos/<id>/partes`), por eso cada registro de versión guarda su **propio `ver`** (`null` para los viejos): sin eso, restaurar una versión antigua leería de una ruta que no existe. Los documentos nuevos nacen con `ver: 1` y nunca usan la ruta vieja.

`_guardarVersion(id, blob, origen)` es el único camino para cambiar el contenido de un documento, y lo usan tanto el ida y vuelta con Excel como «Restaurar». Restaurar **no borra nada**: copia el contenido de la versión elegida como una versión nueva, así el historial queda lineal y siempre se puede volver.

## Editar planillas de verdad — dos talleres, una sola mecánica

El sistema **sigue siendo el dueño del archivo**; Drive o OneDrive son un taller prestado. Se sube la planilla, la edita el editor de afuera, y al volver se trae y se guarda como versión nueva. El botón «Excel» aparece sólo en `xlsx/xlsm/xls/csv` y sólo con permiso de edición.

`_taller()` devuelve `{nombre, donde, boton, subir, bajar}` según `CFG.editor`. **Lo único que cambia entre los dos es DÓNDE se edita**: la subida, la vuelta y el guardado como versión nueva son el mismo código. El documento guarda `edItemId`/`edUrl`/`edProv`/`edSubido`/`edPor`, así se pueden traer los cambios aunque se haya cerrado la ventana o se siga desde otro equipo (`_edItem(d)` lee además el nombre viejo `msItemId`, de cuando el único camino era Microsoft).

### Doble clic: se abre directo y vuelve solo (v9)

Doble clic (o «Abrir en Google»/«Abrir en Excel» del menú) en una planilla, con permiso de edición, llama a `abrirPlanilla(id)`: sube la copia y la abre en otra pestaña **sin ventana de pasos** (`editarEnExcel`, el modal viejo de tres pasos, quedó sin usar). Si ya hay una copia de la persona de **esa misma versión** (`edVerSis === ver`) se reabre `edUrl` sin subir. Al volver a la pestaña del sistema (`visibilitychange`/`focus`, como mucho cada 15 s) `_revisarCopias()` mira la **huella** de cada copia (`_taller().marca`: `md5Checksum` en Drive, `cTag` en OneDrive) y, si cambió respecto de `edMarca`, la trae con `_guardarVersion` y actualiza `edMarca`/`edVerSis`. Reglas que cuidar:

- **Nunca abre una ventana de permiso sin un clic**: sólo revisa si el token está vigente (`_taller().listo()`). Sin token, «Traer cambios ahora» del menú del archivo lo pide con ese clic (`traerCambiosAhora` → `_revisarUna(id, true)`, que también trae copias viejas sin `edMarca`).
- **Ventanas emergentes**: con token vigente la pestaña se abre en blanco DENTRO del doble clic y después se le pone la dirección; si hubo que pedir permiso, esa ventana se lleva el gesto y una segunda la bloquearía el navegador, así que se muestra un modal con el botón para abrir.
- Sólo revisa copias de **esa persona y ese proveedor** (`_copiaMia`). La marca nueva se **reserva con una transacción** antes de bajar el archivo (con el sistema abierto en dos pestañas sólo una guarda la versión) y si el guardado falla se devuelve la marca anterior.
- Mientras se edita en Google, cada vuelta a la pestaña con cambios guarda una versión: es lo pedido («que vuelva solo») y las versiones no pisan nada.
- Un PDF que la persona guarde a mano en la carpeta de trabajo **no se ve** con `drive.file` (sólo da acceso a lo que creó esta app): traerlo solo pediría un permiso más amplio de Drive.

Prueba: `t2` (21 chequeos con un taller de mentira: sube y abre, sin cambios no guarda, vuelve solo como versión nueva, no repite, 15 s entre revisiones, sin permiso no revisa, reabre la copia sin subir, «Traer cambios ahora», versión nueva → copia nueva, botón cuando hubo que pedir permiso, no toca copias ajenas).

### `editor: 'google'` — Drive / Hojas de cálculo (el activo)

Sheets abre un `.xlsx` en **modo Office**: lo edita y lo guarda en ese mismo formato, **sin convertirlo**, así que va y vuelve `.xlsx`. No necesita licencia paga. La fidelidad es buena pero no es Excel: en planillas con macros o formato muy armado puede haber diferencias.

El permiso es `drive.file`, que da acceso **sólo a los archivos que esta app crea o que la persona abre con ella** — no ve el resto del Drive de nadie. Como consecuencia, buscar la carpeta de trabajo con `files.list` sólo puede encontrar la que creamos nosotros, que es justo lo que queremos: no hay forma de meterse en una carpeta homónima de la persona.

El **ID de cliente sale de `global/config/googleClientId`**, el mismo que ya usa la lectura de Gmail: un solo lugar donde cambiarlo. La subida es `multipart/related` armada a mano (`FormData` no sirve, Drive pide ese formato puntual). `_gCarpetas` cachea ruta→id para no re-buscar la carpeta en cada subida.

**Lo que hay que hacer una vez en Google Cloud**, en el mismo proyecto de ese client ID: habilitar la **Google Drive API**; agregar `.../auth/drive.file` a la pantalla de consentimiento; y si la app está en modo «Prueba», sumar como usuarios de prueba a quienes vayan a editar.

### `editor: 'microsoft'` — Excel para la web

Mejor fidelidad: lo edita Excel, así que fórmulas, formato, gráficos y tablas dinámicas quedan idénticos. **Necesita licencia de Microsoft 365 de empresa** — con una cuenta personal gratuita no edita.

**El permiso de Graph sale del MISMO login con Microsoft que ya usa el sistema** (`OAuthProvider('microsoft.com')`), pidiendo además el scope `Files.ReadWrite`. Así no hace falta un segundo registro de app ni un segundo login, y el tenant se lee del mismo lugar (`localStorage rk_ms_tenant`, que el sistema cachea de `global/config/msTenant`).

Dos cosas a respetar en `_graphToken()`:

- Si la cuenta **ya** tiene Microsoft vinculado hay que **reautenticar**; vincular de nuevo da `auth/provider-already-linked`. Si no lo tiene, se **vincula** —igual que hace el sistema— para no duplicar el uid y perder el rol. El estado del vínculo puede no ser el que creíamos (se vinculó desde otro dispositivo), así que ante ese error se prueba una vez por el otro camino.
- **Firebase no devuelve refresh token del proveedor.** El token de Graph dura lo que dura: se guarda en memoria con su vencimiento, se vuelve a pedir al vencer, y si Graph igual contesta 401 se descarta y se reintenta **una** vez. No intentar guardarlo en `localStorage`: es un token de acceso a los archivos de la persona.

`_msSubir` manda de una los archivos de menos de 4 MB y por **sesión de carga** los más grandes, que es lo que pide Graph. `msItemId` queda guardado en el documento, así se pueden traer los cambios aunque se haya cerrado la ventana o se siga desde otro equipo.

**Lo que hay que hacer una vez en Entra** (el mismo registro de app que ya usa el botón «Continuar con Microsoft»): Permisos de API → Microsoft Graph → delegados → `Files.ReadWrite` y `offline_access`, y después **conceder consentimiento de administrador**.

## Archivos en Firebase Storage (v10)

El contenido puede ir a **Cloud Storage** en vez de a la base: el GB cuesta unas 200 veces menos (5 GB sin cargo en buckets de `us-central1`/`us-east1`/`us-west1`) y no hay que partir ni pasar a base64. **El índice sigue en la base** (docs, carpetas, versiones). Ruta: `documentacion/<docId>/v<n>` (n = número de versión).

- **Interruptor:** `global/config/docuStorage` (`true` = los archivos NUEVOS y las versiones nuevas van a Storage). Se escucha con `on('value')` → `_usaStorage`. Se prende desde 🔧 → «Dónde se guardan los archivos» (sólo superadmin/admin), y el botón se habilita recién después de **Probar Storage** (sube, lee y borra un archivo chiquito). Apagado, todo funciona como antes.
- **Leer no depende del interruptor:** cada documento y cada registro de versión dice dónde está su contenido con `sto: 1`. `_leerArchivo` mira `d.sto`; `_blobDeVersion(id, n, reg)` mira `reg.sto` (ahora recibe el número de versión `n`, que es el nombre del objeto en Storage). Así conviven los dos lugares durante la mudanza.
- **Mudanza** (`pasarAStorage`): recorre las obras de a un proyecto (nunca lee la raíz `documentacion`, que traería todo el contenido), copia la versión vigente y las anteriores, **verifica que se pueda leer** y recién ahí marca `sto: 1`. No borra nada; se puede repetir (saltea lo ya copiado). **Liberar la base** (`liberarBase`) borra `documentacion/archivos/<id>` sólo si la vigente y todas las anteriores tienen `sto` y la vigente se lee de Storage.
- **Borrar un documento** anota primero qué versiones están en Storage (de `versiones/<id>`) y después de borrar el índice borra esos objetos.
- **Reglas de Storage** (`storage.rules` en la raíz del repo, se pegan a mano en Firebase → Storage → Reglas): Storage no puede leer `roles` de la base, así que piden sesión iniciada y dejan **leer por ruta exacta (`get`), nunca listar**; el id del documento sale del índice, protegido por rol. Tope 1 GB por objeto desde v20 (igual que `maxMBStorage` en config.js).
- **CORS:** leer el archivo desde el navegador (`getDownloadURL` + `fetch`) necesita CORS en el bucket: `documentacion/storage-cors.json`, aplicado con `gsutil cors set storage-cors.json gs://modo-prueba-bb8c2.firebasestorage.app` (Cloud Shell). Sin eso `_leerSto` falla con un mensaje que lo dice.

Prueba: `t3` (38 chequeos con un Storage de mentira: apagado va a la base, prueba que falla por reglas y que anda, prender, subir y versionar en Storage, leer versiones de los dos lugares, mudanza con un documento sin contenido, repetir no duplica, liberar, borrar quita de Storage, apagar).

## Diagnóstico (🔧)

Hace **las mismas operaciones que la app** —leer `empresas`, leer el índice de la obra, escribir y borrar, y revisar el editor de planillas— y dice cuál falló. Existe porque «permiso denegado» a secas no distingue entre *falta publicar la rama de reglas* y *esta cuenta no tiene rol*, que se arreglan en lugares distintos; y porque Firebase, cuando falta la rama, **no falla con estrépito**: niega todo y la pantalla se ve vacía, como ya pasó con `cajaDiaria`. Si algo falla, muestra la rama de reglas lista para copiar. `_esPermiso()`/`_txtError()` traducen el `PERMISSION_DENIED` crudo en el resto de la pantalla.

## Varias personas a la vez

El índice se escucha con `on('value')`: lo que sube uno aparece solo en la pantalla del otro, sin recargar. Cada documento y cada carpeta es un nodo con su propio id y se escribe **por ruta puntual** (`update()` de los campos editables, nunca `set()` de la colección entera), mismo criterio que `_colPersist` en el sistema: dos personas trabajando al mismo tiempo no se pisan.

## Permisos

Los mismos del sistema. Hace falta tener rol en `roles/<uid>` para entrar —estar autenticado no alcanza— y ser `superadmin`/`admin`/`editor` para subir, renombrar o borrar; un `lector` ve y descarga. Las reglas del servidor exigen lo mismo (rama `documentacion` en `database.rules.json`): esconder los botones solo no sería un control de seguridad.

⚠️ **Esa rama hay que publicarla a mano** en Firebase → Realtime Database → Reglas. El archivo del repo no se aplica solo. Sin ella Firebase niega todo **en silencio** y el módulo abre vacío sin dar ningún error — el mismo problema que ya pasó con `cajaDiaria`.

## Cómo se ve: una ventana del Finder

La pantalla se maneja como una carpeta del Finder de la Mac (pedido de Emi, 16/12/2026), con el estilo «Estudio» del sistema (papel gris cálido, líneas finas, esquinas casi rectas, azul `#1F49D6`, IBM Plex). Es **sólo presentación**: datos, rutas, subida en pedazos, versiones y permisos no cambiaron, y cada acción termina en las funciones de siempre (`abrirDoc`, `bajarDoc`, `borrarDoc`, `moverCarpeta`, `moverDoc`, `_guardarVersion`…).

- **Barra lateral:** árbol de carpetas (se pliega con ▶/▼, `localStorage docu_cerradas`; la carpeta abierta siempre queda a la vista) y **Etiquetas** con su punto de color. Una etiqueta junta los documentos de **todo el proyecto**, como en el Finder. Los colores salen de `colorEti`: las etiquetas de `config.js` en orden, las demás por hash del nombre, así cada una conserva su color.
- **Barra de herramientas:** atrás/adelante (`hist`/`histPos`, se reinicia al cambiar de obra), título de la carpeta, vista **Íconos/Lista** (`docu_vista`), menú ⚙ de acciones, «Subir» y buscador.
- **Contenido:** las subcarpetas **primero** y después los documentos. En íconos, carpeta grande y hoja con la extensión; en lista, columnas ordenables con clic (`docu_orden`). Abajo la barra de ruta y cuántos elementos hay.
- **Clic selecciona, doble clic o Enter abre.** En pantallas táctiles (`pointer:coarse`) un toque abre. La selección se marca cambiando clases (`marcarSel`), **sin repintar**: si se repintara entre los dos clics el doble clic caería en otro elemento.
- **Menú de acciones** (`abrirMenu`): clic derecho, mantener apretado en el celular o el botón ⚙. Abrir, Descargar, Obtener información (`infoDoc`/`infoCarpeta`; la de documento es lo que antes era ✎ y para un lector es sólo lectura), Renombrar, Mover a… (usa `_motivoNoMover(dest, m)`, la misma regla que arrastrar), Versiones, Borrar y los puntos de etiqueta. Sin selección: nueva carpeta, subir, vista y orden. Un lector ve sólo lo que no modifica.
- **Atajos:** Enter abrir, Espacio vista rápida, F2 renombrar, Ctrl/⌘+I información, Supr o ⌘⌫ borrar, Retroceso o ⌘↑ subir de carpeta, Alt+←/→ atrás/adelante, flechas para moverse. No se usa Ctrl+Shift+N porque Chrome lo toma para la ventana de incógnito.
- **Nueva carpeta** se crea donde se está y queda **seleccionada**, sin entrar (como en el Finder). No deja repetir nombre en el mismo lugar.
- **Arrastrar** también funciona dentro de la ventana: un documento o una carpeta se suelta sobre una carpeta de la ventana o de la barra lateral; archivos de la compu soltados sobre una carpeta de la ventana van a esa (el cartel dice cuál), y en el fondo van a la carpeta abierta.
- No hay «Duplicar» ni «Comprimir»: duplicar copiaría el contenido entero en la base, que es justo lo que se cuida.

## Detalles que conviene respetar

- **Los PDF no se recomprimen.** Las imágenes de más de 1 MB sí se achican (`_achicarImagen`, canvas a 2200 px y JPEG 0.84), porque una foto de celular pesa de más para lo que es. Un PDF no se toca: una escritura recomprimida pierde legibilidad y eso en un documento legal no se puede hacer. Si pasa el tope (`maxMB` en `config.js`, hoy 20) se rechaza con el peso y el tope en el mensaje, en vez de subir algo degradado.
- **Arrastrar archivos y carpetas** (`_soltar` → `_recorrer` → `prepararSubida` → `subirVarios`). Se suelta sobre la ventana (va a la carpeta abierta), sobre una carpeta de la ventana o sobre una carpeta del panel izquierdo (va a esa). Una carpeta soltada se copia con su estructura: `_asegurarCarpetas` crea las subcarpetas antes de subir, madres primero, y **reusa** la que ya exista con el mismo nombre bajo el mismo padre (`_hijaLlamada`, sin distinguir mayúsculas ni tildes), así volver a soltar una carpeta no la duplica. Un archivo que ya está en esa carpeta con el mismo nombre y peso (`tam` o `tamOrig`, por las fotos achicadas) se saltea. Los que pasan el tope (salvo imágenes, que se prueban achicadas), los vacíos y los ilegibles se listan en pantalla antes y después; los ocultos y del sistema (`.DS_Store`, `Thumbs.db`, `desktop.ini`, `~$…`, carpetas que empiezan con punto) se ignoran. Con carpetas, más de 10 archivos o algo salteado se pide confirmar; pocos archivos sueltos suben directo. ⚠️ `webkitGetAsEntry()` hay que llamarlo **dentro** del evento `drop` (después el navegador vacía `dataTransfer`), y `readEntries` entrega de a tandas: se llama hasta que vuelve vacío. El destino se fija al soltar y viaja como parámetro a `subirUno`: cambiar de carpeta durante la subida no la desvía. `window` previene el drop fuera de las zonas para que el navegador no abra el archivo y saque a la persona de la pantalla.
- **Mover arrastrando** (`moverArrastrando`, `_motivoNoMover`). Una carpeta del árbol se arrastra sobre otra (o sobre «Todo el proyecto») y sólo cambia su `padre`: lo que tiene adentro la acompaña sin tocarse. Un documento o una carpeta de la ventana se arrastra sobre una carpeta del árbol o de la ventana. No se deja soltar una carpeta dentro de sí misma o de una hija (`_estaDentroDe`; armaría un ciclo y desaparecería del árbol), donde ya está, ni al lado de otra con el mismo nombre. Mover una carpeta pide confirmar (dice cuántos documentos y subcarpetas se lleva); un documento se mueve directo. El arrastre interno no lleva `Files`, así que no se cruza con la subida; `_mueve` se limpia en `dragend` y en cualquier `drop`, porque el árbol se rearma con cada cambio de la base y la fila de origen puede desaparecer en el medio.
- **Buscar sale de la carpeta.** Dentro de una carpeta se ve lo de esa carpeta; apenas se escribe algo en el buscador se busca en **todo el proyecto**. Si no, habría que acordarse en qué carpeta quedó el papel, que es justo lo que uno no recuerda.
- **El contador de cada carpeta suma lo de sus hijas** (`cuentaEn`, recursivo). Sin eso una carpeta madre aparecería vacía cuando todo está adentro de sus subcarpetas.
- **No se borra una carpeta con cosas adentro.** Se avisa cuántos documentos y subcarpetas tiene y se pide vaciarla primero: un borrado en cascada acá se lleva escrituras.
- La última obra elegida se recuerda en `localStorage docu_obra`, por equipo.
- `sw.js` tiene su propia constante `CACHE` (`documentacion-vN`) y su alcance es sólo esta carpeta. Firebase y Google van siempre por red, nunca por caché.

### Se prende solo y tope más alto (v11)
- Mientras `global/config/docuStorage` no tiene valor, la primera vez que entra un admin o superadmin se corre `probarStorage()` callado. Si sube, lee y borra bien, se escribe `true` con una transacción (sólo si sigue sin valor) y avisa. Si falla (bucket, reglas o CORS todavía no listos) no dice nada y todo sigue en la base. «Volver a la base» deja `false` y no se vuelve a probar solo.
- El tope por archivo depende del destino: `maxMB` (20) a la base, `maxMBStorage` (100) a Storage. `_topeMB()` / `_topeBytes()`.


### Obras livianas (v12)
Al abrir, Documentación lee SÓLO los nombres de empresas y proyectos por REST
con `shallow` (`_leerObrasLiviano`), igual que `_leerEmpresasLiviano` del
sistema. Nunca `db.ref('empresas').once(...)`: ese nodo pesa cientos de MB, se
bajaba entero en cada apertura y, mientras duraba, trababa toda escritura de la
página (crear carpetas, subir, borrar) porque la base usa una sola conexión.
Si el REST falla por algo que no es permiso, se cae a la lectura vieja.

### Borrar sin confirm() (v13)
Borrar carpeta y borrar documento preguntan con `preguntar()` (modal propio),
no con `confirm()`: si el navegador bloqueó los diálogos de la página,
`confirm()` devuelve false sin mostrar nada y borrar «no hacía nada». Una
carpeta SIN documentos se borra de una vez con sus subcarpetas vacías (una sola
escritura `update` con nulls); con documentos adentro sigue sin borrarse.
Si la base tarda más de 8 s, se avisa.

### Lectura de carpetas soltadas con avance (v14)
- `_soltar` muestra la caja de progreso mientras recorre lo soltado, con la cuenta de archivos y carpetas leídos (se repinta cada 250 ms como mucho). Una carpeta grande tarda y antes parecía trabada.
- `_leyendo` evita que un segundo drop arranque mientras se lee el primero.
- Si la lectura falla, se cierra la caja y se avisa el error (antes quedaba en silencio).

### Carpetas por tandas e índice (v15)
- `_indice()` arma una vez hijas por madre, nombre→id, documentos por carpeta y totales; se rehace cuando cambian `carpetas` o `docs` (o con `_idxSucio`). `hijasDe`, `cuentaEn`, `_hijaLlamada` y `_yaEsta` lo usan. Antes cada pintada era cuadrática y con ~1500 carpetas crear cada una tardaba segundos.
- Los listeners de la base pintan con `_pintarPronto()` (30 ms, o 1,5 s durante una subida). `pintar()` directo sigue pintando al instante.
- `_asegurarCarpetas` arma los ids localmente (completa las madres que falten) y escribe de a 300 con un `update`, con avance «Creando carpetas… X de N».
- Prueba: t8.cjs (2191 carpetas, re-soltar no duplica, 40 archivos en sus hojas).

### Seguir usando el sistema mientras sube (v16)
- Durante una subida, la caja de progreso muestra «Podés seguir usando el sistema en otra pestaña» con un botón que abre `../` en pestaña nueva. Al leer lo soltado no aparece.
- «← Módulos» (`#aModulos`) durante una subida o lectura abre el sistema en otra pestaña en vez de salir.
- `beforeunload` pregunta antes de cerrar o recargar mientras `_subiendo` o `_leyendo`.
- Una página web no puede seguir subiendo con la pestaña cerrada: la subida vive en la pestaña de Documentación.
- Prueba: t9.cjs.

## Subidas grandes (v17)
- El 21/12 una subida de 22.373 archivos quedó colgada en el 10.011: el `put` de Storage nunca avanzó (compu suspendida o corte de red) y la cola esperaba cada archivo sin límite.
- `_subirSto` cancela y rechaza si pasan `_STO_QUIETO` (90 s) sin avance; cada avance reinicia la cuenta. La escritura del índice tiene el mismo tope (`_conTope`).
- `subirVarios` sube `_SUBIR_A_LA_VEZ` (4) archivos a la vez. Un archivo trabado se reintenta una vez; si vuelve a trabarse queda en el resumen final y la cola sigue.
- Mientras sube pide `navigator.wakeLock` (pantalla prendida) y lo suelta al terminar.
- Retomar: volver a soltar las mismas carpetas en el mismo destino; `prepararSubida` saltea lo que ya está (mismo nombre y peso).

## Nombres completos (v18)
- Los nombres de carpetas y documentos ya no se cortan con «…»: en la barra lateral, en íconos y en lista pasan a otra línea.
- La barra lateral se ensancha arrastrando el tirador (#tirador, entre 200 y 700 px). El ancho se guarda en localStorage (`docu_anchoArbol`). Con doble clic vuelve a 300 px.

## Control de lo subido (v19)
- La ventana antes de subir trae un «Control por carpeta»: por cada carpeta de primer nivel (o la de adentro, si se soltó una sola), cuántos archivos hay en la compu, cuántos ya están en la nube, cuántos faltan y cuántos no se pueden subir. Los que ya están se cuentan, no se listan uno por uno.
- Botón **Verificar** (input `webkitdirectory`): elige una carpeta de la compu y abre el mismo control sin subir nada; «Subir los que faltan» sube sólo lo que no está. Si la carpeta elegida se llama como la abierta (y no tiene una hija con ese nombre), se compara contra la abierta.
- Rutas largas: si Windows no deja leer el archivo (más de 260 letras), el navegador no puede abrirlo ni renombrarlo en el disco. El sistema explica que hay que mover o acortar la carpeta en la compu. El nombre en la nube no influye (Storage guarda por id).

## Lista de lo que falta y tope de 1 GB (v20)
- La ventana de subida/Verificar lista cada archivo que falta o no se puede subir, con su ruta entera, agrupado por motivo (faltan subir, muy pesados con su peso, ruta muy larga, vacíos, otros). Botones «Descargar la lista» (control-documentacion.txt) y «Copiar la lista».
- Tope por archivo en Storage: 1 GB (`maxMBStorage` 1024 y `storage.rules`). Las reglas de la consola tienen que publicarse con el mismo tope antes que la página, si no Storage rechaza los grandes.

## Google sin elegir cuenta cada vez (v21)
- `_googleToken` muestra el selector de cuenta sólo la primera vez. Guarda la cuenta que dio el permiso (Drive `about.user.emailAddress`) en localStorage `docu_gCuentaOk`, y después pide el permiso con `prompt: ''` + `login_hint` (la ventanita de Google se abre y cierra sola). Si falla en silencio, borra la marca y la próxima vez vuelve el selector.
- El permiso (~50 min) se guarda en sessionStorage `docu_gTok`: recargar la pestaña no lo vuelve a pedir.
- Los links a Hojas de cálculo llevan `authuser=<cuenta>` (`_conCuenta`) para que Google no pregunte con qué cuenta abrir cuando hay varias abiertas.

## Planillas: se ven adentro, sin Google (v22)
- Doble clic (o «Abrir») en un .xlsx/.xls/.csv abre `verPlanilla`: lee el archivo con SheetJS (cdn.sheetjs.com, se carga la primera vez) y lo muestra como tabla, con una solapa por hoja. No pide permisos de Google.
- Muestra hasta 3000 filas por hoja (achica `!ref` un momento y lo restaura) y avisa si hay más. Los links de celdas quedan sólo si son http(s).
- «Abrir en Google» (en el visor y en el menú) sigue el camino de antes (`abrirPlanilla`), que es el único que pide permiso.

## Editar en el Excel de la compu (v23)
- «Editar en Excel de la compu» (visor de planillas y menú, sólo si existe `showDirectoryPicker`: Chrome/Edge de escritorio) guarda la planilla en una carpeta que se elige una vez (handle guardado en IndexedDB `docu_excel/kv/carpeta`; el permiso se vuelve a pedir una vez por sesión).
- `_vigilados[docId]` guarda el file handle; `_revisarExcels` cada 4 s mira `lastModified`/`size` y, cuando cambió y quedó igual dos vueltas seguidas (Excel guarda en varios pasos), llama a `_guardarVersion(id, f, 'excel-compu')`.
- Funciona sólo con la pestaña abierta: `beforeunload` avisa mientras haya planillas en uso. Al recargar se deja de mirar (hay que volver a tocar «Editar»). Si ya se está editando, no se vuelve a escribir el archivo.
