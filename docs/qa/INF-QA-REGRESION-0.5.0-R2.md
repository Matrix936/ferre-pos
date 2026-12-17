# Informe QA UI/UX — Regresión 2 (versión 0.5.0)

- **Fecha:** 2026-12-16
- **Build probado:** Release (`src-tauri/target/release/ferre-pos.exe`, rama `main`, depuración remota WebView2 `127.0.0.1:9222`)
- **Base de datos:** Base limpia heredada de QA-R1 (`Ferretería Prueba QA`, `Sucursal Norte`, catálogo Truper importado)
- **Alcance:** Verificación de las órdenes integradas tras QA-R1 (**OT-047 rev. 2**, **OT-009b**, **OT-050**, **OT-045**) más repaso corto del núcleo operativo y restauración de todas las opciones de Configuración a sus valores por defecto.
- **Capturas de evidencia:** `qa-e2e/capturas/R2-2026-12-16/` (36 capturas)
- **Scripts de ejecución:** `qa-e2e/run-r2.mjs` y `qa-e2e/pasos/R2-*.mjs`

---

## 1. Resumen ejecutivo

- **Veredicto:** **APROBADO PARA LIBERACIÓN 0.5.0** — los 5 bloques evaluados pasaron sin errores funcionales ni regresiones.
- **Hallazgos nuevos:** **0 Bloqueantes, 0 Altos, 0 Medios, 2 Bajos** (cosméticos en la tabla de Auditoría operativa; no bloquean operación).
- **Rendimiento en release (50 renglones, `QA_REPS=3`):** todos los indicadores quedaron dentro de los topes establecidos (`5.2 ms` tecla ≤ `10 ms`, `41 ms` agregar renglón ≤ `50 ms`, `228 ms` F4 ≤ `300 ms`).
- **Configuración al cierre:** verificada por lectura directa de backend; las 7 opciones modificadas durante la sesión quedaron restauradas a sus valores por defecto.

---

## 2. Resultado por punto evaluado

| # | Bloque | Resultado | Evidencia principal |
|---|--------|-----------|---------------------|
| 1 | **OT-047 (rev. 2)** — Costos con/sin IVA, CSV Truper y Rentabilidad | **OK** | `R2-01a` a `R2-01f` + lectura `invoke` CSV |
| 2 | **OT-009b** — Pago a proveedor configurable (3 modos, D-8, Financiero, Auditoría) | **OK** | `R2-02a` a `R2-02g` |
| 3 | **OT-050** — Precio bajo mínimo (3 modos), mínimo contraseña cajero, días apartado | **OK** | `R2-03a` a `R2-03f` |
| 4 | **OT-045** — POS a `1366×768` y `1920×1080` + benchmark release 50 renglones | **OK** | `R2-04-*` + `OT032-rep1..3` |
| 5 | **Núcleo** — Venta efectivo/cambio, doble clic, devolución parcial, cancelación, apartado con pago, corte de caja y defaults | **OK** | `R2-05a` a `R2-05g` + verificación defaults |

---

### Punto 1 — OT-047 (rev. 2): Costos con/sin IVA, CSV Truper y Rentabilidad — **OK**

1. **Defaults en Configuración → Fiscal:** `Captura de costos en compras = Con IVA (CON_IVA)` y `La empresa acredita el IVA de sus compras = Sí (true)`. Evidencia: `qa-e2e/capturas/R2-2026-12-16/R2-01a-fiscal-defaults.png`.
2. **Compra manual `62 × $16.15` con `CON_IVA`:**
   - Etiqueta en pantalla: **`Costo pactado (con IVA)`**.
   - Totales calculados: Subtotal sin IVA `$863.19`, IVA 16% `$138.11`, **Total con IVA `$1,001.30`** (sin IVA doble).
   - **Cuentas por pagar:** muestra saldo **`$1,001.30`**.
   - Evidencia: `R2-01b-con-iva-nueva-compra.png`, `R2-01b-con-iva-cuentas-por-pagar.png`.
