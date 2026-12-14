# OT-032 — Diagnóstico de rendimiento del POS (paso 1)

- Fecha: 2026-12-12. Rama: `perf/OT-032-rendimiento-pos`. Sin cambios en el código del producto.
- Build: `npm run tauri build -- --no-bundle` (EXIT 0, 6 min 55 s) → `src-tauri\target\release\ferre-pos.exe`, lanzado con `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222`.
- Base: la base local de QA (16,026 productos, Sucursal Norte y Sur), sin reiniciar.
- Usuarios: cajera de Norte (Lucía Prueba Cajera Norte) para el POS; ADMIN Norte (Andrés Prueba Norte) para la cancelación.
- Arnés: `qa-e2e/` (Playwright 1.66 por CDP).
  - Scripts: `pasos/OT032-medir-carrito.mjs`, `OT032-ajustable.mjs` y `OT032-continuar.mjs`.
  - Análisis: `analizar-perfil.mjs` y `analizar-llamadores.mjs`.
  - Datos crudos: `qa-e2e/capturas/2026-12-12/OT032-tiempos.json`, `OT032-corrida.log` y `OT032-perfil-renglon40.cpuprofile`.

## 1. Método

- **Tiempo de agregado.** Se mide dentro de la página. t0 es el `keydown` de Enter (o de la flecha + Enter al elegir una sugerencia). t1 es el primer cuadro (`requestAnimationFrame`) en el que el contador "N artículos" llega a N. El contador se lee con `textContent` de un nodo en caché, para no forzar *layout*.
- **Escaneo.** El EAN de 13 dígitos se teclea a 8 ms por carácter más Enter. Cada renglón es un producto distinto.
- **Texto.**
  - Se teclean 24 caracteres de la descripción a 70 ms por tecla, por encima del umbral de 50 ms del lector, para que no lo trate como escaneo.
  - "Sugerencias" mide desde el último `keyup` hasta que la lista tiene opciones.
  - "Agregar" mide desde Enter sobre la opción correcta hasta que aparece el renglón.
- **Repeticiones.** Tres por medición; se informa la mediana. Por repetición:
  - F8 vacía el carrito.
  - Se agregan 51 renglones: escaneo en los renglones 1, 10, 20, 30, 40 y 50; texto en el renglón siguiente (2, 11, 21, 31, 41 y 51); escaneo de relleno en los demás.
- **F4.** Se mide desde el `keydown` de F4 hasta que el diálogo "Cobrar venta" está visible. Se mide justo después del escaneo de los renglones 10, 30 y 50 y se sale con "Cancelar". El carrito se conserva y no se cobra.
- **Conteo de `invoke`.** Se cuentan por CDP (`Network.requestWillBeSent`, POST a `ipc.localhost/<comando>`), sin tocar el código. El contenido de cada búsqueda se leyó con `Network.getResponseBody`.
- **Perfil.**
  - Se usó `Profiler` de CDP con muestreo de 200 µs, más `Performance.getMetrics` antes y después, en el escaneo que agrega el renglón 40 (repetición 1).
  - Las posiciones minificadas se tradujeron a archivo:línea con un build de Vite con mapas de fuente, generado en la carpeta temporal de la sesión (fuera del repo).
  - Los nombres de chunk de ese build coinciden con los del release (`NuevaVenta-Bc2dblLi.js`, `react-vendor-DnaXUZEs.js` y `mui-vendor-D7BfzPPc.js`), por lo que la traducción es exacta.
- **Los tiempos de dev no se tomaron igual.**
  - En el informe QA (`C10-carrito-grande.mjs`) el tiempo contaba desde la primera tecla e incluía el tecleo, con sondeo cada 100 ms.
  - Por eso la tabla añade una columna estimada "desde la primera tecla" en release: 12 intervalos de tecla × su mediana + Enter→renglón.

## 2. Tiempos: dev (informe QA) contra release (medianas de 3)

