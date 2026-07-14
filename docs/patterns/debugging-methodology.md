# Patrón: Metodología de debugging sistemática

## Contexto

Bugs en sistemas complejos (multi-capa, multi-nodo, con sync asíncrono y schemas distribuidos) rara vez son errores locales obvios. Suelen ser consecuencias de invariantes rotas — una columna que no se sincroniza, un permiso que no se verificó, un timestamp que colisiona. Diagnosticarlos requiere un proceso estructurado, no "revisar el código hasta que algo parezca sospechoso".

## El ciclo de 4 pasos

### 1. Diagnosticar — entender el flujo completo antes de tocar código

El error reportado es un síntoma. La causa puede estar en otra capa, otra tabla, otro archivo.

**Qué hacer:**
- Leer el schema completo de las tablas involucradas (local y remoto).
- Trazar el flujo de datos desde que el usuario hace clic hasta que el dato llega a la BD (y viceversa para lecturas).
- Identificar todos los puntos de transformación: frontend → comando Tauri → INSERT local → sync SELECT → JSON → REST → PostgreSQL trigger.
- Buscar el mismo patrón en otras tablas (si el bug está en una columna que no se sincroniza, revisar SI todas las columnas de todas las tablas se sincronizan).

**Qué NO hacer:**
- Buscar directamente dónde agregar la línea que falta sin entender por qué faltaba.
- Asumir que el bug está donde se manifiesta (puede estar río arriba o río abajo).

### 2. Planificar — documentar cambios propuestos con ubicaciones exactas

Antes de escribir una línea de código:

- Listar cada archivo, número de línea, y cambio exacto.
- Incluir el "por qué" de cada cambio (no solo el "qué").
- Verificar que el plan cubre todos los lugares donde el mismo patrón aparece (no solo el caso reportado).
- Identificar riesgos: ¿este cambio puede romper otra cosa? ¿Hay dependencias circulares? ¿El orden de ejecución importa?

**Formato del plan:**

```
## Cambios propuestos

### Archivo A, línea NNN
- Cambio: ...
- Por qué: ...

### Archivo B, línea MMM
- Cambio: ...
- Por qué: ...

## Orden de aplicación
1. Paso 1 (remoto/DDL): ...
2. Paso 2 (código backend): ...
3. Paso 3 (deploy): ...

## Riesgos identificados
- ...
```

### 3. Confirmar con el humano — el humano ve el bosque, la IA ve los árboles

Una IA es excelente para encontrar detalles minuciosos (una coma faltante, un índice incorrecto), pero no tiene contexto de negocio ni visión estratégica. El humano:

- Puede identificar si el plan resuelve el problema real o solo un síntoma.
- Sabe si hay restricciones no documentadas (políticas de deploy, equipos involucrados, ventanas de mantenimiento).
- Puede priorizar: "esto es urgente, esto puede esperar".

**La regla:** No ejecutar ningún cambio hasta que el humano diga explícitamente "adelante" o "procede". El plan se presenta completo, no por partes.

### 4. Ejecutar — solo después de la confirmación

Una vez confirmado:

- Aplicar los cambios en el orden documentado.
- Verificar cada cambio (compilación, tests, linters, typecheckers).
- Si un cambio falla, detenerse y re-planificar (volver al paso 1 o 2), no "improvisar" una solución alternativa.

## El patrón "auditar sistemáticamente, no parchar"

### El error típico

Se reporta que la columna `motivo` de `detalle_devoluciones` no se está subiendo a Supabase. La reacción instintiva es agregar `dd.motivo` al SELECT de subida de esa tabla y listo.

**Esto es incorrecto.** Si el bug existe en una tabla, probablemente existe en otras con el mismo patrón. La pregunta correcta es:

> "¿Qué otras tablas tienen columnas que se agregaron después de que el upload SQL se definió originalmente?"

O más genéricamente:

> "¿Qué invariante estructural se está violando aquí? ¿Hay un test que debería haber atrapado esto?"

### Cómo implementar la auditoría sistemática

