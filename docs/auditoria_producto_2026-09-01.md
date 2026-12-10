# Auditoría automatizada del producto — 2026-09-01

**Alcance:** working tree actual (árbol completo, no commits parciales).
**Base git:** `HEAD` = `39c2777` (`feat(db/auth): autorizacion multi-sucursal, cifrado SQLCipher y optimizaciones de seg/marca-de-tiempo`) + cambios sin commitear.
**Rama:** `main` (17 commits por delante de `origin/main`).
**Objetivo:** encontrar bugs reales antes de seguir acumulando cambios sin verificar. Diagnóstico completo; **no se implementó ningún fix**.

Todos los comandos y greps corrieron sobre el working tree actual.

---

## 1. Compilación y tests — línea base

| Qué se revisó | Comando | Resultado | Evidencia |
|---|---|---|---|
| Type-check Rust | `cargo check --all-targets` | ✅ 0 errores | exit 0, `Finished dev [unoptimized + debuginfo] target(s) in 19.96s` |
| Compilación de tests | `cargo test --no-run` | ✅ 0 errores | exit 0 |
| Suite Rust | `cargo test` | ✅ **114 passed / 0 failed** en la auditoría de la mañana; **121 passed / 0 failed** tras los fixes del día (2026-09-01); **130 passed / 0 failed** tras la unificación C/E/F (2026-09-01) | Mañana: `test result: ok. 114 passed; 0 failed; ...` — Post-fix: `test result: ok. 121 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out` (incluye `purchase_rejects_epoch_timestamp_for_fecha`, `purchase_accepts_iso8601_fecha_for_post_purchase` + tests de guards grant-aware). Post-unificación: `test result: ok. 130 passed; 0 failed; ...` (incluye los 9 tests nuevos de cotización). `main.rs` y doc-tests → 0 |
| Type-check TS | `npx tsc --noEmit` | ✅ 0 errores | exit 0, sin salida |
| Build frontend | `npm run build` | ✅ OK | `✓ built in 1m 4s`, exit 0 |

**Notas del build de frontend:** solo warnings de tamaño de chunk (no bloqueantes), p. ej.:
- `dist/assets/SimpleCharts-*.js` 373.38 kB (gzip 111.54 kB)
- `dist/assets/jspdf.es.min-*.js` 386.12 kB (gzip 126.39 kB)
- `dist/assets/mui-vendor-*.js` 425.75 kB (gzip 129.14 kB)
- `dist/assets/xlsx-*.js` 429.19 kB (gzip 142.94 kB)
- `dist/assets/react-vendor-*.js` 249.69 kB (gzip 81.01 kB)
- `dist/assets/NuevaVenta-*.js` 107.03 kB (gzip 27.10 kB)

**Conclusión Área 1:** línea base **verde**. Ningún fallo de compilación ni de tests que reportar.

---

## 2. Auditoría de sincronización

### 2.a — Checker bidireccional de schema

| Qué se revisó | Resultado | Evidencia |
|---|---|---|
| Checker bidireccional (schema Supabase ↔ SELECT de upload ↔ esquema local de `lib.rs`) | ✅ | `node scripts/check-sync-schema.mjs` → `[check:sync-schema] OK: 22 tablas críticas en schema, 44 lotes de sync en orden seguro, 580 columnas cubiertas por su SELECT de upload (validado contra 580 columnas locales).` — **0 failures** |
| Orden de dependencias de upload (`syncOrderDependencies`) | ✅ | Sin "orden peligroso, X se sube antes que su dependencia Y" en la salida |
| Triggers `*_centavos` (fuente canónica monetaria del lado Supabase) | ✅ | Sin fallos `trigger_sync_centavos.sql: ... no tiene trigger conversor` ni `... asigna new.X que no existe en el schema` |
| Cobertura columna-a-columna de las 22 tablas críticas (schema ↔ SELECT ↔ local) | ✅ | 580/580 columnas cubiertas por su SELECT de upload y validadas contra 580 columnas locales |

Las 22 tablas críticas cubiertas por `expectedColumns` en el checker:
`productos`, `inventario_sucursal`, `promociones`, `promocion_sucursales`, `usuarios_sucursales_autorizadas`, `promociones_perdida_permitida`, `ventas`, `detalle_ventas`, `cajas_sesiones`, `caja_movimientos`, `compras`, `detalle_compras`, `movimientos_inventario`, `devoluciones`, `detalle_devoluciones`, `garantias`, `apartados`, `detalle_apartados`, `apartados_pagos`, `ordenes_compra_sugeridas`, `detalle_ordenes_compra_sugeridas`, `producto_trazabilidad`.

### 2.b — Patrones de timestamp mal formado (epoch vs ISO)

**Hallazgo:** `current_timestamp_string()` devuelve **epoch en segundos como string**, no un timestamp ISO.

`src-tauri/src/ids.rs:10-16`:
```rust
pub(crate) fn current_timestamp_string() -> String {
    let seconds = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_else(|_| Duration::from_secs(0))
        .as_secs();
    seconds.to_string()
}
```
Produce p. ej. `"1756742400"`. El resto del código usa `datetime('now')` de SQLite (formato `YYYY-MM-DD HH:MM:SS`).

> **Actualización 2026-09-01:** los dos usos problemáticos (reabasto y pago de compra) **ya se corrigieron** en esta sesión — reemplazados por `current_sqlite_timestamp(&tx)` (que ejecuta `SELECT datetime('now')`, ISO 8601). Ver Hallazgo A (✅) y Hallazgo D. Verificado con `git`/`grep` que el fix sigue vivo tras las 3 fases de autorización. La numeración de líneas de la tabla siguiente es del estado auditado en la mañana (pre-fix); las líneas actuales del fix son `lib.rs:20339` y `lib.rs:17820`.

Usos de `current_timestamp_string()` y su impacto:

| Sitio (líneas pre-fix) | Destino | Impacto | Estado |
|---|---|---|---|
| `src-tauri/src/lib.rs:19945` — `fecha: fecha_compra` en el reabasto de orden de compra sugerida (`estado == "RECIBIDA"` → construye `RegistrarCompraInput` y llama `post_purchase`) | `compras.fecha` (y `pagos_compras.fecha` del pago automático CONTADO) | Era regresión: `post_purchase` → `validate_purchase` → `normalize_business_datetime_input` rechaza strings de solo dígitos ⇒ recibir una orden de compra sugerida siempre fallaba. **✅ Corregido 2026-09-01:** `current_sqlite_timestamp(&tx)` en `lib.rs:20339` + 2 tests | ✅ |
| `src-tauri/src/lib.rs:17421` — `let fecha = current_timestamp_string();` en `registrar_pago_compra_blocking`, insertado en `src-tauri/src/lib.rs:17447` (`INSERT INTO pagos_compras (... fecha ...)`) sin normalizar | `pagos_compras.fecha` (tabla **sincronizada**) | Insertaba epoch → `pagos_compras` subía a Supabase con `fecha` como texto numérico; `ORDER BY datetime(c.fecha)` (`lib.rs:2324`) lo interpretaba como día juliano → `NULL` → ordenaba al final. **✅ Corregido 2026-09-01:** `current_sqlite_timestamp(&tx)` en `lib.rs:17820` | ✅ |
| `src-tauri/src/lib.rs:19156` — `fecha: current_timestamp_string()` en `imprimir_ticket_prueba` (`TicketPayloadInput`) | Ticket de prueba impreso (solo SUPERADMIN, `require_superadmin`) | Cosmético: imprime el epoch en el ticket de prueba de mostrador | ℹ️ |
| `src-tauri/src/lib.rs:11616` — `format!("CREACION-RAPIDA-POS-{}", current_timestamp_string())` | String de referencia de un movimiento | Inocuo (es un identificador, no una fecha) | ✅ |
| `src-tauri/src/lib.rs:16446` — `format!("AJUSTE-STOCK-{}", current_timestamp_string())` | String de referencia | Inocuo | ✅ |
| `src-tauri/src/lib.rs:28189` — `format!("sync:upload-ok:{}", current_timestamp_string())` | Clave de dedupe de notificación | Inocuo (es una clave, no se parsea como fecha) | ✅ |
| `src-tauri/src/backup.rs:121` y `src-tauri/src/lib.rs:28738` — `generado_at: current_timestamp_string()` | Metadato `BackupMetadata.generado_at` (string) y nombre de archivo `ferre_pos_backup_{generado_at}.json` (`src-tauri/src/lib.rs:28516`) | Solo display / nombre de archivo; no se compara ni se parsea como fecha | ℹ️ |

**Contexto de la regresión (A):**

`src-tauri/src/validation.rs:47-98` — función **nueva en el working tree** (todo el bloque aparece con `+` en `git diff HEAD`):
```rust
pub(crate) fn normalize_business_datetime_input(value: &str, field_name: &str) -> Result<String, AppError> {
    let value = value.trim();
    if value.is_empty() { return Err(AppError::Validation(format!("La {} es obligatoria.", field_name))); }
    if value.chars().all(|ch| ch.is_ascii_digit()) {
        return Err(AppError::Validation(format!(
            "La {} debe enviarse en formato ISO 8601, no como número suelto.", field_name
        )));
    }
    // ... valida posiciones 4 y 7 == '-', len >= 10, año 2000..=2200, mes 1..=12, día 1..=31
}
```

