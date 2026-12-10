# Auditoria Backend Logica 2026-07-05

## Resumen

Se reviso el backend con foco en tres frentes:

- dinero y redondeo en operaciones criticas;
- validacion real de sesion/permisos;
- consistencia operativa de caja, credito y apartados.

Estado despues de esta pasada:

- `cargo check`: OK
- flujo monetario critico: reforzado sin migracion destructiva
- sesion: reforzada con revalidacion global contra SQLite
- errores SQLite: saneados para no exponer mensajes internos crudos

## Decision sobre migracion de dinero

No recomiendo hacer **ya** una migracion completa de dinero a centavos enteros si el entorno actual sigue siendo de pruebas.

Si recomiendo dejarla como **P1 de preproduccion**.

Motivo:

- el esquema local sigue usando muchas columnas `REAL` en SQLite, por ejemplo en [src-tauri/src/lib.rs](C:/Users/freea/Proyectos/ferre-pos/src-tauri/src/lib.rs:3232), [src-tauri/src/lib.rs](C:/Users/freea/Proyectos/ferre-pos/src-tauri/src/lib.rs:3455), [src-tauri/src/lib.rs](C:/Users/freea/Proyectos/ferre-pos/src-tauri/src/lib.rs:3515) y [src-tauri/src/lib.rs](C:/Users/freea/Proyectos/ferre-pos/src-tauri/src/lib.rs:3580);
- pero el proyecto ya tiene helpers de centavos en [src-tauri/src/validation.rs](C:/Users/freea/Proyectos/ferre-pos/src-tauri/src/validation.rs:143) y [src-tauri/src/validation.rs](C:/Users/freea/Proyectos/ferre-pos/src-tauri/src/validation.rs:147), y ya los usa en varios cierres de flujo.

Conclusion: en pruebas es mejor blindar primero los puntos de dinero que mutan saldo/efectivo, y dejar la migracion fisica de columnas para una ventana controlada.

## Parches aplicados

### 1. Sesion revalidada contra base local

Se dejo una revalidacion global de sesion apoyada en pool compartido:

- [src-tauri/src/lib.rs](C:/Users/freea/Proyectos/ferre-pos/src-tauri/src/lib.rs:125)
- [src-tauri/src/lib.rs](C:/Users/freea/Proyectos/ferre-pos/src-tauri/src/lib.rs:2637)
- [src-tauri/src/lib.rs](C:/Users/freea/Proyectos/ferre-pos/src-tauri/src/lib.rs:2646)
- [src-tauri/src/lib.rs](C:/Users/freea/Proyectos/ferre-pos/src-tauri/src/lib.rs:2712)
- [src-tauri/src/lib.rs](C:/Users/freea/Proyectos/ferre-pos/src-tauri/src/lib.rs:25089)

Efecto:

- si un usuario fue desactivado, ya no sigue operando por estado en memoria;
- si cambia rol, sucursal o flags, la sesion se refresca desde DB;
- el backend deja de confiar ciegamente en la sesion cargada al arrancar.

### 2. Errores SQLite saneados

Se reemplazo el retorno crudo de errores de BD por mensajes mas seguros y legibles:

- [src-tauri/src/errors.rs](C:/Users/freea/Proyectos/ferre-pos/src-tauri/src/errors.rs:44)
- [src-tauri/src/errors.rs](C:/Users/freea/Proyectos/ferre-pos/src-tauri/src/errors.rs:49)
- [src-tauri/src/errors.rs](C:/Users/freea/Proyectos/ferre-pos/src-tauri/src/errors.rs:61)
- [src-tauri/src/errors.rs](C:/Users/freea/Proyectos/ferre-pos/src-tauri/src/errors.rs:65)

Efecto:

- conflictos `UNIQUE` y `FOREIGN KEY` salen con mensaje de negocio mas claro;
- el sistema evita filtrar detalle interno innecesario a la UI.

### 3. Credito de clientes movido con comparacion por centavos

Se reforzo la subida y bajada de deuda para que compare y escriba saldos exactos en centavos:

- [src-tauri/src/credit.rs](C:/Users/freea/Proyectos/ferre-pos/src-tauri/src/credit.rs:149)
- [src-tauri/src/credit.rs](C:/Users/freea/Proyectos/ferre-pos/src-tauri/src/credit.rs:155)
- [src-tauri/src/credit.rs](C:/Users/freea/Proyectos/ferre-pos/src-tauri/src/credit.rs:160)

Efecto:

- al disminuir deuda ya no depende de `ROUND(saldo_deudor - ?1, 2)` sobre `REAL`;
- usa saldo actual leido, calcula nuevo saldo en centavos y actualiza con chequeo optimista;
- si el saldo cambio en medio de la transaccion, el update falla de forma segura.

### 4. Venta a credito reforzada

Se corrigio la autorizacion de credito para usar centavos al validar limite y al persistir nuevo saldo:

- [src-tauri/src/sales.rs](C:/Users/freea/Proyectos/ferre-pos/src-tauri/src/sales.rs:1085)
- [src-tauri/src/sales.rs](C:/Users/freea/Proyectos/ferre-pos/src-tauri/src/sales.rs:1142)
- [src-tauri/src/sales.rs](C:/Users/freea/Proyectos/ferre-pos/src-tauri/src/sales.rs:1148)

Efecto:

