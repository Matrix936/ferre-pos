import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const schemaPath = resolve(root, 'supabase/schema_ferre_pos_completo.sql');
const triggerPath = resolve(root, 'supabase/trigger_sync_centavos.sql');
const libPath = resolve(root, 'src-tauri/src/lib.rs');
const schemaSql = readFileSync(schemaPath, 'utf8');
const triggerSql = readFileSync(triggerPath, 'utf8');
const libRs = readFileSync(libPath, 'utf8');

const expectedColumns = {
  productos: [
    'id',
    'codigo_barras',
    'codigo_proveedor',
    'proveedor_id',
    'clave_producto',
    'descripcion',
    'precio_costo',
    'precio_costo_centavos',
    'costo_promedio',
    'costo_promedio_centavos',
    'precio_venta',
    'precio_venta_centavos',
    'sat_clave_prod_serv',
    'sat_clave_unidad',
    'mayoreo_apartir',
    'a_granel',
    'no_en_catalogo',
    'ventas_negativas',
    'requiere_trazabilidad',
    'caducidad',
    'descripcion_catalogo',
    'unidad_compra',
    'unidad_venta',
    'factor_conversion',
    'margen_mercado',
    'caja_inner',
    'caja_master',
    'precio_base',
    'precio_base_centavos',
    'precio_minimo_venta',
    'precio_minimo_venta_centavos',
    'es_alta_rotacion',
    'precio_distribuidor_con_iva',
    'precio_distribuidor_con_iva_centavos',
    'precio_mayoreo_con_iva',
    'precio_mayoreo_con_iva_centavos',
    'precio_publico_con_iva',
    'precio_publico_con_iva_centavos',
    'precio_medio_mayoreo_con_iva',
    'precio_medio_mayoreo_con_iva_centavos',
    'precio_distribuidor_sin_iva',
    'precio_distribuidor_sin_iva_centavos',
    'precio_mayoreo_sin_iva',
    'precio_mayoreo_sin_iva_centavos',
    'precio_publico_sin_iva',
    'precio_publico_sin_iva_centavos',
    'precio_medio_mayoreo_sin_iva',
    'precio_medio_mayoreo_sin_iva_centavos',
    'familia_codigo',
    'familia_descripcion',
    'peso_kg',
    'volumen_cm3',
    'marca_id',
    'categoria_id',
    'unidad_id',
    'eliminado',
    'sincronizado',
    'updated_at',
  ],
  inventario_sucursal: [
    'producto_id',
    'sucursal_id',
    'stock',
    'stock_minimo',
    'costo_promedio',
    'costo_promedio_centavos',
    'precio_venta',
    'precio_venta_centavos',
    'precio_distribuidor',
    'precio_distribuidor_centavos',
    'precio_mayoreo',
    'precio_mayoreo_centavos',
    'precio_medio_mayoreo',
    'precio_medio_mayoreo_centavos',
    'tiene_caducidad',
    'ultima_fecha_ingreso',
    'fecha_caducidad',
    'eliminado',
    'sincronizado',
    'updated_at',
  ],
  promociones: [
    'id',
    'nombre',
    'tipo_descuento',
    'valor',
    'fecha_inicio',
    'fecha_fin',
    'activo',
    'producto_id',
    'categoria_id',
    'marca',
    'permite_perdida',
    'eliminado',
    'sincronizado',
    'updated_at',
  ],
  promocion_sucursales: [
    'promocion_id',
    'sucursal_id',
    'eliminado',
    'sincronizado',
    'updated_at',
  ],
  usuarios_sucursales_autorizadas: [
    'usuario_id',
    'sucursal_id',
    'autorizado_por',
    'creado_en',
    'eliminado',
    'sincronizado',
    'updated_at',
  ],
  promociones_perdida_permitida: [
    'promocion_id',
    'producto_id',
    'sucursal_id',
    'eliminado',
    'sincronizado',
    'updated_at',
  ],
  ventas: [
    'uuid',
    'id',
    'usuario_id',
    'sucursal_id',
    'fecha',
    'total',
    'total_centavos',
    'metodo_pago',
    'efectivo_recibido',
    'efectivo_recibido_centavos',
    'cambio_entregado',
    'cambio_entregado_centavos',
    'cliente_id',
    'cliente_rapido_nombre',
    'cliente_rapido_telefono',
    'cliente_rapido_domicilio',
    'requiere_factura',
    'tipo_origen',
    'usuario_autorizo_cancelacion_id',
    'motivo_cancelacion',
    'fecha_cancelacion',
    'estado',
    'sincronizado',
    'updated_at',
  ],
  detalle_ventas: [
    'uuid',
    'id',
    'venta_id',
    'sucursal_id',
    'producto_id',
    'cantidad',
    'precio_venta_pactado',
    'precio_venta_pactado_centavos',
    'costo_unitario_pactado',
    'costo_unitario_pactado_centavos',
    'tipo_precio_vendido',
    'precio_original',
    'precio_original_centavos',
    'descuento_aplicado',
    'descuento_aplicado_centavos',
    'producto_descripcion',
    'unidad_venta',
    'sincronizado',
    'updated_at',
  ],
  cajas_sesiones: [
    'uuid',
    'id',
    'usuario_id',
    'sucursal_id',
    'fecha_apertura',
    'monto_inicial',
    'monto_inicial_centavos',
    'fecha_cierre',
    'monto_final_real',
    'monto_final_real_centavos',
    'monto_esperado',
    'monto_esperado_centavos',
    'estado',
    'sincronizado',
    'updated_at',
  ],
  caja_movimientos: [
    'uuid',
    'id',
    'sesion_id',
    'sucursal_id',
    'tipo',
    'monto',
    'monto_centavos',
    'motivo',
    'afecta_efectivo',
    'sincronizado',
    'updated_at',
  ],
  compras: ['uuid', 'id', 'proveedor_id', 'sucursal_id', 'fecha', 'total', 'total_centavos', 'sincronizado', 'updated_at'],
  detalle_compras: [
    'uuid',
    'id',
    'compra_id',
    'sucursal_id',
    'producto_id',
    'cantidad',
    'precio_costo_pactado',
    'precio_costo_pactado_centavos',
    'costo_promedio_resultante',
    'sincronizado',
    'updated_at',
  ],
  movimientos_inventario: [
    'uuid',
    'producto_id',
    'sucursal_id',
    'tipo',
    'referencia_tipo',
    'referencia_id',
    'cantidad',
    'costo_unitario',
    'usuario_id',
    'fecha',
    'sincronizado',
    'updated_at',
  ],
  devoluciones: [
    'uuid',
    'id',
    'venta_id',
    'sucursal_id',
    'usuario_solicito_id',
    'usuario_autorizo_id',
    'motivo',
    'fecha',
    'total_devuelto',
    'metodo_pago_original',
    'estado',
    'eliminado',
    'sincronizado',
    'updated_at',
  ],
  detalle_devoluciones: [
    'uuid',
    'id',
    'devolucion_id',
    'detalle_venta_id',
    'venta_id',
    'producto_id',
    'sucursal_id',
    'cantidad',
    'precio_venta_pactado',
    'costo_unitario_pactado',
    'reintegrar_stock',
    'eliminado',
    'sincronizado',
    'updated_at',
  ],
  garantias: [
    'uuid',
    'id',
    'venta_id',
    'detalle_venta_id',
    'producto_id',
    'sucursal_id',
    'cliente_id',
    'usuario_registro_id',
    'usuario_resolvio_id',
    'fecha_registro',
    'fecha_resolucion',
    'motivo',
    'diagnostico',
    'solucion',
    'estado',
    'eliminado',
    'sincronizado',
    'updated_at',
  ],
  apartados: [
    'uuid',
    'id',
    'folio',
    'cliente_id',
    'cliente_nombre_rapido',
    'nombre_referencia',
    'telefono_referencia',
    'observaciones',
    'tipo_precio',
    'sucursal_id',
    'usuario_id',
    'fecha',
    'fecha_vencimiento',
    'total',
    'total_centavos',
    'anticipo_total',
    'anticipo_total_centavos',
    'saldo_pendiente',
    'saldo_pendiente_centavos',
    'estado',
    'motivo_cancelacion',
    'fecha_cancelacion',
    'eliminado',
    'sincronizado',
    'updated_at',
  ],
  detalle_apartados: [
    'uuid',
    'id',
    'apartado_id',
    'producto_id',
    'sucursal_id',
    'cantidad',
    'precio_venta_pactado',
    'precio_venta_pactado_centavos',
    'costo_unitario_pactado',
    'costo_unitario_pactado_centavos',
    'eliminado',
    'sincronizado',
    'updated_at',
  ],
  apartados_pagos: [
    'uuid',
    'id',
    'apartado_id',
    'sucursal_id',
    'usuario_id',
    'fecha',
    'monto',
    'monto_centavos',
    'metodo_pago',
    'caja_movimiento_id',
    'eliminado',
    'sincronizado',
    'updated_at',
  ],
  ordenes_compra_sugeridas: [
    'uuid',
    'id',
    'sucursal_id',
    'proveedor_id',
    'usuario_id',
    'fecha',
    'estado',
    'observaciones',
    'total_estimado',
    'eliminado',
    'sincronizado',
    'updated_at',
  ],
  detalle_ordenes_compra_sugeridas: [
    'uuid',
    'id',
    'orden_id',
    'producto_id',
    'sucursal_id',
    'cantidad_sugerida',
    'cantidad_confirmada',
    'precio_costo_sugerido',
    'costo_promedio_sugerido',
    'ventas_30_dias',
    'eliminado',
    'sincronizado',
    'updated_at',
  ],
  producto_trazabilidad: [
    'uuid',
    'id',
    'producto_id',
    'sucursal_id',
    'tipo',
    'identificador',
    'cantidad',
    'estado',
    'referencia_tipo',
    'referencia_id',
    'usuario_id',
    'fecha',
    'observaciones',
    'eliminado',
    'sincronizado',
    'updated_at',
  ],
};

