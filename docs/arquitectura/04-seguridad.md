# 04 — Seguridad e Integridad de Datos

## Roles de Usuario

Validados como literales en `validation.rs` (`is_valid_role`):

| Rol         | Nivel | Descripción                                      |
|-------------|-------|--------------------------------------------------|
| `SUPERADMIN`| 3     | Acceso completo: configuración, usuarios, precios |
| `ADMIN`     | 2     | Gestión operativa, reportes, cierres             |
| `USUARIO`   | 1     | Operaciones de caja (ventas, cobros)             |

Los roles se verifican mediante helpers centralizados en `authorization.rs` (`require_active_user`, `require_active_admin`, `require_active_user_in_branch`, `require_active_admin_in_branch`, con soporte multi-sucursal vía `usuarios_sucursales_autorizadas`) y helpers en `lib.rs` (`is_superadmin`, `require_admin_or_superadmin`, `require_superadmin`). No existe una tabla de permisos dinámica.

## Arquitectura de Permisos (Estado Actual)

El proyecto implementa un patrón **config-driven de forma parcial**:

### Ya implementado (configurable desde `configuracion_general`)
- `permitir_precio_manual_todos` — permite cambiar precio de venta a cualquier producto (sin importar rol).
- `promociones_acumulables` — define si múltiples promociones se pueden acumular en una venta.
- `permitir_venta_bajo_costo_general` — habilita la venta por debajo del costo a nivel general.
- `permitir_devolucion_usuario` (con `monto_max_devolucion_usuario`) — permite a usuarios operativos realizar devoluciones hasta un monto máximo.
- `permitir_cancelacion_usuario` (con `monto_max_cancelacion_usuario`) — permite a usuarios operativos cancelar ventas hasta un monto máximo.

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

- Sí se usan foreign keys en SQLite: `db.rs` ejecuta `PRAGMA foreign_keys = ON;` al inicializar cada conexión del pool y las tablas definidas en `lib.rs` declaran restricciones `FOREIGN KEY (...) REFERENCES ...`.
- Las transacciones que abarcan múltiples tablas (ej: venta + detalle_ventas + inventario_sucursal) se ejecutan dentro de una transacción SQLite (`BEGIN...COMMIT`).
- Si una operación falla, toda la transacción se revierte.

## Prevención de Eliminación

En las 25 tablas de `SOFT_DELETE_TABLES`, la columna `eliminado` (`INTEGER` 0/1) evita pérdida accidental y permite sincronizar la eliminación a Supabase. En tablas sin soft delete, la eliminación es definitiva.

## Cifrado de la Base de Datos Local

- El archivo `ferreteria.db` está cifrado con **SQLCipher** (`rusqlite` feature `bundled-sqlcipher-vendored-openssl`), no es un SQLite plano.
- La llave de cifrado (`db_crypto.rs`) se genera con `rand`/`OsRng` y se guarda en el **gestor de credenciales nativo del SO** (Windows Credential Manager) vía el crate `keyring`, no en un archivo de configuración ni en el binario.
- Existe también un mecanismo experimental anterior (`aes-gcm`, cifrado de campo) cuya llave se busca bajo una entrada de keyring separada (`db-key`); el mecanismo vigente es la llave de SQLCipher (`sqlcipher-key`).
- Implicación operativa: si se pierde/reinstala el perfil de Windows sin migrar el Credential Manager, la base local queda irrecuperable sin la llave — el backup remoto en Supabase es la única vía de recuperación en ese escenario.

## Sincronización y Seguridad

- La conexión a Supabase usa HTTPS.
- No hay autenticación de usuario contra Supabase — toda la seguridad recae en la app local.

### Credencial de Supabase — dónde vive y cómo se guarda

