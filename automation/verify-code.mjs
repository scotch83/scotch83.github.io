#!/usr/bin/env node
/**
 * Type-check the code samples inside a post.
 *
 * The publisher writes posts with fenced TypeScript. A sample that does not compile is worse
 * than no sample: a reader pastes it, it fails, and the post loses its credibility. This
 * script is the mechanical gate — it does not judge whether the prose is right, only that the
 * code is real TypeScript that could actually run.
 *
 * Rules, in order of how much they catch:
 *   1. Every fenced ```ts / ```typescript / ```tsx block must parse.
 *   2. Every identifier must be imported or declared somewhere in the post. A sample may not
 *      lean on a type the reader cannot see - no undeclared `Item`, no bare `MapLibrary`.
 *   3. The blocks of one post are compiled together, so a type declared in block 1 is visible
 *      in block 3. Fragments of a class body are wrapped in a throwaway class, because a post
 *      legitimately shows "the part that changed".
 *
 * Usage:
 *   node automation/verify-code.mjs _posts/2026-11-27-angular-signals-zoneless.md [...]
 *   node automation/verify-code.mjs --changed        # every post added/modified vs origin/main
 *   node automation/verify-code.mjs --changed --base origin/develop
 *
 * Exit code 0 when every post passes, 1 with a per-block report otherwise.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const automationDir = path.dirname(fileURLToPath(import.meta.url));

const CODE_LANGS = new Set(['ts', 'typescript', 'tsx']);
const IMPORT_RE = /^\s*import\s[\s\S]*?from\s+['"][^'"]+['"];?\s*$/;
const TOP_LEVEL_RE =
  /^(export\s+)?(declare\s+)?(async\s+)?(class|interface|type|enum|namespace|function|const|let|var|abstract\s+class)\b/;

/** Pull fenced code blocks out of a markdown document, keeping their starting line. */
function extractBlocks(markdown) {
  const lines = markdown.split('\n');
  const blocks = [];
  let current = null;
  let startLine = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = line.match(/^\s*(`{3,}|~{3,})\s*([\w-]*)\s*$/);
    if (!current) {
      if (fence) {
        current = { lang: (fence[2] || '').toLowerCase(), lines: [], fenceLen: fence[1].length };
        startLine = i + 2; // first line of code, 1-based
      }
      continue;
    }
    if (fence && fence[1].length >= current.fenceLen) {
      if (CODE_LANGS.has(current.lang)) {
        blocks.push({ code: current.lines.join('\n'), line: startLine });
      }
      current = null;
      continue;
    }
    current.lines.push(line);
  }
  return blocks;
}

/**
 * Decide whether a block is a whole file or a fragment of one.
 * A fragment is the common case in a post: members shown without their enclosing class.
 *
 * The declaration keyword check is only a fast path. Statements that are not declarations -
 * a `describe(...)` spec, a bare `app.listen(3000)` - belong in a module, and looking for a
 * keyword calls them fragments, which wraps them in a class and turns good code into gibberish
 * syntax errors. So ask the parser instead: if the block parses as a module, it is one.
 */
function isFragment(code) {
  const lines = code.split('\n').filter((l) => l.trim() && !l.trim().startsWith('//'));
  if (!lines.length) return false;
  if (lines.some((l) => TOP_LEVEL_RE.test(l))) return false;
  const parsed = ts.createSourceFile('block.ts', code, ts.ScriptTarget.ES2022, true);
  return parsed.parseDiagnostics.length > 0;
}

/** Lift the top-level import statements out of a block, keeping everything else in order. */
function splitImports(code) {
  const lines = code.split('\n');
  const imports = [];
  const kept = [];
  let i = 0;
  while (i < lines.length) {
    // A post labels its block ("// counter.reducer.ts") before the imports, so the scan cannot
    // stop at the first non-import line; it walks the whole block and lifts out every top-level
    // import statement, wherever it sits. Column 0 only: indented `import` text is a template
    // string or a snippet, not a real statement.
    if (!/^import\b/.test(lines[i])) {
      kept.push(lines[i]);
      i++;
      continue;
    }
    const statement = [];
    let done = false;
    while (i < lines.length && !done) {
      statement.push(lines[i]);
      const text = statement.join('\n');
      if (/;\s*$/.test(text) || /from\s+['"][^'"]+['"]\s*$/.test(text) || /^import\s+['"][^'"]+['"]\s*$/.test(text)) {
        done = true;
      }
      i++;
    }
    imports.push(statement.join('\n').trim());
  }
  return { imports, rest: kept.join('\n') };
}

/**
 * Fold the imports of every block into one set per module. A post legitimately imports
 * `@angular/core` in three different samples; compiling them together must not look like a
 * duplicate declaration.
 *
 * A post may also *define* a type in one block and import it from the (imaginary) file it lives
 * in from a later block. Those imports must be dropped, not merged: a name that is imported and
 * declared at top level is a "merged declaration" error, and the local definition is the real one.
 * Only relative imports are considered, because a package can never collide with a local name.
 */
function mergeImports(statements, localNames) {
  const modules = new Map();
  const sideEffect = new Set();
  const isRelative = (mod) => /^\.{1,2}\//.test(mod);
  const local = (name) => localNames.has(name);
  const keep = (mod, specifier) => {
    const name = specifier.trim().replace(/^type\s+/, '');
    const bound = name.split(/\s+as\s+/).pop();
    return !(isRelative(mod) && local(bound));
  };
  const slot = (mod) => {
    if (!modules.has(mod)) modules.set(mod, { def: new Set(), named: new Set(), ns: new Set() });
    return modules.get(mod);
  };
  for (const raw of statements) {
    const stmt = raw.replace(/\s+/g, ' ').trim();
    const bare = stmt.match(/^import\s+['"]([^'"]+)['"];?$/);
    if (bare) {
      sideEffect.add(bare[1]);
      continue;
    }
    const withFrom = stmt.match(/^import\s+([\s\S]+?)\s+from\s+['"]([^'"]+)['"];?$/);
    if (!withFrom) continue;
    const mod = withFrom[2];
    let clause = withFrom[1].replace(/^type\s+/, '');
    const ns = clause.match(/^\*\s+as\s+([\w$]+)$/);
    if (ns) {
      if (keep(mod, ns[1])) slot(mod).ns.add(ns[1]);
      continue;
    }
    const named = clause.match(/\{([\s\S]*)\}/);
    if (named) {
      named[1]
        .split(',')
        .map((x) => x.trim().replace(/^type\s+/, ''))
        .filter(Boolean)
        .filter((x) => keep(mod, x))
        .forEach((x) => slot(mod).named.add(x));
      clause = clause.replace(/\{[\s\S]*\}/, '').replace(/,\s*$/, '').trim();
    }
    if (/^[\w$]+$/.test(clause) && keep(mod, clause)) slot(mod).def.add(clause);
  }
  const out = [];
  for (const [mod, s] of modules) {
    for (const ns of s.ns) out.push(`import * as ${ns} from '${mod}';`);
    const def = [...s.def];
    const named = [...s.named];
    if (def.length || named.length) {
      const clause = [def[0], named.length ? `{ ${named.join(', ')} }` : '']
        .filter(Boolean)
        .join(', ');
      out.push(`import ${clause} from '${mod}';`);
    }
  }
  for (const mod of sideEffect) out.push(`import '${mod}';`);
  return out;
}

/** Every name the post declares at the top level of any block. */
function declaredNames(blocks) {
  const names = new Set();
  const declRe =
    /^\s*(?:export\s+)?(?:declare\s+)?(?:abstract\s+class|class|interface|type|enum|namespace|function|const|let|var)\s+([A-Za-z_$][\w$]*)/;
  for (const block of blocks) {
    for (const line of block.code.split('\n')) {
      const m = line.match(declRe);
      if (m) names.add(m[1]);
    }
  }
  return names;
}

/** Build one TypeScript module for a post, so its blocks can see each other. */
function buildModule(postName, blocks) {
  const imports = new Set();
  /** @type {{text: string, markdown: number|null}[]} */
  const out = [];
  const push = (text, markdown = null, blockIndex = null) =>
    out.push({ text, markdown, blockIndex });

  const seen = new Set();
  blocks.forEach((block, index) => {
    const { imports: blockImports, rest } = splitImports(block.code);
    blockImports.forEach((imp) => imports.add(imp.replace(/^import\s+type\s+/, 'import ')));
    const trimmed = rest.trim();
    if (!trimmed) return;
    // A post often repeats a block verbatim ("the same type, now with a field"); the copy is
    // prose, not a second declaration.
    if (seen.has(trimmed)) return;
    seen.add(trimmed);
    const bodyLines = rest.replace(/\s+$/, '').split('\n');
    const offset = block.code.split('\n').length - bodyLines.length;
    push(`// block ${index + 1}`, null, index);
    if (isFragment(trimmed)) {
      push(`class Snippet${index + 1} {`, null, index);
    }
    bodyLines.forEach((text, i) => push(text, block.line + offset + i, index));
    if (isFragment(trimmed)) push('}', null, index);
    push('', null, index);
  });

  // The import header is emitted as ordinary entries so the line map stays aligned with the
  // file TypeScript actually compiles.
  const merged = mergeImports([...imports], declaredNames(blocks));
  const header = merged.length
    ? merged.map((text) => ({ text, markdown: null })).concat([{ text: '', markdown: null }])
    : [];
  const lines = header.concat(out);
  return { source: lines.map((l) => l.text).join('\n') + '\n', lines };
}