const syncOrderDependencies = {
  usuarios: ['sucursales'],
  productos: ['proveedores', 'marcas', 'categorias', 'unidades'],
  inventario_sucursal: ['productos', 'sucursales'],
  clientes_datos_fiscales: ['clientes'],
  compras: ['proveedores', 'sucursales'],
  detalle_compras: ['compras', 'productos'],
  ventas: ['usuarios', 'sucursales', 'clientes'],
  detalle_ventas: ['ventas', 'productos'],
  creditos_abonos: ['clientes', 'usuarios'],
  cajas_sesiones: ['usuarios', 'sucursales'],
  caja_movimientos: ['cajas_sesiones'],
  traspasos: ['sucursales', 'usuarios'],
  detalle_traspasos: ['traspasos', 'productos'],
  mermas_ajustes: ['productos', 'sucursales', 'usuarios'],
  movimientos_inventario: ['productos', 'sucursales', 'usuarios'],
  facturas_emitidas: ['ventas'],
  promociones: ['productos'],
  promocion_sucursales: ['promociones', 'sucursales'],
  usuarios_sucursales_autorizadas: ['usuarios', 'sucursales'],
  promociones_perdida_permitida: ['promociones', 'productos', 'sucursales'],
  devoluciones: ['ventas', 'usuarios'],
  detalle_devoluciones: ['devoluciones', 'detalle_ventas', 'ventas', 'productos'],
  garantias: ['ventas', 'detalle_ventas', 'productos', 'sucursales', 'clientes', 'usuarios'],
  bitacora_auditoria: ['usuarios', 'sucursales'],
  apartados: ['clientes', 'sucursales', 'usuarios'],
  detalle_apartados: ['apartados', 'productos', 'sucursales'],
  apartados_pagos: ['apartados', 'sucursales', 'usuarios', 'caja_movimientos'],
  ordenes_compra_sugeridas: ['sucursales', 'proveedores', 'usuarios'],
  detalle_ordenes_compra_sugeridas: ['ordenes_compra_sugeridas', 'productos', 'sucursales'],
  producto_trazabilidad: ['productos', 'sucursales', 'usuarios'],
  configuracion_general: ['sucursales'],
  proyectos: ['clientes'],
  presupuestos_obra: ['proyectos'],
  cotizaciones: ['clientes', 'sucursales', 'usuarios', 'ventas'],
  cotizacion_detalles: ['cotizaciones', 'productos'],
};

