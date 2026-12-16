# AGENTS.md — Reglas para el implementador (Claude Code o Antigravity)

Proyecto: ferre-pos, POS de escritorio para ferreterías. Tauri v2 + React 19 + TypeScript (frontend) y Rust (backend), SQLite local cifrada (SQLCipher) con réplica opcional a Supabase/PostgreSQL.

Lee también: `.ai/ARCHITECTURE.md`, `.ai/MODULES_MAP.md` y `.ai/TASKS_BOARD.md`. El plan aprobado de tu tarea está en `.ai/planes/T-xx.md` y sus reglas de "Plan aprobado" mandan sobre el plan.

## Reglas generales
1. Cambio mínimo que resuelve la causa. No reescribas lo que funciona.
2. No cambies de rama. No hagas commit, push, merge, stash ni checkout. Eso lo hace Dev 1.
3. No toques archivos fuera de la lista "Archivos permitidos" de tu tarea. Si algo lo exige, detente y repórtalo.
4. No toques: `.git/`, `node_modules/`, `target/`, `dist/`, `src-tauri/respaldos/`, `ferreteria_descifrada.db`, `catalogo*.csv`, `renglonaje.csv`, `.ai/planes/` (solo lectura para ti salvo que tu plan lo indique).
5. Codificación UTF-8 sin BOM. Nombres de archivos y de funciones en inglés o español según el módulo vecino: sigue el estilo del archivo que editas.
6. Al modificar código existente, deja los cambios visibles: no reformatees líneas ajenas a la tarea.

## Stack y restricciones de tipos
- TypeScript con `strict`, `noUnusedLocals` y `noUnusedParameters` (ver `tsconfig.json`). No agregues `any` ni `// @ts-ignore` sin justificación en el reporte.
- Rust edición 2021. No agregues `unwrap()`/`expect()` en rutas de usuario: hay un checker (`check:rust-panics`) que lo valida.
- Consultas SQL: pasa por los mappers existentes. `check:rust-sql-mappers` valida el patrón.
- No hay linter ni formateador configurado en el repo (no existe script `lint`). No inventes un comando `lint --write`.

## Sincronización y esquema
- Cualquier tabla o columna nueva debe propagarse al plan de subida de sincronización y al schema remoto. Verifica con `npm run check:sync-schema`.
- Migraciones: `src-tauri/migrations/` para local y `supabase/*.sql` para remoto. No edites migraciones ya aplicadas; agrega una nueva.
- Las funciones de sincronización no deben bloquear el hilo de Tauri: `check:tauri-blocking-work` lo verifica.

## Verificación obligatoria antes de reportar
- Frontend: `npm run check:frontend` (tsc --noEmit) y `npm run check:frontend-lifecycle` y `npm run check:frontend-heavy-imports`.
- Backend: `npm run check:backend` (cargo check) y `npm run check:backend-tests` (cargo test).
- Si cambias sincronización o esquema: además `npm run check:sync-schema`.
- Antes de cerrar la tarea completa: `npm run qa` (incluye build). Si no puedes correrlo, dilo en el reporte.
- Codificación UTF-8 sin BOM en todos los archivos tocados.

## Formato de reporte al terminar
Escribe el reporte completo en un archivo dentro del repositorio: `.ai/reportes/OT-XXX-<paso>.md` (por ejemplo `.ai/reportes/OT-049-paso2.md`; usa `-revision1`, `-revision2` para correcciones). La carpeta no se versiona. No uses carpetas fuera del proyecto. En el chat responde solo con la ruta del archivo y una línea de resumen.

El archivo incluye: respuestas al reporte previo si la orden lo pide, archivos creados y modificados con líneas, pruebas agregadas, resultado de cada verificación (comando y resultado, incluido `npm run qa`), plan de prueba manual y desviaciones del plan con su motivo. No hagas commit.
