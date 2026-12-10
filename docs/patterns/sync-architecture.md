# Patrón: Sincronización local-first con backend en la nube

## Contexto

Aplicaciones que deben funcionar sin conexión (offline-first) y sincronizar datos cuando hay conectividad. Múltiples nodos (dispositivos/sucursales) modifican los mismos registros de forma independiente, y los cambios deben converger en una base de datos central sin pérdida de datos.

## Problemas que resuelve

### 1. El worker de background debe sobrevivir a errores parciales

Un ciclo de sincronización puede procesar decenas de tablas. Si una tabla falla (error de red, constraint violation, panic), eso no debe:
- Matar todo el ciclo (las otras tablas sí pudieron sincronizarse).
- Dejar bloqueos o flags en estado inconsistente que impidan futuros ciclos.
- Acumular errores sin retroalimentación.

**Solución:**

```
loop {
    catch_unwind {
        IS_SYNCING = true
        for tabla in TABLAS:
            catch_unwind { upload(tabla) }
            catch_unwind { download(tabla) }
        IS_SYNCING = false
    }
    if hubo_error:
        esperar = min(base * 2^intentos_fallidos, maximo)
        sleep(esperar)
        intentos_fallidos++
    else:
        intentos_fallidos = 0
        sleep(intervalo_normal)
}
```

- `catch_unwind` alrededor del ciclo completo (no solo de cada tabla). Si algo causa panic, el worker se recupera y reintenta.
- Flag atómico `IS_SYNCING` para que operaciones manuales (resync forzado) no arranquen un worker duplicado.
- Backoff progresivo: tras el primer error, espera ej. 5s; tras 5 errores consecutivos, minutos. Al primer éxito, resetea a 0.

### 2. Paginación con cursor: por qué gte no alcanza

**El problema:** Al sincronizar, se piden "filas modificadas desde el último sync". Si se usa `updated_at >= ?` (gte) y dos filas tienen EXACTAMENTE el mismo timestamp, la paginación puede:
- **saltarse filas** si se usa `> ?` (gt) y ambas filas entran en páginas distintas: la fila del borde se pierde porque el cursor avanzó más allá de su timestamp.
- **procesar la misma fila dos veces** si se usa `>= ?` y el cursor se queda en el mismo timestamp.

El problema se agrava cuando el backend remoto trunca timestamps (ej. Postgres `timestamptz` a milisegundos mientras el local usa segundos).

**Solución: cursor compuesto (timestamp + ID)**

```
WHERE (
    updated_at > :ultimo_timestamp
    OR (
        updated_at = :ultimo_timestamp
        AND id > :ultimo_id
    )
)
ORDER BY updated_at ASC, id ASC
LIMIT :batch
```

- La primera página consulta `WHERE updated_at > :since` (sin ID, porque es el punto de partida).
- Las páginas siguientes usan el cursor compuesto: solo cuando el timestamp se empata, se desempata por ID.
- Esto garantiza que toda fila se vea exactamente una vez, incluso con timestamps idénticos.

**Por qué no OFFSET:** Con inserts concurrentes, el offset se desfasa: filas nuevas al principio del resultado desplazan el offset y causan duplicados o saltos.

### 3. Resolución de conflictos en dos capas

Dos nodos offline modifican el mismo registro. Cuando ambos se conectan, el servidor recibe dos versiones. ¿Cuál prevalece?

**Capa 1: Corrección de reloj (clock offset) en el cliente**

Cada nodo mide la diferencia entre su reloj local y el timestamp del servidor:

```
offset_ms = servidor_ahora - cliente_ahora
CLOCK_OFFSET_MS = promedio_movil(offset_ms)
```

Al comparar timestamps para decidir si aplicar un cambio remoto, el nodo ajusta:

```
local_es_mas_nuevo = (local_updated_at + CLOCK_OFFSET_MS) > remote_updated_at
```

Sin esta corrección, un nodo con reloj atrasado 5 minutos siempre "pierde" contra el servidor, incluso si su cambio fue el último en ocurrir.

**Limitación:** Dos nodos offline no pueden consultar el servidor, así que sus compensaciones quedan congeladas al último valor conocido.

**Capa 2: Trigger remoto que fuerza el timestamp**

En la base de datos en la nube, cada UPDATE reescribe `updated_at` con el timestamp actual del servidor:

```sql
CREATE OR REPLACE FUNCTION force_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_detalle_devoluciones_updated_at
    BEFORE UPDATE ON detalle_devoluciones
    FOR EACH ROW EXECUTE FUNCTION force_updated_at();
```

Esto asegura que, cuando dos versiones llegan al servidor, la última en escribirse tenga un timestamp mayor (porque el servidor es la única fuente de `NOW()`). Combinado con la regla "el servidor es autoridad final", la última escritura gana.

**Por qué ambas capas son necesarias:**

- Solo clock offset → dos nodos offline no tienen referencia común; al reconectarse, el que sube primero escribe su timestamp local (potencialmente atrasado), y el segundo podría pisarlo porque su timestamp local es más reciente (aunque el cambio del primero fue en la vida real posterior).
- Solo trigger remoto → un nodo con reloj atrasado 1 hora sube un cambio. El trigger pone `NOW()` del servidor. Otro nodo que hizo un cambio 30 minutos después (vida real) sube 5 minutos más tarde: su `NOW()` del servidor es mayor y pisa el cambio anterior, que en realidad ocurrió después.
- **Ambas juntos:** El clock offset evita que un nodo atrasado sobreescriba cambios mientras está offline; el trigger asegura que una vez en el servidor, el orden sea determinista.

### 4. Test de integridad estructural

El error típico: se agrega una columna a una tabla local, se actualiza el SELECT de subida, pero se olvida agregarla al schema remoto (o viceversa). El mismatch solo se descubre en producción cuando el sync falla.

**Solución:** Un test automatizado que itera todas las tablas sincronizadas y verifica que cada columna usada en las queries de sync exista en el schema local:

```
para cada tabla en PULL_TABLES:
    columnas_locales = PRAGMA table_info(tabla)
    columnas_en_select = extraer_columnes_de_sync_query(tabla)
    para cada col en columnas_en_select:
        assert col in columnas_locales, 
            "{col} no existe en {tabla} local"
```

Este test se ejecuta en CI y en cada inicio de la aplicación en modo desarrollo. Atrapa mismatches antes del primer deploy, sin necesidad de llegar a producción.

---

## Checklist rápido

1. ¿El worker de sync se recupera de panics sin dejar estado inconsistente (locks, flags)?
2. ¿La paginación usa cursor compuesto (timestamp + ID) o hay riesgo de saltar/perder filas con timestamps duplicados?
3. ¿Se mide y aplica corrección de reloj contra el servidor para comparaciones de conflicto?
4. ¿El servidor forza el timestamp con un trigger en cada escritura?
5. ¿Hay un test que verifique que las columnas usadas en queries de sync existen en el schema local?
6. ¿Hay un flag/cerrojo atómico que impida ejecución concurrente del worker?

---

> **Origen real:** Estos patrones surgieron de bugs corregidos en producción en un sistema POS multi-sucursal con sincronización local-first. Incluyen: sync workers que morían silenciosamente por panics no capturados, filas perdidas durante la paginación por timestamps duplicados entre nodos, conflictos de escritura donde un nodo con reloj atrasado sobreescribía cambios legítimos, y mismatches de schema detectados solo en producción porque no había tests de integridad. No son teoría — son lecciones pagadas con datos perdidos y rollbacks de emergencia.