| Medición | Dev (informe QA) | Release: Enter → renglón | Release: desde la primera tecla (est.) | Llamadas `invoke` en release |
|---|---|---|---|---|
| Escaneo EAN, carrito vacío (renglón 1) | 4,460 ms (QA-21); 5,655 ms (C10 r1) | **55 ms** (55, 48; 1 truncado, ver §4.3) | ≈ 450 ms | 1 `buscar_productos_por_sucursal` + 1 `obtener_foto_producto` |
| Escaneo, renglón 10 | 22.7 s (C10 r10) | **140 ms** (140, 126, 145) | ≈ 1.1 s | 1 búsqueda |
| Escaneo, renglón 20 | 16.6–30.9 s (r19–r22) | **133 ms** (133, 125, 136) | ≈ 1.1 s | 1 búsqueda |
| Escaneo, renglón 30 | 33–45 s (r28–r31) | **137 ms** (132, 137, 172) | ≈ 1.1 s | 1 búsqueda |
| Escaneo, renglón 40 | 58.3 s (C10 r40) | **142 ms** (178, 141, 142) | ≈ 1.2 s | 1 búsqueda |
| Escaneo, renglón 50 | no se llegó (QA-25) | **147 ms** (163, 147, 140) | ≈ 1.2 s | 1 búsqueda |
| Texto, renglón 2: sugerencias / agregar | 15.2 s (r3, total) | 291 ms / **69 ms** | — | 1 búsqueda por consulta (debounce 300 ms) |
| Texto, renglón 11 | 46.7 s (r12, total) | 417 ms / **133 ms** | — | |
| Texto, renglón 21 | 51.3 s (r21, total) | 414 ms / **125 ms** | — | |
| Texto, renglón 31 | "NO AGREGADO" (r30) | 405 ms / **123 ms** | — | |
| Texto, renglón 41 | "NO AGREGADO" (r42, 99.6 s) | 453 ms / **143 ms** | — | |
| Texto, renglón 51 | — | 463 ms / **160 ms** | — | |
| Intervalo entre teclas en la búsqueda (tecleo a 8 ms) | no medido | 33 ms (vacío) → 78 (10) → 81 (20) → 79 (30) → 88 (40) → 90 ms (50) | — | 0 |
| Búsqueda "ajustable 15" (último `keyup` → respuesta) | sin opciones (QA-24) | **278 ms** (288, 266, 278), 0 resultados, sin mensaje | — | 1 búsqueda (≈7 ms en backend) |
| Control "llave ajustable" | ≈1.1–1.5 s | 299 ms, 2 resultados | — | 1 búsqueda |
| **F4 con 10 renglones** | — | **123 ms** (123, 160, 115) | — | **10** `buscar_productos_por_sucursal` (10, 10, 10) |
| **F4 con 30 renglones** | — | **189 ms** (181, 275, 189) | — | **30** (30, 30, 30) |
| **F4 con 50 renglones** | — | **319 ms** (258, 368, 319) | — | **50** (50, 50, 50) |
| F4 con 2 renglones y precio bajo costo | 12.9 s (QA-27, C11g) | no repetido | — | — |
| Cancelación: "Continuar" del motivo → "Autorizar cancelación" | 10.0–10.7 s (QA-46) | **38 ms** (36, 38, 38) | — | 0 |

Lectura:

- **Release cumple los objetivos de OT-032.**
  - El renglón 50 se agrega en 147 ms por escaneo y 160 ms por texto, contra el objetivo de menos de 300 ms.
  - El escaneo con el carrito vacío toma 55 ms, contra el objetivo de menos de 500 ms.
- **QA-25 (58–99 s) no se reproduce en release.** La pendiente sí existe: Enter→renglón pasa de 55 a 147 ms entre el carrito vacío y 50 renglones.
  - El costo que más crece es **el de cada tecla en el campo de búsqueda**, que se nota más: 33 ms vacío y 88–90 ms con 40–50 renglones.
  - Con un lector o con tecleo humano, escribir un código de 13 dígitos cuesta ≈ 1.2 s de hilo principal con 40 renglones.
  - En dev (React de desarrollo con `React.StrictMode` en `src/main.tsx:58`, que duplica cada render, y Emotion sin optimizar) el mismo trabajo por tecla se multiplica. Eso explica los 5–99 s del informe.
- **En release no se perdió ningún producto:** 3 × 51 renglones, todos agregados.
  - Los "NO AGREGADO sin opción" de dev (QA-25) vienen de dos fallas del arnés, no del producto:
    - El tiempo de espera de 8 s del arnés para ver la opción se agotaba por la lentitud de dev.
    - 8 de los 48 productos de `fixtures/carrito-norte.json` traían espacios duros (U+00A0) copiados del CSV, que la base no tiene (ver §6).
- **F4 crece de forma lineal con el número de renglones:** una llamada `buscar_productos_por_sucursal` por renglón, ≈ 4–5 ms por renglón. Con 50 renglones sigue por debajo de 500 ms, pero esas llamadas no sirven (ver §4.2).
- **QA-46 es un falso positivo del arnés** (ver §4.4).

## 3. Perfil resumido: escaneo que agrega el renglón 40

Ventana del perfil: desde que se arma la medición hasta que aparece el renglón (13 teclas, Enter y el render final). 2,058 ms muestreados, 2,396 muestras.

`Performance.getMetrics` (delta):

