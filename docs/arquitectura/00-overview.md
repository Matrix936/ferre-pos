# 00 — Descripción General del Sistema

## ¿Qué es ferre-pos?

Sistema POS (Point of Sale) diseñado para ferreterías. Ejecuta localmente en una PC de mostrador con réplica opcional a Supabase para backup remoto y consulta externa. No requiere conexión permanente a Internet.

## Diagrama de Contenedores (C4 simplificado)

```
┌─────────────────────────────────────────────────────────────┐
│                   ferre-pos (Tauri App)                      │
│  ┌───────────┐  ┌──────────────┐  ┌──────────────────────┐  │
│  │ Frontend  │  │ Rust Backend │  │   SQLite Local DB    │  │
│  │ (Webview) │◄─┤  (lib.rs)   │◄─┤ (ferre_pos.db)       │  │
│  │ HTML/CSS  │  │  Tauri CMDS │  │  ~53 tablas          │  │
│  │ Vanilla JS│  │  Sync Engine│  │                      │  │
│  └───────────┘  └──────┬───────┘  └──────────────────────┘  │
│                        │                                     │
└────────────────────────┼─────────────────────────────────────┘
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

| Capa           | Tecnología                  |
|----------------|-----------------------------|
| Frontend       | HTML + CSS + Vanilla JS     |
| Backend        | Rust (TauriCommands)        |
| Base local     | SQLite vía rusqlite         |
| Base remota    | PostgreSQL vía Supabase     |
| Build tool     | Cargo + Tauri CLI           |

## Documentos de Arquitectura

| Documento                                          | Descripción                                    |
|----------------------------------------------------|------------------------------------------------|
| [01-stack-tecnologico.md](01-stack-tecnologico.md) | Stack detallado: dependencias, versiones, rol  |
| [02-modelo-datos.md](02-modelo-datos.md)           | Modelo de datos: 53 tablas, convenciones, IDs  |
| [03-sincronizacion.md](03-sincronizacion.md)       | Arquitectura de sincronización local-remota    |
| [04-seguridad.md](04-seguridad.md)                 | Permisos, roles, integridad de precios         |
| [05-flujos-principales.md](05-flujos-principales.md)| Flujos de negocio: venta, compra, traspaso, etc|
| [06-decisiones-tecnicas.md](06-decisiones-tecnicas.md)| Decisiones de arquitectura y trade-offs       |