`src-tauri/src/stock_operations.rs` — `git diff HEAD`:
```
-    if input.fecha.trim().is_empty() {
-            "La compra necesita fecha.".to_string(),
+    normalize_business_datetime_input(&input.fecha, "fecha de compra")?;
+    if let Some(fecha_vencimiento) = input.fecha_vencimiento_personalizada ...
+        normalize_business_datetime_input(fecha_vencimiento, "fecha de vencimiento")?;
```
Es decir, antes `validate_purchase` solo comprobaba `is_empty()`; ahora exige ISO 8601 en `src-tauri/src/stock_operations.rs:128`. El call site del reabasto (`src-tauri/src/lib.rs:19945`) no cambió — sigue pasando `current_timestamp_string()` (epoch) desde junio (`git log -S "fecha: fecha_compra"` → commit `4300605`, 2026-06-18).

`src-tauri/src/stock_operations.rs:267-321` — `post_purchase` llama `validate_purchase(input)?` en la línea 272 e inserta `input.fecha.trim()` en `compras` (línea 310) y en `pagos_compras` cuando `condicion == "CONTADO"` (línea 335). El reabasto (`src-tauri/src/lib.rs:19956`) llama `post_purchase` directamente.

**Conclusión Área 2:** checker de schema **verde** (22 tablas, 44 lotes, 580 columnas bidireccionales). Los dos problemas de timestamps (`compras.fecha` vía reabasto = fallo duro, hallazgo A; `pagos_compras.fecha` = contaminación de datos sincronizada, hallazgo D) **se corrigieron el 2026-09-01** migrando ambos call sites a `current_sqlite_timestamp(&tx)` (ISO 8601). Verificado con `git`/`grep` que el fix persiste.

---

## 3. Consistencia entre los 3 flujos de precio (Ventas / Cotizaciones / Apartados)

Funciones auditadas:
- **Ventas:** `register_sale` / `calculate_sale` en `src-tauri/src/sales.rs:330-548`.
- **Cotizaciones:** `insert_cotizacion_with_details` en `src-tauri/src/lib.rs:23321-23532` (usada por `registrar_cotizacion_venta_blocking` en `src-tauri/src/lib.rs:23578` y `create_cotizacion_blocking` en `src-tauri/src/lib.rs:23534`).
- **Apartados:** `crear_apartado_blocking` en `src-tauri/src/lib.rs:29774-30010+`.

### Tabla comparativa

| Validación | Ventas | Cotizaciones | Apartados | Veredicto |
|---|---|---|---|---|
| **Base de costo** | `COALESCE(NULLIF(i.costo_promedio,0), NULLIF(p.costo_promedio,0), p.precio_costo)` — `src-tauri/src/sales.rs:337-338` | **`p.precio_costo` únicamente** — `src-tauri/src/lib.rs:23379`. No usa `costo_promedio` ni el costo de inventario | `COALESCE(NULLIF(i.costo_promedio,0), NULLIF(p.costo_promedio,0), p.precio_costo)` — `src-tauri/src/lib.rs:29843-29844` (igual a Ventas) | ⚠️ **Cotizaciones difiere** |
| **Rama de precio MANUAL** (`origen_precio_base == "MANUAL"`) | Sí — `src-tauri/src/sales.rs:441-459` | **No existe rama MANUAL** — todo precio pasa por la validación genérica | Sí, idéntica a Ventas — `src-tauri/src/lib.rs:29923-29941` | ⚠️ **Cotizaciones difiere** |
| **Piso de costo en rama MANUAL** | `manual_price + 0.001 < product.costo_promedio` ⇒ rechaza, salvo `permite_vender_bajo_costo` — `src-tauri/src/sales.rs:453-458` | n/a (no hay rama MANUAL) | `costo > 0.0 && manual_price + 0.001 < costo && !permite_vender_bajo_costo` ⇒ rechaza — `src-tauri/src/lib.rs:29935-29940` | ✅ Ventas == Apartados |
| **Permiso para aplicar precio manual** | `!permitir_precio_manual_todos && !is_admin_role(&user_role)` ⇒ `AppError::Auth` — `src-tauri/src/sales.rs:448-452` | **Sin verificación de permiso alguna** | `!permitir_precio_manual_todos && !is_admin_role(user_role)` ⇒ error — `src-tauri/src/lib.rs:29930-29934` | ⚠️ **Cotizaciones difiere** |
| **Piso cuando `precio_minimo_venta == 0`** | Ninguno fuera de la rama MANUAL (el path de tier no aplica piso de costo) | **`precio_final < round_money(costo * 0.9) - 0.005`** ⇒ rechaza (piso del 90% del costo) — `src-tauri/src/lib.rs:23486-23493` | Ninguno fuera de la rama MANUAL | ⚠️ **Cotizaciones inventa un piso del 90%** |
| **Piso cuando `precio_minimo_venta > 0`** | `final_price + 0.0001 < product.precio_minimo_venta && !(product.promocion_id.is_some() && product.permite_perdida)` ⇒ rechaza — `src-tauri/src/sales.rs:488-496` | `precio_final < precio_minimo_venta - 0.005` ⇒ rechaza — `src-tauri/src/lib.rs:23479-23485`. El bypass promo/pérdida vive dentro de `apply_cotizacion_promotion` (ruta distinta), no en la comparación directa | `final_price + 0.0001 < product.precio_minimo_venta && !(product.promocion_id.is_some() && product.permite_perdida)` — `src-tauri/src/lib.rs:29966-29974` (idéntica a Ventas) | ⚠️ **Cotizaciones: epsilon distinto (0.005 vs 0.0001) y bypass en otra ruta** |
| **Promoción con pérdida permitida** | `apply_active_promotion(&tx, &mut product)` + flag `product.permite_perdida` — `src-tauri/src/sales.rs:486,490` | `apply_cotizacion_promotion(tx, &product_id, &marca_id, &categoria_id, sucursal_id, precio_base, costo, precio_minimo_venta)` — `src-tauri/src/lib.rs:23464-23473` (firma y ruta distintas) | `apply_active_promotion(&tx, &mut product)` — `src-tauri/src/lib.rs:29963` (igual a Ventas) | ⚠️ **Cotizaciones usa otra implementación de promoción** |
| **Artículo diverso: tope de línea / tope de venta + autorización ADMIN** | Sí: `requiere_autorizacion_diverso = !is_admin_role(&user_role) && ((tope_linea > 0 && max_linea > tope_linea) || (tope_venta > 0 && total > tope_venta))` — `src-tauri/src/sales.rs:544-548`; flujo de autorizador en `src-tauri/src/sales.rs:1140-1206` | **No** — solo exige `precio_unitario > 0` y descripción específica (`src-tauri/src/lib.rs:23363-23364`, `src-tauri/src/lib.rs:23457-23459`) | **No** — solo exige `precio_venta_pactado > 0` y descripción específica — `src-tauri/src/lib.rs:29910-29921` | ⚠️ **Solo Ventas aplica tope + autorización de diverso** |
| **Origen `PRECARGADO`** | n/a | n/a | **Bypass total de validación de precio**: `round_money(detalle.precio_venta_pactado)` con solo el check `> 0.0` — `src-tauri/src/lib.rs:29942-29946`. Sin piso de costo, sin `precio_minimo_venta`, sin permiso | ⚠️ **Hueco en Apartados** |
| **Cantidad entera si no es a granel** | `!product.a_granel && (line.cantidad - line.cantidad.round()).abs() > 0.000_001` — `src-tauri/src/sales.rs:402-407` | `a_granel == 0 && (det.cantidad - det.cantidad.round()).abs() > 0.000_001` — `src-tauri/src/lib.rs:23496-23501` | Vía `map_producto_con_stock` + lógica de factor de conversión | ✅ equivalente |
| **Descuento de stock** | Sí (descuenta inventario) | No (la cotización no toca stock) — correcto | Sí (`UPDATE inventario_sucursal SET stock = stock - ?1 ... WHERE ... stock >= ?1` — `src-tauri/src/lib.rs:29986-29998`) | ✅ esperado |
| **Tier de precio desde la línea** (`MAYOREO` / `MEDIO_MAYOREO` / `DISTRIBUIDOR`, con sufijo `+PROMO`) | `line.tipo_precio_vendido` → `precio_por_tipo_cliente` / `precio_base_por_cantidad` — `src-tauri/src/sales.rs:462-484` | `tipo_precio_norm` (`MEDIO_MAYOREO`/`MAYOREO`/`DISTRIBUIDOR` si `> 0`, si no `precio_venta`) — `src-tauri/src/lib.rs:23440-23446` | `detalle.tipo_precio_vendido` → `precio_por_tipo_cliente` / `precio_base_por_cantidad` — `src-tauri/src/lib.rs:29949-29960` (idéntico a Ventas) | ⚠️ **Cotizaciones usa un `match` propio en vez de `precio_base_por_cantidad`/`precio_por_tipo_cliente`** |

### Conclusión Área 3

- **Apartados** es casi idéntico a **Ventas** en la validación de precio (misma base de costo, misma rama MANUAL con piso de costo, mismo permiso, mismo piso de `precio_minimo_venta` con bypass promo/pérdida y mismo epsilon). La única divergencia: la rama `origen_precio_base == "PRECARGADO"` en Apartados salta toda validación (hallazgo E). Apartados tampoco aplica el tope + autorización de artículo diverso que sí tiene Ventas.
- **Cotizaciones** es el flujo divergente en 6 dimensiones: (1) usa `p.precio_costo` en lugar de `costo_promedio`/inventario; (2) inventa un piso ad-hoc del 90% del costo cuando `precio_minimo_venta == 0`; (3) no tiene rama de precio manual ni verificación de permiso `permitir_precio_manual_todos`; (4) usa `apply_cotizacion_promotion` (otra implementación) en lugar de `apply_active_promotion`; (5) epsilon de comparación 0.005 vs 0.0001; (6) no aplica tope + autorización de artículo diverso.

