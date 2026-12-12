# 02 — Roadmap de evolución (Fase 2)

Fecha: 2026-12-11 · Contexto confirmado por Dev 1: 3 sucursales (Matriz, Centro, La Ciénega, esta última opera desde ~nov-2026); una sucursal con **2 computadoras** en mostrador; el dueño (SUPERADMIN) opera otras sucursales a distancia; ~23 ventas/día en Matriz y ~8 en Centro (copia del 11-oct); Supabase en plan Free con respaldos externos; repo público (se pasará a privado). Meta de producto: **vender Ferre-POS a otras ferreterías** (configurable y escalable).

## Decisiones de negocio tomadas (2026-12-11)
| # | Decisión | Dónde aplica |
|---|---|---|
| D-1 | Una devolución electrónica (transferencia o tarjeta) **nunca mueve el efectivo** de la caja. La venta en efectivo original sigue contando en el turno donde se cobró. La devolución en efectivo es un EGRESO real en la caja de quien devuelve. | OT-010 |
| D-2 | Costos unitarios con **4 decimales**; precios de venta y montos con **2**. | OT-011 (parser), OT-021 (esquema) |
| D-3 | Stock negativo permitido **solo** si la empresa lo activa (apagado por defecto), el producto lo permite y el rol lo autoriza. Se registra en bitácora y aparece en el reporte de stock por regularizar. | OT-027 |
| D-4 | El nivel de precio (mayoreo, medio mayoreo, distribuidor) es un **permiso por rol configurable por empresa**. Valor inicial para el cliente actual: permitido a todos los roles, para no cambiar su operación. | OT-015 |
| D-5 | El cambio sin commit de T-14 fase 2 **se descarta** (se guarda como parche de referencia) y se rehace en OT-010. | Etapa 0 |

