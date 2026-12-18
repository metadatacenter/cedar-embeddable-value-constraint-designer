/**
 * Fails when a string an author would read bypasses the translation files.
 *
 * Every user-visible string of the picker is stated in `src/assets/i18n`. A string written straight
 * into a template or passed straight to a message is English in every language, and nothing else
 * notices: the Hungarian file stays complete and the parity test stays green. This scan is what
 * notices.
 *
 * The rules, identical across the CEDAR frontends:
 *
 * 1. Every component template is scanned: the `.html` files and the inline `template:` strings of
 *    the `.ts` files under `src/app`, leaving out specs and test fixtures.
 * 2. A text node is a finding when it still holds a letter once its `{{ … }}` interpolations, its
 *    comments and its entities are removed. The Angular template parser does the removing, so the
 *    scan sees what the compiler sees.
 * 3. A static attribute is a finding when it holds literal text with a letter and is one of
 *    `aria-label`, `aria-description`, `aria-placeholder`, `aria-roledescription`, `title`,
 *    `placeholder`, `alt`, `label` or `matTooltip`. The same holds for their bound forms, including
 *    `[attr.…]`: an interpolated value is a finding when the text around its interpolations has a
 *    letter, and a bound expression is a finding when it can produce a string literal with a letter
 *    that does not pass through the `translate` pipe.
 * 4. In TypeScript, a string literal with a letter is a finding when it reaches one of the sinks
 *    listed in `SINKS` below.
 * 5. `i18n-allowlist.json` at the repository root lists the deliberate exceptions, each with a
 *    reason. A finding it does not list fails, and so does an entry that matches nothing, so the
 *    list cannot outlive what it excuses.
 *
 * Two rules go beyond that shared set, and each is its own test, so a failure says which rule it
 * broke. A string literal with a letter inside a text interpolation, such as
 * `{{ open ? 'done' : 'narrow to…' }}`, is as English as the text around it, and rule 2 alone does
 * not see it. A template also shows what a component's members return, as in `{{ label(hit) }}`,
 * either directly or through a name that `@if (…; as name)` or `@let` declares. A string literal
 * with a letter that such a member returns is a finding, and so is one that a member of the same
 * class returns when the first returns its value through `this`. The picker once built its
 * "under …" text that way, and every other rule passed it.
 *
 * A literal a template passes to a call whose value it shows, as in `{{ label('none') }}`, is a
 * finding too, unless it is shaped like a translation key. And the catalogue and the sources must
 * agree: a translation nothing names is a finding, and so is a key the sources name that has no
 * translation.
 *
 * `CETP_I18N_ROOT` points the scan at another checkout, which is how a count is taken of a tree
 * the translation work has not reached.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import * as ng from '@angular/compiler';

const REPOSITORY = join(dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = process.env.CETP_I18N_ROOT ?? REPOSITORY;
const SOURCE = join(ROOT, 'src', 'app');
const ALLOWLIST = join(REPOSITORY, 'i18n-allowlist.json');

/** Any Unicode letter. A string of digits, punctuation, symbols and spaces says nothing to translate. */
const LETTER = /\p{L}/u;

/** Attributes whose value is read to the author or shown on hover. Compared without case. */
const ATTRIBUTES = new Set(
  [
    'aria-label',
    'aria-description',
    'aria-placeholder',
    'aria-roledescription',
    'title',
    'placeholder',
    'alt',
    'label',
    'matTooltip',
  ].map((name) => name.toLowerCase()),
);

/** What a translation key looks like: a namespace, then a dot before each further segment. */
const KEY = /^[a-z][A-Za-z0-9]*(?:\.[A-Za-z0-9]+)+$/;

/** The pipe whose input is a translation key rather than text. */
const TRANSLATION_PIPE = 'translate';

/**
 * Where a string literal in TypeScript reaches the author, in this repository.
 *
 * Each is a place the picker has put, or would put, text on screen. A literal anywhere else is not
 * a finding: most are identifiers, keys or diagnostics.
 */
