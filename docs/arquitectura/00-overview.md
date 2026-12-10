# 00 — Descripción General del Sistema

## ¿Qué es ferre-pos?

Sistema POS (Point of Sale) diseñado para ferreterías. Ejecuta localmente en una PC de mostrador con réplica opcional a Supabase para backup remoto y consulta externa. No requiere conexión permanente a Internet.

## Diagrama de Contenedores (C4 simplificado)

```
┌──────────────────────────────────────────────────────────────────┐
│                     ferre-pos (Tauri v2 App)                      │
│  ┌────────────────┐  ┌────────────────┐  ┌──────────────────┐   │
│  │ Frontend        │  │ Rust Backend   │  │ SQLite Local DB  │   │
│  │ (Webview)       │◄─┤ (lib.rs +     │◄─┤ (ferreteria.db,  │   │
│  │ React + Vite    │  │  30 módulos)  │  │  cifrado SQLCipher)│  │
│  │ MUI + Tailwind  │  │ Tauri CMDS    │  │  57 tablas        │   │
│  │                 │  │ Sync Engine   │  │                   │   │
│  └────────────────┘  └──────┬─────────┘  └──────────────────┘   │
│                              │                                    │
└──────────────────────────────┼────────────────────────────────────┘
                               │
                               │ (HTTPS — batch sync)
                               ▼
                    ┌─────────────────────┐
                    │   Supabase / PG     │
                    │  Remote Backup/     │
                    │  External Query     │
                    └─────────────────────┘
```

## Stack Tecnológico (resumen)

| Capa           | Tecnología                              |
|----------------|------------------------------------------|
| Frontend       | React 19 + TypeScript + Vite + MUI + Tailwind |
| Backend        | Rust, edition 2021 (Tauri v2 Commands)  |
| Base local     | SQLite cifrada (SQLCipher) vía rusqlite |
| Base remota    | PostgreSQL vía Supabase                 |
| Build tool     | Cargo + Tauri CLI + Vite                |

## Documentos de Arquitectura

| Documento                                          | Descripción                                    |
|----------------------------------------------------|------------------------------------------------|
| [01-stack-tecnologico.md](01-stack-tecnologico.md) | Stack detallado: dependencias, versiones, rol  |
| [02-modelo-datos.md](02-modelo-datos.md)           | Modelo de datos: 57 tablas locales (44 sincronizadas), convenciones, IDs |
| [03-sincronizacion.md](03-sincronizacion.md)       | Arquitectura de sincronización local-remota    |
| [04-seguridad.md](04-seguridad.md)                 | Permisos, roles, integridad de precios         |
| [05-flujos-principales.md](05-flujos-principales.md)| Flujos de negocio: venta, compra, traspaso, etc|
| [06-decisiones-tecnicas.md](06-decisiones-tecnicas.md)| Decisiones de arquitectura y trade-offs       |
| [07-diseno-ui.md](07-diseno-ui.md)                 | Sistema de diseño visual: tokens, componentes, patrones de UI |
