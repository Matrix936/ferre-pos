import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve, relative } from 'node:path';

// Verifica que ningún UPDATE sobre una tabla sincronizada deje cambios sin subir.
//
// Las tablas de SYNC_TABLES quedan marcadas por los triggers trg_{tabla}_mark_dirty
// (create_sync_dirty_triggers en init_db): en cada UPDATE que no cambia `sincronizado`
// ponen sincronizado = 0 y updated_at con milisegundos. Por eso el checker valida:
//   1. Que la infraestructura del trigger exista y cubra todas las tablas de SYNC_TABLES.
//   2. Que un UPDATE sobre una tabla SIN trigger escriba sincronizado = 0 explícito.
//   3. Que ningún UPDATE fuera del motor de sync asigne a `sincronizado` un valor distinto
//      de 0: al cambiar la columna, el trigger no se dispara y el cambio se pierde.
// Lista blanca: mark_table_ids_synced, apply_remote_delta_rows y código de pruebas.

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const srcDir = resolve(root, 'src-tauri/src');
const libPath = resolve(srcDir, 'lib.rs');
const WHITELISTED_FUNCTIONS = ['mark_table_ids_synced', 'apply_remote_delta_rows'];

const errors = [];
const fail = (message) => errors.push(message);

const libRs = readFileSync(libPath, 'utf8');
const files = readdirSync(srcDir)
  .filter((name) => name.endsWith('.rs'))
  .map((name) => {
    const path = resolve(srcDir, name);
    return { path, rel: relative(root, path).replaceAll('\\', '/'), text: readFileSync(path, 'utf8') };
  });

// Encuentra el índice de la llave que cierra la que abre en `openIndex`, ignorando
// llaves dentro de cadenas, cadenas crudas, caracteres y comentarios.
function matchBrace(text, openIndex) {
  let depth = 0;
  let i = openIndex;
  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];
    if (ch === '/' && next === '/') {
      const end = text.indexOf('\n', i);
      i = end === -1 ? text.length : end + 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end === -1 ? text.length : end + 2;
      continue;
    }
    if (ch === 'r' && (next === '"' || next === '#') && !/[A-Za-z0-9_]/.test(text[i - 1] ?? '')) {
      const raw = /^r(#*)"/.exec(text.slice(i, i + 12));
      if (raw) {
        const closing = `"${raw[1]}`;
        const end = text.indexOf(closing, i + raw[0].length);
        i = end === -1 ? text.length : end + closing.length;
        continue;
      }
    }
    if (ch === '"') {
      i += 1;
      while (i < text.length && text[i] !== '"') {
        i += text[i] === '\\' ? 2 : 1;
      }
      i += 1;
      continue;
    }
    if (ch === "'") {
      const charLiteral = /^'(?:\\(?:x[0-9a-fA-F]{2}|u\{[0-9a-fA-F]+\}|.)|[^\\'])'/.exec(text.slice(i, i + 12));
      if (charLiteral) {
        i += charLiteral[0].length;
        continue;
      }
    }
    if (ch === '{') depth += 1;
    if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  return -1;
}

function functionRange(text, name) {
  const match = new RegExp(`\\bfn\\s+${name}\\b`).exec(text);
  if (!match) return null;
  const open = text.indexOf('{', match.index);
  const close = open === -1 ? -1 : matchBrace(text, open);
  return close === -1 ? null : { start: match.index, end: close, body: text.slice(open + 1, close) };
}

function testRanges(text) {
  const ranges = [];
  const pattern = /#\[cfg\(test\)\]/g;
  let match;
  while ((match = pattern.exec(text))) {
    const open = text.indexOf('{', match.index);
    const close = open === -1 ? -1 : matchBrace(text, open);
    if (close !== -1) ranges.push({ start: match.index, end: close });
  }
  return ranges;
}

const lineOf = (text, index) => text.slice(0, index).split('\n').length;

// 1. SYNC_TABLES
const syncTablesMatch = /const SYNC_TABLES: &\[&str\] = &\[([\s\S]*?)\];/.exec(libRs);
if (!syncTablesMatch) {
  console.error('[check:sync-dirty-updates] ERROR: no se encontró SYNC_TABLES en src-tauri/src/lib.rs.');
  process.exit(1);
}
const syncTables = [...syncTablesMatch[1].matchAll(/"([a-z0-9_]+)"/g)].map((m) => m[1]);
const syncTableSet = new Set(syncTables);