1. **Identificar el patrón:** "Una columna existe en el schema local pero no aparece en el SELECT de subida de su tabla."
2. **Escribir una consulta/búsqueda que encuentre TODAS las instancias del patrón:** Buscar en `sync_upload_plans` cada tabla, extraer las columnas del SELECT, compararlas contra las columnas del schema local (`PRAGMA table_info`).
3. **Corregir todas las instancias encontradas**, no solo la reportada.
4. **Escribir un test automatizado** que atrape futuras violaciones del mismo invariante (el test existe en ferre-pos para columnas de sync).

### Por qué funciona

- Los bugs de patrón rara vez ocurren en un solo lugar. Si un desarrollador olvidó agregar una columna al upload SQL, probablemente olvidó lo mismo en otras tablas similares.
- Corregir todas las instancias de una vez evita el "bug recurrente": el mismo error reportado desde otra tabla un mes después.
- El test de invariante previene la regresión: si alguien en el futuro agrega una columna y olvida el upload SQL, el test falla en CI antes de llegar a producción.

## Tests de invariantes estructurales

Los tests funcionales ("registrar devolución funciona") cubren flujos felices. Los tests de invariantes cubren propiedades del sistema que deberían ser siempre verdaderas.

**Ejemplos de invariantes:**

- "Toda columna referenciada en queries de sync (subida y bajada) existe en el schema local."
- "Toda tabla listada en PULL_TABLES también está en UUID_SYNC_TABLES."
- "Todo INSERT en una tabla sincronizada incluye `sincronizado = 0`."
- "Toda columna que existe en el schema local y en el remoto tiene el mismo tipo."
- "Cada endpoint sensible verifica un permiso antes de ejecutar la operación."

**Cómo se escriben:**

```python
def test_upload_sql_columns_exist_in_local_schema():
    conn = abrir_base_en_memoria()
    ejecutar_init_db(conn)

    for tabla, conflict_target, sql in sync_upload_plans():
        columnas_locales = table_info(conn, tabla)
        columnas_en_sql = extraer_columnas(sql)
        for col in columnas_en_sql:
            assert col in columnas_locales, \
                f"{col} en upload SQL de {tabla} no existe en schema local"
```

Este test se ejecuta en cada CI y en cada inicio de la app en modo desarrollo. No cubre "el usuario puede registrar una devolución", sino "el sistema está estructuralmente sano".

## Registro de errores con contexto para diagnóstico remoto

Cuando un sync falla (error de red, error HTTP, constraint violation), el worker registra:

```
[sync-worker] subida de detalle_devoluciones: HTTP 400 - {"code":"PGRST204","details":...
```

Esto permite diagnosticar sin acceso al servidor:

- **HTTP 400 + "column `ddd.motivo` does not exist":** El schema remoto no tiene la columna. Problema de deploy (ALTER TABLE no aplicado).
- **HTTP 409 + "unique constraint":** Dos nodos generaron el mismo ID. Problema de generación de UUID.
- **HTTP 500 + "statement timeout":** La query remota es demasiado pesada. Problema de índices o batch size.

Sin este registro, un error de sync es una caja negra: "no se sincronizó, no sabemos por qué".

---

## Checklist rápido

1. Antes de escribir código, ¿tengo un entendimiento completo del flujo de datos y el schema de todas las tablas involucradas?
2. ¿Tengo un plan documentado (archivos, líneas, cambios exactos, orden, riesgos) listo para revisión antes de implementar?
3. Cuando encuentro un bug en una tabla/columna, ¿reviso sistemáticamente TODAS las tablas/columnas con el mismo patrón estructural?
4. ¿Hay tests de invariantes estructurales en el proyecto (no solo tests de casos de uso)?
5. ¿Los errores de integración/sync registran suficiente contexto (tabla, código HTTP, body del error) para diagnosticar sin acceso al servidor?
6. ¿El proceso incluye un paso de "confirmación explícita del humano" entre el plan y la ejecución?

---

> **Origen real:** Este flujo de trabajo es el resultado de múltiples debugging sessions donde la IA (esta misma) diagnosticó y corrigió bugs en el proyecto ferre-pos siguiendo exactamente estos 4 pasos. La primera vez que se encontró un mismatch de columnas entre el schema local y el upload SQL, se corrigió solo esa tabla. Un mes después, el mismo bug apareció en otra tabla. La lección aprendida: no parchar; auditar el patrón completo y escribir un test de invariante. No es teoría — es el proceso que realmente se usó para cada corrección documentada en estos patrones.
