# Matriz De Sincronizacion SQLite vs Supabase

Fecha de corte: 2026-06-13

Esta matriz documenta la comparacion entre las columnas que envia `sync_upload_plans` en `src-tauri/src/lib.rs` y las columnas declaradas en `supabase/schema_ferre_pos_completo.sql`.

## Tablas Criticas Revisadas

| Tabla | Llave de sincronizacion | Estado | Observaciones |
| --- | --- | --- | --- |
| `productos` | `id` | Corregida | Se alineo `requiere_trazabilidad`: existe en SQLite, Supabase y ahora viaja en el batch de subida. |
| `inventario_sucursal` | `producto_id,sucursal_id` | Alineada | El batch envia stock, minimo, costo/promedio, precio local, sincronizado y updated_at. |
| `promociones` | `id` | Alineada | El batch envia producto/categoria/marca, activo, eliminado y vigencia. Requiere que productos/categorias/marcas existan antes de subir. |
| `promocion_sucursales` | `promocion_id,sucursal_id` | Alineada | Tabla puente con llave compuesta. |
| `ventas` | `sync_uuid` -> `uuid` | Alineada | El batch incluye pago, cliente rapido, factura, cancelacion y estado. |
| `detalle_ventas` | `sync_uuid` -> `uuid` | Alineada | Depende de venta sincronizada y producto sincronizado. |
| `cajas_sesiones` | `sync_uuid` -> `uuid` | Alineada | El batch incluye apertura/cierre, monto inicial/final/esperado y estado. |
| `caja_movimientos` | `sync_uuid` -> `uuid` | Alineada | El batch obtiene `sucursal_id` desde `cajas_sesiones`; depende de sesion sincronizada. |
| `compras` | `sync_uuid` -> `uuid` | Alineada | Depende de proveedor y sucursal. |
| `detalle_compras` | `sync_uuid` -> `uuid` | Alineada | Depende de compra sincronizada y producto sincronizado. |
| `ordenes_compra_sugeridas` | `id,sucursal_id` | Alineada | Usa conflicto compuesto y marcado local por `id|sucursal_id`. |
| `detalle_ordenes_compra_sugeridas` | `id,sucursal_id` | Alineada | Usa conflicto compuesto y depende de orden/producto sincronizados. |
| `producto_trazabilidad` | `id,sucursal_id` | Alineada | Usa conflicto compuesto y depende de producto sincronizado. |
| `movimientos_inventario` | `uuid` | Alineada | Usa `uuid` como llave primaria local y remota. No usa `sync_uuid` por diseno. |
| `devoluciones` | `sync_uuid` -> `uuid` | Alineada | Depende de venta sincronizada. |
| `detalle_devoluciones` | `sync_uuid` -> `uuid` | Alineada | Depende de devolucion, venta y producto. |
| `garantias` | `sync_uuid` -> `uuid` | Alineada | Depende de venta/producto/usuarios. |
| `apartados` | `sync_uuid` -> `uuid` | Alineada | Incluye anticipo, saldo, cancelacion y eliminado. |
| `detalle_apartados` | `sync_uuid` -> `uuid` | Alineada | Depende de apartado y producto. |
| `apartados_pagos` | `sync_uuid` -> `uuid` | Alineada | Depende de apartado y caja_movimiento cuando aplique. |

## Verificacion Automatizada

La matriz critica ya tiene una compuerta ejecutable:

```bash
npm run check:sync-schema
```

Esta validacion revisa que las columnas requeridas por los lotes criticos de sincronizacion existan en `supabase/schema_ferre_pos_completo.sql` y que el orden de `sync_upload_plans` suba tablas padre antes de tablas hijas. Esto reduce el riesgo de errores FK cuando Supabase se reconstruye desde cero.

El QA general tambien ejecuta `npm run check:rust-panics`, que bloquea `unwrap()`, `expect()`, `panic!()`, `todo!()` y `unimplemented!()` directos en el backend Rust.

Tambien se agrego a:

```bash
npm run qa
```

## Refuerzo 2026-07-05

Se reforzo el motor local-first con dos ajustes:

1. **Orden automatico por dependencias**
   - `sync_upload_plans` ya no depende del orden manual del vector solamente.
   - Ahora se ordena con `ordered_tables_from_dependencies(...)` para subir primero tablas padre y despues hijas.

2. **Bajada con reintento diferido por FK**
   - El pull incremental recorre tablas en orden de dependencias.
   - Si una tabla hija falla por `FOREIGN KEY`, el worker la difiere y la reintenta al final del ciclo, despues de aplicar padres.
   - Esto reduce el riesgo al reconstruir Supabase o al rehidratar una nube vacia con una base local ya madura.

## Riesgos Que Siguen Pendientes

- Falta probar subida completa contra Supabase vacio con datos reales de prueba.
- Falta validar timeouts de subida masiva con Supabase real. El backend usa lotes de subida completa de 10 registros, divide y reintenta automaticamente los lotes que fallen por timeout/500/429/`57014`, y reporta el ID local si falla un registro unico; falta medirlo con una base grande.
- Falta decidir si `perifericos_config` debe sincronizarse o seguir tratandose como configuracion por terminal.

## Regla De Mantenimiento

Cada vez que se agregue una columna en SQLite para una tabla sincronizada, deben actualizarse en conjunto:

1. Migracion local en `src-tauri/src/lib.rs`.
2. `supabase/schema_ferre_pos_completo.sql`.
3. SELECT correspondiente en `sync_upload_plans`.
4. Dependencias de orden en `scripts/check-sync-schema.mjs` si la tabla nueva referencia otra tabla.
5. Prueba de `cargo check`.
6. Prueba de `npm run build`.