// 2. Infraestructura del trigger
let coveredTables = new Set();
const triggerFn = functionRange(libRs, 'create_sync_dirty_triggers');
if (!triggerFn) {
  fail('src-tauri/src/lib.rs: falta fn create_sync_dirty_triggers.');
} else {
  const body = triggerFn.body;
  const requiredFragments = [
    ['for table in SYNC_TABLES', 'debe recorrer SYNC_TABLES'],
    ['CREATE TRIGGER trg_{table}_mark_dirty', 'debe crear trg_{table}_mark_dirty'],
    ['AFTER UPDATE ON {table}', 'debe dispararse AFTER UPDATE'],
    ['WHEN NEW.sincronizado = OLD.sincronizado', 'debe dispararse solo si sincronizado no cambió'],
    ['SET sincronizado = 0', 'debe poner sincronizado = 0'],
  ];
  const normalizedBody = body.replace(/\s+/g, ' ');
  for (const [fragment, reason] of requiredFragments) {
    if (!normalizedBody.includes(fragment)) {
      fail(`src-tauri/src/lib.rs:${lineOf(libRs, triggerFn.start)}: create_sync_dirty_triggers ${reason} (falta "${fragment}").`);
    }
  }
  coveredTables = new Set(syncTables);

  // Una tabla cuyo predicado sea None se salta (let Some(..) else continue).
  const predicateFn = functionRange(libRs, 'sync_dirty_predicate');
  if (!predicateFn) {
    fail('src-tauri/src/lib.rs: falta fn sync_dirty_predicate.');
  } else {
    for (const arm of predicateFn.body.matchAll(/"([a-z0-9_]+)"\s*=>\s*None/g)) {
      coveredTables.delete(arm[1]);
    }
    if (/_\s*=>\s*None/.test(predicateFn.body)) {
      const explicit = new Set(
        [...predicateFn.body.matchAll(/"([a-z0-9_]+)"\s*=>\s*(?:\{\s*)?Some/g)].map((m) => m[1]),
      );
      for (const table of syncTables) {
        if (!explicit.has(table)) coveredTables.delete(table);
      }
    }
  }

  for (const table of syncTables) {
    if (!coveredTables.has(table)) {
      fail(`src-tauri/src/lib.rs:${lineOf(libRs, predicateFn?.start ?? 0)}: la tabla sincronizada ${table} se queda sin trg_${table}_mark_dirty (sync_dirty_predicate devuelve None).`);
    }
  }

  // Debe llamarse desde init_db (directamente o desde una función que init_db llama).
  const initDb = functionRange(libRs, 'init_db');
  const callIndex = libRs.indexOf('create_sync_dirty_triggers(conn)');
  let calledFromInit = false;
  if (initDb && callIndex !== -1) {
    if (callIndex > initDb.start && callIndex < initDb.end) {
      calledFromInit = true;
    } else {
      const before = libRs.slice(0, callIndex);
      const callers = [...before.matchAll(/\bfn\s+([a-z0-9_]+)/g)];
      const caller = callers.length > 0 ? callers[callers.length - 1][1] : null;
      calledFromInit = Boolean(caller && new RegExp(`\\b${caller}\\(conn\\)`).test(initDb.body));
    }
  }
  if (!calledFromInit) {
    fail('src-tauri/src/lib.rs: create_sync_dirty_triggers no se invoca desde init_db.');
  }
}

// 3. Sentencias UPDATE sobre tablas sincronizadas
let checkedStatements = 0;
let coveredByTrigger = 0;
for (const file of files) {
  const excluded = testRanges(file.text);
  for (const name of WHITELISTED_FUNCTIONS) {
    const range = functionRange(file.text, name);
    if (range) excluded.push(range);
  }

  const updatePattern = /\bUPDATE\s+([a-z0-9_]+)\s+SET\b/gi;
  let match;
  while ((match = updatePattern.exec(file.text))) {
    const table = match[1].toLowerCase();
    if (!syncTableSet.has(table)) continue;
    if (excluded.some((range) => match.index > range.start && match.index < range.end)) continue;

    const literalEnd = file.text.indexOf('"', match.index);
    const statement = file.text.slice(match.index, literalEnd === -1 ? undefined : literalEnd);
    const setClause = statement.split(/\bWHERE\b/i)[0];
    const location = `${file.rel}:${lineOf(file.text, match.index)}`;
    checkedStatements += 1;

    // Un CASE cuyos resultados solo son 0 o el valor actual nunca deja la fila como subida.
    const assignments = [
      ...setClause.matchAll(/\bsincronizado\s*=\s*(CASE\b[\s\S]*?\bEND\b|[^,\s]+)/gi),
    ].map((m) => {
      const value = m[1];
      if (!/^CASE\b/i.test(value)) return value;
      const results = [...value.matchAll(/\b(?:THEN|ELSE)\s+([^\s]+)/gi)].map((r) => r[1]);
      return results.length > 0 && results.every((r) => r === '0' || /^sincronizado$/i.test(r)) ? '0' : value.replace(/\s+/g, ' ');
    });
    if (assignments.some((value) => value !== '0')) {
      fail(`${location}: UPDATE ${table} asigna sincronizado = ${assignments.join(', ')}; eso evita trg_${table}_mark_dirty y el cambio no se sube.`);
      continue;
    }

    if (coveredTables.has(table)) {
      coveredByTrigger += 1;
    } else if (!assignments.includes('0')) {
      fail(`${location}: UPDATE ${table} no tiene trigger trg_${table}_mark_dirty y no escribe sincronizado = 0.`);
    }
  }
}

if (errors.length > 0) {
  console.error('[check:sync-dirty-updates] ERROR:');
  for (const error of errors) console.error(`  - ${error}`);
  process.exit(1);
}

console.log(
  `[check:sync-dirty-updates] OK: ${coveredTables.size}/${syncTables.length} tablas de SYNC_TABLES con trigger mark_dirty; ` +
    `${checkedStatements} UPDATE revisados (${coveredByTrigger} cubiertos por trigger), ninguno evita el marcado de subida.`,
);