### Actualización 2026-09-01 — Unificación C/E/F implementada

> **Nota:** la tabla comparativa de arriba describe el estado **auditado antes del fix**. A continuación se documenta la implementación que unifica el flujo de cotización con Ventas/Apartados.

**Qué se implementó (backend, `src-tauri/src/lib.rs:24003-24212`):**

1. **Base de costo unificada:** ya no es `p.precio_costo` únicamente — ahora es `COALESCE(NULLIF(i.costo_promedio,0), NULLIF(p.costo_promedio,0), p.precio_costo)`, expuesta por el helper nuevo `query_producto_con_stock` (`src-tauri/src/products.rs:469-557`) que centraliza la consulta producto+inventario para ventas (INNER join), apartados (INNER join) y cotizaciones (LEFT join — un producto sin renglón de inventario en la sucursal sigue siendo cotizable). **Dimensión 1 cerrada.**
2. **Se eliminó el piso ad-hoc `costo*0.9`** de cotizaciones. **Dimensión 2 cerrada.** La regla de referencia (ver Hallazgo F) cubre ahora el precio por debajo de lista/promo.
3. **Rama MANUAL explícita** en cotización, idéntica a `sales.rs:441-459`: permiso `!permitir_precio_manual_todos && !is_admin_role` ⇒ rechazo; piso `costo > 0.0 && p + 0.001 < costo && !permite_vender_bajo_costo` ⇒ rechazo. **Dimensión 3 cerrada.**
4. **`apply_active_promotion`** (la misma de Ventas/Apartados) reemplaza a `apply_cotizacion_promotion`, que se **eliminó** (estaba muerta/duplicada). **Dimensión 4 cerrada.**
5. **Epsilon 0.0001** (antes 0.005) en las comparaciones de mínimo y de referencia. **Dimensión 5 cerrada.**
6. **Dimensión 6 (tope + autorización de artículo diverso): NO portada — DECISIÓN (D1).** El control real de topes de artículo diverso vive en el **cobro/apartado** (`validate_diverse_sale_authorization`, `src-tauri/src/sales.rs:1128`); la cotización es un documento informativo y no descuenta inventario ni cobra. Portar el tope a cotizaciones rechazaría cotizaciones legítimas de presupuesto sin ningún control real que ganar. Se documenta la **divergencia** en el reporte: una cotización puede registrar un artículo diverso fuera de tope, y el control se aplica cuando esa línea se convierte en venta o apartado.

**Hallazgo F cerrado (decisión D2):** el permiso `permitir_precio_manual_todos`/admin se exige **solo** cuando `final_price + 0.0001 < reference` (precio de referencia = lista/promo). Cotizar a lista, con promo aplicada o por encima del reference **nunca** pide permiso; el descuento efectivo es el que dispara la regla. Aplica también un piso de costo cuando `!permite_vender_bajo_costo`. La rama MANUAL etiquetada usa el mismo guard (protección doble por etiqueta).

**Hallazgo E cerrado como semántica intencional (decisión D3):** la rama `PRECARGADO` de cotización (igual que en apartado) **solo** exige `precio_unitario > 0` y honra el precio histórico pactado, sin revalidarlo contra mínimo/costo actuales. Se documentó con comentarios explícitos en ambas ramas (`lib.rs:24100-24106` y `:30104-30108`) y se fijó el contrato con tests de regresión. **Decisión:** no se añade hash/referencia de la cadena en esta iteración; el hardening queda documentado como follow-up.

**Frontend** — `guardarCotizacionVenta` (`src/ventas/components/NuevaVenta.tsx:2481-2488`) ahora envía `origenPrecioBase` por renglón: `carrito[idx]?.precioYaResuelto ? 'PRECARGADO' : (origenPrecioBase || 'MOSTRADOR')` — espejo del payload de apartado (`NuevaVenta.tsx:2561`). El backend recibe `CotizacionDetalleInput.origen_precio_base: Option<String>` (`src-tauri/src/lib.rs`).

**Bug corregido de paso:** el snapshot de la cotización duplicaba el descuento cuando había promoción (recomputaba `precio_original − precio_unitario` tras ya haber ajustado `precio_original`). Ahora `descuento_unitario = round_money((base_price − final_price).max(0))` con `precio_original = base_price` y `precio_unitario = final_price` (`src-tauri/src/lib.rs:24170-24173`).

**Hallazgo J revelado por la auditoría de cierre C/E/F (ℹ️, sin fix — deuda menor):** quirk visual del PDF de cotización editado. La columna "Precio Unitario" del PDF del historial (`HistorialCotizacionesModal.tsx:445`) imprime `precioOriginal` (lista) en vez de `precioUnitario`, mientras el importe cobra `cantidad * precioUnitario` (449). Por diseño de la regla F (`lib.rs:24135-24148`) un precio cotizado **por encima** de lista no pide permiso y se persiste tal cual (`final > base` → `descuento = 0`), así que el PDF muestra la lista con descuento $0 y un importe mayor, sin reflejar el precio cobrado en la columna unitaria. No es error de cálculo (subtotal/descuento/total correctos) ni del ticket ESC/POS (que sí usa `precioUnitario`: `NuevaVenta.tsx:2443`, `HistorialCotizacionesModal.tsx:561`). Se documenta sin corregirse; quedó para otra sesión.

**Tests nuevos (9):** `cotizacion_precio_manual_sin_permiso_rechazado`, `cotizacion_precio_manual_bajo_costo_rechazado_sin_interruptor`, `cotizacion_precio_manual_bajo_costo_permitido_con_interruptor`, `cotizacion_precio_lista_sin_permiso_permitido`, `cotizacion_precio_bajo_minimo_rechazado`, `cotizacion_descuento_por_debajo_referencia_sin_permiso_rechazado`, `cotizacion_descuento_por_debajo_referencia_con_permiso_permitido`, `cotizacion_precargada_honra_precio_historico_bajo_minimo_y_costo`, `cotizacion_promo_con_permite_perdida_bajo_minimo_se_respeta`. Se actualizó además `cotizacion_respeta_piso_minimo_explicito_con_interruptor` a la nueva semántica (rechazo por mínimo + regla de referencia).

---

## 4. Auditoría de permisos y autorización (backend vs frontend)

| Operación | Guard backend | Gate frontend | Veredicto |
|---|---|---|---|
| **Cancelar venta** | `validate_cancellation_authorizer`: auto-autorización requiere `!is_admin_role` + `authorized_user_id == actor.id` + `permitir_cancelacion_usuario` + monto ≤ tope + password válido; si no, ADMIN/SUPERADMIN autorizador + password + misma sucursal. `src-tauri/src/sales.rs:683`, `src-tauri/src/sales.rs:915-1029` (mensajes: *"Solo un ADMIN o SUPERADMIN puede autorizar cancelaciones."*, *"Esta operación excede el monto permitido para auto-autorización..."*) | `canManageSale = user?.role === 'SUPERADMIN' || user?.role === 'ADMIN'` OR `(user?.role === 'USUARIO' && permitirCancelacionUsuario)` — `src/ventas/components/HistorialVentas.tsx:127`, `src/ventas/components/HistorialVentas.tsx:684`; textos en `src/ventas/components/HistorialVentas.tsx:771-808` | ✅ **consistente** |
| **Cancelar apartado** | `validate_cancellation_authorizer(&tx, &input.authorized_user_id, &input.authorization_secret, &sucursal_id, total, &actor.id, &actor.role)` (mismo helper que cancelar venta) — `src-tauri/src/lib.rs:30423-30428`; `auto_autorizado = !is_admin_role(&actor.role) && input.authorized_user_id == actor.id` — `src-tauri/src/lib.rs:30428`. Exige `estado == "ABIERTO"` | `isSuperAdmin`, `canCancelOrLiquidate = SUPERADMIN || ADMIN`, `canSelfAuthCancel = user?.role === 'USUARIO' && permitirCancelacionUsuario` — `src/ventas/components/HistorialApartadosModal.tsx:177-184`; texto de tope en `src/ventas/components/HistorialApartadosModal.tsx:857`; botón en `src/ventas/components/HistorialApartadosModal.tsx:905` | ✅ **consistente** |
| **Devolución** | `ensure_active_user_tx` + `ensure_can_read_sucursal`. Auto-autorización (`!is_admin_role(&actor.role) && actor.id == devolucion.usuario_autorizo_id`): exige `permitir_devolucion_usuario == 1` + `total_devuelto <= monto_max_devolucion_usuario` + password del propio usuario — `src-tauri/src/lib.rs:29052-29084`. Si no: `get_active_usuario_by_id` + `ensure_admin_or_superadmin` + (si no superadmin) `autorizador.sucursal_id == sucursal_id` + password del autorizador — `src-tauri/src/lib.rs:29085-29110`. Exige `estado == "COMPLETADA"` | `canManageSale` OR `(user?.role === 'USUARIO' && permitirDevolucionUsuario)` — `src/ventas/components/HistorialVentas.tsx:672` | ✅ **consistente** |
| **Venta en pérdida / bajo costo** | `permite_vender_bajo_costo` desde `configuracion_general.permitir_venta_bajo_costo_general` (`config_permite_venta_bajo_costo_general`); rama MANUAL además exige `permitir_precio_manual_todos || is_admin_role` — `src-tauri/src/sales.rs:448-458`; en apartados `src-tauri/src/lib.rs:29930-29940` | `precioEditable = ventaConfig.permitirPrecioManualTodos || user?.role === 'ADMIN' || user?.role === 'SUPERADMIN'` — `src/ventas/components/NuevaVenta.tsx:889` | ✅ **consistente** (venta y apartado) |
| **Artículo diverso fuera de tope** | `requiere_autorizacion_diverso` ⇒ `get_active_usuario_by_id` + `ensure_admin_or_superadmin` + misma sucursal + password + motivo — `src-tauri/src/sales.rs:544-548`, `src-tauri/src/sales.rs:1140-1206` (*"Solo ADMIN o SUPERADMIN pueden autorizar artículos diversos fuera de tope."*) | Flujo de autorización visible solo si `user?.role === 'USUARIO'` — `src/ventas/components/NuevaVenta.tsx:4000`; texto en `src/ventas/components/NuevaVenta.tsx:4063` (*"...Se requiere autorización de ADMIN o SUPERADMIN."*); `helperText="Selecciona un ADMIN o SUPERADMIN activo de la sucursal."` en `src/ventas/components/NuevaVenta.tsx:4090` | ✅ **consistente** |
| **Precio manual en venta / apartado** | `!permitir_precio_manual_todos && !is_admin_role(&user_role)` ⇒ `AppError::Auth("No tienes permiso para aplicar precios personalizados.")` — `src-tauri/src/sales.rs:448-452`, `src-tauri/src/lib.rs:29930-29934` | `precioEditable` (ver arriba) — `src/ventas/components/NuevaVenta.tsx:889` | ✅ **consistente** |
| **Precio manual en cotización** | **Sin guard alguno** — `insert_cotizacion_with_details` no distingue rama MANUAL ni verifica `permitir_precio_manual_todos`; el precio de línea entra por `det.precio_unitario` y solo se valida contra el piso genérico (`precio_minimo_venta` o `costo*0.9`) — `src-tauri/src/lib.rs:23363-23494` | En `NuevaVenta`, el precio de la línea de cotización se toma del carrito (ya gateado por `precioEditable`) o de `resolvePrecioCotizacionRow` (`src/ventas/components/NuevaVenta.tsx:601`) | ⚠️ **backend de cotización más permisivo que venta/apartado**; no explotable por la UI actual pero es una inconsistencia (defensa en profundidad ausente) — hallazgo F |
| **Autorización multi-sucursal** (feature del commit `39c2777`) | `authorization::user_can_access_branch` consulta `usuarios_sucursales_autorizadas` (`WHERE usuario_id = ?1 AND sucursal_id = ?2 AND COALESCE(eliminado,0) = 0`) — `src-tauri/src/authorization.rs:17-41`; helpers `require_active_user_in_branch` / `require_active_admin_in_branch` — `src-tauri/src/authorization.rs:71-111` | — | ✅ **cerrado completo** — terminal binding del login funcionaba desde `39c2777`; guards de lectura cableados al grant en las 3 fases de hoy; creación de venta = terminal binding por diseño; selector de sucursal para no-superadmin = **NO APLICA (decisión de producto)** — ver 4.b |

