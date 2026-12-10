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

const testAttrPattern =
  /(?:^|[^A-Za-z0-9_])#\[\s*(?:cfg\s*\(\s*test\s*\)|(?:[A-Za-z0-9_]+::)*test)\s*\]/;

function isIdentChar(ch) {
  return ch !== undefined && /[A-Za-z0-9_]/.test(ch);
}

function sanitizeRustSource(content, relPath) {
  const out = [];
  let i = 0;
  let line = 1;
  let blockCommentDepth = 0;

  while (i < content.length) {
    const ch = content[i];
    const next = content[i + 1];

    if (blockCommentDepth > 0) {
      if (ch === '/' && next === '*') {
        blockCommentDepth += 1;
        out.push(' ', ' ');
        i += 2;
      } else if (ch === '*' && next === '/') {
        blockCommentDepth -= 1;
        out.push(' ', ' ');
        i += 2;
      } else if (ch === '\n') {
        out.push('\n');
        line += 1;
        i += 1;
      } else {
        out.push(' ');
        i += 1;
      }
      continue;
    }

    // Comentario de linea
    if (ch === '/' && next === '/') {
      while (i < content.length && content[i] !== '\n') {
        out.push(' ');
        i += 1;
      }
      continue;
    }

    // Comentario de bloque (anidable en Rust)
    if (ch === '/' && next === '*') {
      blockCommentDepth = 1;
      out.push(' ', ' ');
      i += 2;
      continue;
    }

    // Raw string: r"...", r#"..."#, br#"..."#, cr#"..."#
    const prev = i > 0 ? content[i - 1] : undefined;
    if (
      !isIdentChar(prev) &&
      (ch === 'r' || ((ch === 'b' || ch === 'c') && next === 'r'))
    ) {
      let j = ch === 'r' ? i + 1 : i + 2;
      let hashes = 0;
      while (j < content.length && content[j] === '#') {
        hashes += 1;
        j += 1;
      }
      if (content[j] === '"') {
        const startLine = line;
        for (let k = i; k <= j; k += 1) out.push(' ');
        i = j + 1;
        let closed = false;
        while (i < content.length) {
          if (content[i] === '"') {
            let closeHashes = 0;
            while (
              closeHashes < hashes &&
              content[i + 1 + closeHashes] === '#'
            ) {
              closeHashes += 1;
            }
            if (closeHashes === hashes) {
              for (let k = 0; k <= hashes; k += 1) out.push(' ');
              i += 1 + hashes;
              closed = true;
              break;
            }
          }
          if (content[i] === '\n') {
            out.push('\n');
            line += 1;
          } else {
            out.push(' ');
          }
          i += 1;
        }
        if (!closed) {
          throw new Error(
            `${relPath}:${startLine}: cadena raw sin cerrar al analizar alcance de pruebas`,
          );
        }
        continue;
      }
    }

    // Cadena normal o byte/c-string: "...", b"...", c"..."
    if (
      ch === '"' ||
      (!isIdentChar(prev) && (ch === 'b' || ch === 'c') && next === '"')
    ) {
      const startLine = line;
      if (ch !== '"') {
        out.push(' ', ' ');
        i += 2;
      } else {
        out.push(' ');
        i += 1;
      }
      let closed = false;
      while (i < content.length) {
        const c = content[i];
        if (c === '\\') {
          out.push(' ');
          i += 1;
          if (i < content.length) {
            if (content[i] === '\n') {
              out.push('\n');
              line += 1;
            } else {
              out.push(' ');
            }
            i += 1;
          }
          continue;
        }
        if (c === '"') {
          out.push(' ');
          i += 1;
          closed = true;
          break;
        }
        if (c === '\n') {
          out.push('\n');
          line += 1;
        } else {
          out.push(' ');
        }
        i += 1;
      }
      if (!closed) {
        throw new Error(
          `${relPath}:${startLine}: cadena literal sin cerrar al analizar alcance de pruebas`,
        );
      }
      continue;
    }

    // Literal de caracter ('a', '{', '\'', '\u{7b}', b'{') vs lifetime ('a, 'static)
    if (ch === "'" || (!isIdentChar(prev) && ch === 'b' && next === "'")) {
      const quoteIndex = ch === "'" ? i : i + 1;
      const c1 = content[quoteIndex + 1];
      if (c1 === '\\') {
        let j = quoteIndex + 2;
        if (j < content.length) j += 1; // salta el caracter escapado
        while (
          j < content.length &&
          content[j] !== "'" &&
          content[j] !== '\n' &&
          content[j] !== '\r' &&
          j - quoteIndex <= 14
        ) {
          j += 1;
        }
        if (content[j] === "'") {
          for (let k = i; k <= j; k += 1) out.push(' ');
          i = j + 1;
          continue;
        }
      } else if (
        c1 !== undefined &&
        c1 !== "'" &&
        c1 !== '\n' &&
        c1 !== '\r' &&
        content[quoteIndex + 2] === "'"
      ) {
        for (let k = i; k <= quoteIndex + 2; k += 1) out.push(' ');
        i = quoteIndex + 3;
        continue;
      }
    }

    if (ch === '\n') {
      out.push('\n');
      line += 1;
    } else if (ch !== '\r') {
      out.push(ch);
    }
    i += 1;
  }

  if (blockCommentDepth > 0) {
    throw new Error(
      `${relPath}:${line}: comentario de bloque /* sin cerrar al analizar alcance de pruebas`,
    );
  }

  return out.join('');
}

