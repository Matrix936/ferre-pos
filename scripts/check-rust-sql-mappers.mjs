import { readFileSync } from 'node:fs';

const commandsSource = readFileSync('src-tauri/src/lib.rs', 'utf8');
const productsSource = readFileSync('src-tauri/src/products.rs', 'utf8');
const salesSource = readFileSync('src-tauri/src/sales.rs', 'utf8');

const mapperMatch = productsSource.match(
  /fn map_producto_con_stock\([^)]*\)[^{]*\{([\s\S]*?)\n\}/,
);

if (!mapperMatch) {
  console.error(
    '[check:rust-sql-mappers] ERROR: falta el mapper central map_producto_con_stock.',
  );
  process.exit(1);
}

const mapper = mapperMatch[1];
const expectedColumns = [
  ['id', 0],
  ['codigo_barras', 1],
  ['codigo_proveedor', 2],
  ['proveedor_id', 3],
  ['clave_producto', 4],
  ['descripcion', 5],
  ['marca', 6],
  ['categoria', 7],
  ['unidad', 8],
  ['precio_costo', 9],
  ['costo_promedio', 10],
  ['precio_venta', 11],
  ['sat_clave_prod_serv', 12],
  ['sat_clave_unidad', 13],
  ['sucursal_id', 14],
  ['stock', 15],
  ['stock_minimo', 16],
  ['precio_1', 17],
  ['precio_2', 18],
  ['precio_3', 19],
  ['precio_4', 20],
  ['mayoreo_apartir', 21],
  ['a_granel', 22],
  ['no_en_catalogo', 23],
  ['ventas_negativas', 24],
  ['requiere_trazabilidad', 25],
  ['caducidad', 26],
  ['fotos', 27],
  ['descripcion_catalogo', 28],
];

const missingMappings = expectedColumns.filter(([field, index]) => {
  const pattern = new RegExp(
    `${field}:\\s*row\\.get(?:::<[^>]+>)?\\(${index}\\)\\?`,
  );
  return !pattern.test(mapper);
});

if (missingMappings.length > 0) {
  console.error(
    `[check:rust-sql-mappers] ERROR: mapeos faltantes o desalineados: ${missingMappings
      .map(([field, index]) => `${field}->${index}`)
      .join(', ')}.`,
  );
  process.exit(1);
}

const queriesUsingMapper = [
  [commandsSource, 'buscar_productos_para_compra_blocking'],
  [commandsSource, 'buscar_productos_por_sucursal_blocking'],
  [commandsSource, 'get_productos_por_sucursal_page_blocking'],
  [salesSource, 'register_sale'],
];

const missingUsages = queriesUsingMapper.filter(([source, functionName]) => {
  const start = source.indexOf(`fn ${functionName}`);
  if (start < 0) return true;
  const nextFunction = source.indexOf('\nfn ', start + 3);
  const nextPublicFunction = source.indexOf('\npub fn ', start + 3);
  const nextCommand = source.indexOf('\n#[tauri::command]', start + 3);
  const candidates = [nextFunction, nextPublicFunction, nextCommand].filter(
    (index) => index > start,
  );
  const end = candidates.length > 0 ? Math.min(...candidates) : source.length;
  return !source.slice(start, end).includes('map_producto_con_stock');
});

if (missingUsages.length > 0) {
  console.error(
    `[check:rust-sql-mappers] ERROR: consultas sin mapper central: ${missingUsages
      .map(([, functionName]) => functionName)
      .join(', ')}.`,
  );
  process.exit(1);
}

console.log(
  `[check:rust-sql-mappers] OK: mapper ProductoConStock centralizado y ${expectedColumns.length} columnas alineadas.`,
);