### 4.b — Autorización multi-sucursal: qué funcionaba y qué faltaba (línea de tiempo corregida)

> **Nota de revisión (post-auditoría):** la redacción original de este hallazgo ("un usuario con grant seguirá recibiendo *'No tienes permisos'* en toda operación salvo el binding de login") era **imprecisa**. Tras revisar `git log` / `git show` de cada commit, la formulación correcta es: **los guards de lectura en sesión propia no eran grant-aware; el terminal binding del login sí funcionaba correctamente desde el 31 de agosto (`39c2777`).** Detalle abajo.

#### Línea de tiempo

| Momento | Commit / estado | Qué había | Operar en sucursal ajena |
|---|---|---|---|
| 2026-08-29 | `4bc1596` | `authorization.rs` con chequeo **estricto** (`is_superadmin() \|\| self.branch_id == branch_id` — `authorization.rs@4bc1596:16-17`). `usuarios_sucursales_autorizadas` **no existe** en `lib.rs` (grep sin resultados) | Imposible para no-superadmin, sin excepción |
| 2026-08-31 20:21 | `39c2777` ("autorizacion multi-sucursal") | Se agrega la tabla + `user_can_access_branch` (`authorization.rs@HEAD:17-41`) y se cablea en **dos sitios**: (1) el login — `lib.rs@HEAD:7433`; (2) el dropdown de usuarios de la pantalla de login filtrado por sucursal — `lib.rs@HEAD:7489` (`EXISTS (SELECT 1 FROM usuarios_sucursales_autorizadas ...)`). **NO se cablea** en `ensure_can_read_sucursal` / `scoped_sucursal_for_read` / `ensure_can_read_venta` / `ensure_can_read_apartado` | ✅ vía **terminal binding** — ❌ vía consulta cross-branch en sesión |
| 2026-09-01 mañana | `39c2777` + cambios menores sin commitear | Estado auditado. `git show HEAD:src-tauri/src/lib.rs:4166-4172` y el grep de la auditoría (`4873:fn ensure_can_read_sucursal(user: &Usuario, sucursal_id: &str)`) confirman la firma **vieja** y el cuerpo `is_superadmin(user) \|\| user.sucursal_id == sucursal_id` | (prueba manual "de Miguel" aquí) |
| 2026-09-01 "las 3 fases de hoy" | working tree actual (sin commitear) | `ensure_can_read_sucursal`, `ensure_can_read_venta`, `ensure_can_read_apartado` ahora reciben `conn` y llaman `authorization::user_can_access_branch_with_scope`; `scoped_sucursal_for_read` recibe `conn`, devuelve `AppResult` y valida el grant; nuevo `user_can_access_branch_with_scope`; **+6 tests** (`ensure_can_read_sucursal_passes_with_grant`, `scoped_sucursal_for_read_resolves_authorized_branch`, etc.). `git diff HEAD -- src-tauri/src/lib.rs` líneas ~1267-1322 del diff | ✅ también vía consulta cross-branch en sesión (lectura / historial / reportes) |

#### El mecanismo que sí funcionaba: rebinding de sesión en el login

En `39c2777`, el login **no solo verifica** el grant, sino que **reescribe la sucursal de la sesión** — `lib.rs@HEAD:7432-7442`:
```rust
if !authorization::user_can_access_branch(&conn, &usuario.id, &terminal_sucursal_id)? {
    return Err(... "no pertenece a la sucursal configurada en este equipo ...");
}
usuario.sucursal_id = terminal_sucursal_id;   // la sesión se fija a la sucursal del terminal
```
Esa `Usuario` con `sucursal_id` sobrescrita se guarda en la sesión (`*sesion = Some(usuario.clone())` — `lib.rs@HEAD:7319`). Test que lo fija como diseño: `login_por_usuario_respeta_autorizacion_y_sesion_de_terminal` (`lib.rs@HEAD:3422`), con el assert literal *"la sesión se fija a la sucursal del terminal aunque no sea la sucursal asignada"*.

**Consecuencia:** si un usuario asignado a SUC-1 pero autorizado a SUC-2 inicia sesión en un equipo configurado para SUC-2, su sesión pasa a `sucursal_id = "SUC-2"` y **todos los guards viejos pasan** porque comparan contra `user.sucursal_id` (que ahora vale `"SUC-2"`). Crear ventas incluido: `registrar_venta_blocking` usa `SaleActor { branch_id: actor.sucursal_id, ... }` (`lib.rs@HEAD:31026`), y ese path **no cambió hoy** (`git diff HEAD` no lo toca).

#### Lo que NO funcionaba en `39c2777` y arreglaron las 3 fases

Con la sesión atada a SUC-1, **consultar** datos de SUC-2 (historial de ventas, inventario, reportes, apartados) pasando `sucursal_id = "SUC-2"` a un comando de lectura:
- `scoped_sucursal_for_read` forzaba `Some(user.sucursal_id.clone())` para no-superadmin → la consulta se re-scopeaba a SUC-1 en silencio (`lib.rs@HEAD:4140-4148`).
- `ensure_can_read_sucursal` / `ensure_can_read_venta` / `ensure_can_read_apartado` devolvían *"No tienes permisos para consultar información de otra sucursal."* para cualquier `sucursal_id != user.sucursal_id` (`lib.rs@HEAD:4166-4194`).

Ninguno consultaba `usuarios_sucursales_autorizadas`. `registrar_devolucion_blocking` usa `ensure_can_read_sucursal(&actor, &sucursal_id)` y `cancelar_apartado_blocking` también — así que esas operaciones tampoco reconocían el grant en sesión propia. Las 3 fases de hoy cablearon las 4 funciones al grant.

#### Qué no se cableó, y por qué está bien así

