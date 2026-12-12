# 03 — Plan de trabajo

Fecha: 2026-12-11 · Roadmap: `02-roadmap.md` · Órdenes: `docs/ordenes/OT-xxx.md`

## Cómo fluye cada orden de trabajo
1. **Dev 1** crea la rama indicada en la OT desde `main` actualizado y marca el bloqueo en `.ai/TASKS_BOARD.md`.
2. **Dev 1** pasa la orden a Antigravity con el modelo y el nivel de razonamiento que indica la OT (texto listo para pegar más abajo).
3. **Gemini** implementa y reporta con el formato de `AGENTS.md`. No hace commit.
4. **Dev 1** corre `npm run qa` en Windows, hace commit en la rama y me manda: el reporte de Gemini + `git diff main...<rama>` + la salida de `qa`.
5. **Arquitecta**: veredicto APROBADO / CAMBIOS REQUERIDOS (con instrucciones para reenviar a Gemini) / RECHAZADO, más qué probar a mano.
6. **Dev 1** prueba a mano, fusiona, libera el bloqueo y actualiza el tablero.
7. Las OT se juntan en versiones; cada versión se instala siguiendo el protocolo del roadmap (piloto en Centro y después Matriz y La Ciénega).

**Regla de ritmo:** una sola OT que toque `lib.rs` a la vez. En paralelo solo pueden correr OT que no compartan archivos.

## Calendario
| Semana | Fechas | Trabajo | Responsable | Entregable |
|---|---|---|---|---|
| 0 | vie 11 – dom 13 dic | Etapa 0 (pasos 0.1 a 0.6) y diagnóstico de F-34 (código de barras duplicado) | Dev 1 + Arquitecta | Repo privado, contraseña SMTP rotada, árbol limpio, docs en `main`, duplicado identificado |
| 1 | lun 14 – vie 18 dic | OT-002 → OT-001 (Hydrogen). OT-003 (Neon) en paralelo: solo pruebas, no comparte archivos con las anteriores. Limpieza del historial de Git (0.4) | Gemini, Dev 1 | 3 OT fusionadas |
| 2 | lun 21 – mié 23 dic | OT-004 (Neon). **Versión 0.2.0** en Centro el 22-dic | Gemini, Dev 1 | Logs, versión visible y reporte de conciliación en producción |
| — | jue 24 dic – vie 1 ene | **Congelamiento**: no se instala nada en sucursales (temporada alta y menos disponibilidad para soporte). Solo se trabaja en ramas | — | — |
| 3 | lun 4 – vie 8 ene | 0.2.0 en Matriz y La Ciénega (lun 4). OT-005 → OT-006 (Neon) | Gemini, Dev 1 | — |
| 4 | lun 11 – vie 15 ene | OT-016 → OT-007 (Neon). **Versión 0.3.0** en Centro el jue 14 | Gemini, Dev 1 | Sincronización sin pérdidas |
| 5 | lun 18 – vie 22 ene | 0.3.0 en Matriz y La Ciénega (lun 18, tras 3 días con la conciliación limpia en Centro). OT-008, OT-009 (Neon). **Plan** de OT-010 (Neon) | Gemini, Dev 1, Arquitecta | — |
| 6 | lun 25 – vie 29 ene | OT-011, OT-012, OT-014 (Neon); OT-013 (Hydrogen, en paralelo porque solo toca `tauri.conf.json`). Implementación de OT-010 si el plan se aprobó | Gemini | — |
| 7 | lun 1 – vie 5 feb | OT-015 (Neon). **Versión 0.4.0** en Centro | Gemini, Dev 1 | Seguridad, caja y precios |
| 8 | lun 8 feb → | 0.4.0 en Matriz y La Ciénega. Arranca la Etapa 2 (OT-020 migraciones versionadas primero) y los ADR de la Etapa 3 | Arquitecta | `docs/adr/ADR-001` (inventario por movimientos) |

El calendario supone 2 a 3 OT por semana. Si una OT regresa con CAMBIOS REQUERIDOS, se recorre lo que dependa de ella, no la fecha de congelamiento.

## Indicadores que vamos a vigilar
| Indicador | Fuente | Meta |
|---|---|---|
| Filas descuadradas kárdex vs. stock por sucursal | Reporte OT-004 (CSV semanal) | Que no aparezcan nuevas después de 0.3.0 |
| Errores 23505/23503 en Postgres | Logs de Supabase | 0 por día después de 0.3.0 |
| Filas pendientes de subir (`sincronizado = 0`) al cierre del día | Configuración → Sincronización | 0 |
| Faltantes o sobrantes en el corte sin explicación | La dueña | 0 después de 0.4.0 |
| Egress mensual de Supabase | Panel de uso | < 5 GB (límite del plan Free) |

## Texto para pasar una OT a Antigravity
```
Lee AGENTS.md, .ai/ARCHITECTURE.md y docs/ordenes/OT-XXX.md.
Ejecuta únicamente OT-XXX en la rama actual (<rama>); no cambies de rama ni hagas commit.
Respeta "Archivos a modificar" y "Archivos que NO debe tocar". Si algo te obliga a salir de esa lista, detente y repórtalo.
Al terminar, reporta con el formato de AGENTS.md: archivos tocados, resultado de cada verificación (comando y salida) y desviaciones con su motivo.
```