const failures = [];
const parseErrors = [];

for (const file of rustFiles(rustSrc)) {
  const relPath = file.replace(`${root}\\`, '');
  const content = readFileSync(file, 'utf8');

  let sanitized;
  try {
    sanitized = sanitizeRustSource(content, relPath);
  } catch (error) {
    parseErrors.push(error instanceof Error ? error.message : String(error));
    continue;
  }

  const sanitizedLines = sanitized.split('\n');
  let braceDepth = 0;
  let pendingTestAttr = false;
  let excludedUntilDepth = null;
  let fileParseFailed = false;

  for (const [index, sanitizedLine] of sanitizedLines.entries()) {
    const lineNumber = index + 1;

    if (excludedUntilDepth === null && testAttrPattern.test(sanitizedLine)) {
      pendingTestAttr = true;
    }

    let lineExcluded = excludedUntilDepth !== null;

    for (let k = 0; k < sanitizedLine.length; k += 1) {
      const ch = sanitizedLine[k];
      if (ch === '{') {
        if (excludedUntilDepth === null && pendingTestAttr) {
          excludedUntilDepth = braceDepth;
          pendingTestAttr = false;
          lineExcluded = true;
        }
        braceDepth += 1;
      } else if (ch === '}') {
        braceDepth -= 1;
        if (braceDepth < 0) {
          parseErrors.push(
            `${relPath}:${lineNumber}: llave de cierre '}' sin apertura correspondiente`,
          );
          fileParseFailed = true;
          break;
        }
        if (excludedUntilDepth !== null && braceDepth === excludedUntilDepth) {
          excludedUntilDepth = null;
        }
      } else if (ch === ';') {
        if (excludedUntilDepth === null && pendingTestAttr) {
          pendingTestAttr = false;
          lineExcluded = true;
        }
      }
    }

    if (fileParseFailed) break;
    if (lineExcluded) continue;

    for (const { pattern, label } of bannedPatterns) {
      if (pattern.test(sanitizedLine)) {
        failures.push(`${relPath}:${lineNumber}: uso prohibido de ${label}`);
      }
    }
  }

  if (!fileParseFailed) {
    if (excludedUntilDepth !== null) {
      parseErrors.push(
        `${relPath}:${sanitizedLines.length}: bloque de prueba (#[cfg(test)]/#[test]) sin llave de cierre`,
      );
    } else if (pendingTestAttr) {
      parseErrors.push(
        `${relPath}:${sanitizedLines.length}: atributo de prueba (#[cfg(test)]/#[test]) sin bloque ni declaracion`,
      );
    } else if (braceDepth !== 0) {
      parseErrors.push(
        `${relPath}:${sanitizedLines.length}: llaves desbalanceadas al final del archivo (profundidad=${braceDepth})`,
      );
    }
  }
}

if (parseErrors.length > 0) {
  console.error('\n[check:rust-panics] Error al analizar el alcance de pruebas en Rust:\n');
  for (const error of parseErrors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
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