3. **Compra manual `62 × $16.15` con `SIN_IVA`:**
   - Etiqueta en pantalla actualizada automáticamente a **`Costo pactado (sin IVA)`**.
   - Totales calculados: Subtotal sin IVA `$1,001.30`, IVA 16% `$160.21`, **Total con IVA `$1,161.51`**.
   - **Cuentas por pagar:** muestra saldo **`$1,161.51`**.
   - Evidencia: `R2-01c-sin-iva-nueva-compra.png`, `R2-01c-sin-iva-cuentas-por-pagar.png`.
4. **Pedido CSV de Truper (`qa-e2e/fixtures/pedido-qa-norte-60.csv`, 60 partidas):**
   - Preferencia por defecto del proveedor Truper: `preciosCsvConIva = false` (sin IVA).
   - En modo `SIN_IVA` (renglón 1: `25 × $318.75`): subtotal sin IVA `$7,968.75`, total con IVA `$9,243.75` (IVA **`$1,275.00`**, distinto de `$0.00`).
   - En modo `CON_IVA` (mismo renglón): subtotal sin IVA `$6,869.61`, total con IVA `$7,968.75` (IVA **`$1,099.14`**, distinto de `$0.00`).
   - Al cambiar la preferencia a `true`, queda persistida en el proveedor (`preciosCsvConIva = true`) y luego restaurada a `false`.
   - *Nota de cobertura (regla 7 del rol):* la selección de archivo CSV usa el cuadro nativo de Windows (`seleccionar_archivo_pedido_truper`), que no es automatizable por CDP; por ello los comandos `parse_csv_compra_truper` y `actualizar_proveedor_precios_csv_con_iva` se verificaron vía `window.__TAURI_INTERNALS__.invoke` sobre el build release.
5. **Rentabilidad con `acredita_iva` Sí vs No:**
   - **Acredita IVA = Sí:** Venta Neta `$3,654.00`, Costo Vendido **`$1,812.84`**, Utilidad Bruta **`$1,250.95`**, Margen **`40.83%`** (`R2-01e-rentabilidad-acredita-si.png`).
   - **Acredita IVA = No:** Venta Neta `$3,654.00`, Costo Vendido **`$2,102.90`** (`$1,812.84 × 1.16`), Utilidad Bruta **`$960.89`**, Margen **`31.36%`** (`R2-01f-rentabilidad-acredita-no.png`).
6. **Restauración:** `CON_IVA` y `acredita_iva = true` restaurados al terminar el bloque.

---

### Punto 2 — OT-009b: Pago a proveedor configurable — **OK**

Escenario con **dos cajas abiertas** simultáneas en `Sucursal Norte`: `Super Admin QA Prueba` (`$450.00`) y `Admin Norte` (`$3,349.00`).

1. **Modo `CAJA_PROPIA` (default):** pago en efectivo de `$50.00` descontó solo la caja de `Super Admin QA Prueba` (`$450.00 → $400.00`); `Admin Norte` permaneció en `$3,349.00`. Evidencia: `R2-02a-config-caja-propia.png`, `R2-02b-modal-caja-propia.png`.
2. **Modo `CAJA_ELEGIDA` + regla D-8:**
   - Intento de pagar `$450.00` desde la caja de `Super Admin` (esperado `$400.00`): **rechazado** con mensaje claro: `"La caja seleccionada solo tiene $400.00 en efectivo. Elige otra caja abierta o registra el pago como 'Pago externo'."` (`R2-02c-caja-elegida-d8-rechazo.png`).
   - Pago de `$100.00` eligiendo la caja de `Admin Norte`: descontó solo la caja elegida; `Super Admin` permaneció en `$400.00` (`R2-02d-modal-caja-elegida.png`).