| Métrica | Valor |
|---|---|
| `TaskDuration` | 2.15 s |
| `ScriptDuration` | 1.33 s |
| `RecalcStyleDuration` | 24 ms (153 recálculos) |
| `LayoutDuration` | 4.9 ms (18 *layouts*) |
| Nodos DOM | 1,963 |
| Heap | 44.7 MB |

**El costo es casi todo JavaScript, no *layout* ni estilos del navegador.**

Tiempo por categoría (tiempo propio):

| Categoría | ms | % |
|---|---|---|
| MUI + Emotion (estilos `sx`/`styled`, serialización y *hash* de CSS, `useSlot`, `InputBase`, `Select`, `OutlinedInput`, `ButtonBase`) | 713 | 34.6 % |
| Inactivo (`idle`: espera entre teclas del tecleo automatizado) | 423 | 20.6 % |
| React (*reconciliation*, `beginWork`, `commit`) | 329 | 16.0 % |
| `(program)` (nativo: eventos, *paint*, IPC) | 281 | 13.6 % |
| Código de la app (`src/`) | 202 | 9.8 % |
| `(garbage collector)` | 37 | 1.8 % |
| Otros (incluye 26 ms de `querySelectorAll` del propio arnés) | 74 | 3.6 % |

Pilas inclusivas principales:

| Función (fuente) | Inclusivo |
|---|---|
| `performWorkOnRoot` (react-dom) | 1,239 ms |
| ↳ `dispatchDiscreteEvent` → `flushSyncWork` (renders **síncronos disparados por teclas**) | 992 ms |
| ↳ `updateForwardRef` (componentes MUI) | 852 ms |
| ↳ Emotion `emotion-element` / `styled-base` | 480 / 454 ms |
| `NuevaVenta` (`src/ventas/components/NuevaVenta.tsx:766`), solo el cuerpo del componente | 200 ms |
| ↳ `formatMoney` (`src/utils/money.ts:34`), llamado desde el cuerpo de `NuevaVenta` | **178 ms** (tiempo propio) |
| `commitRoot` | 102 ms |
| `invoke` al backend (1 búsqueda, en paralelo) | ≈ 7 ms en el backend |

Atribución por sospechoso (lo que pide la orden):

| Sospechoso | ¿Pesa? | Evidencia |
|---|---|---|
| Render de React (componente completo por tecla) | **Sí, es la causa principal** | 992 ms de renders síncronos por `keydown`/`input` en 14 eventos: ≈ 70–85 ms por render con 40 renglones, contra ≈ 25 ms con el carrito vacío. |
| Estilos MUI/Emotion de las filas visibles | **Sí, es la mayor parte del costo de cada render** | 713 ms. Cada render vuelve a resolver `sx` de las 10 filas visibles, cada una con unos 12 componentes MUI (`TextField`, `Select`, `Chip`, `IconButton`, `Tooltip`, `PresentacionSelector`), más el resto de la pantalla. |
| Cálculos de precio (`resolvePrecio*`) | No en el tecleo | No aparecen en el perfil. Los `useMemo` sobre `carrito` (`NuevaVenta.tsx:1255–1440`) solo se recalculan al agregar el renglón (una vez), no por tecla. |
| Formato de dinero | **Sí, y crece con el carrito** | 178 ms en `formatMoney` (`money.ts:34`), que crea un `new Intl.NumberFormat` por llamada. Se llama para **todos** los renglones en cada render (ver §4.1). |
| Autocomplete (MUI) | Parcial | Su costo está dentro de MUI/Emotion. El input controlado `inputValue={busqueda}` (`NuevaVenta.tsx:3027`) es lo que hace que cada tecla renderice el componente entero. |
| `invoke` al backend | No | Una búsqueda por agregado, ≈ 7–24 ms en el backend (medido con `invoke` de solo lectura, ver §7). |
| Efectos | No relevantes | `commitRoot` 102 ms en total; no hay efectos costosos en la ventana. |

## 4. Causa raíz con evidencia

### 4.1 Cada tecla en "Buscar producto" re-renderiza todo `NuevaVenta` (≈ 5,000 líneas), incluidas listas O(n) del carrito completo

1. **El estado de la búsqueda vive en el componente raíz.**
   - `const [busqueda, setBusqueda] = useState('')` está en `src/ventas/components/NuevaVenta.tsx:773`.
   - El Autocomplete es controlado con `inputValue={busqueda}` (`:3027`) y `onInputChange` → `setBusqueda` (`:3028–3031`).
   - Cada `keydown`/`input` dispara un render síncrono (evento discreto) de `NuevaVenta` (`:766`) y de todo su árbol.