function parseSchemaTables(sql) {
  const tables = new Map();
  const tableRegex = /create table if not exists public\.([a-z0-9_]+)\s*\(([\s\S]*?)\n\);/gi;
  let match;

  while ((match = tableRegex.exec(sql)) !== null) {
    const [, tableName, body] = match;
    const columns = new Set();
    // depth rastrea parentesis abiertos por constraints/checks multilinea
    // (p. ej. `constraint chk_x check (...)` en varias lineas); mientras
    // depth > 0 esas lineas no describen columnas.
    let depth = 0;
    for (const rawLine of body.split('\n')) {
      const line = rawLine.trim().replace(/,$/, '');
      if (line && depth <= 0 && !line.startsWith('--')) {
        const lower = line.toLowerCase();
        const isClause = lower.startsWith('primary key') ||
          lower.startsWith('unique ') ||
          lower.startsWith('constraint ') ||
          lower.startsWith('foreign key') ||
          lower.startsWith('check ');
        if (!isClause) {
          const column = line.match(/^"?([a-zA-Z_][a-zA-Z0-9_]*)"?\s+/)?.[1];
          if (column) columns.add(column);
        }
      }
      for (const ch of line) {
        if (ch === '(') depth += 1;
        else if (ch === ')') depth -= 1;
      }
    }
    tables.set(tableName, columns);
  }

  return tables;
}

function readRustStringLiteral(text, start) {
  if (text[start] !== '"') {
    throw new Error(`Se esperaba inicio de string literal en la posicion ${start}`);
  }
  let i = start + 1;
  let out = '';
  while (i < text.length) {
    const ch = text[i];
    if (ch === '\\') {
      const next = text[i + 1] ?? '';
      if (next === 'n') out += '\n';
      else if (next === 'r') out += '\r';
      else if (next === 't') out += '\t';
      else if (next === '"') out += '"';
      else if (next === '\\') out += '\\';
      else if (next === '0') out += '\0';
      else out += next;
      i += 2;
      continue;
    }
    if (ch === '"') break;
    out += ch;
    i += 1;
  }
  return out;
}

