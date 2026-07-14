# Patrón: Migraciones sin ORM

## Contexto

Aplicaciones que usan una base de datos SQL embebida (SQLite) o un motor sin un sistema formal de migraciones. No hay un ORM que administre versiones de schema, ni un CLI de migraciones que genere archivos numerados. El schema evoluciona mediante funciones que se ejecutan al iniciar la aplicación.

## Enfoque stateless (introspección en runtime)

Cada migración es una función que, al ejecutarse, **pregunta al schema actual** si el cambio ya fue aplicado, en vez de consultar un número de versión.

**En vez de:**

```
if version_actual < 42:
    ALTER TABLE x ADD COLUMN y
    version_actual = 42
```

**Se hace:**

```
if not table_has_column("x", "y"):
    ALTER TABLE x ADD COLUMN y
```

Donde `table_has_column` usa `PRAGMA table_info(x)` para inspeccionar las columnas reales de la tabla en ese momento.

**Ventajas:**
- No hay archivos de migración que versionar ni numerar.
- No hay conflictos de merge en un equipo: si dos personas agregan columnas distintas, el schema final las tiene a ambas sin importar el orden.
- El estado nunca se desincroniza: la fuente de verdad es el schema mismo, no un contador que podría estar mal.
- Las migraciones son naturalmente idempotentes.

**Desventaja:** No hay forma de saber qué migraciones ya corrieron sin ejecutarlas. Esto es un problema cuando una migración no solo altera el schema, sino que también **transforma datos existentes** (un backfill).

## Cuándo el stateless no alcanza: backfills one-shot

### El problema

Una migración agrega una columna `motivo TEXT` a `detalle_devoluciones` y necesita marcar las filas existentes (`WHERE motivo != ''`) para que se re-sincronicen. Este `UPDATE` debe ejecutarse **exactamente una vez** en la vida de cada base de datos.

**Si se usa introspección pura:** La migración verifica que la columna existe (verdadero si ya se agregó antes) y salta el ALTER TABLE, pero no sabe si el backfill ya se ejecutó. Ejecutarlo cada inicio es incorrecto (causa re-syncs infinitos).

### Las heurísticas son frágiles

Un intento de resolverlo sin marcador explícito:

```
if column_exists("motivo") AND no_hay_filas_pendientes_de_sync():
    ejecutar_backfill()
```

El problema: `no_hay_filas_pendientes_de_sync()` es una instantánea del estado runtime. Si la app se reinicia mientras el sync worker está activo (y ya marcó filas como pendientes), la función devuelve `false` y el backfill se salta **permanentemente** sin que nadie lo registre. Datos perdidos sin aviso.

Otros ejemplos frágiles:
- "Si hay filas con `motivo != '' AND sincronizado = 1`" → en cada reinicio, si el sync ya corrió, las filas están "sin cambios locales pendientes" pero con motivo no vacío, y el backfill las marcaría de nuevo → re-sync infinito.
- "Si la fecha del archivo de BD es anterior a X" → no portátil entre instalaciones, backups, restauraciones.

### La solución: marcador explícito en una tabla de migraciones

Una tabla mínima que registre operaciones one-shot completadas:

```sql
CREATE TABLE IF NOT EXISTS schema_migrations (
    migration TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL DEFAULT (datetime('now'))
);
```

La migración one-shot:

```
if not exists(
    SELECT 1 FROM schema_migrations
    WHERE migration = 'backfill_detalle_motivo'
):
    UPDATE detalle_devoluciones SET sincronizado = 0
    WHERE motivo != '' AND sincronizado = 1
    INSERT INTO schema_migrations (migration)
    VALUES ('backfill_detalle_motivo')
```

Esto es:
- **Explícito:** La pregunta es "¿esta operación ya se completó?", no "¿qué infiero del estado actual?"
- **Idempotente:** Ejecutar la migración 10 veces produce el mismo resultado que ejecutarla 1 vez.
- **Portátil:** La tabla viaja con la base de datos (backups, clonaciones, réplicas).
- **Auditable:** Se puede consultar qué migraciones one-shot corrieron y cuándo.

**Regla:** Las operaciones que solo modifican el schema (ADD COLUMN, CREATE TABLE) no necesitan registro — la introspección es suficiente. Las operaciones que transforman datos existentes (UPDATE masivos, backfills, migraciones de datos) SÍ necesitan registro.

## Orden correcto de deploy con backend remoto

Cuando hay una base de datos remota (nube) + backups locales (embebidos), el orden importa:

### Paso 1: Remoto primero — ALTER TABLE en la nube

```sql
ALTER TABLE public.detalle_devoluciones ADD COLUMN IF NOT EXISTS motivo TEXT NOT NULL DEFAULT '';
```

**¿Por qué antes del código?** Porque el código nuevo (que incluye la columna en el SELECT de subida) enviará `"motivo": "razón"` a Supabase. Si la columna no existe en PostgreSQL, el request falla con error 400 — columna desconocida. Toda la subida de esa tabla se detiene.

### Paso 2: Código después — desplegar backend que usa la columna

El backend nuevo:
- Escribe la columna localmente (ALTER TABLE local en la migración).
- Marca filas existentes con datos para re-subir (backfill).
- Incluye la columna en los SELECTs de subida.

**Si se hiciera al revés (código primero):** El backend, al arrancar, aplica la migración local y sube datos con la nueva columna. Supabase los rechaza. El sync falla repetidamente hasta que alguien aplica el ALTER TABLE manualmente.

### Rollback

Si el deploy del código falla:
- **El ALTER TABLE remoto no necesita revertirse.** Es aditivo. Una columna `NOT NULL DEFAULT ''` no rompe ningún código anterior (el código viejo no la referencia, así que no la envía ni la lee).
- **La migración local** en el código viejo simplemente no se ejecuta. Al hacer rollback del binario, la columna local existe pero nunca se usa — no hay impacto.
- **El backfill** en `schema_migrations` solo se ejecuta si el nuevo código arranca. Si se hace rollback antes de arrancar, el backfill nunca ocurre.

---

## Checklist rápido

1. ¿Cada migración es idempotente por diseño (vuelve a consultar "¿esto ya existe?" antes de actuar)?
2. Si hay un backfill one-shot (UPDATE masivo, transformación de datos), ¿usa un marcador explícito (`schema_migrations` o equivalente) en vez de inferir el estado del runtime?
3. Para cambios que afectan tanto backend local como remoto, ¿se aplica el cambio remoto (ALTER TABLE en la nube) ANTES de desplegar el código que lo referencia?
4. ¿El ALTER TABLE remoto es aditivo (ADD COLUMN con DEFAULT) para permitir rollback sin revertirlo?
5. ¿Hay tests que verifiquen que las columnas del schema local coinciden con las del remoto?
6. Si se necesita revertir el deploy del código, ¿el cambio remoto ya aplicado no rompe el código anterior?

---

> **Origen real:** Estos patrones surgieron de bugs corregidos en producción. Incluyen: una migración que agregó una columna a SQLite local pero el upload SQL nunca la incluyó, por lo que los datos existentes nunca llegaron a la nube; y un intento inicial de resolverlo con una heurística basada en filas pendientes de sync que resultó frágil (si la app se reiniciaba durante un sync en curso, el backfill se saltaba silenciosamente). La tabla `schema_migrations` se agregó después de perder datos en ese borde. No son teoría — son solución a bugs reales.
