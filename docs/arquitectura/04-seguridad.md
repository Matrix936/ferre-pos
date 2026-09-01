# 04 — Seguridad e Integridad de Datos

## Roles de Usuario

Definidos como constantes `&str` en `lib.rs`:

| Rol         | Nivel | Descripción                                      |
|-------------|-------|--------------------------------------------------|
| `SUPERADMIN`| 3     | Acceso completo: configuración, usuarios, precios |
| `ADMIN`     | 2     | Gestión operativa, reportes, cierres             |
| `USUARIO`   | 1     | Operaciones de caja (ventas, cobros)             |

Los roles se verifican **hardcodeados** en cada comando Tauri mediante bloques `match` sobre `rol_usuario`. No existe una tabla de permisos dinámica.

## Arquitectura de Permisos (Estado Actual)

El proyecto implementa un patrón **config-driven de forma parcial**:

### Ya implementado (configurable desde `configuracion_general`)
- `permitir_precio_manual_todos` — permite cambiar precio de venta a cualquier producto (sin importar rol).
- `promociones_acumulables` — define si múltiples promociones se pueden acumular en una venta.

### Pendiente de migrar (hardcodeado en código)
- Asignación de menús visibles por rol.
- Permisos de acceso a reportes y cierres.
- Autorización para anular documentos.
- Límites de descuento por rol.

### Decisión Documentada

La decisión de mantener los roles base (SUPERADMIN/ADMIN/USUARIO) fijos en código responde a:
- **Simplicidad inicial**: el 90% de los casos de uso reales en ferreterías se cubren con estos tres niveles.
- **Riesgo de configuración incorrecta**: en un POS, un error de permisos puede causar discrepancias de inventario o financieras.
- **Evolución prevista**: el patrón ya está probado con `permitir_precio_manual_todos` y `promociones_acumulables` — migrar los roles restantes a la misma mecánica es un candidato natural para una versión futura.

## Integridad de Precios

El backend valida del lado del servidor (Rust) que:

- El `precio_unitario` en `detalle_ventas` no sea inferior al `precio_minimo` del producto (definido en `productos.precio_minimo_venta`).
- Si `permitir_precio_manual_todos = false`, solo ADMIN/SUPERADMIN pueden modificar precio en venta.
- Si `permitir_precio_manual_todos = true`, cualquier usuario puede modificar precio (controlado por config).

## Integridad Referencial

- No se usan foreign keys en SQLite (el backend las gestiona en código).
- Las transacciones que abarcan múltiples tablas (ej: venta + detalle_ventas + inventario_sucursal) se ejecutan dentro de una transacción SQLite (`BEGIN...COMMIT`).
- Si una operación falla, toda la transacción se revierte.

## Prevención de Eliminación

En tablas `SOFT_DELETE_TABLES`: `deleted_at` evita pérdida accidental y permite sincronizar la eliminación a Supabase. En tablas sin soft delete, la eliminación es definitiva.

## Cifrado de la Base de Datos Local

- El archivo `ferre_pos.db` está cifrado con **SQLCipher** (`rusqlite` feature `bundled-sqlcipher-vendored-openssl`), no es un SQLite plano.
- La llave de cifrado (`db_crypto.rs`) se genera con `rand`/`OsRng` y se guarda en el **gestor de credenciales nativo del SO** (Windows Credential Manager) vía el crate `keyring`, no en un archivo de configuración ni en el binario.
- Existe también un mecanismo experimental anterior (`aes-gcm`, cifrado de campo) cuya llave se busca bajo una entrada de keyring separada (`db-key`); el mecanismo vigente es la llave de SQLCipher (`sqlcipher-key`).
- Implicación operativa: si se pierde/reinstala el perfil de Windows sin migrar el Credential Manager, la base local queda irrecuperable sin la llave — el backup remoto en Supabase es la única vía de recuperación en ese escenario.

## Sincronización y Seguridad

- La conexión a Supabase usa HTTPS.
- La clave de servicio (service_role) está embebida en el binario compilado.
- No hay autenticación de usuario contra Supabase — toda la seguridad recae en la app local.

## Notas de Seguridad Física

- La app corre en una PC de mostrador sin autenticación de SO.
- La sesión de caja (`cajas_sesiones`) es el mecanismo de control: quien abre la caja es responsable de las operaciones hasta que cierre sesión.
