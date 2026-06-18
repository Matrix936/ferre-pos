import { readFileSync } from 'node:fs';

const source = readFileSync('src-tauri/src/lib.rs', 'utf8').replace(/\r\n/g, '\n');
const commandRegex = /#\[tauri::command\]\s*(?:pub\s+)?(?:async\s+)?fn\s+([a-zA-Z0-9_]+)[^{]*\{/g;

const blockingMarkers = [
  'get_conn(',
  'pool.get(',
  'File::',
  'fs::',
  'Command::new',
  'reqwest::blocking',
];

const lightSqlCommands = new Set([
  'get_sesion_actual',
  'get_sucursales',
  'get_proveedores',
  'get_marcas',
  'get_categorias',
  'get_unidades',
  'get_usuarios',
  'get_clientes',
  'get_clientes_page',
  'get_cliente_datos_fiscales',
  'get_creditos_cliente',
  'get_empresa_config',
  'get_supabase_config',
  'get_sync_status',
]);

const knownBlockingDebt = new Set();

const findMatchingBrace = (start) => {
  let depth = 0;
  for (let index = start; index < source.length; index += 1) {
    const char = source[index];
    if (char === '{') depth += 1;
    if (char === '}') {
      depth -= 1;
      if (depth === 0) return index + 1;
    }
  }
  return source.length;
};

const riskyCommands = [];
const trackedDebtStillPresent = [];
let match;
while ((match = commandRegex.exec(source))) {
  const name = match[1];
  const bodyStart = source.indexOf('{', match.index);
  const bodyEnd = findMatchingBrace(bodyStart);
  const body = source.slice(bodyStart, bodyEnd);
  const hasBlockingMarker = blockingMarkers.some((marker) => body.includes(marker));
  const usesBlockingTask = body.includes('run_blocking_task(');
  if (!hasBlockingMarker || usesBlockingTask || lightSqlCommands.has(name)) {
    continue;
  }
  if (knownBlockingDebt.has(name)) {
    trackedDebtStillPresent.push(name);
  } else {
    riskyCommands.push(name);
  }
}

if (riskyCommands.length > 0) {
  console.error('[check:tauri-blocking-work] ERROR: comandos con trabajo bloqueante directo:');
  riskyCommands.forEach((name) => console.error(`- ${name}`));
  process.exit(1);
}

console.log(
  `[check:tauri-blocking-work] OK: sin comandos bloqueantes nuevos. Deuda conocida pendiente: ${trackedDebtStillPresent.length}.`,
);
