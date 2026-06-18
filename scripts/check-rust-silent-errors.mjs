import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = process.cwd();
const rustRoot = join(root, 'src-tauri', 'src');

const files = [];

function walk(dir) {
  for (const entry of readdirSync(dir)) {
    const fullPath = join(dir, entry);
    const stat = statSync(fullPath);
    if (stat.isDirectory()) {
      walk(fullPath);
      continue;
    }
    if (entry.endsWith('.rs')) files.push(fullPath);
  }
}

walk(rustRoot);

const allowed = new Set([
  'src-tauri/src/legacy_import.rs:1711',
]);

const patterns = [
  { regex: /\blet\s+_\s*=/, label: 'let _ =' },
  { regex: /\.ok\(\)\s*;/, label: '.ok();' },
];

const failures = [];

for (const file of files) {
  const source = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const rel = relative(root, file).replaceAll('\\', '/');
  source.split('\n').forEach((line, index) => {
    const lineNumber = index + 1;
    const key = `${rel}:${lineNumber}`;
    if (allowed.has(key)) return;

    for (const { regex, label } of patterns) {
      if (regex.test(line)) {
        failures.push(`${key}: error silenciado con ${label}`);
      }
    }
  });
}

if (failures.length > 0) {
  console.error('\n[check:rust-silent-errors] Fallo la validacion de errores silenciados:\n');
  for (const failure of failures) console.error(`- ${failure}`);
  console.error('\nManeja el Result explicitamente, registra el error o agrega una excepcion justificada al script.');
  process.exit(1);
}

console.log('[check:rust-silent-errors] OK: sin errores silenciados en runtime Rust.');