function splitTopLevel(source, separator) {
  const parts = [];
  let depth = 0;
  let current = '';
  for (const ch of source) {
    if (ch === '(' || ch === '[' || ch === '{') depth += 1;
    else if (ch === ')' || ch === ']' || ch === '}') depth -= 1;
    if (ch === separator && depth === 0) {
      parts.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  parts.push(current);
  return parts;
}

function findOuterFromIndex(sql) {
  let depth = 0;
  for (let i = 0; i < sql.length; i++) {
    if (sql[i] === '(') depth += 1;
    else if (sql[i] === ')') depth -= 1;
    else if (depth === 0 && sql.toUpperCase().startsWith(' FROM ', i)) return i;
  }
  return -1;
}

function parseSelectOutputColumns(sql) {
  const selectIdx = sql.toUpperCase().indexOf('SELECT');
  if (selectIdx === -1) return null;
  const fromIdx = findOuterFromIndex(sql.slice(selectIdx + 'SELECT'.length));
  const listEnd = fromIdx === -1 ? sql.length : selectIdx + 'SELECT'.length + fromIdx;
  const list = sql.slice(selectIdx + 'SELECT'.length, listEnd);
  const names = new Set();
  for (let col of splitTopLevel(list, ',')) {
    col = col.trim();
    if (!col) continue;
    if (col === '*') return null;
    // El alias de una expresion es el `AS` que cierra la expresion completa:
    // un `AS` dentro de `CAST(x AS REAL)` o `CAST(x AS INTEGER)` no cuenta.
    const asMatch = col.match(/\s+AS\s+["`]?([a-zA-Z_][a-zA-Z0-9_]*)\s*$/i);
    if (asMatch) {
      names.add(asMatch[1]);
      continue;
    }
    for (const ident of col.match(/[a-zA-Z_][a-zA-Z0-9_]*/g) || []) names.add(ident);
  }
  return names;
}

// --- Validacion del lado LOCAL (esquema SQLite de lib.rs) ---
// El esquema local efectivo es la union de:
//  * todos los `CREATE TABLE IF NOT EXISTS ...` de los literales de lib.rs
//    (init_db + fases de migracion). Los schemas de TESTS usan
//    `CREATE TABLE X (` (sin "IF NOT EXISTS"), asi que no contaminan.
//  * las columnas agregadas por `add_column_if_missing(conn, "<tabla>", "<col>", ...)`.
//  * las columnas agregadas por `ALTER TABLE <tabla> ADD COLUMN <col>` literales.
//  * los loops de migracion: SYNC_TABLES (sincronizado, updated_at),
//    SOFT_DELETE_TABLES (eliminado) y UUID_SYNC_TABLES (sync_uuid).
//  * las listas de tuplas `for (col, def) in [...]` aplicadas via
//    add_column_if_missing / format!("ALTER TABLE ... ADD COLUMN ...").
// Las referencias `alias.columna` se resuelven contra la tabla de su JOIN
// (para que c.sucursal_id en detalle_compras valide contra compras, no contra
// detalle_compras). Con esto el checker exige que toda columna referenciada por
// un SELECT de upload exista TAMBIEN localmente, y no solo en el schema de
// Supabase.

const SQL_KEYWORDS = new Set([
  'AS', 'AND', 'OR', 'NOT', 'IN', 'IS', 'NULL', 'LIKE', 'BETWEEN',
  'CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'CAST', 'COLLATE', 'GLOB',
  'SELECT', 'FROM', 'WHERE', 'ORDER', 'BY', 'ASC', 'DESC', 'LIMIT',
  'JOIN', 'INNER', 'LEFT', 'ON', 'USING', 'GROUP', 'HAVING', 'UNION', 'ALL', 'DISTINCT',
  'INTEGER', 'REAL', 'TEXT', 'BLOB', 'BOOLEAN', 'unixepoch',
  'datetime', 'date', 'time', 'now',
  'COALESCE', 'IFNULL', 'NULLIF', 'REPLACE', 'SUBSTR', 'LENGTH', 'PRINTF',
  'STRFTIME', 'ROUND', 'ABS', 'SUM', 'AVG', 'COUNT', 'MIN', 'MAX',
  'TRIM', 'LOWER', 'UPPER', 'INSTR', 'random',
]);

// Devuelve las fuentes de columna de una expresion del SELECT. Cada fuente
// lleva `via` = alias calificador (o null para referencias sin calificar).
// Las referencias `alias.columna` se asignan a su alias para validarlas contra
// la tabla correcta (los SELECT unen otras tablas, p. ej. c.sucursal_id en
// detalle_compras); las referencias sin calificar se validan contra la tabla
// primaria del lote. Nota: el token regex nunca incluye el punto, asi que los
// alias se reconocen con el par `al ident` calificado, no por tokens.
function sourceIdentifiers(expression) {
  const sources = [];
  const aliases = new Set();
  const qualRe = /([a-zA-Z_][a-zA-Z0-9_]*)\.([a-zA-Z_][a-zA-Z0-9_]*)/g;
  let q;
  while ((q = qualRe.exec(expression)) !== null) {
    aliases.add(q[1]);
    sources.push({ name: q[2], via: q[1] });
  }
  const bareText = expression.replace(/[a-zA-Z_][a-zA-Z0-9_]*\.[a-zA-Z_][a-zA-Z0-9_]*/g, ' ');
  for (const token of bareText.match(/[a-zA-Z_][a-zA-Z0-9_]*/g) || []) {
    const lower = token.toLowerCase();
    if (SQL_KEYWORDS.has(token) || SQL_KEYWORDS.has(lower)) continue;
    if (aliases.has(token)) continue;
    sources.push({ name: token, via: null });
  }
  return sources;
}

// Mapea los alias de la clausula FROM/JOIN del SELECT a su tabla, para resolver
// `alias.columna` contra el esquema local de la tabla correcta.
function parseJoinAliases(sql) {
  const aliases = new Map();
  const fromIdx = findOuterFromIndex(sql);
  if (fromIdx === -1) return aliases;
  const rest = sql.slice(fromIdx);
  const fromMatch = rest.match(
    /FROM\s+(?:public\.)?([a-z_][a-z0-9_]*)\s+(?:AS\s+)?([a-z_][a-z0-9_]*)?/i
  );
  if (fromMatch && fromMatch[2]) aliases.set(fromMatch[2], fromMatch[1]);
  const joinRe =
    /JOIN\s+(?:public\.)?([a-z_][a-z0-9_]*)\s+(?:AS\s+)?([a-z_][a-z0-9_]*)/gi;
  let joinMatch;
  while ((joinMatch = joinRe.exec(rest)) !== null) {
    if (joinMatch[2]) aliases.set(joinMatch[2], joinMatch[1]);
  }
  return aliases;
}

function parseSelectOutputColumnsDetailed(sql) {
  const selectIdx = sql.toUpperCase().indexOf('SELECT');
  if (selectIdx === -1) return null;
  const fromIdx = findOuterFromIndex(sql.slice(selectIdx + 'SELECT'.length));
  const listEnd = fromIdx === -1 ? sql.length : selectIdx + 'SELECT'.length + fromIdx;
  const list = sql.slice(selectIdx + 'SELECT'.length, listEnd);
  const entries = [];
  for (let entry of splitTopLevel(list, ',')) {
    entry = entry.trim();
    if (!entry) continue;
    if (entry === '*') return null;
    const asMatch = entry.match(/\s+AS\s+["`]?([a-zA-Z_][a-zA-Z0-9_]*)\s*$/i);
    let body = entry;
    let output = null;
    if (asMatch) {
      body = entry.slice(0, asMatch.index);
      output = asMatch[1];
    } else if (/^[a-zA-Z_][a-zA-Z0-9_]*(\.[a-zA-Z_][a-zA-Z0-9_]*)?$/.test(entry)) {
      output = entry.split('.').pop();
    }
    entries.push({ output, sources: sourceIdentifiers(body) });
  }
  return entries;
}

function extractLocalTables(source) {
  const tables = new Map();
  const tableRegex = /CREATE TABLE IF NOT EXISTS\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*\(/g;
  let match;
  while ((match = tableRegex.exec(source)) !== null) {
    const tableName = match[1];
    const open = match.index + match[0].length - 1;
    let depth = 0;
    let end = open;
    for (; end < source.length; end++) {
      const ch = source[end];
      if (ch === '(') depth += 1;
      else if (ch === ')') {
        depth -= 1;
        if (depth === 0) {
          end += 1;
          break;
        }
      }
    }
    const body = source.slice(open + 1, end - 1);
    if (!tables.has(tableName)) tables.set(tableName, new Set());
    const columns = tables.get(tableName);
    let depth2 = 0;
    for (const rawLine of body.split('\n')) {
      const line = rawLine.trim().replace(/,\s*$/, '');
      if (line && depth2 <= 0) {
        const lower = line.toLowerCase();
        const isClause =
          lower.startsWith('primary key') ||
          lower.startsWith('unique ') ||
          lower.startsWith('constraint ') ||
          lower.startsWith('foreign key') ||
          lower.startsWith('check ') ||
          lower.startsWith('references') ||
          lower.startsWith('on ');
        if (!isClause) {
          const column = line.match(/^"?([a-zA-Z_][a-zA-Z0-9_]*)"?\s+/)?.[1];
          if (column) columns.add(column);
        }
      }
      for (const ch of line) {
        if (ch === '(') depth2 += 1;
        else if (ch === ')') depth2 -= 1;
      }
    }
  }

  const addColRegex =
    /add_column_if_missing\s*\(\s*[a-zA-Z_][a-zA-Z0-9_]*\s*,\s*"([a-zA-Z0-9_]+)"\s*,\s*"([a-zA-Z0-9_]+)"\s*,\s*"/g;
  while ((match = addColRegex.exec(source)) !== null) {
    if (!tables.has(match[1])) tables.set(match[1], new Set());
    tables.get(match[1]).add(match[2]);
  }

  // ALTER TABLE <tabla> ADD COLUMN <columna> literales (una linea).
  const alterRe = /ALTER TABLE\s+([a-z_][a-z0-9_]*)\s+ADD COLUMN\s+([a-z_][a-z0-9_]*)/gi;
  while ((match = alterRe.exec(source)) !== null) {
    if (!tables.has(match[1])) tables.set(match[1], new Set());
    tables.get(match[1]).add(match[2]);
  }

  // Loops de migracion guiados por las constantes (agregan columnas de sync).
  const loopColumns = [
    ['SYNC_TABLES', ['sincronizado', 'updated_at']],
    ['SOFT_DELETE_TABLES', ['eliminado']],
    ['UUID_SYNC_TABLES', ['sync_uuid']],
  ];
  for (const [constName, columns] of loopColumns) {
    for (const tableName of parseConstArray(source, constName)) {
      if (!tables.has(tableName)) tables.set(tableName, new Set());
      for (const column of columns) tables.get(tableName).add(column);
    }
  }

  // Columnas agregadas con variables (lista de tuplas en un `for (col, def) in [...]`)
  // via add_column_if_missing(...) o format!("ALTER TABLE <tab> ADD COLUMN {col} {def}")
  // lo mas cercanas ANTES del sitio de la llamada.
  const loopAddRe =
    /add_column_if_missing\(\s*conn\s*,\s*"([a-zA-Z_][a-zA-Z0-9_]*)"\s*,\s*[a-zA-Z_][a-zA-Z0-9_]*\s*,|format!\("ALTER TABLE ([a-zA-Z_][a-zA-Z0-9_]*) ADD COLUMN \{[a-zA-Z_][a-zA-Z0-9_]*\} \{[a-zA-Z_][a-zA-Z0-9_]*\}"/g;
  while ((match = loopAddRe.exec(source)) !== null) {
    const tableName = match[1] || match[2];
    if (!tables.has(tableName)) tables.set(tableName, new Set());
    for (const column of loopColumnsBefore(source, match.index)) {
      tables.get(tableName).add(column);
    }
  }

  return tables;
}

// Devuelve los nombres de columna declarados en la lista de tuplas
// `for (col, def) in [ ("a", "..."), ("b", "...") ]` mas cercana ANTES de una
// posicion dada (usado para resolver los loops que agregan columnas con variable).
function loopColumnsBefore(source, position) {
  const window = source.slice(Math.max(0, position - 1500), position);
  const listRe = /for\s*\([^)]+\)\s*in\s*\[/g;
  let last = null;
  let listMatch;
  while ((listMatch = listRe.exec(window)) !== null) last = listMatch;
  if (!last) return [];
  let i = last.index + last[0].length;
  let j = i;
  let depth = 1;
  while (j < window.length && depth > 0) {
    if (window[j] === '[') depth += 1;
    else if (window[j] === ']') depth -= 1;
    j += 1;
  }
  const listBody = window.slice(i, j - 1);
  return [...listBody.matchAll(/\(\s*"([a-zA-Z_][a-zA-Z0-9_]*)",\s*"/g)].map(
    (m) => m[1]
  );
}

// Extrae los nombres de tabla declarados en `const <name>: &[&str] = &[ ... ];`.
function parseConstArray(source, name) {
  const re = new RegExp(`const ${name}: &\\[&str\\] = &\\[([^\\]]*)\\];`, 's');
  const m = source.match(re);
  if (!m) return [];
  return [...m[1].matchAll(/"([a-z_][a-z0-9_]*)"/g)].map((x) => x[1]);
}

function extractUploadPlans(source) {
  const fnStart = source.indexOf('fn sync_upload_plans');
  if (fnStart === -1) {
    throw new Error('No se encontro fn sync_upload_plans en src-tauri/src/lib.rs');
  }

  const nextFn = source.indexOf('\nfn ', fnStart + 1);
  const body = source.slice(fnStart, nextFn === -1 ? undefined : nextFn);
  const plans = new Map();
  const planRegex = /\(\s*"([a-z0-9_]+)"\s*,\s*"[^"]+"\s*,\s*format!\s*\(/g;
  let match;

  while ((match = planRegex.exec(body)) !== null) {
    let literalStart = match.index + match[0].length;
    while (literalStart < body.length && /\s/.test(body[literalStart])) literalStart += 1;
    if (body[literalStart] !== '"') {
      throw new Error(`sync_upload_plans: plan malformado para ${match[1]}`);
    }
    plans.set(match[1], readRustStringLiteral(body, literalStart));
  }

  if (plans.size === 0) {
    throw new Error('No se pudieron extraer tablas de sync_upload_plans');
  }

  return plans;
}

const schemaTables = parseSchemaTables(schemaSql);
const uploadPlans = extractUploadPlans(libRs);
const syncUploadOrder = [...uploadPlans.keys()];
const failures = [];

for (const [table, requiredColumns] of Object.entries(expectedColumns)) {
  const columns = schemaTables.get(table);
  if (!columns) {
    failures.push(`Falta la tabla public.${table} en schema_ferre_pos_completo.sql`);
    continue;
  }

  const missing = requiredColumns.filter((column) => !columns.has(column));
  if (missing.length > 0) {
    failures.push(`public.${table}: faltan columnas requeridas por sync: ${missing.join(', ')}`);
  }
}

const syncIndex = new Map(syncUploadOrder.map((table, index) => [table, index]));

for (const [table, dependencies] of Object.entries(syncOrderDependencies)) {
  if (!syncIndex.has(table)) {
    failures.push(`sync_upload_plans: falta la tabla ${table}`);
    continue;
  }

  for (const dependency of dependencies) {
    if (!syncIndex.has(dependency)) {
      failures.push(`sync_upload_plans: ${table} depende de ${dependency}, pero ${dependency} no esta en el plan`);
      continue;
    }

    if (syncIndex.get(dependency) > syncIndex.get(table)) {
      failures.push(
        `sync_upload_plans: orden peligroso, ${table} se sube antes que su dependencia ${dependency}`
      );
    }
  }
}

// --- Validacion de la fuente canonica monetaria (`*_centavos`) ---
// Decision tecnica (ver docs/arquitectura/06-decisiones-tecnicas.md):
// el escritorio nunca lee ni escribe `*_centavos`; es el trigger
// `supabase/trigger_sync_centavos.sql` quien las calcula del numeric,
// del lado de Supabase. Si alguien agrega una columna `*_centavos`
// kanonica en el schema sin su trigger correspondiente, esto debe fallar.

function parseTriggerAssignments(sql) {
  const tableAssignments = new Map();
  const fnRe = /create or replace function public\.fill_centavos_([a-z0-9_]+)\(\)\s*returns trigger as \$\$([\s\S]*?)\$\$ language plpgsql;/gi;
  let match;
  while ((match = fnRe.exec(sql)) !== null) {
    const [, table, body] = match;
    const assigned = new Set(
      [...body.matchAll(/new\.([a-z0-9_]+_centavos)\s*:=/g)].map((m) => m[1])
    );
    tableAssignments.set(table, assigned);
  }
  return tableAssignments;
}

function parseCentavosByTable(schemaTablesMap) {
  const centavosByTable = new Map();
  for (const [table, columns] of schemaTablesMap) {
    const cents = [...columns].filter((column) => column.endsWith('_centavos'));
    if (cents.length > 0) centavosByTable.set(table, cents);
  }
  return centavosByTable;
}

const triggerAssignments = parseTriggerAssignments(triggerSql);
const centavosByTable = parseCentavosByTable(schemaTables);

for (const [table, cents] of centavosByTable) {
  const assigned = triggerAssignments.get(table) || new Set();
  for (const centColumn of cents) {
    if (!assigned.has(centColumn)) {
      failures.push(
        `trigger_sync_centavos.sql: public.${table}.${centColumn} no tiene trigger conversor (` +
          `se esperaba "new.${centColumn} :=" en fill_centavos_${table}()).`
      );
    }
  }
}

const implementedCents = new Set();
for (const [, assigned] of triggerAssignments) {
  for (const column of assigned) implementedCents.add(column);
}
for (const [table, cents] of [...triggerAssignments]) {
  for (const column of cents) {
    const schemaCols = centavosByTable.get(table);
    if (!schemaCols || !schemaCols.includes(column)) {
      failures.push(
        `trigger_sync_centavos.sql: fill_centavos_${table}() asigna new.${column} que no existe en el schema.`
      );
    }
  }
}

// --- Validacion de cobertura de upload por columna ---
// Para toda tabla sincronizada, cada columna que existe en el schema debe
// aparecer como columna de salida de su SELECT de upload (sync_upload_plans),
// de lo contrario esa columna nunca se propagaria entre sucursales.
// Exclusiones deliberadas:
//  * `*_centavos`: el escritorio no sube centavos; el trigger de Supabase los
//    recalcula del numeric (validado arriba).
//  * columnas listadas en uploadColumnExclusions: deliberadamente no se
//    sincronizan (documentar el motivo junto a cada entrada).

const uploadColumnExclusions = new Set([
  // detalle_devoluciones.producto_descripcion: columna denormalizada del lado
  // remoto (default ''). El cliente NUNCA la lee ni la escribe (la tabla local
  // jamás la tuvo; registrar_devolucion no la toca). Subirla desde el SELECT
  // solo rompía la subida con "no such column". Se queda con su default '' en
  // Supabase.
  'producto_descripcion',
]);

let nonSelectUploadPlans = 0;
for (const [table, sql] of uploadPlans) {
  const schemaColumns = schemaTables.get(table);
  if (!schemaColumns) {
    failures.push(`sync_upload_plans: public.${table} tiene plan de upload pero no existe en schema_ferre_pos_completo.sql`);
    continue;
  }

  const output = parseSelectOutputColumns(sql);
  if (output === null) {
    nonSelectUploadPlans += 1;
    continue;
  }

  const missing = [...schemaColumns].filter(
    (column) =>
      !column.endsWith('_centavos') &&
      !uploadColumnExclusions.has(column) &&
      !output.has(column)
  );
  if (missing.length > 0) {
    failures.push(
      `sync_upload_plans: public.${table} no sube columnas del schema: ${missing.join(', ')}`
    );
  }
}

// --- Validacion bidireccional: cada SELECT de upload debe ser valido contra el
// schema de Supabase Y contra el esquema SQLite local de lib.rs ---
// Leccion de detalle_devoluciones.producto_descripcion: agregar una columna al
// SELECT porque "existe en Supabase" sin verificar que tambien exista en el
// CREATE TABLE local (init_db / fases de migracion) rompe la subida con
// "no such column". Aqui se exigen AMBOS lados.

const localTables = extractLocalTables(libRs);

function localSchemaOf(table) {
  return localTables.get(table) || new Set();
}

for (const [table, sql] of uploadPlans) {
  const schemaColumns = schemaTables.get(table);
  if (!schemaColumns) continue;
  const localColumns = localSchemaOf(table);
  if (localColumns.size === 0) {
    failures.push(
      `sync_upload_plans: public.${table} no tiene CREATE TABLE IF NOT EXISTS local en lib.rs ` +
        `(no se puede validar el lado local del SELECT de upload)`
    );
    continue;
  }

  const details = parseSelectOutputColumnsDetailed(sql);
  if (details === null) continue;

  const joinAliases = parseJoinAliases(sql);
  const checkedSources = new Set();

  for (const col of details) {
    if (col.output === '__local_id') continue; // selector interno; no se sube
    if (col.output !== null && !schemaColumns.has(col.output)) {
      failures.push(
        `sync_upload_plans: public.${table} sube la columna "${col.output}" que no existe en ` +
          `schema_ferre_pos_completo.sql (Supabase la rechazaria con 400). Agregala al schema ` +
          `remoto y haz el ALTER, o excluyela explicitamente.`
      );
    }
    for (const source of col.sources) {
      const key = `${source.via ?? ''}.${source.name}`;
      if (checkedSources.has(key)) continue;
      checkedSources.add(key);
      let columns = localColumns;
      if (source.via) {
        const viaTable = joinAliases.get(source.via);
        if (viaTable && localTables.has(viaTable)) columns = localSchemaOf(viaTable);
        else continue; // alias interno (subquery/derivada) sin tabla conocida
      }
      if (!columns.has(source.name)) {
        failures.push(
          `sync_upload_plans: public.${table} referencia "${source.name}"` +
            (source.via ? ` (via ${source.via})` : '') +
            ` en su SELECT de upload pero no existe en el esquema local de lib.rs ` +
            `(init_db, fases de migracion o ALTER). ` +
            `La subida fallaria con "no such column: ${source.name}".`
        );
      }
    }
  }
}

// Alcance del checker (validado con mutaciones): cubre SOLO la lista de
// columnas del SELECT de cada lote de upload, contra el schema remoto y el
// esquema local de lib.rs. Las referencias a columnas FUERA de la lista del
// SELECT (clausulas WHERE / JOIN ... ON / GROUP BY / ORDER BY, `{tabla_pending}`
// y `{limit_clause}`) quedan fuera de esta validacion y son responsabilidad de
// los CREATE TABLE / migraciones locales y de PostgREST en runtime.

const uploadedColumnCount = [...schemaTables].reduce((count, [table, columns]) => {
  if (!uploadPlans.has(table)) return count;
  return count + [...columns].filter((column) => !column.endsWith('_centavos')).length;
}, 0);

const localColumnCount = [...localTables].reduce((count, [table, columns]) => {
  if (!uploadPlans.has(table)) return count;
  return count + columns.size;
}, 0);

if (failures.length > 0) {
  console.error('\n[check:sync-schema] Fallo la validacion de schema Supabase vs sync:\n');
  for (const failure of failures) {
    console.error(`- ${failure}`);
  }
  console.error('');
  process.exit(1);
}

console.log(
  `[check:sync-schema] OK: ${Object.keys(expectedColumns).length} tablas criticas en schema, ` +
    `${uploadPlans.size} lotes de sync en orden seguro, ` +
    `${uploadedColumnCount} columnas cubiertas por su SELECT de upload ` +
    `(validado contra ${localColumnCount} columnas locales)` +
    (nonSelectUploadPlans > 0 ? ` (${nonSelectUploadPlans} planes sin SELECT parseable)` : '') +
    '.'
);
