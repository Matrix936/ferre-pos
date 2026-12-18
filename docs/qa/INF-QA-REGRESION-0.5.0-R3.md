# Informe QA UI/UX — Regresión 3 (versión 0.5.0, post-rediseño OT-052 y OT-053)

- **Fecha:** 2026-12-18
- **Build probado:** Release (`src-tauri/target/release/ferre-pos.exe`, rama `main` en `7712b466`, depuración remota WebView2 `127.0.0.1:9222`/`9223`)
- **Base de datos:** Base limpia heredada de QA-R2 (`Ferretería Prueba QA`, `Sucursal Norte` y `Sucursal Sur`, catálogo Truper importado)
- **Alcance:** Regresión visual y funcional corta de 11 puntos tras el rediseño visual (**OT-052** y **OT-053**) sin modificar código del producto.
- **Capturas de evidencia:** `qa-e2e/capturas/QA-R3/`
- **Scripts de ejecución:** `qa-e2e/run-r3.mjs`, `qa-e2e/r3.ps1` y `qa-e2e/pasos/R3-*.mjs`

---

## 1. Resumen ejecutivo

- **Veredicto:** **APROBADO CON OBSERVACIONES MENORES (1 hallazgo Medio de rendimiento y 2 Bajos cosméticos)** — todo el flujo funcional y visual del rediseño opera correctamente en claro/oscuro y `1366×768` / `1920×1080`.
- **Hallazgos nuevos:** **0 Altos, 1 Medio, 2 Bajos**.
  - **Medio (`QA-R3-01`):** En el benchmark release `QA_REPS=3` con 50 renglones en el carrito, `tecla` marcó mediana **10.1 ms** (límite ≤ 10 ms), `agregar por escaneo` **70 ms** y `agregar por texto @51` **64 ms** (límite ≤ 50 ms). `F4@50` sí cumplió con **164 ms** (límite ≤ 250 ms, 1 IPC) y hubo **0** escaneos truncados.
  - **Bajos (`QA-R3-02`, `QA-R3-03`):** En `1366×768`, el botón `Importar pedido Truper` en Compras envuelve a 2 líneas tocando los bordes de la píldora, y en Promociones el texto largo de `ALCANCE` roza el chip de `DESCUENTO`.
- **Verificación inicial (`npm run qa`):** **OK (exit code 0)**, 344 pruebas de Rust en verde.

---

## 2. Resultado por punto evaluado

| # | Bloque | Resultado | Evidencia principal |
|---|--------|-----------|---------------------|
| 1 | Flujo de venta completo con teclado, ticket D-13, Historial y Turno | **OK** | `R3-01a..f`, `R3-02a..d` |
| 2 | Cobro con tarjeta, transferencia, crédito y cliente rápido | **OK** | `R3-03-tarjeta-*`, `transferencia-*`, `credito-*`, `cliente-rapido-*` |
| 3 | Avisos del carrito (bajo mínimo, `Disponible: N`, descuento manual) | **OK** | `R3-04a..f` |
| 4 | F4 con precio cambiado (aviso ámbar) y sin cambios (sin aviso) | **OK** | `R3-04i-sin-cambio-cobro.png`, `R3-04i-con-cambio-cobro.png` |
| 5 | Menús desplegables del carrito en renglones 1, 6 y 50 con 50 filas | **OK** | `R3-05-fila1/6/50-unidad/nivel.png` |
| 6 | Inicio: 4 píldoras de periodo, Personalizado, filtro de sucursal y KPIs | **OK** | `R3-06a..c` |
| 7 | Barra superior: fecha, sync con pendientes, claro/oscuro, notificaciones, `v0.5.0` | **OK (parcial sync)** | `R3-07a-notificaciones.png`, `R3-07b-inicio-oscuro.png` |
| 8 | Configuración > Apariencia (`#C2410C`, `#047857`, rechazo `#FFFF00`, `#0097B2`) | **OK** | `R3-08a..h` |
| 9 | 9 pantallas no rediseñadas a mano en claro y oscuro a `1366×768` | **OK con 2 Bajos** | `R3-09-light/dark-*.png` |
| 10 | Login en claro y oscuro (logo con placa) y aviso flotante | **OK** | `R3-10a..d` |
| 11 | Mediciones release con `QA_REPS=3` en reposo | **Hallazgo Medio** | `OT032-rep1..3-carrito.png` |

---

### Detalle de verificación por bloque