- Los helpers `require_active_user_in_branch` / `require_active_admin_in_branch` (`authorization.rs:71-111`) siguen **sin invocarse** desde `lib.rs` (grep sin resultados). El wiring nuevo usa `user_can_access_branch_with_scope` directamente en las 4 funciones de lectura, no estos helpers. Es deuda cosmética (código muerto), no un gap funcional.
- El path de **creación de venta** (`registrar_venta_blocking` → `SaleActor { branch_id: actor.sucursal_id }`) **no cambió** y **debe seguir así — decisión de diseño (2026-09-01)**. Una venta implica cobro físico y descuento de inventario en tiempo real, así que debe depender del terminal físico donde está el cajero (terminal binding), no de un permiso abstracto de "puede consultar otra sucursal". Crear una venta en sucursal ajena funciona vía terminal binding, por diseño.
- **Frontend: no se agrega selector de sucursal para no-superadmin — DECISIÓN DE PRODUCTO, NO APLICA como follow-up (2026-09-01).** Investigado el 2026-09-01: no hay ninguna superficie donde un no-superadmin elija una sucursal ajena; todas las vistas hacen `isSuperAdmin ? <selector> : user.sucursalId`. Evidencia: `HistorialVentas.tsx:174` + `:526` (`{isSuperAdmin && (<TextField select label="Sucursal" .../>)}`), `TurnosView.tsx:159-164` (`disabled={!isSuperAdmin}`), `AuditoriaView.tsx:84,152-163`, `DashboardView.tsx:176,423-443` (resto = `"Mi sucursal"`), `InventarioView.tsx:113` (`sucursalConsulta = isSuperAdmin ? selectedSucursalId : userSucursalId`), `IndicadorVentasView.tsx:53` / `IndicadorInventarioView.tsx:46` / `RentabilidadView.tsx:47` / `FinanzasView.tsx:66-67`. El único consumidor frontend de `usuarios_sucursales_autorizadas` es `UsuariosView.tsx:305` (pantalla admin de gestión de grants), que dice literalmente *"Solo puede iniciar sesión en su sucursal asignada"* (`UsuariosView.tsx:775`).
  - **Justificación de negocio:** el caso de uso real es **cobertura de turno** — el usuario se traslada físicamente a la otra sucursal y se loguea ahí; ya está resuelto por el terminal binding desde el 31 de agosto (`39c2777`). El caso de **supervisión remota** (consultar reportes de otra sucursal sin moverse) ya lo cubre SUPERADMIN con el selector que existe en todas las pantallas. **No existe la necesidad de que un ADMIN/USUARIO consulte remotamente reportes de otra sucursal sin moverse**, así que no se construye ese hook + selector.
  - **Consecuencia técnica:** los guards de lectura grant-aware quedan como un **superset seguro y latente** desde la UI actual — nada les llega con un `sucursal_id` ajeno salvo SUPERADMIN (que ya pasaba por `is_superadmin`). No hace falta rollback: son correctos, defensivamente sanos y no habilitan nada indebido. Si el negocio cambiara de opinión sobre la supervisión remota para ADMIN, el backend ya está listo y solo faltaría la UI.

#### Sobre la prueba manual de esta mañana

Lo que "ya funcionaba antes de las 3 fases" y es consistente con esta línea de tiempo:
1. **Login** en un equipo/terminal apuntando a la sucursal ajena → funciona desde `39c2777` (chequeo del grant + rebinding de `sucursal_id`).
2. **Dropdown de selección de usuario** en la pantalla de login filtrado por sucursal → funciona desde `39c2777` (`lib.rs@HEAD:7489`).
3. **Búsqueda de clientes** → funciona siempre: los clientes son globales, `get_clientes` (`lib.rs@HEAD:9173`) no aplica filtro de sucursal obligatorio.

Lo que **no** se probó (o no con la sesión atada a la sucursal propia): entrar a Historial de Ventas / Inventario / Apartados de la **otra** sucursal sin que el terminal estuviera físicamente configurado para ella. Ese es el gap que la auditoría detectó y que el fix de hoy cubre.

#### Tests de `authorization.rs`

**Existentes en `39c2777` (todos pasan, forman parte de los 114):** `blocked_and_deleted_users_are_rejected`, `operational_user_cannot_pass_admin_guard`, `admin_is_scoped_and_superadmin_is_global`, `active_user_must_match_expected_branch`, `authorized_additional_branch_passes_guards`, `revoked_authorization_loses_additional_branch_access`, `login_por_usuario_respeta_autorizacion_y_sesion_de_terminal` — ejercitan `user_can_access_branch` / los helpers / el rebinding de sesión de forma aislada.
**Agregados en las 3 fases de hoy:** `ensure_can_read_apartado_respects_grant`, `ensure_can_read_venta_respects_grant_and_user_scope`, `ensure_can_read_sucursal_passes_with_grant`, `ensure_can_read_sucursal_rejects_unauthorized`, `scoped_sucursal_for_read_resolves_authorized_branch` (+1) — ahora sí ejercitan los guards de lectura contra el grant.

> **Re-verificación post C/E/F (2026-09-01):** `insert_cotizacion_with_details` (reescrita en C/E/F) **sí respeta el guard grant-aware** — su entry point de POS exige `ensure_can_read_sucursal` (`lib.rs:24270`) antes del insert, y `create_cotizacion_blocking` se scopea a la rama de sesión sin aceptar sucursal del input (`lib.rs:24227`); sin comparación restrictiva `user.sucursal_id == sucursal_id` en memoria. Las 3 lecturas/vínculo de cotización (`get_cotizacion_detalle` @24427, `precargar_cotizacion_en_pos` @24610, `vincular_cotizacion_conn` @24659) siguen con su chequeo inline preexistente desde `6741ec4c` (22-jun), conservado idéntico durante el refactor de hoy — **no reintroducido** → **Hallazgo K (ℹ️)**. Coherente con el terminal binding: no explotable, no es regresión.

---

## 5. Auditoría de "columna/tabla nueva sin propagar" — schema COMPLETO

| Qué se revisó | Resultado | Evidencia |
|---|---|---|
| 45 tablas del schema Supabase vs 44 lotes de `sync_upload_plans` en `lib.rs` | ⚠️ **1 tabla sin plan de upload** | Script comparativo (abajo) |
| Cobertura columna-a-columna de las 22 tablas críticas | ✅ | checker Área 2: 580/580 columnas bidireccionales |

### Comparación schema ↔ upload plans

**Tablas en `supabase/schema_ferre_pos_completo.sql` (45):**
`apartados`, `apartados_pagos`, `bitacora_auditoria`, `caja_movimientos`, `cajas_sesiones`, `catalogo_dun`, `categorias`, `clientes`, `clientes_datos_fiscales`, `compras`, `configuracion_general`, `cotizacion_detalles`, `cotizaciones`, `creditos_abonos`, `detalle_apartados`, `detalle_compras`, `detalle_devoluciones`, `detalle_ordenes_compra_sugeridas`, `detalle_traspasos`, `detalle_ventas`, `devoluciones`, `empresa_config_fiscal`, `facturas_emitidas`, `garantias`, `inventario_sucursal`, `marcas`, `mermas_ajustes`, `movimientos_inventario`, `ordenes_compra_sugeridas`, `pagos_compras`, `perifericos_config`, `presupuestos_obra`, `producto_trazabilidad`, `productos`, `promocion_sucursales`, `promociones`, `promociones_perdida_permitida`, `proveedores`, `proyectos`, `sucursales`, `traspasos`, `unidades`, `usuarios`, `usuarios_sucursales_autorizadas`, `ventas`.

**Tablas con plan de upload en `sync_upload_plans` (44):** todas las anteriores **excepto `perifericos_config`**.

**Tabla del schema sin plan de upload: `perifericos_config`.**

- Es configuración **por-equipo/PC**: fila única con `id INTEGER PRIMARY KEY CHECK(id = 1)`, nombres de impresora (`impresora_tickets`, `impresora_etiquetas`), dimensiones de etiqueta, densidad de ticket — `src-tauri/src/lib.rs:7057-7070` y `src-tauri/src/lib.rs:5052`.
- El `CREATE TABLE` local **no** incluye columnas de sync (`sincronizado`, `eliminado`, `updated_at` de sincronización) — `src-tauri/src/lib.rs:7057-7070`. → deliberadamente **local-only**. ✅ **No debe sincronizarse.**
- Pero **sí existe** en `supabase/schema_ferre_pos_completo.sql` → tabla remota muerta (drift de schema, no un bug funcional).
- Tampoco está en `BACKUP_TABLES` ni en `LOCAL_ONLY_BACKUP_TABLES` (`const LOCAL_ONLY_BACKUP_TABLES: &[&str] = &["notificaciones", "tickets_espera"]` — `src-tauri/src/backup.rs:59`) → la config de periféricos se pierde en un restore (por diseño, ya que es específica de la máquina, pero conviene documentarlo).
- `migrate_perifericos_config` en `src-tauri/src/lib.rs:7054-7122`.

**Resto:** `catalogo_dun`, `empresa_config_fiscal`, `pagos_compras`, `promociones_perdida_permitida`, `usuarios_sucursales_autorizadas`, `presupuestos_obra`, `proyectos`, etc. **sí** tienen plan de upload. No hay ninguna tabla que "debería sincronizarse y no lo hace".

`tickets_espera` (agregada hoy a `LOCAL_ONLY_BACKUP_TABLES` — `git diff` de `src-tauri/src/backup.rs:59`) **no** está en el schema Supabase — correcto, es local-only intencional. Añadida también a `LOCAL_ONLY_BACKUP_TABLES` para que entre en el respaldo local.

### Conclusión Área 5

Un único desajuste: `perifericos_config` existe en el schema Supabase pero es (correctamente) local-only y no se sincroniza — tabla remota muerta. Ninguna columna nueva quedó sin propagar en las tablas que sí sincronizan (580/580 cubiertas bidireccionalmente).

---

## 6. Auditoría de manejo de errores en el sync worker (blindaje de locks)

