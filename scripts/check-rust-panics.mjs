import { readdirSync, readFileSync, statSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const rustSrc = resolve(root, 'src-tauri/src');

const bannedPatterns = [
  { pattern: /\bunwrap\s*\(/, label: 'unwrap()' },
  { pattern: /\bexpect\s*\(/, label: 'expect()' },
  { pattern: /panic!\s*\(/, label: 'panic!()' },
  { pattern: /todo!\s*\(/, label: 'todo!()' },
  { pattern: /unimplemented!\s*\(/, label: 'unimplemented!()' },
];

function rustFiles(dir) {
  const files = [];
  for (const entry of readdirSync(dir)) {
    const fullPath = join(dir, entry);
    const stat = statSync(fullPath);
    if (stat.isDirectory()) {
      files.push(...rustFiles(fullPath));
    } else if (entry.endsWith('.rs')) {
      files.push(fullPath);
    }
  }
  return files;
}

const failures = [];

for (const file of rustFiles(rustSrc)) {
  const content = readFileSync(file, 'utf8');
  const lines = content.split(/\r?\n/);
  for (const [index, line] of lines.entries()) {
    const trimmed = line.trim();
    if (trimmed.startsWith('//')) continue;

    for (const { pattern, label } of bannedPatterns) {
      if (pattern.test(line)) {
        failures.push(`${file.replace(`${root}\\`, '')}:${index + 1}: uso prohibido de ${label}`);
      }
    }
  }
}

if (failures.length > 0) {
  console.error('\n[check:rust-panics] Fallo la validacion anti-panic del backend Rust:\n');
  for (const failure of failures) {
    console.error(`- ${failure}`);
  }
  console.error('\nUsa manejo explicito con Result/Option, map_err, ok_or_else u optional() segun corresponda.\n');
  process.exit(1);
}

console.log('[check:rust-panics] OK: backend Rust sin unwrap/expect/panic/todo/unimplemented directos.');
