# Patrones de arquitectura, seguridad y buenas prácticas

Índice rápido para referenciar al iniciar un proyecto nuevo. Cada patrón documenta una decisión de diseño que surgió de bugs reales identificados y corregidos en producción — no es teoría genérica.

| Archivo | Qué cubre |
|---------|-----------|
| [`sync-architecture.md`](sync-architecture.md) | Arquitectura de sincronización local-first con worker en background, paginación con cursor compuesto, resolución de conflictos en dos capas (clock offset + trigger remoto), y tests de integridad estructural. |
| [`schema-migrations.md`](schema-migrations.md) | Migraciones sin ORM mediante introspección de schema en runtime, cuándo usar una tabla `schema_migrations` para operaciones one-shot, y el orden correcto de deploy entre backend local y remoto. |
| [`security-price-integrity.md`](security-price-integrity.md) | Principio de "el servidor decide el valor, el cliente decide la intención": cálculo server-side de montos, validación de pisos de precio, y autorización real para operaciones sensibles. |
| [`config-driven-permissions.md`](config-driven-permissions.md) | Permisos configurables en base de datos en vez de reglas hardcodeadas, con verificación server-side obligatoria en cada request. |
| [`debugging-methodology.md`](debugging-methodology.md) | Metodología de diagnóstico en 4 pasos, auditoría sistemática por patrón estructural, y tests de invariantes para prevenir regresiones silenciosas. |