| Qué se revisó | Resultado | Evidencia |
|---|---|---|
| WAL + busy_timeout | ✅ | `PRAGMA journal_mode = WAL;` + `PRAGMA busy_timeout = 5000;` — `src-tauri/src/lib.rs:5004-5006` |
| Detección + retry ante `database is locked` | ✅ | `is_sqlite_busy_message` cubre `database is locked`, `database table is locked`, `database schema is locked`, `sqlstate[5]`, `busy` — `src-tauri/src/lib.rs:26178-26185`. `with_sqlite_busy_retry`: `SYNC_SQLITE_BUSY_RETRY_ATTEMPTS = 3` (`src-tauri/src/lib.rs:131`), reintentos con `retry_delay(attempt)` (backoff), y si se agotan devuelve `"{context} no se pudo completar porque SQLite siguió ocupado tras varios reintentos."` — `src-tauri/src/lib.rs:26187-26208` |
| Lock retenido durante el round-trip HTTP | ✅ **no ocurre** | `upload_rows_batch_table(conn: &Connection, ...)` recibe `&Connection` (no `&mut`), sin `BEGIN`/transacción envolviendo el POST: hace `query_json_rows_with_local_ids` (SELECT) → `upload_rows_chunk_with_retry` (HTTP) → `mark_uploaded_rows_synced` (UPDATE) — `src-tauri/src/lib.rs:27961-28021`. Comentario explícito: *"no se retiene una conexión del pool durante los round-trips HTTP del bucle; se obtiene una conexión fresca por tabla y se libera al terminar"* — `src-tauri/src/lib.rs:28134-28136` |
| Conexión fresca por tabla | ✅ | `for (table, conflict_target, sql) in plans { let conn = pool.get()...; }` — `src-tauri/src/lib.rs:28141-28145` |
| Fallo parcial deja la DB bloqueada | ✅ **no** | Los errores por tabla se acumulan en `errors` y el ciclo continúa (*"subida de {table} pospuesta"*), no aborta con lock — `src-tauri/src/lib.rs:28158-28163`. Al final, si `!errors.is_empty()` devuelve `"Subida parcial: N tabla(s) fallaron"` — `src-tauri/src/lib.rs:28195-28201` |
| Arranque del ciclo | ✅ | `with_sqlite_busy_retry("El arranque del ciclo de sincronización", || { ... ensure_sync_uuids, evaluate_business_notifications, count_sync_pending, get_supabase_config_from_conn ... })` — `src-tauri/src/lib.rs:28108-28128` |
| Cierre del ciclo (notificación de éxito) | ✅ | `with_sqlite_busy_retry("El cierre del ciclo de sincronización", || { ... upsert_notification ... })` — `src-tauri/src/lib.rs:28166-28193` |
| Panic dentro del ciclo | ✅ | `std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| { ... }))` en `start_sync_worker` — `src-tauri/src/lib.rs:28212-28214` |
| Idempotencia ante reintento tras HTTP OK | ✅ | Endpoint con `?on_conflict={conflict_target}` (upsert) — `src-tauri/src/lib.rs:27976-27981`. Si el lock ocurre en `mark_uploaded_rows_synced` (posterior al POST), el retry re-ejecuta `upload_rows_batch_table` → re-SELECT de las mismas filas (siguen `sincronizado = 0`) → re-POST idempotente → re-marca |
| Restore de backup | ✅ | Todo el `apply` va dentro de `(|| { ... })()` con `tx`; `PRAGMA foreign_keys = OFF` antes y `PRAGMA foreign_keys = ON` **siempre** después (`enable_result` se calcula fuera del closure y `apply_result?; enable_result?;`) — `src-tauri/src/backup.rs:291-298`. FK check con detalle antes del `commit`; si hay violaciones se devuelve `AppError::Validation` y la `tx` se descarta (rollback) — `src-tauri/src/backup.rs:266-289` |
| Recuperación de dependencias en pull | ⚠️ **no verificado a fondo** | `apply_remote_delta_rows_with_dependencies(conn: &mut Connection, ...)`: ante `is_foreign_key_pull_error` descarga las tablas padre (`sync_dependency_chain`) y re-aplica de forma **recursiva** — `src-tauri/src/lib.rs:26210-26243`. No se trazó si cada `apply_remote_delta_rows` abre su propia transacción con rollback limpio ante un fallo a mitad de la recursión |

### Observaciones (no bloqueantes)

1. ⚠️ `with_sqlite_busy_retry` re-ejecuta el **closure completo** en cada reintento, incluido un `upload_rows_chunk_with_retry` (POST a Supabase) que puede haber tenido éxito ya. Es **seguro** por el upsert `on_conflict` idempotente, pero re-envía el payload (coste de egress) si el lock aparece en el `mark_uploaded_rows_synced` posterior — `src-tauri/src/lib.rs:28146-28157`.
2. ⚠️ Ruta de **pull**: `apply_remote_delta_rows_with_dependencies` (recursión ante FK error) — verificar en un follow-up que las transacciones internas hacen rollback limpio si la recursión falla a media aplicación. No es un hallazgo confirmado.

### Conclusión Área 6

El blindaje de locks del lado **upload** es **sólido**: WAL + `busy_timeout` de 5 s + 3 reintentos con backoff + conexión fresca por tabla + sin lock retenido durante HTTP + errores no fatales + upserts idempotentes + `catch_unwind`. **No se encontró ningún camino que deje la base de datos permanentemente bloqueada.** Queda un follow-up de verificación en la ruta de pull recursivo.

---

## Resumen de hallazgos accionables

