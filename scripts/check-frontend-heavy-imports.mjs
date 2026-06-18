import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = process.cwd();
const srcRoot = join(root, 'src');
const heavyModules = ['xlsx', 'jspdf', 'jspdf-autotable', 'html2canvas', 'recharts'];
const allowedStaticImports = new Map([
  ['src/shared/components/SimpleCharts.tsx', new Set(['recharts'])],
]);
const dynamicImportPattern = /import\s*\(/;

function listFiles(dir) {
  return readdirSync(dir).flatMap((entry) => {
    const fullPath = join(dir, entry);
    const stat = statSync(fullPath);
    if (stat.isDirectory()) return listFiles(fullPath);
    if (/\.(ts|tsx|js|jsx)$/.test(entry)) return [fullPath];
    return [];
  });
}

const failures = [];

for (const file of listFiles(srcRoot)) {
  const relativePath = relative(root, file).replace(/\\/g, '/');
  const source = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const lines = source.split('\n');

  lines.forEach((line, index) => {
    const trimmed = line.trim();
    if (dynamicImportPattern.test(trimmed)) return;

    for (const moduleName of heavyModules) {
      if (allowedStaticImports.get(relativePath)?.has(moduleName)) continue;

      const staticImport =
        trimmed.includes(`from '${moduleName}'`) ||
        trimmed.includes(`from "${moduleName}"`) ||
        trimmed.startsWith(`import '${moduleName}'`) ||
        trimmed.startsWith(`import "${moduleName}"`);

      if (staticImport) {
        failures.push(
          `${relativePath}:${index + 1} importa '${moduleName}' de forma estática. Usa import() dinámico para no cargarlo en el arranque.`,
        );
      }
    }
  });
}

if (failures.length > 0) {
  console.error('\n[check:frontend-heavy-imports] Imports pesados estáticos detectados:\n');
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}

console.log('[check:frontend-heavy-imports] OK: librerías pesadas protegidas con imports diferidos.');
