import fs from "node:fs";
import path from "node:path";

const MODULE_EXTENSIONS = [".js", ".jsx", ".mjs", ".cjs"];

function stripComments(source) {
  let out = "";
  let i = 0;
  let state = null;

  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];

    if (state === "line") {
      if (ch === "\n") {
        out += ch;
        state = null;
      } else {
        out += " ";
      }
      i += 1;
      continue;
    }

    if (state === "block") {
      if (ch === "*" && next === "/") {
        out += "  ";
        i += 2;
        state = null;
      } else {
        out += ch === "\n" ? "\n" : " ";
        i += 1;
      }
      continue;
    }

    if (state === "single" || state === "double" || state === "template") {
      out += ch;
      if (ch === "\\") {
        if (i + 1 < source.length) {
          out += source[i + 1];
          i += 2;
          continue;
        }
      }
      if (
        (state === "single" && ch === "'") ||
        (state === "double" && ch === '"') ||
        (state === "template" && ch === "`")
      ) {
        state = null;
      }
      i += 1;
      continue;
    }

    if (ch === "/" && next === "/") {
      state = "line";
      i += 2;
      continue;
    }
    if (ch === "/" && next === "*") {
      state = "block";
      i += 2;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      state = ch === "'" ? "single" : ch === '"' ? "double" : "template";
      out += ch;
      i += 1;
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

function resolveModuleFile(sourceFile, specifier) {
  const base = path.resolve(path.dirname(sourceFile), specifier);
  const candidates = [];
  if (path.extname(base)) candidates.push(base);
  for (const ext of MODULE_EXTENSIONS) candidates.push(`${base}${ext}`);
  for (const ext of MODULE_EXTENSIONS) {
    candidates.push(path.join(base, `index${ext}`));
  }

  for (const candidate of candidates) {
    try {
      if (fs.statSync(candidate).isFile()) return candidate;
    } catch {
      // Try the next candidate.
    }
  }
  return null;
}

function lineAt(source, index) {
  return source.slice(0, index).split("\n").length;
}

function parseSpecifierList(list, source, startIndex) {
  const entries = [];
  let offset = 0;
  for (const rawPart of list.split(",")) {
    const part = rawPart.trim();
    const partIndex = list.indexOf(rawPart, offset);
    offset = partIndex + rawPart.length;
    if (!part) continue;
    const pieces = part.split(/\s+as\s+/);
    const imported = pieces[0].trim();
    const local = (pieces[1] || pieces[0]).trim();
    if (!imported || !local) continue;
    entries.push({ imported, local, line: lineAt(source, startIndex + partIndex) });
  }
  return entries;
}

function relativeImportDeclarations(source) {
  const declarations = [];
  const fromImport =
    /^[ \t]*import\s+(?!\()([\s\S]*?)\s+from\s+["']([^"']+)["']\s*;?/gm;
  let match;
  while ((match = fromImport.exec(source))) {
    const clause = match[1];
    const specifier = match[2];
    if (!specifier.startsWith(".")) continue;

    const namedMatch = clause.match(/\{([\s\S]*?)\}/);
    const named = namedMatch
      ? parseSpecifierList(namedMatch[1], source, match.index + clause.indexOf("{"))
      : [];
    const beforeNamed = namedMatch ? clause.slice(0, clause.indexOf("{")) : clause;
    const defaultMatch = beforeNamed.match(
      /([A-Za-z_$][\w$]*)\s*(?:,|$)/
    );
    const namespace = /\*\s+as\s+([A-Za-z_$][\w$]*)/.test(clause);

    declarations.push({
      specifier,
      named,
      hasDefault: Boolean(defaultMatch) && !clause.trimStart().startsWith("*"),
      hasNamespace: namespace,
      line: lineAt(source, match.index),
    });
  }

  const sideEffect = /^[ \t]*import\s+["']([^"']+)["']\s*;?/gm;
  while ((match = sideEffect.exec(source))) {
    const specifier = match[1];
    if (!specifier.startsWith(".")) continue;
    declarations.push({
      specifier,
      named: [],
      hasDefault: false,
      hasNamespace: false,
      line: lineAt(source, match.index),
    });
  }

  return declarations.sort((a, b) => a.line - b.line);
}

function collectExports(filePath, cache, resolving = new Set()) {
  const resolved = path.resolve(filePath);
  if (cache.has(resolved)) return cache.get(resolved);
  if (resolving.has(resolved)) {
    return { names: new Set(), hasDefault: false };
  }
  resolving.add(resolved);

  const raw = fs.readFileSync(resolved, "utf8");
  const source = stripComments(raw);
  const names = new Set();
  let hasDefault = false;

  if (/^[ \t]*export\s+default\b/m.test(source)) hasDefault = true;

  const declarationPatterns = [
    /^[ \t]*export\s+(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/gm,
    /^[ \t]*export\s+class\s+([A-Za-z_$][\w$]*)/gm,
    /^[ \t]*export\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)/gm,
  ];
  for (const pattern of declarationPatterns) {
    let match;
    while ((match = pattern.exec(source))) names.add(match[1]);
  }

  const exportList =
    /^[ \t]*export\s*\{([\s\S]*?)\}\s*(?:from\s+["']([^"']+)["'])?\s*;?/gm;
  let match;
  while ((match = exportList.exec(source))) {
    const list = match[1];
    const from = match[2];
    const entries = parseSpecifierList(list, source, match.index + match[0].indexOf("{"));
    if (from && from.startsWith(".")) {
      const target = resolveModuleFile(resolved, from);
      if (target) {
        const targetExports = collectExports(target, cache, resolving);
        for (const entry of entries) {
          const available =
            entry.imported === "default"
              ? targetExports.hasDefault
              : targetExports.names.has(entry.imported);
          if (available) names.add(entry.local);
        }
      }
    } else {
      for (const entry of entries) names.add(entry.local);
    }
  }

  const starReexport = /^[ \t]*export\s*\*\s*(?:as\s+([A-Za-z_$][\w$]*)\s+)?from\s+["']([^"']+)["']\s*;?/gm;
  while ((match = starReexport.exec(source))) {
    const namespace = match[1];
    const from = match[2];
    if (!from.startsWith(".")) continue;
    if (namespace) {
      names.add(namespace);
      continue;
    }
    const target = resolveModuleFile(resolved, from);
    if (!target) continue;
    const targetExports = collectExports(target, cache, resolving);
    for (const name of targetExports.names) names.add(name);
    if (targetExports.hasDefault) hasDefault = true;
  }

  resolving.delete(resolved);
  const result = { names, hasDefault };
  cache.set(resolved, result);
  return result;
}

/**
 * Find relative imports in one module that do not resolve to an existing file
 * or to a real export of the target module.
 */
export function findImportFailures(filePath, cache = new Map()) {
  const source = stripComments(fs.readFileSync(filePath, "utf8"));
  const failures = [];

  for (const declaration of relativeImportDeclarations(source)) {
    const target = resolveModuleFile(filePath, declaration.specifier);
    if (!target) {
      failures.push({
        file: filePath,
        line: declaration.line,
        specifier: declaration.specifier,
        identifier: "*",
        message: `Could not resolve import "${declaration.specifier}".`,
      });
      continue;
    }

    const targetExports = collectExports(target, cache);
    if (declaration.hasDefault && !targetExports.hasDefault) {
      failures.push({
        file: filePath,
        line: declaration.line,
        specifier: declaration.specifier,
        identifier: "default",
        message: `"${declaration.specifier}" has no default export.`,
      });
    }
    if (declaration.hasNamespace && targetExports.names.size === 0 && !targetExports.hasDefault) {
      failures.push({
        file: filePath,
        line: declaration.line,
        specifier: declaration.specifier,
        identifier: "*",
        message: `"${declaration.specifier}" has no exports.`,
      });
    }

    for (const entry of declaration.named) {
      const available =
        entry.imported === "default"
          ? targetExports.hasDefault
          : targetExports.names.has(entry.imported);
      if (!available) {
        failures.push({
          file: filePath,
          line: entry.line,
          specifier: declaration.specifier,
          identifier: entry.imported,
          message: `Named import "${entry.imported}" is not exported by "${declaration.specifier}".`,
        });
      }
    }
  }

  return failures;
}

export function collectModuleFiles(directory) {
  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (MODULE_EXTENSIONS.includes(path.extname(entry.name))) files.push(full);
    }
  };
  walk(directory);
  return files;
}

export function findImportFailuresForDirectory(directory) {
  const cache = new Map();
  return collectModuleFiles(directory).flatMap((file) =>
    findImportFailures(file, cache).map((failure) => ({
      ...failure,
      relativeFile: path.relative(directory, file),
      message: `${path.relative(directory, file)}:${failure.line}: ${failure.message}`,
    }))
  );
}