| # | Severidad | Hallazgo | Evidencia (archivo:línea) |
|---|---|---|---|
| **A** | ✅ **Resuelto hoy** (era ❌ regresión) | Recibir una orden de compra sugerida (`estado → "RECIBIDA"`) **siempre fallaba**: el nuevo `normalize_business_datetime_input` rechaza strings de solo dígitos, pero el reabasto pasaba `current_timestamp_string()` (epoch en segundos) como `fecha` de la compra. **Fix (2026-09-01):** se reemplazó `current_timestamp_string()` por `current_sqlite_timestamp(&tx)` (devuelve `SELECT datetime('now')`, ISO 8601) en el reabasto y en el pago de compra; se agregaron 2 tests; suite **121/121 verde**. | Fix vivo: `src-tauri/src/lib.rs:20339` (`let fecha_compra = current_sqlite_timestamp(&tx)…`, reabasto), `src-tauri/src/lib.rs:17820` (`let fecha = current_sqlite_timestamp(&tx)…`, `registrar_pago_compra_blocking`), `src-tauri/src/sync_status.rs:25-28` (`current_sqlite_timestamp`). Tests: `src-tauri/src/stock_operations.rs:1011` `purchase_rejects_epoch_timestamp_for_fecha`, `:1039` `purchase_accepts_iso8601_fecha_for_post_purchase`. Contexto original: `src-tauri/src/validation.rs:55-60`, `src-tauri/src/stock_operations.rs:128` (`validate_purchase` → `post_purchase`) |
| **B** | ✅ **Cerrado en todas sus partes** (era ❌, redacción original imprecisa) | **Ver 4.b para la línea de tiempo completa.** En `39c2777` (31-ago) el **terminal binding del login ya funcionaba** — verifica el grant y reescribe `usuario.sucursal_id = terminal_sucursal_id`, con lo que toda operación en esa sucursal pasa. Lo que **no era grant-aware** eran los guards de **lectura en sesión propia** (`ensure_can_read_sucursal` / `_venta` / `_apartado` / `scoped_sucursal_for_read`). **Las 3 fases de hoy cablearon esas 4 funciones al grant (+5-6 tests) → backend cerrado.** Creación de venta: atada al terminal binding **por decisión de diseño**. Frontend (selector de sucursal para no-superadmin): **NO APLICA — decisión de producto (2026-09-01)** — el caso real es cobertura de turno vía traslado físico + login (ya resuelto por el terminal binding); la supervisión remota ya la cubre SUPERADMIN con el selector existente. Los guards grant-aware quedan como superset seguro y latente, sin rollback. | `authorization.rs@HEAD:17-41` (`user_can_access_branch`), `authorization.rs:71-111` (helpers sin callers), `lib.rs@HEAD:7432-7442` (login + rebinding de `sucursal_id`), `lib.rs@HEAD:3422` (test `login_por_usuario_respeta_autorizacion_y_sesion_de_terminal`), `lib.rs@HEAD:4140-4194` (guards de lectura viejos, no grant-aware), `git diff HEAD -- src-tauri/src/lib.rs` ~1267-1322 (fix de hoy), `lib.rs@HEAD:31026` (`SaleActor { branch_id: actor.sucursal_id }`, sin cambios) |
| **C** | ✅ **Implementado (2026-09-01)** (era ⚠️) | La validación de precio de cotizaciones se **unificó** con Ventas/Apartados. `insert_cotizacion_with_details` (`src-tauri/src/lib.rs:24003+`) ahora usa: base de costo `COALESCE(NULLIF(i.costo_promedio,0), NULLIF(p.costo_promedio,0), p.precio_costo)`; rama MANUAL idéntica a `sales.rs:441-459` (permiso `permitir_precio_manual_todos`/admin + piso de costo `p+0.001<costo` salvo `permite_vender_bajo_costo`); `apply_active_promotion` (se eliminó `apply_cotizacion_promotion`); epsilon 0.0001 (antes 0.005); **sin piso ad-hoc `costo*0.9`**. El único `p.precio_costo` restante es el fallback del helper `query_producto_con_stock` (`src-tauri/src/products.rs:498`). Variante 6 (tope + autorización de artículo diverso): **NO portada — decisión → ver cierre de C más abajo** | `src-tauri/src/lib.rs:24003-24212` (nueva implementación), `src-tauri/src/products.rs:469-557` (`query_producto_con_stock`), `src-tauri/src/products.rs:267` (`apply_active_promotion`), borrado de `apply_cotizacion_promotion` |
| **D** | ✅ **Resuelto hoy** (era ⚠️) | `pagos_compras.fecha` (tabla sincronizada) y `compras.fecha` (vía reabasto) recibían epoch string sin normalizar; rompía `ORDER BY datetime(c.fecha)` (número → día juliano → `NULL` → ordena al final) y se propagaba a Supabase como texto numérico. **Fix (2026-09-01):** mismo cambio que Hallazgo A — `current_sqlite_timestamp(&tx)` en `lib.rs:17820` y `lib.rs:20339` | Fix vivo: `src-tauri/src/lib.rs:17820`, `src-tauri/src/lib.rs:20339`; consumo afectado antes: `src-tauri/src/lib.rs:2324` (`ORDER BY datetime(c.fecha) DESC`) |
| **E** | ✅ **Documentado como semántica intencional (2026-09-01)** (era ⚠️) | El bypass de `PRECARGADO` es **intencional** en Apartados y ahora también en Cotizaciones: una línea precargada viene de un historial/venta previa y debe honrar el precio pactado, sin revalidarlo contra el mínimo/costo actuales del catálogo. Se documentó con comentario explícito en la rama PRECARGADO de `crear_apartado_blocking` (`src-tauri/src/lib.rs:30104`, comentario) y en la rama PRECARGADO de `insert_cotizacion_with_details` (`src-tauri/src/lib.rs:24100-24106`). **Decisión:** NO se endurece con hash/referencia irreversible en esta iteración; el hardening de re-validación de la cadena de cotización queda documentado como follow-up | `src-tauri/src/lib.rs:24100-24106` (rama PRECARGADO cotización), `src-tauri/src/lib.rs:30104-30108` (rama PRECARGADO apartado + comentario). Tests de fijación del contrato: `tests::cotizacion_precargada_honra_precio_historico_bajo_minimo_y_costo` |
| **F** | ✅ **Cerrado (2026-09-01)** (era ⚠️) | `insert_cotizacion_with_details` ahora exige el mismo permiso que venta/apartado cuando el precio cotizado queda **por debajo del precio de referencia** (`final_price + 0.0001 < reference`): `!permitir_precio_manual_todos && !is_admin_role(user_role)` ⇒ rechazo, y piso de costo salvo `permite_vender_bajo_costo`. **Decisión (D2):** cotizar a lista, con promo aplicada o por encima del reference **nunca** pide permiso — el descuento real es el que dispara la regla (equivalente al gate de venta/apartado). La rama MANUAL explícita usa el mismo guard (protección adicional por etiqueta) | `src-tauri/src/lib.rs:24127-24140` (regla F en la rama de referencia), `src-tauri/src/lib.rs:24088-24099` (rama MANUAL). Tests: `cotizacion_descuento_por_debajo_referencia_sin_permiso_rechazado`, `cotizacion_descuento_por_debajo_referencia_con_permiso_permitido`, `cotizacion_precio_lista_sin_permiso_permitido` |
| **G** | ℹ️ | `perifericos_config`: tabla remota muerta en el schema Supabase (correctamente local-only, sin columnas de sync); además no está en `BACKUP_TABLES` ni `LOCAL_ONLY_BACKUP_TABLES`, por lo que la config de periféricos se pierde en un restore | `src-tauri/src/lib.rs:7054-7122`, `src-tauri/src/lib.rs:5052`, `src-tauri/src/backup.rs:59`, `supabase/schema_ferre_pos_completo.sql` |
| **H** | ℹ️ | `cancelar_apartado_blocking` compara `producto_id == "VENTA-DIVERSA"` (con guion) para saltar la reposición de stock, mientras el resto del código usa la clave `"VENTA_DIVERSA"` (con guion bajo) y compara contra `clave_producto`, no contra `producto_id`. Posible sentinel intencional; verificar | `src-tauri/src/lib.rs:30465` vs `src-tauri/src/sales.rs:409` (`product.clave_producto == "VENTA_DIVERSA"`), `src-tauri/src/lib.rs:29902` (`product.clave_producto.eq_ignore_ascii_case("VENTA_DIVERSA")`) |
| **I** | ℹ️/⚠️ | **Preexistente, no relacionado con el trabajo de hoy.** `get_inventario_consolidado` y `get_stock_critico_sucursales` exponen datos de **todas** las sucursales a **cualquier ADMIN**, sin respetar `usuarios_sucursales_autorizadas`. `get_inventario_consolidado`: `require_admin_or_superadmin` + `SUM(i.stock)` / desglose sobre todas las `sucursales` sin filtro. `get_stock_critico_sucursales`: `require_admin_or_superadmin` + `target_branch = sucursal_id.unwrap_or(user.sucursal_id)` sin `ensure_can_read_sucursal` → un ADMIN puede pasar cualquier `sucursal_id`. Es longevo y anterior a la feature multi-sucursal (`39c2777`). **Pendiente de decisión de negocio:** ¿el "consolidado" debe ser deliberadamente global para ADMIN, o debe respetar grants? | `src-tauri/src/lib.rs` `get_inventario_consolidado` / `get_inventario_consolidado_blocking` (sin filtro de sucursal), `src-tauri/src/lib.rs:23421-23432` (`get_stock_critico_sucursales`, sin `ensure_can_read_sucursal`) |
| **J** | ℹ️ | **Nuevo (2026-09-01), relacionado con la regla F — sin fix, deuda menor.** Quirk visual en el PDF de cotización del historial: la columna "Precio Unitario" imprime `precioOriginal` (precio de lista), pero el importe factura `cantidad * precioUnitario`. Cuando la regla F permite cotizar **por encima** de lista (final > base, sin permiso — `lib.rs:24178-24187`), el PDF muestra la lista (p. ej. $300) con descuento $0 e importe real mayor (p. ej. $500) → la columna no refleja el precio cobrado. Cálculos (subtotal/descuento/total) correctos; el ticket ESC/POS (post-guardado y reimpresión) sí usa `precioUnitario` → solo presentación. Verificado durante la auditoría C/E/F | `src/ventas/components/HistorialCotizacionesModal.tsx:445-449`; ticket correcto: `src/ventas/components/NuevaVenta.tsx:2443`, `src/ventas/components/HistorialCotizacionesModal.tsx:561`; regla F: `src-tauri/src/lib.rs:24135-24148` (branch else, final ≥ reference sin permiso) |
| **K** | ℹ️ | **Nuevo (2026-09-01), revelado por la re-verificación de B — no es hueco de seguridad.** `get_cotizacion_detalle` (`lib.rs:24427`), `precargar_cotizacion_en_pos` (`lib.rs:24610`) y `vincular_cotizacion_conn` (`lib.rs:24659`) validan sucursal con chequeo inline `cot_sucursal != user_sucursal` en vez de `ensure_can_read_sucursal` grant-aware. `git blame`: 24427/24610 vienen de `6741ec4c` (22-jun) y 24659 de `0e3a010` de hoy pero idéntico al baseline `39c2777` (verificado con `git show`) → **preexistente y conservado, no es regresión de C/E/F**. Sigue el mismo modelo de terminal binding decidido para B (no-superadmin opera solo en la rama de su sesión; SUPERADMIN pasa por `is_superadmin`), así que no es explotable. **Deuda menor de consistencia:** migrar a `ensure_can_read_sucursal` en sesión futura si se decide | `lib.rs:24427` (`get_cotizacion_detalle`), `lib.rs:24610` (`precargar_cotizacion_en_pos`), `lib.rs:24659` (`vincular_cotizacion_conn`); guard grant-aware de referencia: `lib.rs:5707-5719` + `authorization.rs:26-50` |

### Estado del Hallazgo B — CERRADO EN TODAS SUS PARTES (2026-09-01)

- **Backend:** ✅ cerrado. Los 4 guards de lectura (`ensure_can_read_sucursal`, `ensure_can_read_venta`, `ensure_can_read_apartado`, `scoped_sucursal_for_read`) son grant-aware y tienen tests (5-6 nuevos).
- **Creación de venta:** ✅ cerrado por **decisión de diseño** — permanece atada al terminal binding (cobro físico + inventario en tiempo real dependen del terminal, no de un permiso de consulta).
- **Frontend (selector de sucursal para no-superadmin con grant):** ✅ cerrado como **NO APLICA — decisión de producto (2026-09-01)**. El caso de negocio real es **cobertura de turno**: el usuario se traslada físicamente a la otra sucursal y se loguea ahí, lo cual ya resuelve el **terminal binding desde el 31 de agosto** (`39c2777`). El caso de **supervisión remota** (consultar reportes de otra sucursal sin moverse) ya lo cubre **SUPERADMIN** con el selector que existe en todas las pantallas. No existe la necesidad de que un ADMIN/USUARIO consulte remotamente otra sucursal → no se construye el hook + selector. Los guards grant-aware quedan como superset seguro y latente; no requieren rollback ni trabajo adicional.
- **Aclaración de la contradicción "ya funcionaba antes":** ✅ resuelta — línea de tiempo completa en la tabla de arriba.
- La observación sobre `get_inventario_consolidado` / `get_stock_critico_sucursales` es un hallazgo **separado** (**Hallazgo I**, preexistente, decisión de negocio) — no forma parte de B.

**No queda ninguna parte del Hallazgo B abierta.**

---

## Cierre de la auditoría (2026-09-01)

### Resuelto hoy