1. **Punto 1 — Flujo de venta con teclado:**
   - Se escanearon 3 productos (`100048`, `100147`, `103014`), se cambió cantidad del renglón 1 a `2` (`$1,170.00`), se cambió el nivel de precio del renglón 2 a `May` (`$400.00 → $335.00`), se abrió cobro con `F4` (`TOTAL A COBRAR $1,570.00`, `Subtotal (sin IVA) $1,353.45 + IVA (16%) $216.55 = $1,570.00`, cuadra al centavo), se capturó `$1,700.00` en efectivo (`CAMBIO $130.00`) y se cerró con `F10`.
   - Ticket en Historial (`8294b249`): misma descomposición D-13 (`$1,353.45 + $216.55 = $1,570.00`, cambio `$130.00`). En **Turnos**, el turno abierto de `Super Admin QA Prueba` reflejó el acumulado de ventas en efectivo (`$2,085.00` tras las ventas del día).

2. **Punto 2 — Medios de pago y cliente rápido:**
   - **Tarjeta (`$65.00`)**, **Transferencia (`$65.00`)**, **Crédito** (`JUAN CRÉDITO QA`, disponible `$4,970.00`, `$65.00`) y **Cliente rápido** (`Cliente Rápido QA`, efectivo `$100.00`, cambio `$35.00`) se registraron sin errores (`Confirmar cobro F10` habilitado, 0 diálogos restantes).

3. **Punto 3 — Avisos del carrito:**
   - Descuento manual (`101684` a `$500.00`): chips `-$220.00 c/u` y `Manual` debajo de la descripción.
   - Precio manual bajo el mínimo (`101684` a `$450.00`, mínimo `$495.00`): chip `Requiere autorización` debajo de la descripción (`descBottom: 303`, `chipTop: 324`); al confirmar cobro exige motivo de autorización y registra la venta tras capturarlo.
   - Stock insuficiente (`100147` cantidad `9999`): chip rojo `Disponible: 9`; **no bloquea `F4`** en el frontend y el backend rechaza con `"Error al registrar venta: Stock insuficiente para Pala escarramán, puño 'Y', mango acero, TRUPER EXPERT. Disponible: 9 Pieza, solicitado: 9999 Pieza."`.

4. **Punto 4 — F4 con precio cambiado:**
   - Con `101684` en el carrito (`Promo QA 10%` → `$648.00`), `F4` sin cambios no muestra aviso (`false`).
   - Al editar la promoción a `15%` y regresar a Ventas, al presionar `F4` el renglón se actualiza a **`$612.00`** (`-$108.00 c/u`) y aparece la caja ámbar **`El precio de 1 producto cambió desde que se agregó`** (`R3-04i-con-cambio-cobro.png`).
   - Al cerrar y volver a presionar `F4` sin nuevos cambios, no vuelve a aparecer aviso (`false`). Promoción restaurada a `10%`.

5. **Punto 5 — Menús desplegables con 50 renglones (`1366×768`):**
   - Con 50 renglones cargados en el carrito, tanto el selector de **unidad/presentación** (`Unidad`, `Caja Inner`, `Caja Master`) como el de **nivel de precio** (`Púb`, `Med`, `May`, `Dis`) abrieron completos y sin recorte (`clipped: false` en renglones `1`, `6` y `50`, ver `R3-05-fila1/6/50-*.png`).

6. **Punto 6 — Inicio:**
   - Las 4 píldoras (`Hoy`, `Esta semana`, `Este mes`, `Personalizado`) responden correctamente; `Personalizado` muestra los 2 campos de fecha; el filtro de sucursal (`Todas`, `Sucursal Norte`, `Sucursal Sur`) actualiza los KPIs.
   - Para `Este mes`, `FLUJO NETO = -$41,876.50` coincide al centavo con `Indicadores > Financiero` (`-$41,876.50`); `Hoy` suma los 6 tickets del día (`$2,280.00`, flujo `$2,215.00` descontando la venta a crédito de `$65.00`).

7. **Punto 7 — Barra superior:**
   - Muestra fecha completa en 2 líneas (`Viernes, 18 de diciembre de 2026 / 9:02:26 A.M.`), píldora de `Sync 18 ventas` (con pendientes), versión `v0.5.0`, notificaciones funcionales (`R3-07a-notificaciones.png`) y cambio claro/oscuro (`data-theme: dark`). *Nota:* El estado `Sync sin pendientes` (`Sincronizado` verde) no se provocó en vivo porque el protocolo QA prohíbe conectar con Supabase (quedó verificado en OT-053).

8. **Punto 8 — Configuración > Apariencia:**
   - `#C2410C` y `#047857` aplicaron al instante en Inicio, POS y diálogo de cobro (`R3-08b..f`).
   - `#FFFF00` fue rechazado en línea con `"Contraste insuficiente contra blanco (1.07:1; mínimo 3.0:1). Elige un tono más oscuro."` y botón `Aplicar color` deshabilitado (`R3-08g-contraste-rechazado.png`).
   - Restaurado a `#0097B2` (`R3-08h-apariencia-restaurado.png`).

