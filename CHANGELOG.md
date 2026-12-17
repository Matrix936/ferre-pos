# Changelog

Todos los cambios relevantes de **Ferre-POS** se documentan en este archivo.

## [0.5.0] - 2026-12-16

### Dinero y caja
- **OT-009:** Pago a proveedor descontado únicamente de la caja abierta del actor y solo para pagos en efectivo.
- **OT-009b:** Caja de origen configurable para pagos a proveedor en efectivo (`CAJA_PROPIA`, `CAJA_ELEGIDA`, `EXTERNO`), validación D-8 y origen `PAGO_PROVEEDOR`.
- **OT-010:** Contabilidad de caja en devoluciones, cancelaciones y apartados (regla D-1) con migración única de movimientos históricos.
- **OT-011:** Corrección del parser de montos y cantidades (`money.ts` / `money.rs`) para eliminar la ambigüedad de tres decimales como miles.
- **OT-031:** Prevención de doble clic en interfaz e idempotencia por `operacion_id` en 12 operaciones de dinero.
- **OT-035:** Validación para impedir que la caja quede con saldo negativo en egresos, cancelaciones y devoluciones en efectivo (regla D-8).
- **OT-047:** Base interna de costos con IVA, captura configurable (con/sin IVA), selector de IVA en importación CSV por proveedor y cálculo de acreditamiento de IVA.

### POS
- **OT-002:** Indicador visible de la versión instalada en la barra superior de la aplicación.
- **OT-015:** Restricción de niveles de precio (mayoreo, medio mayoreo y distribuidor) por rol de usuario.
- **OT-032:** Optimización de rendimiento del POS (buscador aislado y renglones del carrito memorizados).
- **OT-034:** Cobro único de cotizaciones con marcado atómico como `ACEPTADA` dentro de la venta.
- **OT-036:** Soporte de presentaciones DUN y búsqueda multipalabra por relevancia en el POS.
- **OT-037:** Validación de precio mínimo con autorización única por ticket, avisos por renglón y conservación del nivel de precio elegido (regla D-12).
- **OT-038:** Persistencia del carrito en curso al navegar dentro de la sesión y confirmación al descartar con `F8`.
- **OT-039:** Cálculo en centavos de subtotal e IVA incluido en ticket térmico, vista previa y PDF de cotización (regla D-13).
- **OT-043b:** Textos e interfaz homogéneos con etiquetas legibles centralizadas (`etiquetas.ts`), menú lateral persistente y `SUPERADMIN` incluido en autorizadores.
- **OT-043c:** Ajustes funcionales en devoluciones (motivo mínimo y comprobante interno), apartados (cliente, vencimiento y cambio), compras, mermas, PIN y mayoreo (regla D-18).
- **OT-045:** Diseño del POS usable desde `1366×768` sin paginación en el carrito y diálogo de cobro completo sin barras de desplazamiento.
- **OT-046:** Refresco de precios, promociones y existencias en una sola consulta al abrir cobro (`F4`) con aviso de cambios de precio (regla D-9).

### Inventario e importación
- **OT-004:** Conciliación de existencias contra movimientos de kárdex por sucursal.
- **OT-012:** Registro atómico de cambios físicos de garantía con `factor_conversion`, kárdex y marcado de sincronización.
- **OT-042:** Reimportación del catálogo Truper sin sobrescribir costos existentes, detección de ambiguos, unidades SAT, cero escrituras sin cambios y acceso exclusivo `SUPERADMIN` (regla D-17).

### Reportes
- **OT-040:** Exclusión del artículo diverso técnico de inventario, conciliación y ranking de utilidad en Rentabilidad (regla D-14).
- **OT-044:** Indicador financiero sin doble conteo de pagos a proveedor, apartados liquidados, conciliación al centavo con Rentabilidad y rótulos descriptivos (regla D-15).
- **OT-048:** Filtros por día calculados con la zona horaria local de la terminal en indicadores, dashboard, historial de ventas, turnos y bitácora.

### Seguridad y acceso
- **OT-001:** Registro de logs de aplicación a archivo en la terminal.
- **OT-008:** Autorización de gestión de usuarios restringida a administradores y validación de sesión en comandos del POS.
- **OT-013:** Política de seguridad de contenido (CSP) y alcance restringido de `assetProtocol`.
- **OT-041:** Login sin recuerdos huérfanos, limpieza de marca en configuración inicial y política mínima de contraseñas (regla D-11).
- **OT-043a:** Validaciones fiscales y catálogos SAT centralizados para código postal, RFC, régimen fiscal y clave de unidad (regla D-16).

### Configuración
- **OT-050:** Reglas configurables por `SUPERADMIN` para precio bajo el mínimo, política de contraseñas y días de vencimiento de apartados (regla D-19).
- **OT-051:** Preparación de liberación `0.5.0`, registro de cambios (`CHANGELOG.md`), etiquetas legibles y fechas en hora local en Auditoría operativa (`QA-R2-01` y `QA-R2-02`).

### Sync y migraciones
- **OT-003:** Suite de pruebas de caracterización de flujos críticos sobre `init_db`.
- **OT-005:** Subida de sincronización con compare-and-set para evitar sobreescribir cambios concurrentes.
- **OT-006:** Descarga (pull) sin pérdidas silenciosas, espera progresiva por tabla y regla D-7 para proteger cambios locales pendientes.
- **OT-007:** Restauración segura con copia previa cifrada (`VACUUM INTO`), `foreign_keys = ON` garantizado y bloqueo ante ventas locales sin sincronizar.
- **OT-014:** Corrección de escrituras sin `sincronizado = 0` y verificación automatizada (`check-sync-dirty-updates`).
- **OT-016:** Cuarentena local visible de filas rechazadas por Supabase para no detener el resto del lote de subida.
- **OT-033:** Transacciones `BEGIN IMMEDIATE` en rutas de escritura para evitar errores intermitentes de bloqueo SQLite.
- **OT-049:** Ensayo automatizado de actualización desde el esquema real de producción, migraciones convergentes en `init_db`, script único `supabase/migracion_0.5.0.sql` y protocolo de instalación directa.