const SINKS = {
  /**
   * Arguments of an error being constructed. The terminology client reports by throwing, and the
   * picker shows what it threw.
   */
  errorConstructors: /Error$/,
  /**
   * The value written to a signal the templates show as a message, through `.set(…)`. Named by the
   * signal, which is what the template reads.
   */
  messageSignals: /(error|problem|message|notice|status|warning)$/i,
  /** The fallback a failure is shown as when it carries no message of its own. */
  fallbackFunctions: new Set(['messageOf']),
  /**
   * Any position the type checker says expects a `Message`, the picker's type for text shown to
   * the author: a return from a function that reports one, an argument to a parameter that takes
   * one, a property of a type that holds one. A key is a `string` passed to `phrase()`, so it is not
   * in such a position; a literal that is, is English passed off as a message.
   */
  messagePositions: true,
  /** Object properties that hold text for the author. */
  properties: new Set([
    'label',
    'title',
    'message',
    'placeholder',
    'ariaLabel',
    'summary',
    'tooltip',
    'description',
    'reason',
  ]),
};

function sourceFiles(directory) {
  const found = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (!/^(fixtures?|__fixtures__|testing)$/.test(entry.name)) {
        found.push(...sourceFiles(path));
      }
    } else if (/\.(html|ts)$/.test(entry.name) && !/\.spec\.ts$/.test(entry.name)) {
      found.push(path);
    }
  }
  return found.sort();
}

function display(file) {
  return relative(ROOT, file).split(sep).join('/');
}

/** The line a character offset falls on, counting from one. */
function lineAt(text, offset) {
  return text.slice(0, offset).split('\n').length;
}

/**
 * The string literals an expression can evaluate to, where they would be shown.
 *
 * A literal compared against, passed to a function, or used as a key is not shown, so only the
 * positions whose value becomes the expression's value are followed. A literal handed to the
 * `translate` pipe is a key, and so is not text; its parameters are followed, since they are
 * shown inside the translation.
 */
function shownLiterals(ast) {
  return shownLeaves(ast).flatMap((leaf) => {
    if (leaf instanceof ng.LiteralPrimitive) return typeof leaf.value === 'string' ? [leaf.value] : [];
    if (leaf instanceof ng.TemplateLiteral) return leaf.elements.map((element) => element.text);
    // A call whose value is shown can show what it is given, as `{{ label('none') }}` would. A key
    // is the one literal such a call is expected to take, and it is shaped like one.
    if (leaf instanceof ng.Call || leaf instanceof ng.SafeCall) {
      return leaf.args.flatMap(shownLiterals).filter((text) => !KEY.test(text));
    }
    return [];
  });
}

/**
 * The members of the component an expression shows the value of: a method or signal it calls, or a
 * property it reads, on the component itself. A read of a template variable names no member, and
 * the class has none of that name to look up.
 */
function shownMembers(ast) {
  return shownLeaves(ast).flatMap((leaf) => {
    if (leaf instanceof ng.TemplateLiteral) return leaf.expressions.flatMap(shownMembers);
    const read = leaf instanceof ng.Call || leaf instanceof ng.SafeCall ? leaf.receiver : leaf;
    return (read instanceof ng.PropertyRead || read instanceof ng.SafePropertyRead) &&
      read.receiver instanceof ng.ImplicitReceiver
      ? [read.name]
      : [];
  });
}

/** The expressions whose value becomes an expression's value where it is shown. */
function shownLeaves(ast) {
  if (ast === null || ast === undefined) return [];
  if (ast instanceof ng.ASTWithSource) return shownLeaves(ast.ast);
  if (ast instanceof ng.Interpolation) return ast.expressions.flatMap(shownLeaves);
  if (ast instanceof ng.ParenthesizedExpression) return shownLeaves(ast.expression);
  if (ast instanceof ng.Conditional) return [...shownLeaves(ast.trueExp), ...shownLeaves(ast.falseExp)];
  if (ast instanceof ng.Binary) {
    return ['+', '||', '??', '&&'].includes(ast.operation) ? [...shownLeaves(ast.left), ...shownLeaves(ast.right)] : [];
  }
  if (ast instanceof ng.LiteralMap) return ast.values.flatMap(shownLeaves);
  if (ast instanceof ng.BindingPipe) {
    const parameters = ast.args.flatMap(shownLeaves);
    return ast.name === TRANSLATION_PIPE ? parameters : [...shownLeaves(ast.exp), ...parameters];
  }
  return [ast];
}