2. **Cada render reconstruye las 10 filas visibles del carrito** (`carritoPager.paginatedRows.map`, `:3160–3440`).
   - Ninguna fila está memoizada (no hay `React.memo` ni callbacks estables).
   - Emotion vuelve a serializar los `sx` en cada render: 713 ms del perfil.
3. **Cada render evalúa también las listas de los diálogos cerrados**, sobre **todo** el carrito.
   - Guardar cotización: `cotizacionDetallesPreview.map`, `:4234`, dentro de `<Dialog open={openCotizacion}>` (`:4131`), con 2 `formatMoney` por renglón.
   - Crear apartado: `apartadoDetallesPreview.map`, `:4425`, dentro de `<Dialog open={openApartar}>` (`:4306`), con 3 `formatMoney` por renglón.
   - Aunque el `Dialog` cerrado no monta esos hijos, la expresión JSX (y cada `formatMoney`) se evalúa en el cuerpo de `NuevaVenta`.
   - Con 40 renglones son ≈ 200 `formatMoney` por render.
   - `formatMoney` crea un `Intl.NumberFormat` nuevo en cada llamada (`src/utils/money.ts:34–42`).
   - Ese es el costo que crece con el carrito: 178 ms de tiempo propio en la ventana del perfil, ≈ 13 ms por render.
4. **Consecuencia medida.** El intervalo entre teclas pasa de 33 ms (vacío) a 88–90 ms (40–50 renglones). Enter→renglón pasa de 55 a 147 ms. En dev se amplifica (§2).

### 4.2 F4: `refreshCarritoPromociones` hace N búsquedas que no devuelven nada

- `src/ventas/components/NuevaVenta.tsx:1666–1677` hace `Promise.all` de una llamada `invoke('buscar_productos_por_sucursal', { sucursalId, query: row.productoId })` por renglón. La llama `prepararCobro` (F4).
- Medido por CDP: 10, 30 y 50 llamadas con 10, 30 y 50 renglones, en las 3 repeticiones.
- **Todas regresan `[]`.** Se leyó el cuerpo de la respuesta por CDP: por ejemplo, `query: "CSV-PROD-7506610220430"` → `[]`. Se confirmó con un `invoke` de solo lectura.
  - El backend (`src-tauri/src/lib.rs:13820–13935`, `buscar_productos_por_sucursal_blocking`) compara `codigo_barras`, `codigo_proveedor`, `clave_producto`, `descripcion` y `marca` (`:13902–13910`), **nunca `p.id`**.
  - Con los ids de este catálogo (`CSV-PROD-<EAN>`) no hay coincidencia.
- Efectos:
  - **(a)** F4 cuesta ≈ 4–5 ms por renglón sin beneficio: 123 → 189 → 319 ms.
  - **(b)** La "actualización de promociones" al cobrar **no hace nada**: el `index` queda vacío y `setCarrito` devuelve las filas sin cambios.
  - Hallazgo funcional: si una promoción empieza o termina con el carrito abierto, el cobro no lo refleja.
- **Pendiente de verificar en el paso 2:** los 12.9 s de F4 en dev (QA-27, carrito de 2 renglones) no se explican con esto, porque son solo 2 llamadas. No se repitió en release el caso de precio bajo costo.

### 4.3 Escaneos truncados: `useBarcodeScanner` mide el intervalo al atender la tecla, no al generarla

- `src/shared/hooks/useBarcodeScanner.ts:31–35` usa `Date.now()` dentro del manejador y reinicia el búfer si pasaron más de 50 ms desde la tecla anterior.
- Como cada tecla cuesta un render completo (§4.1), el intervalo atendido es ≥ 33 ms con el carrito vacío y ≥ 78 ms con 10 renglones o más.
  - **Con 1–9 renglones** (intervalos de 33–50 ms): cuando una tecla pasa de 50 ms, el búfer se reinicia a mitad del código. Al llegar Enter, el *hook* envía solo la cola del EAN (≥ 3 caracteres) y abre "Registrar producto nuevo" con un código truncado (p. ej. `6240674542`).
    - Pasó en **4 de 24 escaneos** con 1–9 renglones en la corrida final (3 repeticiones × 8 escaneos), y en 1 de 2 de la prueba piloto.
    - Captura previa: `OT032-debug.png`, que muestra solo el diálogo; la búsqueda queda detrás.
  - **Con 10 renglones o más**, el búfer nunca llega a 3 caracteres, el *hook* no actúa y el código entra por el Enter del Autocomplete (`handleAgregarDesdeBusqueda`). Por eso funciona.
- Riesgo con lector físico, deducido y **no medido con hardware**: las teclas en cola se atienden separadas por el tiempo de render. Si el foco no está en "Buscar producto" con 10 renglones o más, el código se escribe en el campo enfocado.

