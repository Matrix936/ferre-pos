import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const schemaPath = resolve(root, 'supabase/schema_ferre_pos_completo.sql');
const libPath = resolve(root, 'src-tauri/src/lib.rs');
const schemaSql = readFileSync(schemaPath, 'utf8');
const libRs = readFileSync(libPath, 'utf8');

const expectedColumns = {
  productos: [
    'id',
    'codigo_barras',
    'codigo_proveedor',
    'proveedor_id',
    'clave_producto',
    'descripcion',
    'marca',
    'categoria',
    'unidad',
    'precio_costo',
    'costo_promedio',
    'precio_venta',
    'sat_clave_prod_serv',
    'sat_clave_unidad',
    'precio_1',
    'precio_2',
    'precio_3',
    'precio_4',
    'mayoreo_apartir',
    'a_granel',
    'no_en_catalogo',
    'ventas_negativas',
    'requiere_trazabilidad',
    'caducidad',
    'fotos',
    'descripcion_catalogo',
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
    'precio_venta',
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
  ventas: [
    'uuid',
    'id',
    'usuario_id',
    'sucursal_id',
    'fecha',
    'total',
    'metodo_pago',
    'efectivo_recibido',
    'cambio_entregado',
    'cliente_id',
    'cliente_rapido_nombre',
    'cliente_rapido_telefono',
    'cliente_rapido_domicilio',
    'requiere_factura',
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
    'costo_unitario_pactado',
    'tipo_precio_vendido',
    'precio_original',
    'descuento_aplicado',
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
    'fecha_cierre',
    'monto_final_real',
    'monto_esperado',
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
    'motivo',
    'afecta_efectivo',
    'sincronizado',
    'updated_at',
  ],
  compras: ['uuid', 'id', 'proveedor_id', 'sucursal_id', 'fecha', 'total', 'sincronizado', 'updated_at'],
  detalle_compras: [
    'uuid',
    'id',
    'compra_id',
    'sucursal_id',
    'producto_id',
    'cantidad',
    'precio_costo_pactado',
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
    'cliente_id',
    'cliente_nombre_rapido',
    'sucursal_id',
    'usuario_id',
    'fecha',
    'fecha_vencimiento',
    'total',
    'anticipo_total',
    'saldo_pendiente',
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
    'costo_unitario_pactado',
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
  productos: ['proveedores'],
  inventario_sucursal: ['productos', 'sucursales'],
  clientes_datos_fiscales: ['clientes'],
  compras: ['proveedores', 'sucursales'],
  detalle_compras: ['compras', 'productos', 'sucursales'],
  ventas: ['usuarios', 'sucursales', 'clientes'],
  detalle_ventas: ['ventas', 'productos', 'sucursales'],
  creditos_abonos: ['clientes', 'usuarios', 'sucursales'],
  cajas_sesiones: ['usuarios', 'sucursales'],
  caja_movimientos: ['cajas_sesiones', 'sucursales'],
  traspasos: ['sucursales', 'usuarios'],
  detalle_traspasos: ['traspasos', 'productos', 'sucursales'],
  mermas_ajustes: ['productos', 'sucursales', 'usuarios'],
  movimientos_inventario: ['productos', 'sucursales'],
  facturas_emitidas: ['ventas', 'sucursales'],
  promociones: ['productos'],
  promocion_sucursales: ['promociones', 'sucursales'],
  devoluciones: ['ventas', 'sucursales', 'usuarios'],
  detalle_devoluciones: ['devoluciones', 'ventas', 'detalle_ventas', 'productos', 'sucursales'],
  garantias: ['ventas', 'detalle_ventas', 'productos', 'sucursales', 'usuarios'],
  bitacora_auditoria: ['usuarios', 'sucursales'],
  apartados: ['clientes', 'sucursales', 'usuarios', 'caja_movimientos'],
  detalle_apartados: ['apartados', 'productos', 'sucursales'],
  apartados_pagos: ['apartados', 'sucursales', 'usuarios', 'caja_movimientos'],
  ordenes_compra_sugeridas: ['sucursales', 'proveedores', 'usuarios'],
  detalle_ordenes_compra_sugeridas: ['ordenes_compra_sugeridas', 'productos', 'sucursales'],
  producto_trazabilidad: ['productos', 'sucursales', 'usuarios'],
};

function parseSchemaTables(sql) {
  const tables = new Map();
  const tableRegex = /create table if not exists public\.([a-z0-9_]+)\s*\(([\s\S]*?)\n\);/gi;
  let match;

  while ((match = tableRegex.exec(sql)) !== null) {
    const [, tableName, body] = match;
    const columns = new Set();
    for (const rawLine of body.split('\n')) {
      const line = rawLine.trim().replace(/,$/, '');
      if (!line || line.startsWith('--')) continue;
      const lower = line.toLowerCase();
      if (
        lower.startsWith('primary key') ||
        lower.startsWith('unique ') ||
        lower.startsWith('constraint ') ||
        lower.startsWith('foreign key') ||
        lower.startsWith('check ')
      ) {
        continue;
      }
      const column = line.match(/^"?([a-zA-Z_][a-zA-Z0-9_]*)"?\s+/)?.[1];
      if (column) columns.add(column);
    }
    tables.set(tableName, columns);
  }

  return tables;
}

function extractSyncUploadOrder(source) {
  const fnStart = source.indexOf('fn sync_upload_plans');
  if (fnStart === -1) {
    throw new Error('No se encontro fn sync_upload_plans en src-tauri/src/lib.rs');
  }

  const nextFn = source.indexOf('\nfn ', fnStart + 1);
  const body = source.slice(fnStart, nextFn === -1 ? undefined : nextFn);
  const tables = [];
  const planRegex = /\(\s*"([a-z0-9_]+)"\s*,\s*"[^"]+"\s*,\s*format!\s*\(/g;
  let match;

  while ((match = planRegex.exec(body)) !== null) {
    tables.push(match[1]);
  }

  if (tables.length === 0) {
    throw new Error('No se pudieron extraer tablas de sync_upload_plans');
  }

  return tables;
}

const schemaTables = parseSchemaTables(schemaSql);
const syncUploadOrder = extractSyncUploadOrder(libRs);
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

if (failures.length > 0) {
  console.error('\n[check:sync-schema] Fallo la validacion de schema Supabase vs sync:\n');
  for (const failure of failures) {
    console.error(`- ${failure}`);
  }
  console.error('');
  process.exit(1);
}

console.log(
  `[check:sync-schema] OK: ${Object.keys(expectedColumns).length} tablas criticas alineadas y ${syncUploadOrder.length} lotes de sync en orden seguro.`
);