/**
 * A post about testing is normal here, and `describe`/`it`/`expect` are ambient in a real
 * project, so the compiler needs the runner's globals the same way a reader's project has them.
 * Pick one runner per post: loading both would declare every global twice.
 */
function testRunnerTypes(blocks) {
  const code = blocks.map((b) => b.code).join('\n');
  if (/\bjasmine\b/.test(code)) return ['jasmine'];
  if (/\bjest\b/.test(code)) return ['jest'];
  if (/\b(describe|beforeEach|afterEach)\s*\(/.test(code)) return ['jasmine'];
  return [];
}

/** Errors that only mean "I could not see the type", which is normal for a borrowed module. */
const INFERENCE_CODES = new Set([7006, 7031, 7010, 18046]);

/**
 * Blocks that import from a relative file the post never shows - `./items.effects` and friends.
 * That is a legitimate blog device ("here is the spec for the effect you already have"), but the
 * compiler sees each such name as `any`, so every use of it degrades to `unknown` and produces
 * complaints about types the verifier simply cannot see. Those complaints are dropped, and only
 * inside the block that leans on the invisible file: an unrelated implicit any still fails.
 */
function borrowedBlocks(blocks) {
  const declared = declaredNames(blocks);
  const out = new Set();
  blocks.forEach((block, index) => {
    const borrows = splitImports(block.code).imports.some((raw) => {
      const m = raw.replace(/\s+/g, ' ').match(/^import\s+([\s\S]+?)\s+from\s+['"](\.[^'"]+)['"]/);
      if (!m) return false;
      const clause = m[1].replace(/^type\s+/, '');
      const named = clause.match(/\{([\s\S]*)\}/);
      const names = (named ? named[1] : clause.replace(/\{[\s\S]*\}/, ''))
        .split(',')
        .map((x) => x.trim().split(/\s+as\s+/).pop())
        .filter((x) => /^[\w$]+$/.test(x));
      return names.some((n) => !declared.has(n));
    });
    if (borrows) out.add(index);
  });
  return out;
}

function diagnose(postName, blocks) {  const { source, lines: lineMap } = buildModule(postName, blocks);
  // A synthetic path would need a patched compiler host, and TypeScript bypasses the obvious
  // hook; compiling a real temporary file next to the installed dependencies is duller and
  // actually works.
  const dir = existsSync(path.join(automationDir, 'node_modules')) ? automationDir : process.cwd();
  const stem = postName.replace(/\.md$/i, '').replace(/[^\w.-]/g, '_');
  const file = path.join(dir, `.verify-${stem}.ts`);
  const options = {
    strict: true,
    noEmit: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ES2022,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'],
    experimentalDecorators: true,
    useDefineForClassFields: false,
    skipLibCheck: true,
    // Type roots default to the *current working directory*, not to the file being compiled, and
    // this script runs from the repo root while the packages live in `automation/`. Point it at
    // them explicitly or every ambient type (`describe`, `expect`) is missing in CI.
    typeRoots: [path.join(dir, 'node_modules', '@types')],
    types: testRunnerTypes(blocks),
    noUnusedLocals: false,
    allowJs: false,
  };
  try {
    writeFileSync(file, source);
    const program = ts.createProgram([file], options);
    const borrowed = borrowedBlocks(blocks);
    return ts
      .getPreEmitDiagnostics(program)
      .filter((d) => d.file && path.resolve(d.file.fileName) === path.resolve(file))
      // A post may import any package: `pg`, `rxjs`, `zod`. The verifier only installs the
      // common ones, so an unresolvable module is not the post's fault - what matters is that
      // the post *names* its imports rather than leaning on identifiers from nowhere. Only
      // "cannot find module" is tolerated; everything else still fails.
      .filter((d) => d.code !== 2307 && d.code !== 2792 && d.code !== 7016)
      .filter((d) => {
        const { line } = d.file.getLineAndCharacterOfPosition(d.start ?? 0);
        // "I could not see the type" complaints, only in a block that borrows an unseen file.
        if (!INFERENCE_CODES.has(d.code)) return true;
        const entry = lineMap[line];
        return !(entry && entry.blockIndex != null && borrowed.has(entry.blockIndex));
      })
      .map((d) => {
        const { line } = d.file.getLineAndCharacterOfPosition(d.start ?? 0);
        return {
          line,
          markdown: lineMap[line] ? lineMap[line].markdown : null,
          text: ts.flattenDiagnosticMessageText(d.messageText, ' '),
          code: d.code,
        };
      });
  } finally {
    rmSync(file, { force: true });
  }
}

function postsFromArgs(args) {
  if (args.includes('--changed')) {
    const baseIndex = args.indexOf('--base');
    const base = baseIndex === -1 ? 'origin/main' : args[baseIndex + 1];
    const out = execFileSync(
      'git',
      ['diff', '--name-only', '--diff-filter=AM', `${base}...HEAD`, '--', '_posts'],
      { encoding: 'utf8' },
    );
    return out.split('\n').filter((p) => p.endsWith('.md'));
  }
  return args.filter((a) => !a.startsWith('--'));
}

function main() {
  const posts = postsFromArgs(process.argv.slice(2));
  if (!posts.length) {
    console.log('ok    no posts changed - nothing to type-check');
    return 0;
  }
  let failed = 0;
  for (const post of posts) {
    const markdown = readFileSync(post, 'utf8');
    const blocks = extractBlocks(markdown);
    if (!blocks.length) {
      console.log(`ok    ${post} - no TypeScript samples`);
      continue;
    }
    const diagnostics = diagnose(path.basename(post), blocks);
    if (!diagnostics.length) {
      console.log(`ok    ${post} - ${blocks.length} sample(s) type-check`);
      continue;
    }
    failed++;
    console.error(`FAIL  ${post} - ${diagnostics.length} problem(s) in ${blocks.length} sample(s)`);
    for (const d of diagnostics) {
      const where = d.markdown ? `${post}:${d.markdown}` : `${post} (generated glue)`;
      console.error(`        ${where}  TS${d.code}  ${d.text}`);
    }
    console.error(
      '        The post must declare every type and import its samples use, so a reader can\n' +
        '        paste them into a project and compile.',
    );
  }
  return failed ? 1 : 0;
}

process.exit(main());