### 4.4 QA-46 ("Continuar" tarda 10 s) es un artefacto del arnés

- En release, "Continuar" → "Autorizar cancelación" tarda **38 ms** (36, 38, 38), sin ninguna llamada `invoke`.
- Los 10.0–10.7 s del informe vienen del propio script `qa-e2e/pasos/D04-motivo-continuar.mjs:8`, cuyo bucle de medición espera hasta 30 × 300 ms a que aparezca una alerta y solo se corta si aparece una. Este paso no muestra alertas, así que el bucle siempre se agotaba (≈ 9 s más el clic).
- Lo mismo vale para "Continuar" de cancelar apartado (D29, 10.5 s).
- **Propuesta:** reclasificar QA-46 como no reproducible. El tiempo de "Autorizar" (D05, ≈ 2.5 s en dev) sí se corta con la alerta de éxito y no está afectado.

### 4.5 QA-24 ("ajustable 15" no encuentra) se confirma en release; es de búsqueda, no de rendimiento

- **Backend.**
  - La búsqueda compara la frase completa con `p.descripcion LIKE '%ajustable 15%'` (`src-tauri/src/lib.rs:13910`, con `contains_pattern` armado en `:13832`).
  - El producto es "Llave ajustable (perico) 15' cromada", así que no hay coincidencia: 0 resultados en ≈ 7 ms.
- **UI.**
  - Con `freeSolo` (`NuevaVenta.tsx:3007`), MUI no muestra la lista vacía.
  - El `noOptionsText` "No se encontraron productos" (`:3014–3024`) nunca aparece, aunque `open` es `true`: se leyó en el *fiber* de React con `open: true` y 0 opciones.
  - El usuario no recibe ninguna respuesta.
- **Latencia.** Último `keyup` → respuesta: 278 ms, casi todo el *debounce* de 300 ms (`:895`). El backend no es el cuello de botella.

## 5. Propuesta de corrección (paso 2; no implementada)

Ordenada por impacto sobre el riesgo. Objetivo: que el costo por tecla no dependa del tamaño del carrito y que F4 no haga N llamadas.

| # | Cambio | Dónde | Impacto esperado | Riesgo |
|---|---|---|---|---|
| 1 | Sacar el campo "Buscar producto" a un componente hijo (`BusquedaProductoPOS`) que tenga su propio `busqueda`, `opcionesBusqueda`, *debounce* y búsqueda. Hacia el padre solo sube `onAgregar(producto)` / `onTextoLibre(texto)`; se expone un `ref` para F2 y para limpiar. | `NuevaVenta.tsx:773–776`, `:895`, `:1880–1962` y `:3006–3100` → nuevo archivo en `src/ventas/components/` | Una tecla deja de renderizar `NuevaVenta` (de ≈ 85 ms a unos pocos ms por tecla con 40 renglones). Corrige además §4.3 en la práctica. | **Medio.** `resolveProductoBusqueda` usa `opcionesBusqueda` y `busquedaDebounced`; `handleBarcodeScan`, F2, F8 y el cobro limpian la búsqueda. Hay que conservar el orden de resolución (exacto → local → backend → lector → registro rápido). |
| 2 | Renderizar las listas de vista previa de cotización y apartado solo con su diálogo abierto (`{openCotizacion && …}`), o moverlas a componentes hijos. | `NuevaVenta.tsx:4234` y `:4425` | Quita ≈ 5 × n `formatMoney` y n × ~10 elementos por render del POS. | **Bajo.** Los `useMemo` de totales (`:1312–1376`) siguen igual. |
| 3 | `formatMoney` con formateadores `Intl.NumberFormat` reutilizables (uno con símbolo y otro sin él, a nivel de módulo). | `src/utils/money.ts:34–42` | De ≈ 60 µs a ≈ 1 µs por llamada en toda la app, con la misma salida. | **Bajo** (salida idéntica). **`money.ts` no está en la lista de archivos de la orden: requiere visto bueno.** |
| 4 | Fila del carrito como componente memoizado (`CarritoRowPOS` con `React.memo` y *handlers* estables por `lineId`). | `NuevaVenta.tsx:3160–3440` → nuevo archivo | Al agregar o editar, solo se renderiza la fila que cambió. | **Medio.** Los *handlers* actuales cierran sobre mucho estado (precios, permisos, presentación); hay que pasar los datos explícitamente y probar cada editor (cantidad, presentación, nivel de precio, precio manual, descuento, quitar). |
| 5 | `refreshCarritoPromociones`: una sola consulta por ids (comando nuevo de lectura, p. ej. `obtener_productos_por_ids(sucursal_id, ids[])` que aplique `apply_active_promotion`), o como mínimo buscar por `p.id`. | `NuevaVenta.tsx:1666–1677`; backend en `lib.rs`, junto a `:13820` | F4 constante (1 llamada). **Cambia el comportamiento:** hoy la actualización no hace nada, y al corregirla las promociones vigentes sí se recalcularían al cobrar. | **Medio-alto en precios.** Requiere decisión de la Arquitecta: ¿debe F4 recalcular promociones? Si no, la corrección segura es **quitar** las N llamadas. No toca `sales.rs` ni `cash.rs`. |
| 6 | `useBarcodeScanner`: medir el intervalo con `event.timeStamp` (momento en que se generó la tecla) en vez de `Date.now()` al atenderla. | `src/shared/hooks/useBarcodeScanner.ts:31` | Elimina los escaneos truncados aunque el render sea lento. | **Bajo-medio.** **Fuera de la lista de archivos: requiere visto bueno.** Probar con lector físico. |
| 7 | QA-24: separar la consulta en palabras y exigir todas (`AND` de `LIKE '%palabra%'`), y mostrar "Sin resultados" con `freeSolo` (opción vacía propia o `Popper` con mensaje). | `lib.rs:13820–13935` (y sus variantes en `:13589`, `:14017` y `:14175` si se quiere coherencia) y `NuevaVenta.tsx:3006–3024` | Funcional. Con 16,026 productos la búsqueda sigue en ≈ 10–25 ms. | **Bajo-medio.** Cambia el orden y la cantidad de resultados (`LIMIT 10`); revisar la prioridad del código exacto. |