- La app se conecta a Supabase con la **service_role key** del proyecto (un JWT `role: service_role` que **bypassa por completo la RLS**: lectura/escritura/borrado sobre toda tabla, storage y `auth.users`, y ejecución de cualquier RPC).
- **No está embebida en el binario ni en el código fuente.** La ingresa el SUPERADMIN en *Ajustes › Sincronización* (campo "Service Role Key", `SincronizacionConfigView.tsx`) y se guarda en la tabla local `supabase_config`, columna `anon_key` (nombre heredado; el valor real es la service_role key), fila `id = 1`.
- Esa tabla vive dentro de la base **SQLCipher** (`ferreteria.db`), cuya llave de cifrado de 32 bytes se guarda en el **Windows Credential Manager** (`db_crypto.rs`, cuenta `sqlcipher-key`).
- El comando Tauri `get_supabase_config` **no** devuelve la llave al renderer: expone solo `{ url, isConnected }` (`SupabaseConfigPublic`). `test_and_save_supabase_connect` tampoco la eco de vuelta. La llave solo se usa dentro del proceso Rust (worker de sync y comandos de respaldo).
- El backup/export (`BACKUP_TABLES`) **excluye** `supabase_config`; los JSON de respaldo no contienen la credencial.

### Riesgo de extracción (abierto — mitigación coordinada por el owner)

El cifrado en reposo protege el archivo, pero **no** protege contra el usuario logueado de la propia PC:

1. **Windows Credential Manager** es legible por cualquier proceso del mismo usuario Windows, sin elevación (`CredRead` vía PowerShell/P-Invoke, NirSoft `CredentialsFileView`, etc.). Con la llave SQLCipher se abre `ferreteria.db` y se lee `SELECT anon_key FROM supabase_config` en ~2 minutos. Deshabilitar DevTools **no** afecta esta vía.
2. **Copia offline**: llevarse `ferreteria.db` + el blob de CredMan y descifrar en otra máquina.
3. **IPC → renderer**: mitigado parcialmente al dejar de exponer la llave en `get_supabase_config`; queda el residuo histórico en memoria del proceso WebView2 hasta redesplegar.
4. **Copias descifradas en disco** (p. ej. exports de recuperación) contienen la credencial en claro.

Cualquiera de las terminales de tienda —o quien tenga minutos de acceso físico/RDP a una— puede extraer una llave con control remoto total sobre los datos de **todas las sucursales**, usable desde internet, hasta que se rote.

### Plan de mitigación

**Inmediato:**
1. Rotar la service_role key / JWT secret en Supabase (invalida la llave filtrada; rompe todas las terminales y scripts de seed hasta actualizarlos — requiere ventana de mantenimiento).
2. Cargar la llave nueva en cada terminal desde *Ajustes › Sincronización*.
3. Actualizar los scripts locales (`seed-owner.mjs`, etc.) con la llave nueva en un `.env` no versionado.
4. Borrar toda `.db` descifrada en claro de los equipos.
5. ✅ Hecho: `get_supabase_config` ya no devuelve la llave al renderer.

**Corto plazo — sacar service_role del cliente** (causa raíz: no hay auth de usuario contra Supabase). Elegir una:
- **A (recomendada):** auth por terminal + RLS real que acote cada tabla a su `sucursal_id`. Compromiso de una terminal → datos de una sucursal, revocable individualmente.
- **B:** Edge Function / proxy que retiene service_role del lado servidor; el cliente usa un token por terminal.
- **C (interina):** rol Postgres restringido a las 44 tablas de sync (sin `auth`/`storage`/RPCs admin), con su propia llave y RLS on.

## Notas de Seguridad Física

- La app corre en una PC de mostrador sin autenticación de SO.
- La sesión de caja (`cajas_sesiones`) es el mecanismo de control: quien abre la caja es responsable de las operaciones hasta que cierre sesión.
- **Sin bloqueo de sesión por inactividad:** este mecanismo fue revertido por completo en el commit `c0480906` por decisión del cliente. En producción, cuando Windows suspende la terminal por más de ~30 minutos, WebView2 no se recupera limpiamente y el bloqueo de `Ctrl+R`/`F5` impedía al cajero recuperar la pantalla; dado que las terminales operan en un espacio físicamente seguro, se mantiene desactivado.