- se elimina el riesgo de aceptar o rechazar credito por un centavo ambiguo;
- el backend ahora calcula `new_balance_cents` y lo persiste de forma determinista.

### 5. Caja en ventas y cancelaciones reforzada

Se corrigio la actualizacion de `monto_esperado` para no depender de sumas `ROUND(...)` directamente sobre `REAL`:

- [src-tauri/src/sales.rs](C:/Users/freea/Proyectos/ferre-pos/src-tauri/src/sales.rs:1259)
- [src-tauri/src/sales.rs](C:/Users/freea/Proyectos/ferre-pos/src-tauri/src/sales.rs:1290)
- [src-tauri/src/sales.rs](C:/Users/freea/Proyectos/ferre-pos/src-tauri/src/sales.rs:770)
- [src-tauri/src/sales.rs](C:/Users/freea/Proyectos/ferre-pos/src-tauri/src/sales.rs:791)

Efecto:

- al cobrar en efectivo, el esperado de caja se recalcula en centavos y se graba exacto;
- al cancelar venta en efectivo, el esperado baja con chequeo optimista sobre el valor previo;
- si alguien cambio la caja en medio, la operacion revienta limpio en vez de dejar desfase silencioso.

### 6. Pagos de apartados reforzados

Se corrigio el update de `anticipo_total` y `saldo_pendiente` para trabajar con centavos antes de persistir:

- [src-tauri/src/lib.rs](C:/Users/freea/Proyectos/ferre-pos/src-tauri/src/lib.rs:23235)
- [src-tauri/src/lib.rs](C:/Users/freea/Proyectos/ferre-pos/src-tauri/src/lib.rs:23238)
- [src-tauri/src/lib.rs](C:/Users/freea/Proyectos/ferre-pos/src-tauri/src/lib.rs:23300)
- [src-tauri/src/lib.rs](C:/Users/freea/Proyectos/ferre-pos/src-tauri/src/lib.rs:23301)
- [src-tauri/src/lib.rs](C:/Users/freea/Proyectos/ferre-pos/src-tauri/src/lib.rs:23310)

Efecto:

- el pago ya no depende de `ROUND(anticipo_total + ?1, 2)` y `ROUND(saldo_pendiente - ?1, 2)`;
- se calcula el nuevo saldo exacto antes del `UPDATE`;
- se evita liquidar o dejar abierto un apartado por residuos flotantes.

## Hallazgos priorizados vigentes

### P1

1. **El esquema local sigue usando `REAL` para dinero.**

   Riesgo:

- deuda tecnica estructural;
- mas dificil de auditar a largo plazo;
- riesgo de que nuevos modulos vuelvan a sumar `f64` directo si no respetan helpers.

   Recomendacion:

- migrar a enteros en centavos por fases antes de salida fuerte a mercado;
- empezar por `ventas`, `detalle_ventas`, `clientes.saldo_deudor`, `cajas_sesiones`, `caja_movimientos`, `apartados`, `apartados_pagos`, `compras` y `pagos_compras`.

2. **Todavia hay calculos y columnas financieras distribuidas entre `lib.rs`, `sales.rs`, `cash.rs` y `credit.rs`.**

   Riesgo:

- un desarrollador puede meter una suma monetaria nueva fuera del patron de centavos;
- el conocimiento sigue disperso.

   Recomendacion:

- crear una capa unica de utilidades monetarias de dominio;
- prohibir por convencion nueva logica con `ROUND(..., 2)` salvo reportes de lectura.

### P2

1. **La base local y Supabase no comparten el mismo tipo monetario.**

   Evidencia:

- SQLite local usa `REAL`;
- Supabase ya usa `numeric(12, 2)` y similares en [supabase/schema_ferre_pos_completo.sql](C:/Users/freea/Proyectos/ferre-pos/supabase/schema_ferre_pos_completo.sql:267), [supabase/schema_ferre_pos_completo.sql](C:/Users/freea/Proyectos/ferre-pos/supabase/schema_ferre_pos_completo.sql:320), [supabase/schema_ferre_pos_completo.sql](C:/Users/freea/Proyectos/ferre-pos/supabase/schema_ferre_pos_completo.sql:472) y [supabase/schema_ferre_pos_completo.sql](C:/Users/freea/Proyectos/ferre-pos/supabase/schema_ferre_pos_completo.sql:670).

   Riesgo:

- diferencias de redondeo entre local y nube si un flujo nuevo no pasa por helpers.

2. **Falta una prueba de regresion dirigida a ventas en efectivo + cancelacion + apartado + credito en una sola corrida.**

   Riesgo:

- los parches actuales son buenos, pero ese cruce todavia merece test de integracion.

### P3

1. **Refactor de `lib.rs`.**

   El sistema ya tiene modulos (`sales.rs`, `cash.rs`, `credit.rs`, etc.), pero `lib.rs` sigue concentrando demasiada logica transversal. No es un riesgo inmediato, pero si una deuda clara para la siguiente ronda.

## Recomendacion de orden

1. Mantener este enfoque en pruebas: reforzar flujos criticos con centavos sin migracion masiva.
2. Antes de produccion:
   - migracion monetaria por fases;
   - pruebas de regresion cruzadas;
   - cierre de sync/foreign keys con base limpia y base rehecha.
3. Despues:
   - refactor de dominios fuera de `lib.rs`.