| Ítem | Severidad original | Estado |
|---|---|---|
| **Hallazgo A** — recibir orden de compra sugerida siempre fallaba (regresión: `normalize_business_datetime_input` vs `current_timestamp_string()` epoch) | ❌ | ✅ **Corregido** — `current_sqlite_timestamp(&tx)` (ISO 8601) en reabasto (`lib.rs:20339`) y pago de compra (`lib.rs:17820`); +2 tests (`stock_operations.rs:1011`, `:1039`); suite **121/121 verde**. Verificado con `git`/`grep` que el fix sigue vivo tras las 3 fases de autorización |
| **Hallazgo D** — `pagos_compras.fecha` / `compras.fecha` recibían epoch string sin normalizar | ⚠️ | ✅ **Corregido** — mismo fix que A (`current_sqlite_timestamp(&tx)` en `lib.rs:17820` y `:20339`) |
| **Hallazgo B** — **cerrado en todas sus partes.** (a) backend: 4 guards de lectura grant-aware + 5-6 tests; (b) creación de venta: atada al terminal binding **por decisión de diseño**; (c) frontend (selector de sucursal para no-superadmin): **NO APLICA — decisión de producto** (el caso real es cobertura de turno vía traslado físico + login, ya resuelto por el terminal binding desde `39c2777`; la supervisión remota ya la cubre SUPERADMIN). | ❌ (redacción original) → aclarado a ⚠️ | ✅ **Cerrado completo** |
| **Hallazgo C** — cotizaciones divergía en 6 dimensiones de validación de precio | ⚠️ | ✅ **Implementado** — flujo de cotización unificado (costo, rama MANUAL, permiso, `apply_active_promotion`, epsilon 0.0001); se eliminó el piso `costo*0.9` y `apply_cotizacion_promotion`. Variante 6 (tope + autorización de diverso) **NO portada — D1: decisión** (control real vive en cobro/apartado; cotización es documento informativo sin descuento de stock ni cobro). Ver "Actualización 2026-09-01" en Área 3 |
| **Hallazgo E** — `PRECARGADO` saltaba toda validación de precio | ⚠️ | ✅ **Documentado como semántica intencional** — comentarios explícitos en ambas ramas (`lib.rs:24100-24106`, `:30104-30108`) + tests de regresión que fijan el contrato; hardening futuro (hash/referencia de cadena) documentado |
| **Hallazgo F** — cotización sin verificar permiso de precio manual | ⚠️ | ✅ **Cerrado** — permiso `permitir_precio_manual_todos`/admin solo cuando `final_price + 0.0001 < reference`; nunca a lista/promo/encima de referencia (D2). Piso de costo salvo `permite_vender_bajo_costo`. Rama MANUAL con el mismo guard |
| Contradicción "ya funcionaba antes" | — | ✅ **Aclarada** — línea de tiempo completa en 4.b: terminal binding del login funcionaba desde `39c2777` (31-ago); lo que faltaba eran las consultas cross-branch en sesión propia |

### Pendiente documentado (no se implementa hoy)

| Ítem | Severidad | Tipo de pendiente |
|---|---|---|
| **C** — ~~Cotizaciones diverge de Ventas/Apartados en 6 dimensiones de validación de precio~~ | ⚠️→✅ | **Implementado 2026-09-01** (ver cierre de C más abajo; solo la variante 6 diverge por decisión documentada) |
| **E** — ~~Apartado `PRECARGADO` salta toda validación~~ | ⚠️→✅ | **Semántica intencional documentada 2026-09-01** (comentarios + tests de regresión; hardening futuro documentado) |
| **F** — ~~backend de cotización sin verificar permiso de precio manual~~ | ⚠️→✅ | **Cerrado 2026-09-01** (regla `final < reference` requiere permiso igual que venta/apartado) |
| **G** — `perifericos_config` tabla remota muerta + fuera de `BACKUP_TABLES` | ℹ️ | Limpieza de schema / decisión menor |
| **H** — `cancelar_apartado_blocking` compara `"VENTA-DIVERSA"` (guion) vs `"VENTA_DIVERSA"` (guion bajo) | ℹ️ | Verificar / fix menor |
| **I** — `get_inventario_consolidado` / `get_stock_critico_sucursales` muestran todas las sucursales a cualquier ADMIN, ignorando grants (**preexistente**) | ℹ️/⚠️ | **Decisión de negocio** (¿global para ADMIN o respeta grants?) |
| **J** — PDF de cotización: columna unitaria imprime `precioOriginal` (lista) mientras el importe cobra `precioUnitario`; visible cuando final > base por regla F | ℹ️ | Quirk visual informativo; sin fix en esta sesión — deuda menor documentada para otra sesión |
| **K** — lecturas/vínculo de cotización (`get_cotizacion_detalle`, `precargar_cotizacion_en_pos`, `vincular_cotizacion_conn`) usan chequeo inline `sucursal_id != user.sucursal_id` en vez del guard grant-aware | ℹ️ | Deuda menor de consistencia; migrar a `ensure_can_read_sucursal` en sesión futura si se decide (sin hueco de seguridad — modelo de terminal binding) |

### Follow-ups de verificación (no confirmados como hallazgos)

- Ruta de pull recursivo `apply_remote_delta_rows_with_dependencies` (`src-tauri/src/lib.rs:26210-26243`): confirmar rollback limpio ante fallo a media recursión.
- ~~Auditar todos los call sites internos de `current_timestamp_string()` que alimenten campos `fecha`.~~ **Hecho 2026-09-01:** reabasto y pago de compra migrados a `current_sqlite_timestamp` (Hallazgo A). Restan usos de `current_timestamp_string()` que **no** son bug: `imprimir_ticket_prueba` (`lib.rs:19556`, fecha impresa en ticket de prueba de SUPERADMIN, cosmético), claves de referencia (`lib.rs:12010` `CREACION-RAPIDA-POS-{}`, `:16840` `AJUSTE-STOCK-{}`, `:28591` `sync:upload-ok:{}`) y `generado_at` de metadatos de backup (`backup.rs:121`, `lib.rs:29140`). Ninguno alimenta una columna `fecha` validada ni un cursor de sync.

---

## Re-verificación de Hallazgos A y B (2026-09-01, post 3 fases + C/E/F)

Ejecutada después de todo el trabajo adicional de hoy (las 3 fases de autorización y la unificación C/E/F), para confirmar que ninguna de esas rondas rompió los fixes ya cerrados. **Resultado: A y B permanecen sólidos; la re-verificación solo reveló el Hallazgo K (ℹ️, abajo).** No se hizo ningún cambio de código; solo lectura/análisis y corrida de la suite.

### Hallazgo A — confirmado ✅

- `current_sqlite_timestamp(&tx)` sigue vivo en el pago de compra (`lib.rs:18286`, antes `17820`) y en el reabasto (`lib.rs:20805`, antes `20339`). Desplazamiento +466 uniforme en ambos sitios por líneas nuevas agregadas por encima; ninguna ronda posterior (incluido el nuevo `query_producto_con_stock`) los tocó o revirtió.
- Tests `purchase_rejects_epoch_timestamp_for_fecha` (`stock_operations.rs:1012`) y `purchase_accepts_iso8601_fecha_for_post_purchase` (`:1039`) siguen existiendo y pasan dentro de la suite actual (130).
- Grep de `current_timestamp_string()`: restan solo usos **no fecha** (claves `CREACION-RAPIDA-POS-{}`, `AJUSTE-STOCK-{}`, `sync:upload-ok:{}`; `generado_at` de backup; fecha cosmética del ticket de prueba de SUPERADMIN). Ninguna ronda posterior reintrodujo el patrón epoch en columnas de tipo fecha.

### Hallazgo B — confirmado ✅

- `insert_cotizacion_with_details` (reescrita hoy) **no reintrodujo el patrón viejo**: no compara `user.sucursal_id == sucursal_id` en memoria. `registrar_cotizacion_venta_blocking` exige `ensure_can_read_sucursal` grant-aware (`lib.rs:24270`) antes del insert; `create_cotizacion_blocking` se scopea a `user.sucursal_id` sin aceptar sucursal del input (`lib.rs:24227`).
- `query_producto_con_stock` es helper de datos sin contexto de usuario; su filtro de sucursal es de datos y no debe ser grant-aware. Consumers cubiertos: cotización (`ensure_can_read_sucursal` @24270), apartado (@30475), venta (terminal binding `SaleActor.branch_id` @32616).
- Suite completa: `130 passed; 0 failed`. Los 12 tests de B en verde: 6 de `authorization::tests`, `login_por_usuario_respeta_autorizacion_y_sesion_de_terminal`, y 5 de guards grant-aware (`ensure_can_read_sucursal` ×2, `ensure_can_read_venta`, `ensure_can_read_apartado`, `scoped_sucursal_for_read`).
- La re-verificación reveló que las lecturas/vínculo de cotización (`get_cotizacion_detalle` @24427, `precargar_cotizacion_en_pos` @24610, `vincular_cotizacion_conn` @24659) siguen con chequeo inline `cot_sucursal != user_sucursal`, igual que en el baseline `39c2777` de B → **Hallazgo K**, preexistente y conservado, no regresión.

---

## Anexo — Comandos ejecutados

```
# Área 1
cd src-tauri && cargo check --all-targets      # exit 0
cd src-tauri && cargo test --no-run            # exit 0
cd src-tauri && cargo test                     # 114 passed / 0 failed (mañana); 121 / 0 tras fixes del día
npx tsc --noEmit                               # exit 0
npm run build                                  # ✓ built in 1m 4s

# Área 2
node scripts/check-sync-schema.mjs
# → [check:sync-schema] OK: 22 tablas críticas en schema, 44 lotes de sync en
#   orden seguro, 580 columnas cubiertas por su SELECT de upload
#   (validado contra 580 columnas locales).

# Área 5 — comparación schema ↔ upload plans
node -e '<script que extrae CREATE TABLE del schema y las tuplas de sync_upload_plans>'
# → SCHEMA TABLES (45) / UPLOAD PLANS (44) / SIN PLAN: perifericos_config
```