/** What one template holds that bypasses translation, by rule. */
function scanTemplate(template, file, offsetOf) {
  const findings = { text: [], attributes: [], interpolations: [], members: [] };
  const where = (span) => `${display(file)}:${offsetOf(span?.start?.offset ?? 0)}`;
  const shows = (ast) => findings.members.push(...shownMembers(ast));
  // A name `@if (…; as name)` or `@let name = …` declares shows the members its expression shows.
  const aliases = new Map();
  const parsed = ng.parseTemplate(template, file, { preserveWhitespaces: false });
  if (parsed.errors?.length) {
    throw new Error(`${display(file)} does not parse: ${parsed.errors.map((error) => error.msg).join('; ')}`);
  }

  const attributesOf = (node) => {
    for (const attribute of node.attributes ?? []) {
      if (ATTRIBUTES.has(attribute.name.toLowerCase()) && LETTER.test(attribute.value)) {
        findings.attributes.push({ file: display(file), text: attribute.value, at: where(attribute.sourceSpan) });
      }
    }
    for (const input of node.inputs ?? []) {
      if (!ATTRIBUTES.has(input.name.toLowerCase())) continue;
      const value = input.value instanceof ng.ASTWithSource ? input.value.ast : input.value;
      shows(value);
      const texts =
        value instanceof ng.Interpolation
          ? [...value.strings, ...value.expressions.flatMap(shownLiterals)]
          : shownLiterals(value);
      for (const text of texts.filter((candidate) => LETTER.test(candidate))) {
        findings.attributes.push({ file: display(file), text, at: where(input.sourceSpan) });
      }
    }
  };

  class Visitor extends ng.TmplAstRecursiveVisitor {
    visitText(node) {
      const text = node.value.trim();
      if (LETTER.test(text)) findings.text.push({ file: display(file), text, at: where(node.sourceSpan) });
    }
    visitBoundText(node) {
      const interpolation = node.value instanceof ng.ASTWithSource ? node.value.ast : node.value;
      if (!(interpolation instanceof ng.Interpolation)) return;
      shows(interpolation);
      for (const piece of interpolation.strings.map((part) => part.trim()).filter((part) => LETTER.test(part))) {
        findings.text.push({ file: display(file), text: piece, at: where(node.sourceSpan) });
      }
      for (const literal of interpolation.expressions.flatMap(shownLiterals).filter((part) => LETTER.test(part))) {
        findings.interpolations.push({ file: display(file), text: literal, at: where(node.sourceSpan) });
      }
    }
    visitElement(node) {
      attributesOf(node);
      super.visitElement(node);
    }
    visitIfBlockBranch(node) {
      if (node.expressionAlias) aliases.set(node.expressionAlias.name, shownMembers(node.expression));
      super.visitIfBlockBranch(node);
    }
    visitLetDeclaration(node) {
      aliases.set(node.name, shownMembers(node.value));
      super.visitLetDeclaration(node);
    }
    visitTemplate(node) {
      attributesOf(node);
      for (const attribute of node.templateAttrs ?? []) {
        if (ATTRIBUTES.has(attribute.name.toLowerCase()) && typeof attribute.value === 'string') {
          if (LETTER.test(attribute.value)) {
            findings.attributes.push({ file: display(file), text: attribute.value, at: where(attribute.sourceSpan) });
          }
        }
      }
      super.visitTemplate(node);
    }
  }

  const visitor = new Visitor();
  for (const node of parsed.nodes) node.visit(visitor);
  const named = new Set();
  const expand = (name) => {
    if (named.has(name)) return;
    named.add(name);
    (aliases.get(name) ?? []).forEach(expand);
  };
  findings.members.forEach(expand);
  findings.members = [...named];
  return findings;
}

/** The texts a TypeScript expression can evaluate to when it is a literal or built from literals. */
function literalTexts(node) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return [node.text];
  if (ts.isTemplateExpression(node)) return [node.head.text, ...node.templateSpans.map((span) => span.literal.text)];
  if (ts.isParenthesizedExpression(node)) return literalTexts(node.expression);
  if (ts.isConditionalExpression(node)) return [...literalTexts(node.whenTrue), ...literalTexts(node.whenFalse)];
  if (ts.isBinaryExpression(node)) {
    const kind = node.operatorToken.kind;
    const joins = [
      ts.SyntaxKind.PlusToken,
      ts.SyntaxKind.BarBarToken,
      ts.SyntaxKind.QuestionQuestionToken,
      ts.SyntaxKind.AmpersandAmpersandToken,
    ];
    return joins.includes(kind) ? [...literalTexts(node.left), ...literalTexts(node.right)] : [];
  }
  return [];
}

function calleeName(expression) {
  if (ts.isIdentifier(expression)) return expression.text;
  if (ts.isPropertyAccessExpression(expression)) return expression.name.text;
  return '';
}

