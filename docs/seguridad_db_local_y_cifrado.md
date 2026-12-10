# Seguridad de base local y hoja de ruta de cifrado

## Estado actual aprobado

Ferre-POS queda estabilizado con esta estrategia:

- La base operativa vive en `%APPDATA%/ferre-pos/ferreteria.db`.
- Si existe una base legacy en la raíz del proyecto o en `src-tauri/ferreteria.db`, se migra al primer arranque.
- Si existe un archivo experimental `ferreteria.db.enc`, solo se usa como **recuperación única** para restaurar la base a texto plano y continuar operando.
- **No se cifra la SQLite viva en runtime.**

## Por qué se descartó el cifrado “en caliente”

SQLite opera con WAL, pool de conexiones y escritura concurrente. Cifrar el archivo `.db` mientras la app está abierta genera riesgos serios:

- snapshot inconsistente;
- pérdida de transacciones recientes que vivan en `-wal`;
- corrupción por borrar `.db`, `.db-wal` o `.db-shm` con conexiones abiertas;
- ventanas donde la app cree que cifró bien, pero el archivo en claro sigue en disco.

Para un POS local-first, estabilidad y consistencia valen más que un cifrado mal integrado.

## Ruta pragmática para salida a mercado

Esta es la recomendada para la fase comercial inmediata:

1. Guardar la DB en `%APPDATA%/ferre-pos/`.
2. Restringir permisos NTFS al usuario del equipo.
3. Recomendar BitLocker o EFS en equipos Windows del cliente.
4. Mantener respaldos externos cifrados aparte.
5. No tocar el archivo SQLite mientras la app esté ejecutándose.

## Ruta robusta futura para cifrado real

Si más adelante se quiere cifrado app-level serio, las opciones sanas son:

### Opción A: snapshot cifrado fuera de línea

- poner la app en modo mantenimiento;
- cerrar el pool de SQLite;
- ejecutar `wal_checkpoint(TRUNCATE)`;
- generar una copia consistente;
- cifrar la copia con AES-256-GCM;
- reabrir la app.

Esto sirve para respaldos cifrados o exportaciones seguras, no para cifrar la DB viva cada 5 minutos.

### Opción B: motor con cifrado nativo

- usar SQLCipher o una variante soportada por el entorno;
- integrarlo desde el pool y desde el arranque;
- validar toolchain, dependencias nativas y distribución.

Esta es la ruta correcta si el requisito es “la base siempre cifrada en reposo” con operación normal.

## Regla de arquitectura

**Nunca cifrar ni borrar una SQLite viva con conexiones abiertas.**

Esa regla aplica para ventas, caja, sync, compras, traspasos y cualquier módulo del sistema.