- **Recomendación: aplicar 1 + 2 + 3** como primer paso, que son los de mayor efecto y menor riesgo. El 3 necesita autorización para tocar `money.ts`.
- Después, **medir de nuevo con este mismo arnés**: intervalo por tecla, Enter→renglón y F4 con 10, 30 y 50 renglones.
- El 4 solo hace falta si después de 1–3 el agregado con 50 renglones sigue por encima de unos 100 ms.
- El 5 y el 7 cambian comportamiento y necesitan decisión.
- **Reversión:** revertir el commit. Todos los cambios propuestos son del frontend, salvo el 5 y el 7.

## 6. Observaciones del arnés (para no confundirlas con el producto)

- **Espacios duros en el CSV.** `catalogoActualizado.csv` trae espacios duros (U+00A0) en 8 descripciones (p. ej. 45897 "Tubo ovalado para clóset"), y la base las guarda con espacios normales.
  - El generador `qa-e2e/crear-lista-ot032.mjs` copiaba esos caracteres y la búsqueda devolvía `[]` con razón. Se corrigió normalizando a espacio normal.
  - Las primeras dos corridas se descartaron por esto: logs en `OT032-corrida-intento1.log`; la corrida final es `OT032-corrida.log`.
  - La hipótesis intermedia de una carrera en `onInputChange` del Autocomplete **se descartó**.
- **Instrumentación usada para verificar.**
  - Los *props* del Autocomplete se leyeron en el *fiber* de React para un diagnóstico de solo lectura.
  - El bucle `requestAnimationFrame` del arnés añade unos 26 ms de `querySelectorAll` en la ventana del perfil; está separado en la tabla de §3.

## 7. Registro de acciones con efectos y usos de `invoke`

- **`localStorage` del perfil release (autorizado por la Arquitecta).** Se borró solo la llave `ferre-pos:last-login-user`; las otras tres llaves quedaron intactas.
  - Se borraron las capturas `OT032-inicio.png` y `OT032-login.png`, que mostraban datos no ficticios.
  - Las capturas posteriores solo muestran usuarios `@prueba-qa.test`.
- **QA-01 se reprodujo en el perfil release:** la llave `ferre-pos:last-login-user` sobrevive a un reinicio de la base y filtra la lista de usuarios del login (la búsqueda "Luc" no mostraba ningún usuario hasta borrarla).
- **Caja de la cajera de Norte.** Se abrió con $1,000 a las 21:33 y se cerró a las ~22:07 con corte contado de $1,000. Sin ventas, ingresos ni egresos, diferencia $0.
  - El cierre fue necesario para iniciar sesión con el ADMIN.
  - La caja del ADMIN Norte no se tocó.
- **Ventas y cancelaciones.** No se cobró ni se canceló nada.
  - Los carritos de prueba se vaciaron con F8.
  - En la cancelación se abrió "Motivo de cancelación" → "Continuar" → "Autorizar cancelación" y se salió con "Atrás" y "Cancelar", 4 veces, sobre la venta 9CBC50CE ($465). Sigue COMPLETADA.
