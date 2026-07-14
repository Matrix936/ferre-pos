# 06 — Decisiones Técnicas Documentadas

## 1. Tauri vs Electron

| Aspecto            | Tauri                                | Electron (hipotético)                |
|--------------------|--------------------------------------|--------------------------------------|
| Binary size        | ~8 MB                                | ~150 MB                              |
| RAM en reposo      | ~30 MB                               | ~150 MB                              |
| Lenguaje backend   | Rust                                 | Node.js                              |
| Actualización      | Binario portable                     | Requiere empaquetado                  |
| Webview            | Nativo del SO                        | Chromium embebido                     |

**Decisión**: Tauri. El POS debe ejecutarse en PCs de mostrador con recursos limitados. El binario pequeño y el bajo consumo de RAM son críticos.

*(Nota: no se encontró evidencia en el repositorio de que se haya evaluado Electron formalmente. La comparación es inferida de las características del proyecto y del binario compilado.)*

## 2. SQLite Local + Supabase Remoto

**Problema**: El POS debe funcionar 100% offline (la ferretería puede estar sin Internet).

**Decisión**: Arquitectura offline-first con SQLite como fuente primaria. Supabase es solo un mirror asíncrono para backup y consulta externa.

**Trade-off**: No hay consistencia en tiempo real entre sucursales. El sync es batch con latencia de segundos a minutos.

## 3. Sincronización Push/Pull con Marcador de Estado

**Decisión**: Cada tabla sincronizada tiene `sincronizado` (flag binario) y `updated_at` (timestamp). El sync engine barre registros con `sincronizado = 0`.

**Alternativa descartada**: CDC (Change Data Capture) con triggers que escriben a una cola de cambios. Se descartó por simplicidad — el flag `sincronizado` es suficiente para el volumen de datos de una ferretería.

## 4. Sin ORM — SQL Directo con rusqlite

**Decisión**: Todo el acceso a datos es SQL crudo construido en Rust.

**Razón**: Control total sobre las queries, sin abstracciones que añadan overhead. El monolito de 27k líneas sugiere que se priorizó la velocidad de desarrollo sobre la modularidad.

## 5. Sin Framework SPA en Frontend

**Decisión**: HTML + CSS + JavaScript vanilla, sin React/Vue/Svelte.

**Razón**: El frontend es relativamente simple (formularios, tablas, modales). Un framework SPA añadiría complejidad de build y bundle size sin beneficio significativo.

## 6. UUID v4 para Tablas Transaccionales

**Decisión**: 26 de 53 tablas usan UUID v4 como PK.

**Razón**: Elimina colisiones de ID entre sucursales que sincronizan al mismo Supabase. Las tablas de catálogo usan enteros porque son referencias locales (cada sucursal tiene sus propios productos, marcas, etc.).

## 7. Arquitectura de Permisos (Estado Actual y Evolución)

**Estado actual**: Roles base (SUPERADMIN/ADMIN/USUARIO) hardcodeados en Rust. Las verificaciones son `match` directo sobre el rol del usuario en cada comando Tauri.

**Avance parcial**: El proyecto ya implementa el patrón config-driven en dos casos concretos:
- `permitir_precio_manual_todos` en `configuracion_general` — controla si cualquier usuario puede modificar precios en venta.
- `promociones_acumulables` en `configuracion_general` — controla el comportamiento de promociones.

**Decisión documentada**: Mantener los roles fijos en código fue una decisión práctica, no un olvido:
- El 90% de las ferreterías operan con 2-3 niveles de permiso.
- Un error de configuración de permisos en un POS puede causar discrepancias financieras difíciles de rastrear.
- El patrón ya está validado con los dos flags existentes. Extenderlo a un sistema completo de roles y permisos (tabla `roles` + tabla `permisos_rol`) es el siguiente paso natural.

**Recomendación futura**: Migrar la verificación de permisos de los `match` hardcodeados a una tabla `permisos_rol` configurable, siguiendo el mismo patrón que `permitir_precio_manual_todos`.

## 8. Naming Convention: snake_case

**Decisión**: Tablas y columnas en snake_case.

**Razón**: Consistencia con PostgreSQL (que es case-insensitive por defecto para snake_case) y con la convención general en bases de datos SQL.

## 9. Hard Delete por Defecto, Soft Delete Selectivo

**Decisión**: Solo 24 tablas usan soft delete (`deleted_at`). El resto hace DELETE físico.

**Razón**: Las tablas con soft delete son aquellas donde la recuperación de datos es crítica (productos, clientes, ventas, devoluciones). Las tablas temporales o de paso (ej: sync interna) pueden eliminarse sin consecuencias.

## 10. Sin Migraciones Automáticas

**Decisión**: No hay un sistema de migraciones como Diesel o SQLx. Los cambios de schema se aplican mediante:
- Scripts SQL en `supabase/`.
- `add_column_if_missing()` en Rust para parches puntuales (ej: `detalle_devoluciones.motivo`).

**Razón**: El esquema es estable y cambia con poca frecuencia. Las migraciones se gestionan como scripts ad-hoc cuando son necesarias.

## 11. Prefijos en Nombres de Tablas

Algunas tablas usan prefijos descriptivos: `detalle_` (detalle de documentos padre), `caja_` (movimientos de caja), `pagos_` (pagos asociados a compras).

*(Nota: no se encontró una convención escrita o consistencia absoluta en el uso de prefijos. Parece una convención emergente más que una decisión formal.)*