/** Whether a contextual type admits a phrase: an object with a `key`, as `Message` does. */
function expectsMessage(checker, node) {
  const type = checker.getContextualType(node);
  if (type === undefined) return false;
  const constituents = type.isUnion() ? type.types : [type];
  return constituents.some(
    (constituent) => constituent.getProperty('key') !== undefined && constituent.getProperty('params') !== undefined,
  );
}

/** The inline templates of a TypeScript file, and what its code passes to a sink. */
function scanTypeScript(file, program) {
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(file);
  const text = source.text;
  const findings = { text: [], attributes: [], interpolations: [], code: [], components: [] };
  const report = (node, texts) => {
    for (const literal of texts.filter((candidate) => LETTER.test(candidate))) {
      findings.code.push({
        file: display(file),
        text: literal,
        at: `${display(file)}:${lineAt(text, node.getStart())}`,
      });
    }
  };

  const visit = (node) => {
    if (
      ts.isDecorator(node) &&
      ts.isCallExpression(node.expression) &&
      calleeName(node.expression.expression) === 'Component'
    ) {
      const [metadata] = node.expression.arguments;
      const template =
        metadata && ts.isObjectLiteralExpression(metadata)
          ? metadata.properties.find(
              (property) => ts.isPropertyAssignment(property) && property.name.getText(source) === 'template',
            )
          : undefined;
      const initializer = template?.initializer;
      const templateUrl =
        metadata && ts.isObjectLiteralExpression(metadata)
          ? metadata.properties.find(
              (property) =>
                ts.isPropertyAssignment(property) &&
                property.name.getText(source) === 'templateUrl' &&
                ts.isStringLiteral(property.initializer),
            )
          : undefined;
      const component = {
        file,
        source,
        declaration: node.parent,
        templateFile: templateUrl ? join(dirname(file), templateUrl.initializer.text) : null,
        members: [],
      };
      findings.components.push(component);
      if (initializer && (ts.isStringLiteral(initializer) || ts.isNoSubstitutionTemplateLiteral(initializer))) {
        const start = initializer.getStart() + 1;
        const inline = scanTemplate(initializer.text, file, (offset) => lineAt(text, start + offset));
        findings.text.push(...inline.text);
        findings.attributes.push(...inline.attributes);
        findings.interpolations.push(...inline.interpolations);
        component.members.push(...inline.members);
      }
      return;
    }
    if (ts.isNewExpression(node) && SINKS.errorConstructors.test(calleeName(node.expression))) {
      report(node, (node.arguments ?? []).flatMap(literalTexts));
    }
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if (
        ts.isPropertyAccessExpression(callee) &&
        callee.name.text === 'set' &&
        SINKS.messageSignals.test(calleeName(callee.expression))
      ) {
        report(node, node.arguments.slice(0, 1).flatMap(literalTexts));
      }
      if (SINKS.fallbackFunctions.has(calleeName(callee))) {
        report(node, node.arguments.slice(1).flatMap(literalTexts));
      }
    }
    if (ts.isPropertyAssignment(node) && SINKS.properties.has(node.name.getText(source).replace(/^['"]|['"]$/g, ''))) {
      report(node, literalTexts(node.initializer));
    } else if (
      SINKS.messagePositions &&
      (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node)) &&
      expectsMessage(checker, node)
    ) {
      report(node, literalTexts(node));
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return findings;
}

/** The body a class member computes its value in: a method's, a getter's, or a property's function. */
function bodyOf(member) {
  if (ts.isMethodDeclaration(member) || ts.isGetAccessorDeclaration(member)) return member.body;
  if (!ts.isPropertyDeclaration(member) || !member.initializer) return undefined;
  const value = member.initializer;
  if (ts.isArrowFunction(value) || ts.isFunctionExpression(value)) return value.body;
  // A signal derived from a function, such as `computed(() => …)`, shows what the function returns.
  const [first] = ts.isCallExpression(value) ? value.arguments : [];
  if (first && (ts.isArrowFunction(first) || ts.isFunctionExpression(first))) return first.body;
  return value;
}

/** The expressions a body returns, leaving out those of the functions nested in it. */
function returnedExpressions(body) {
  if (body === undefined) return [];
  if (!ts.isBlock(body)) return [body];
  const found = [];
  const visit = (node) => {
    if (ts.isFunctionLike(node) || ts.isClassLike(node)) return;
    if (ts.isReturnStatement(node) && node.expression) found.push(node.expression);
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(body, visit);
  return found;
}

/** The members of the same class whose value an expression returns, through `this.member(…)`. */
function returnedMembers(node) {
  if (ts.isParenthesizedExpression(node)) return returnedMembers(node.expression);
  if (ts.isConditionalExpression(node)) return [...returnedMembers(node.whenTrue), ...returnedMembers(node.whenFalse)];
  if (ts.isBinaryExpression(node)) return [...returnedMembers(node.left), ...returnedMembers(node.right)];
  if (ts.isTemplateExpression(node)) return node.templateSpans.flatMap((span) => returnedMembers(span.expression));
  const read = ts.isCallExpression(node) ? node.expression : node;
  return ts.isPropertyAccessExpression(read) && read.expression.kind === ts.SyntaxKind.ThisKeyword
    ? [read.name.text]
    : [];
}

/** The literals with a letter that the members a template shows return, as findings. */
function memberFindings(component, names) {
  const found = [];
  const members = new Map();
  for (const member of component.declaration.members ?? []) {
    if (member.name && !ts.isComputedPropertyName(member.name))
      members.set(member.name.getText(component.source), member);
  }
  const visited = new Set();
  const follow = (name) => {
    if (visited.has(name) || !members.has(name)) return;
    visited.add(name);
    for (const expression of returnedExpressions(bodyOf(members.get(name)))) {
      for (const literal of literalTexts(expression).filter((candidate) => LETTER.test(candidate))) {
        const at = `${display(component.file)}:${lineAt(component.source.text, expression.getStart())}`;
        found.push({ file: display(component.file), text: literal, at });
      }
      returnedMembers(expression).forEach(follow);
    }
  };
  names.forEach(follow);
  return found;
}

/** One program over every scanned TypeScript file, so the checker can say what a position expects. */
function programOf(files) {
  const config = ts.getParsedCommandLineOfConfigFile(
    join(REPOSITORY, 'tsconfig.eslint.json'),
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
        throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
      },
    },
  );
  return ts.createProgram(files, { ...config.options, noEmit: true });
}

function scan() {
  const all = { text: [], attributes: [], interpolations: [], code: [], members: [] };
  const files = sourceFiles(SOURCE);
  const program = programOf(files.filter((file) => file.endsWith('.ts')));
  const components = [];
  const templateMembers = new Map();
  for (const file of files) {
    const found = file.endsWith('.html')
      ? scanTemplate(readFileSync(file, 'utf8'), file, (offset) => lineAt(readFileSync(file, 'utf8'), offset))
      : scanTypeScript(file, program);
    for (const rule of ['text', 'attributes', 'interpolations', 'code']) all[rule].push(...(found[rule] ?? []));
    components.push(...(found.components ?? []));
    if (file.endsWith('.html')) templateMembers.set(file, found.members);
  }
  for (const component of components) {
    const names = [...component.members, ...(templateMembers.get(component.templateFile) ?? [])];
    all.members.push(...memberFindings(component, names));
  }
  return all;
}

const allowlist = existsSync(ALLOWLIST) ? JSON.parse(readFileSync(ALLOWLIST, 'utf8')) : [];
const findings = scan();
const allowed = (finding) => allowlist.some((entry) => entry.file === finding.file && entry.text === finding.text);
const unlisted = (rule) =>
  findings[rule].filter((finding) => !allowed(finding)).map((f) => `${f.at}  ${JSON.stringify(f.text)}`);

test('every allow-list entry gives a reason', () => {
  assert.ok(Array.isArray(allowlist), 'i18n-allowlist.json holds an array');
  const unexplained = allowlist.filter(
    (entry) => typeof entry.file !== 'string' || typeof entry.text !== 'string' || !String(entry.reason ?? '').trim(),
  );
  assert.deepEqual(unexplained, []);
});

test('no template text bypasses translation', () => {
  assert.deepEqual(unlisted('text'), []);
});

test('no attribute an author reads bypasses translation', () => {
  assert.deepEqual(unlisted('attributes'), []);
});

test('no string passed to a user-facing sink bypasses translation', () => {
  assert.deepEqual(unlisted('code'), []);
});

test('no literal text inside a text interpolation bypasses translation', () => {
  assert.deepEqual(unlisted('interpolations'), []);
});

test('no literal a template shows through a component member bypasses translation', () => {
  assert.deepEqual(unlisted('members'), []);
});

test('the member rule follows an alias to the member and that member to the next', () => {
  const text = [
    'class Row {',
    '  protected apart(hit) { return this.byParent(hit) ? `under ${hit.parent}` : this.id(hit); }',
    '  private id(hit) { return hit.id || "none"; }',
    '  protected quiet() { return this.localizer.t("results.quiet"); }',
    '}',
  ].join('\n');
  const source = ts.createSourceFile('row.ts', text, ts.ScriptTarget.Latest, true);
  const declaration = source.statements.find(ts.isClassDeclaration);
  const template = '@if (apart(hit); as shown) { <span [title]="shown">{{ quiet() }}</span> }';
  const { members } = scanTemplate(template, join(SOURCE, 'row.html'), () => 1);
  const found = memberFindings({ file: join(SOURCE, 'row.ts'), source, declaration }, members);
  assert.deepEqual(
    found.map((finding) => finding.text),
    ['under ', 'none'],
  );
});

test('a literal given to a call whose value is shown is a finding, and a key given to one is not', () => {
  const template = `<span [title]="label('none')">{{ say('tree.expand') }} {{ say('Expand') }}</span>`;
  const found = scanTemplate(template, join(SOURCE, 'row.html'), () => 1);
  assert.deepEqual(
    found.attributes.map((finding) => finding.text),
    ['none'],
  );
  assert.deepEqual(
    found.interpolations.map((finding) => finding.text),
    ['Expand'],
  );
});

/**
 * The keys the sources name, whole or as the start of one they build, as in
 * `` `selection.heading.${noun}` `` or `'selection.details.' + noun`. Keys are written in single quotes or backticks; a double quote
 * in a template opens an expression, not a string.
 */
function keysNamed() {
  const whole = new Set();
  const starts = new Set();
  for (const file of sourceFiles(SOURCE)) {
    const text = readFileSync(file, 'utf8');
    for (const [, key] of text.matchAll(/['`]([a-z][A-Za-z0-9]*(?:\.[A-Za-z0-9]+)+)['`]/g)) whole.add(key);
    for (const [, start] of text.matchAll(/`([a-z][A-Za-z0-9]*(?:\.[A-Za-z0-9]+)*\.)\$\{/g)) starts.add(start);
    for (const [, start] of text.matchAll(/'([a-z][A-Za-z0-9]*(?:\.[A-Za-z0-9]+)*\.)'\s*\+/g)) starts.add(start);
  }
  return { whole, starts };
}

/** Every key of a catalogue, with a counted phrase's forms as keys beneath its own. */
function catalogueKeys(node, prefix = '') {
  return Object.entries(node).flatMap(([name, value]) => {
    const key = prefix ? `${prefix}.${name}` : name;
    return value && typeof value === 'object' ? catalogueKeys(value, key) : [key];
  });
}

test('every translation is named by the sources, and every key they name is translated', () => {
  const catalogue = JSON.parse(readFileSync(join(ROOT, 'src', 'assets', 'i18n', 'en.json'), 'utf8'));
  const keys = catalogueKeys(catalogue);
  const { whole, starts } = keysNamed();
  // A key the sources name covers the forms beneath it, which `countKey` and `plural` choose from.
  const named = (key) =>
    whole.has(key) ||
    [...whole].some((name) => key.startsWith(`${name}.`)) ||
    [...starts].some((start) => key.startsWith(start));
  assert.deepEqual(
    keys.filter((key) => !named(key)),
    [],
    'translations nothing names',
  );
  const namespaces = new Set(Object.keys(catalogue));
  const translated = (name) => keys.some((key) => key === name || key.startsWith(`${name}.`));
  assert.deepEqual(
    [...whole].filter((name) => namespaces.has(name.split('.')[0]) && !translated(name)),
    [],
    'keys with no translation',
  );
});

test('every allow-list entry still matches a finding', () => {
  const every = Object.values(findings).flat();
  const stale = allowlist.filter((entry) => !every.some((f) => f.file === entry.file && f.text === entry.text));
  assert.deepEqual(stale, []);
});

if (process.env.CETP_I18N_REPORT) {
  for (const [rule, found] of Object.entries(findings)) {
    console.log(`${rule}: ${found.length} findings, ${found.filter((finding) => !allowed(finding)).length} unlisted`);
    for (const finding of found) console.log(`  ${finding.at}  ${JSON.stringify(finding.text)}`);
  }
}
