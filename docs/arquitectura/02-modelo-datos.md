# 02 — Modelo de Datos

## Resumen

- **Total de tablas**: 53 (definidas en schema SQL)
- **Motor local**: SQLite
- **Motor remoto**: PostgreSQL (Supabase) — mismo esquema

## Convenciones de Naming

| Elemento         | Convención       | Ejemplo                    |
|------------------|------------------|----------------------------|
| Tablas           | snake_case, plural | `detalle_ventas`, `cajas_sesiones` |
| Columnas         | snake_case         | `id_sucursal`, `precio_unitario`   |
| Prefijo en FK    | `id_`              | `id_producto`, `id_venta`          |
| Timestamps       | `_at`              | `created_at`, `updated_at`, `deleted_at` |

## Sistema de IDs

El sistema usa dos estrategias de IDs según el tipo de tabla:

### Tablas con ID numérico (autoincremental)
Usadas para catálogos y configuración: `sucursales`, `usuarios`, `productos`, `proveedores`, `marcas`, `categorias`, `unidades`, `clientes`, `configuracion_general`, `empresa_config_fiscal`, `promociones`.

### Tablas con UUID v4 (26 tablas)
Usadas para datos transaccionales que se sincronizan entre sucursales. Definidas en `UUID_SYNC_TABLES` (`lib.rs:222`):

`compras`, `detalle_compras`, `pagos_compras`, `ventas`, `detalle_ventas`, `creditos_abonos`, `cajas_sesiones`, `caja_movimientos`, `traspasos`, `detalle_traspasos`, `mermas_ajustes`, `facturas_emitidas`, `devoluciones`, `detalle_devoluciones`, `garantias`, `bitacora_auditoria`, `apartados`, `detalle_apartados`, `apartados_pagos`, `ordenes_compra_sugeridas`, `detalle_ordenes_compra_sugeridas`, `producto_trazabilidad`, `proyectos`, `presupuestos_obra`, `cotizaciones`, `cotizacion_detalles`.

**Total**: 26 tablas con UUID, 27 con ID numérico.

## Columnas de Sync Metadata

Todas las tablas `SYNC_TABLES` incluyen:

| Columna        | Tipo    | Propósito                                        |
|----------------|---------|--------------------------------------------------|
| `updated_at`   | TEXT    | Timestamp ISO8601 de última modificación         |
| `sincronizado` | INTEGER | Flag: 1 = sincronizado, 0 = pendiente de subir   |
| `deleted_at`   | TEXT    | Soft delete: NULL = vigente, no NULL = eliminado |

Estas columnas son gestionadas por el backend automáticamente (triggers en SQLite, asignación en Rust).

## Soft Delete

**24 tablas** habilitan soft delete (`SOFT_DELETE_TABLES`, `lib.rs:251`):

`sucursales`, `usuarios`, `proveedores`, `marcas`, `categorias`, `unidades`, `productos`, `inventario_sucursal`, `clientes`, `promociones`, `promociones_perdida_permitida`, `devoluciones`, `detalle_devoluciones`, `garantias`, `bitacora_auditoria`, `apartados`, `detalle_apartados`, `apartados_pagos`, `ordenes_compra_sugeridas`, `detalle_ordenes_compra_sugeridas`, `producto_trazabilidad`, `proyectos`, `presupuestos_obra`, `catalogo_dun`.

El resto de tablas se eliminan físicamente (hard delete).

## Categorías de Tablas

### Catálogos base
`sucursales`, `usuarios`, `proveedores`, `marcas`, `categorias`, `unidades`, `productos`, `clientes`, `clientes_datos_fiscales`, `catalogo_dun`.

### Inventario y movimientos
`inventario_sucursal`, `movimientos_inventario`, `mermas_ajustes`, `producto_trazabilidad`, `traspasos`, `detalle_traspasos`.

### Transacciones de venta
`ventas`, `detalle_ventas`, `creditos_abonos`, `facturas_emitidas`, `cotizaciones`, `cotizacion_detalles`, `devoluciones`, `detalle_devoluciones`, `garantias`, `apartados`, `detalle_apartados`, `apartados_pagos`.

### Compras
`compras`, `detalle_compras`, `pagos_compras`, `ordenes_compra_sugeridas`, `detalle_ordenes_compra_sugeridas`.

### Caja
`cajas_sesiones`, `caja_movimientos`.

### Promociones
`promociones`, `promocion_sucursales`, `promociones_perdida_permitida`.

### Configuración
`configuracion_general`, `empresa_config_fiscal`.

### Auditoría
`bitacora_auditoria`.

### Proyectos / Obra
`proyectos`, `presupuestos_obra`.

## Backup

**40 tablas** se incluyen en `BACKUP_TABLES` (`backup.rs:14`). No incluye `promociones_perdida_permitida`, `proyectos`, `presupuestos_obra`. `notificaciones` es respaldada solo localmente (`LOCAL_ONLY_BACKUP_TABLES`).

## Notas

- La ausencia de `promociones_perdida_permitida` en `BACKUP_TABLES` parece intencional (se deriva de promociones).
- La ausencia de `proyectos` y `presupuestos_obra` en `BACKUP_TABLES` es una omisión identificada — estas tablas existen en el schema pero no se respaldan.