3. **Modo `EXTERNO`:** el switch `"¿El pago sale de caja?"` **no aparece** en el modal (`R2-02e-modal-externo.png`); el pago de `$50.00` dejó ambas cajas intactas (`$400.00` y `$3,269.00`).
4. **Indicadores → Financiero:** `PAGOS A PROVEEDORES = $50,755.50` (*"Pagos desde caja y externos (una sola vez)"*) y `OTROS EGRESOS DE CAJA = $50.00` — sin doble conteo de los pagos a proveedores (`R2-02f-indicador-financiero.png`).
5. **Auditoría:** registró eventos `REGISTRAR_PAGO_PROVEEDOR` para los 3 modos (`CAJA_PROPIA`, `CAJA_ELEGIDA`, `EXTERNO`) con su detalle de modo, caja y actor (`R2-02g-auditoria-pagos.png`).
6. **Restauración:** modo devuelto a `CAJA_PROPIA`.

---

### Punto 3 — OT-050: Reglas configurables — **OK**

Producto de prueba: `101684` (Afilador eléctrico, precio mínimo `$495.00`), precio manual capturado `$450.00`.

1. **Precio bajo el mínimo:**
   - **`AUTORIZACION` (default):** chip `"Requiere autorización"`, botón `F4 Cobrar` habilitado para pedir autorización (`R2-03a-minimo-autorizacion.png`).
   - **`BLOQUEAR`:** chip rojo `"Bajo el mínimo"`, botón `F4 Cobrar` **deshabilitado** (`R2-03b-minimo-bloquear.png`).
   - **`PERMITIR`:** aviso `"Bajo el mínimo"`, `F4` abre cobro directo sin pedir autorización, la venta se registra y deja evento `PRECIO_BAJO_MINIMO_PERMITIDO` en Auditoría (`R2-03c-minimo-permitir-pos.png`, `R2-03d-minimo-permitir-auditoria.png`).
2. **Mínimo de contraseña de cajero (`password_min_usuario = 8`):**
   - En Usuarios → Nuevo usuario (rol `Usuario`), la ayuda bajo el campo actualiza a `"Mínimo 8 caracteres."`.
   - Al capturar `"123456"` muestra `"La contraseña debe tener al menos 8 caracteres."` y deshabilita `Guardar` (`R2-03e-password-min-8.png`).
3. **Días de vencimiento de apartado (`apartado_dias_vencimiento = 15`):**
   - Al abrir el diálogo `Apartar` el `2026-12-16`, propone automáticamente **`2026-12-31`** (`hoy + 15 días`) (`R2-03f-apartado-15-dias.png`).
4. **Restauración:** `AUTORIZACION`, `password_min_usuario = 6` y `apartado_dias_vencimiento = 30` restaurados.

---

### Punto 4 — OT-045: POS a `1366×768` y `1920×1080` + Benchmark release — **OK**

1. **Emulación CDP `1366×768` (10 y 34 renglones):**
   - **6 renglones completos visibles** en el carrito (`cartHeight: 319 px`, `cartBodyHeight: 284 px`, alto de fila `47 px`), sin paginación (`hasPager: false`), sin desbordamiento horizontal (`horizOverflow: false`), buscador y barra de cobro siempre visibles (`R2-04-1366x768-10renglones.png`, `R2-04-1366x768-34renglones.png`).
   - Diálogo de cobro (`500×634 px`): cabe completo en el viewport sin barras de desplazamiento (`fitsViewport: true`, `scrollY: false`, `scrollX: false`) (`R2-04-1366x768-cobro.png`).
2. **Emulación CDP `1920×1080` (10 y 34 renglones):**
   - **6 renglones completos + 1 parcial** (`cartHeight: 498 px`, `cartBodyHeight: 460 px`, alto de fila `70 px`), sin paginación y sin desbordamiento horizontal (`R2-04-1920x1080-10renglones.png`, `R2-04-1920x1080-34renglones.png`).
   - Diálogo de cobro (`500×786 px`): cabe completo sin scroll (`R2-04-1920x1080-cobro.png`).
3. **Benchmark en release con 50 renglones (`qa-e2e/pasos/OT032-medir-carrito.mjs`, `QA_REPS=3`, 0 escaneos truncados en 153 lecturas):**