9. **Punto 9 — 9 pantallas no rediseñadas a mano a `1366×768` (claro y oscuro):**
   - `Productos`, `Inventario`, `Clientes`, `Turnos`, `Usuarios`, `Auditoría` y `Conciliación`: sin desbordamiento de documento (`docOverflow: false`), tablas con scroll interno limpio y texto legible en ambos modos.
   - `Compras` y `Promociones` presentan 2 detalles cosméticos menores (ver hallazgos `QA-R3-02` y `QA-R3-03`).

10. **Punto 10 — Login claro/oscuro y aviso flotante:**
    - Login en modo claro y oscuro (`R3-10a`, `R3-10c`): en oscuro el logotipo se muestra sobre la placa blanca redondeada de forma nítida.
    - Al provocar error de credenciales, el aviso flotante arriba a la derecha (`top: 72..146, left: 956..1346`) no tapa el botón `Ingresar` (`overlap: false`, `R3-10b-login-aviso.png`).

11. **Punto 11 — Mediciones release (`QA_REPS=3`, PC en reposo `CPU_BEFORE=2%`, `logoAnim=true`):**

| Métrica (con 50 renglones) | QA-R1 | QA-R2 | QA-R3 (Rep 1 / 2 / 3) | Mediana QA-R3 | Límite | Estado |
|---|---:|---:|---|---:|---:|---|
| Proc. por tecla (`@50`) | 3.9 ms | 5.2 ms | 9.9 / 10.1 / 10.2 ms | **10.1 ms** (máx 22.5 ms) | ≤ 10 ms | **Excede (+0.1 ms)** |
| Agregar por escaneo (`@50`) | 27 ms | 41 ms | 68 / 70 / 73 ms | **70 ms** | ≤ 50 ms | **Excede (+20 ms)** |
| Agregar por texto (`@51`) | — | 39 ms | 69 / 64 / 61 ms | **64 ms** | ≤ 50 ms | **Excede (+14 ms)** |
| Abrir cobro `F4` (`@50`, 1 IPC) | 133 ms | 228 ms | 150 / 170 / 164 ms | **164 ms** | ≤ 250 ms | **OK** |
| Truncados acumulados | 0 | 0 | 0 / 0 / 0 | **0** | 0 | **OK** |

---

## 3. Hallazgos nuevos

| ID | Severidad | Módulo | Pasos para reproducir | Esperado | Obtenido | Evidencia | Sugerencia |
|---|---|---|---|---|---|---|---|
| **QA-R3-01** | **Media** | Punto de venta (rendimiento) | Ejecutar `qa-e2e/pasos/OT032-medir-carrito.mjs` con `QA_REPS=3` en build release sobre `main` con PC en reposo (`CPU=2%`). | Con 50 renglones: tecla ≤ 10 ms, agregar ≤ 50 ms, F4 ≤ 250 ms. | Tecla mediana **10.1 ms** (9.9/10.1/10.2), agregar por escaneo **70 ms** (68/70/73), agregar por texto @51 **64 ms** (69/64/61). `F4@50` en **164 ms** y 0 truncados. | Log `task-5375`, `OT032-rep1..3-carrito.png` | Revisar el costo de estilo/layout por tecla en `CarritoRowPOS` / `BuscadorProductosPOS` (`src/ventas/components/NuevaVenta.tsx`) con 50 renglones en `main` tras OT-052/053. |
| **QA-R3-02** | **Baja** | Compras | Abrir `Compras` a `1366×768` en modo claro u oscuro. | El botón `Importar pedido Truper` se muestra en una línea con holgura interna. | El texto se parte en 2 líneas (`Importar pedido` / `Truper`) tocando el borde superior e inferior de la píldora. | `R3-09-light-compras.png`, `R3-09-dark-compras.png` (`src/compras/components/NuevaCompra.tsx:1144`) | Agregar `whiteSpace: 'nowrap'` o ajustar el ancho de la grilla superior en `NuevaCompra.tsx:1144`. |
| **QA-R3-03** | **Baja** | Promociones | Abrir `Promociones` a `1366×768` con una promoción de producto con descripción larga (`101684`). | Separación visual clara entre la columna `ALCANCE` y el chip de `DESCUENTO`. | El final del texto en `ALCANCE` (`...TRUPER`) roza el borde izquierdo del chip `10% OFF`. | `R3-09-dark-promociones.png` (`src/promociones/components/PromocionesView.tsx`) | Dar `maxWidth` / `pr` o `textOverflow: 'ellipsis'` a la celda de alcance en `PromocionesView.tsx`. |