## Etapa 0 — Contención (Dev 1, esta semana, sin código)
| Paso | Acción | Notas |
|---|---|---|
| 0.1 | Guardar y descartar el cambio sin commit de T-14: `git diff --ignore-cr-at-eol -- src-tauri/src/cash.rs src-tauri/src/sales.rs > ..\t14-fase2-borrador.patch` y luego `git checkout -- src-tauri/src/cash.rs src-tauri/src/sales.rs` | El parche queda **fuera** del repo como referencia |
| 0.2 | Repo a privado: GitHub → Settings → General → Danger Zone → Change visibility | Inmediato |
| 0.3 | La dueña cambia la contraseña SMTP en el proveedor de correo y la reingresa en cada sucursal | Ya planeado en T-12 |
| 0.4 | Limpiar el historial: `git filter-repo --path src-tauri/respaldos --invert-paths` en un clon espejo, `git push --force --mirror`, borrar los clones viejos y pedir a GitHub Support que purgue la caché de las vistas de los PR #1-#4 | Hacer el paso 0.2 primero. Un repo que fue público puede tener forks o clones: asume que esos datos ya están expuestos |
| 0.5 | Mover `ferreteria_descifrada.db` fuera de la carpeta del proyecto (p. ej. `C:\Users\freea\Datos\ferre-pos\`) | Tiene datos reales; las herramientas de IA leen la carpeta del proyecto |
| 0.6 | Commit de los documentos `docs/arquitectura/00-mapa-del-sistema.md`, `01-auditoria.md`, `02-roadmap.md` y `docs/ordenes/` | Rama `docs/auditoria-2026-12` |

## Etapa 1 — Estabilizar (P0 y P1)
Principio: **primero visibilidad y red de seguridad, después correcciones de dinero e inventario**. Todo cambio debe ser compatible hacia atrás, porque las 3 sucursales no se actualizan el mismo día y la nube recibe datos de versiones mezcladas.

| Orden | OT | Título | Resuelve | Ejecutor | Depende de |
|---|---|---|---|---|---|
| 1 | OT-001 | Logs a archivo | N-02 | Hydrogen · Medium | Etapa 0 |
| 1 | OT-002 | Versión visible y versionado | F-27 | Hydrogen · Low | Etapa 0 |
| 2 | OT-003 | Pruebas de caracterización (ventas, inventario, caja) | red de seguridad | Neon · High | — |
| 3 | OT-004 | Reporte de conciliación kárdex vs. stock | F-04/F-06 (detección) | Neon · Medium | OT-003 |
| 4 | OT-005 | Sync: marcado compare-and-set | F-04 | Neon · High | OT-003, OT-001 |
| 5 | OT-006 | Sync: el pull no descarta filas | F-05 | Neon · High | OT-005 |
| 6 | OT-007 | Restauración de respaldo segura | F-03 | Neon · High | OT-003 |
| 7 | OT-008 | Autorización: usuarios y comandos sin sesión | F-10, F-11 | Neon · Medium | OT-003 |
| 7 | OT-009 | Pago a proveedor en la caja correcta | F-08 | Neon · High | OT-003 |
| 8 | OT-010 | Devoluciones y caja (regla D-1); plan primero | F-01, F-07 | Neon · Extra High | OT-003, OT-009 |
| 9 | OT-011 | Parser de captura de dinero y cantidades | F-12 | Neon · Medium | OT-003 |
| 9 | OT-012 | `registrar_cambio` atómico | F-13 | Neon · Medium | OT-003 |
| 9 | OT-013 | CSP y alcance de `assetProtocol` | F-17 | Hydrogen · Medium | OT-002 |
| 10 | OT-014 | `sincronizado = 0` faltantes + checker | F-16 | Neon · Medium | OT-005 |
| 11 | OT-015 | Nivel de precio como permiso por rol (D-4) | F-15 | Neon · High | OT-008 |

Las OT que tocan `lib.rs` van **en serie** (bloqueo de archivo caliente en `.ai/TASKS_BOARD.md`). OT-001 y OT-002 pueden ir en paralelo con cuidado: las dos tocan la configuración de Tauri, así que se fusionan una tras otra.

### Liberaciones e instalación
| Versión | Contenido | Piloto | Resto |
|---|---|---|---|
| 0.2.0 | OT-001, 002, 003, 004 (solo observabilidad, sin cambiar reglas) | Centro (menor volumen) 2 días | Matriz (2 PCs) y La Ciénega |
| 0.3.0 | OT-005, 006, 007 (sync y respaldos) | Centro 3 días con conciliación diaria | Matriz y La Ciénega |
| 0.4.0 | OT-008 a 015 (seguridad, caja, precios) | Centro | Matriz y La Ciénega |

**Protocolo por instalación:** (1) respaldo local + copia del archivo `ferreteria.db` con la app cerrada; (2) confirmar que la cola de sync esté vacía (todo subido); (3) instalar; (4) verificar la versión en pantalla y el log; (5) correr la conciliación (OT-004) antes y después. **Reversión:** reinstalar el instalador anterior (se guarda cada `.msi`/`.exe` liberado). Ninguna versión de la Etapa 1 hace cambios de esquema destructivos (solo agrega columnas o tablas), así que la versión anterior sigue funcionando con la BD nueva.

## Etapa 2 — Sanear
| OT | Título | Ejecutor | Notas |
|---|---|---|---|
| OT-020 | Migraciones versionadas (`PRAGMA user_version`, archivos numerados, en transacción) y retiro de los `CREATE TABLE` duplicados | Neon · High | Prerrequisito de todo cambio de esquema posterior |
| OT-021 | Columnas locales `*_centavos` (montos) y `costo_*_milesimos` (costos con 4 decimales); lectura dual y escritura doble durante la transición | Neon · Extra High | Patrón expand/contract; el remoto ya tiene `*_centavos` |
| OT-022 | `TransactionBehavior::Immediate` en escrituras | Hydrogen · Medium | Mecánico, con lista exacta de funciones |
| OT-023 | CI en GitHub Actions (`windows-latest`: tsc, cargo test, checkers) | Hydrogen · Medium | Con el repo privado consume minutos del plan |
| OT-024 | Vitest para `money.ts`, `iva.ts` y cálculos del carrito | Hydrogen · Medium | |
| OT-025 | Reemplazar `xlsx` (sin parche) por `exceljs`; `cargo audit` | Neon · Medium | Probar con los archivos reales de importación |
| OT-026 | Dividir `lib.rs` por dominio (ADR previo; un módulo por PR, sin cambios de comportamiento) | Neon · High | Empezar por sync, que es lo más aislable |
| OT-027 | Stock negativo controlado (D-3) + reporte de stock por regularizar | Neon · High | Corrige también V-18 |
| OT-028 | Autorización por sucursal en CxC, CxP, compras y requisiciones (F-22) | Neon · Medium | |
| OT-029 | Respaldos completos y cifrados (F-21) | Neon · High | |
| OT-030 | Recuperación de la llave de SQLCipher (F-20) | Neon · High | |
| OT-031 | Locks anti doble clic e idempotencia en caja, apartados y devoluciones (F-19) | Neon · Medium | |

## Etapa 3 — Evolucionar ("siguiente nivel")
### Arquitectura objetivo
```mermaid
flowchart LR
  subgraph Terminal[Terminal de sucursal]
    UI[React] --> CMD[Rust: comandos por dominio]
    CMD --> LDB[(SQLite: movimientos locales + proyección de stock y caja)]
    CMD --> OUT[Outbox de eventos append-only]
  end
  OUT -->|JWT del dispositivo: empresa_id, sucursal_id| API[Supabase: RPC aplicar_movimientos]
  API --> PG[(Postgres: movimientos = fuente de verdad, stock derivado por función, RLS por empresa y sucursal)]
  PG -->|delta de proyecciones| CMD
  ADM[Panel del dueño] -->|mismo modelo de eventos| API
```
1. **Inventario y caja basados en movimientos (event log).** Ninguna terminal envía "stock = 9"; envía "vendí 1" (UUID único, inmutable). Postgres aplica el movimiento y recalcula el stock en una función transaccional. La terminal muestra *stock del servidor + movimientos propios pendientes*. Dos computadoras y el dueño a distancia **siempre suman**. Lo mismo aplica a la caja: el esperado se calcula, no se guarda.
   *Trade-off:* hay que definir qué pasa cuando dos terminales sin red venden la última pieza. Se permite y queda como stock negativo por regularizar (D-3), igual que en una ferretería real.
2. **Identidad por dispositivo, sin `service_role` en las cajas.** Cada terminal se registra con Supabase Auth (cuenta técnica por dispositivo) y su JWT lleva `empresa_id` y `sucursal_id`. RLS real por empresa y sucursal. Las operaciones de administrador pasan por RPC con validación.
   *Trade-off:* hay que provisionar cada equipo; se resuelve con un código de alta de un solo uso.
3. **Multiempresa.** Recomendación: **un proyecto de Supabase por ferretería cliente** mientras sean menos de ~10 clientes. Aislamiento total, respaldos y migraciones por cliente, sin riesgo de mezclar datos. Más adelante se puede pasar a un solo proyecto con `empresa_id` + RLS si el costo lo exige.
   *Trade-off:* el plan Pro cuesta ~25 USD/mes por proyecto; se traslada al precio de licencia.
4. **Actualizaciones automáticas firmadas** (`tauri-plugin-updater`) por canales (piloto/estable), con la versión de cada terminal reportada a la nube.
5. **Configuración por empresa** (permisos, precios, impuestos, negativos, impresoras) en lugar de reglas fijas en el código.

### Ruta de migración gradual (sin detener sucursales)
| Paso | Qué | Compatibilidad |
|---|---|---|
| E3-1 | Cobertura de kárdex al 100%: todo cambio de stock escribe un movimiento (checker que lo exige) | Sin cambio visible |
| E3-2 | Tabla remota `movimientos_inventario` como fuente: función Postgres `aplicar_movimiento` idempotente por UUID; el servidor recalcula `inventario_sucursal` | Las versiones viejas siguen subiendo stock; el servidor lo ignora para filas ya migradas (bandera por sucursal) |
| E3-3 | Las terminales dejan de subir `inventario_sucursal.stock` y lo bajan como proyección | Se activa sucursal por sucursal: Centro → La Ciénega → Matriz |
| E3-4 | Igual para caja (`cajas_sesiones.monto_esperado` derivado) | |
| E3-5 | Auth por dispositivo + RLS; retirar la `service_role` de las terminales | Requiere que todas las sucursales tengan la versión E3-3 |
| E3-6 | Plantilla de proyecto por cliente (esquema + seeds + configuración) para nuevas ferreterías | |

Ninguna parte de la Etapa 3 inicia sin un ADR aprobado por Dev 1 (`docs/adr/ADR-00X.md`).