| Métrica (con 50 renglones) | QA-R1 | QA-R2 (mediana) | QA-R2 (máx / reps) | Límite QA-R2 | Estado |
|----------------------------|-------|------------------|--------------------|--------------|--------|
| Tecla en buscador | 3.9 ms | **5.2 ms** | máx 8.1 ms | ≤ 10 ms | **OK** |
| Agregar renglón (escaneo @50) | 27 ms | **41 ms** | 39 / 41 / 44 ms | ≤ 50 ms | **OK** |
| Agregar renglón (texto @51) | — | **39 ms** | — | ≤ 50 ms | **OK** |
| Abrir cobro F4 (@50, 1 IPC) | 133 ms | **228 ms** | 228 / 208 / 231 ms | ≤ 300 ms | **OK** |

---

### Punto 5 — Núcleo (repaso corto) y restauración de defaults — **OK**

1. **Venta en efectivo con cambio + doble clic en cobro (OT-031):**
   - `2 × $585.00 = $1,170.00`, efectivo recibido `$1,200.00` → cambio calculado **`$30.00`** (`R2-05a-venta-efectivo-cambio.png`).
   - Doble clic rápido en `Confirmar cobro`: registró exactamente **1 venta** (`delta = 1`) y sumó una sola vez en caja (`$850.00 → $2,020.00`).
2. **Devolución parcial (1 de 2 piezas = `$585.00`):**
   - Emite comprobante interno (*"documento no fiscal"*), marca `"Devuelto: 1 PIEZA"` en el detalle y descuenta `$585.00` exactos en caja (`$2,020.00 → $1,435.00`) (`R2-05b-devolucion-parcial.png`).
3. **Cancelación de venta (`$585.00`):**
   - Venta en efectivo `$585.00` (`$1,435.00 → $2,020.00`) y cancelación con motivo y autorización → revierte exacto (`$2,020.00 → $1,435.00`) (`R2-05c-cancelacion.png`).
4. **Apartado con anticipo y pago posterior:**
   - Apartado de `$585.00` para `Juan Crédito QA` con anticipo `$100.00` (`$1,435.00 → $1,535.00`, `R2-05d-apartado-creado.png`) y pago posterior de `$100.00` (`$1,535.00 → $1,635.00`, `R2-05e-apartado-pago.png`).
5. **Corte de caja:**
   - `Super Admin QA Prueba` cierra turno con esperado `$1,635.00`, contado `$1,635.00`, diferencia `+$0.00` (`R2-05f-corte-caja-dialogo.png`, `R2-05g-corte-caja-hecho.png`). La caja de `Admin Norte` (`$3,269.00`) no se vio afectada.
6. **Verificación final de defaults en Configuración:**
   - `capturaCostoBase`: `"CON_IVA"`
   - `acreditaIva`: `true`
   - `passwordPolicy`: `{ minAdmin: 8, requiereLetraNumeroAdmin: true, minUsuario: 6 }`
   - `pagoProveedorCajaModo`: `"CAJA_PROPIA"`
   - `precioBajoMinimoModo`: `"AUTORIZACION"`
   - `apartadoDiasVencimiento`: `30`
   - `truper.preciosCsvConIva`: `false`

---

## 3. Hallazgos nuevos

| ID | Severidad | Módulo | Descripción | Evidencia |
|----|-----------|--------|-------------|-----------|
| **QA-R2-01** | Baja | Auditoría operativa | Las columnas `Módulo` y `Acción` muestran códigos internos en mayúsculas con guiones bajos (`PAGO_COMPRA`, `REGISTRAR_PAGO_PROVEEDOR`, `PRECIO_BAJO_MINIMO_PERMITIDO`) en lugar de etiquetas legibles en español. | `R2-02g-auditoria-pagos.png`, `R2-03d-minimo-permitir-auditoria.png` |
| **QA-R2-02** | Baja | Auditoría operativa | La columna `Fecha y hora` de Auditoría muestra la hora en UTC (`4:55 a.m.`) en lugar de la hora local del equipo (`10:55 p.m.`), a diferencia de Historial de Ventas y Caja que sí muestran hora local. | `R2-02g-auditoria-pagos.png` |

*(No se encontraron hallazgos Bloqueantes, Altos ni Medios.)*