- **`invoke` de solo lectura, solo para verificar.** Ninguno causó un resultado.
  - `get_sucursales_configuracion_inicial` y `necesita_configuracion_inicial`, para confirmar la base.
  - `buscar_productos_por_sucursal` con "Tubo ovalado…", "ajustable 15", "CSV-PROD-7506610220430", "7506610220430" y variantes, para confirmar §4.2, §4.5 y §6.
- **Estado final.**
  - `ferre-pos.exe` release sigue abierto (PID 3116) con sesión del ADMIN Norte en Historial de Ventas.
  - El build con mapas de fuente quedó en la carpeta temporal de la sesión, fuera del repo.
  - `git status` sin cambios en el producto.

## 8. Después del paso 2 (2026-12-13)

### 8.1 Qué se cambió

Alcance según "Revisión del diagnóstico" de `docs/ordenes/OT-032.md`.

1. **Buscador aparte.**
   - Nuevo `src/ventas/components/BuscadorProductosPOS.tsx` (`React.memo`). Contiene el texto, las sugerencias, el *debounce*, la búsqueda, la resolución con Enter y el Autocomplete; el código se movió sin cambiar su lógica.
   - `NuevaVenta` le pasa callbacks estables (`useCallback` que delegan en un `ref` con la versión más reciente de cada manejador) y un `ref` imperativo (`limpiar`, `limpiarTexto`, `tieneTexto`) para F8, el cobro, el lector y el registro rápido.
   - El lector de códigos (`useBarcodeScanner`) sigue en `NuevaVenta` y no provoca renders por tecla.
2. **Fila del carrito memorizada.**
   - `CarritoRowPOS` (`React.memo`) en `NuevaVenta.tsx`, junto a los *helpers* de fila que ya estaban a nivel de módulo.
   - Las acciones de fila llegan en un objeto estable (`useMemo` con delegación por `ref`).
   - Agregar o editar un renglón solo redibuja ese renglón y el que cambia de selección.
3. **Vistas previas de cotización y apartado.** `cotizacionDetallesPreview` y `apartadoDetallesPreview` solo se calculan mientras su diálogo está abierto o termina de cerrarse (`slotProps.transition.onEnter`/`onExited`). Mientras están cerradas valen `[]`.
4. **`formatMoney`.** `src/utils/money.ts` usa una instancia de `Intl.NumberFormat` por configuración (con o sin símbolo), con la misma salida.
5. **`useBarcodeScanner`.** `src/shared/hooks/useBarcodeScanner.ts` mide el intervalo con `event.timeStamp` (momento de generación). El umbral sigue en 50 ms.

### 8.2 Antes y después (release, mismo arnés y misma lista corregida, medianas de 3)

| Medición | Antes (paso 1) | Después (paso 2) | Objetivo |
|---|---|---|---|
| **Procesamiento por tecla, 50 renglones**: de `keydown.timeStamp` al fin del evento `input`, tras el render síncrono de React | no medido así | **3.2 ms** (máx. 4.8 ms) | < 40 ms ✔ |
| Procesamiento por tecla, 1 / 10 / 20 / 30 / 40 renglones | — | 2.6 / 3.5 / 3.2 / 3.5 / 3.6 ms (máx. global 8.6 ms) | |
| Intervalo entre teclas al teclear a 8 ms con Playwright (métrica del paso 1; incluye 8 ms de espera más el viaje por CDP) | 33 (vacío) → 78 (10) → 81 (20) → 79 (30) → 88 (40) → **90 ms (50)** | 24 → 25 → 25 → 25 → 26 → **21 ms** | (antes ~90 ms) ✔ |
| Escaneo con el carrito vacío (Enter → renglón) | 55 ms | **34 ms** | < 500 ms ✔ |
| Escaneo, renglón 10 / 20 / 30 / 40 | 140 / 133 / 137 / 142 ms | 37 / 22 / 19 / 22 ms | |
| **Escaneo, renglón 50** | 147 ms | **23 ms** | ≤ 150 ms ✔ |
| Texto (Enter sobre la opción → renglón), renglones 2 / 11 / 21 / 31 / 41 / 51 | 69 / 133 / 125 / 123 / 143 / 160 ms | 29 / 19 / 15 / 17 / 14 / 16 ms | |
| Sugerencias (último `keyup` → lista; incluye el *debounce* de 300 ms) | 291 → 463 ms | 236–251 ms, sin crecer | |
| **Escaneos truncados**: corrida completa, todos los escaneos de 1 a 51 renglones × 3 | 4 de 24 (con 1–9 renglones) | **0 de 153** | 0 ✔ |
| **Escaneos truncados**: prueba dedicada, 10 con 1, 10 y 50 renglones (re-escaneo de productos del carrito) | — | **0 de 30** con teclado a 8 ms; **0 de 30** en ráfaga (CDP sin esperar entre teclas, como un lector HID) | 0 de 30 ✔ |
| F4 con 10 / 30 / 50 renglones (fuera de alcance, OT-046) | 123 / 189 / 319 ms | 57 / 76 / 99 ms | — |
| Llamadas `invoke` en F4 (sin cambio, OT-046) | 10 / 30 / 50 | 10 / 30 / 50 | — |

### 8.3 Perfil del escaneo que agrega el renglón 40, antes y después

| Métrica | Antes | Después |
|---|---|---|
| `ScriptDuration` | 1,332 ms | **70 ms** |
| `TaskDuration` | 2,152 ms | 469 ms |
| React (tiempo propio) | 329 ms | 29 ms |
| MUI + Emotion (tiempo propio) | 713 ms | 33 ms |
| `formatMoney` (`money.ts`) | 178 ms | no aparece |
| Inactivo (`idle`) | 21 % de la ventana | 78 % de la ventana |
| Nodos DOM | 1,963 | 1,580 |
| Heap | 44.7 MB | 21.5 MB |

### 8.4 Verificación

- `npm run qa`: **EXIT 0**. Incluye:
  - `check:sync-schema`, `check-sync-dirty-updates`, `check:rust-panics`, `check:rust-sql-mappers`, `check:tauri-blocking-work`, `check:frontend-lifecycle`, `check:frontend-heavy-imports` y `check:frontend` (tsc).
  - `check:backend` (cargo check).
  - `check:backend-tests`: 229 pruebas, 0 fallas.
  - `build`.
- Release recompilado (`npm run tauri build -- --no-bundle`, EXIT 0) y medido con `qa-e2e/pasos/OT032-medir-carrito.mjs` y `OT032-truncados.mjs`.
- Datos crudos:
  - Después: `OT032-tiempos.json`, `OT032-corrida.log` y `OT032-perfil-renglon40.cpuprofile`.
  - Antes: los mismos nombres con el sufijo `-antes`.
- **Recorrido manual con el arnés, como ADMIN Norte, sin regresiones:**
  - **Venta en efectivo** de 1 × 100098 ($30, recibido $50, cambio $20). Folio AC2D0699, confirmada en 413 ms.
    - El carrito se vació y el foco regresó a "Buscar producto".
  - **Cotización** COT-002-2BB ($30, referencia "Referencia Prueba OT032"). Al abrir el diálogo, la vista previa mostró 1 producto con $30.
  - **Apartado** APA-0003-2BB ($30, anticipo $0). La vista previa mostró 1 producto con $30.
  - Las tres se guardaron. Sin impresora configurada, el aviso de impresión es el esperado.
- **Limpieza:** se canceló todo lo creado.
  - Cotización: Cancelada.
  - Apartado: CANCELADO, con motivo y contraseña.
  - Venta: CANCELADA, con reintegro de stock y devolución en efectivo.
  - Caja de la cajera de Norte: abierta a las 20:41 con $1,000 para las mediciones y cerrada con $1,000 contados, sin movimientos.
  - Caja del ADMIN Norte: abierta a las 20:48 con $500. Registró venta en efectivo $30 y egreso $30; esperado $500, cerrada con $500 contados, diferencia $0.
  - Los carritos de medición se vaciaron con F8 (no se cobraron).

### 8.5 Desviaciones y notas

- **`resolviendoBusqueda` era un estado compartido** entre el buscador de productos y la búsqueda de clientes del cobro (`get_clientes`).
  - Para no cambiar el comportamiento del buscador, el componente nuevo recibe ese estado como `bloqueadoExterno`: igual que antes, una búsqueda de clientes en curso cierra la lista y bloquea Enter.
  - Única diferencia: el indicador de carga del Autocomplete de clientes ya no se enciende mientras se resuelve un producto. Las dos búsquedas no coinciden en pantalla, porque el cliente está en el diálogo de cobro.
- **`CarritoRowPOS` está en `NuevaVenta.tsx` y no en un archivo nuevo:** usa unos 15 *helpers* de fila que ya eran de módulo en ese archivo. Moverlos habría sido más cambio sin beneficio.
- **No se tocó:** `refreshCarritoPromociones` ni F4 (OT-046), la búsqueda del backend (OT-036), la lógica de precios, cobro, cotización ni apartado.
- **Observación de UX nueva (no corregida):** el diálogo "Cancelar cotización" tiene dos botones con el mismo texto, "Cancelar" (salir) y "Cancelar" (confirmar, el botón relleno).
