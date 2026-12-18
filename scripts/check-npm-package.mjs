/**
 * Verify the staged package against the bundle it claims to carry.
 *
 * Byte for byte, because the failure this guards against is a staged directory
 * left behind by an earlier build: it looks complete, and publishes something
 * nobody tested.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { ROOT } from './build-output.mjs';
import { TARGET, expectedFiles, readJson } from './npm-package.mjs';

if (!existsSync(TARGET)) {
  console.error('  nothing staged.\n  Run: npm run package:npm');
  process.exit(1);
}

const expected = expectedFiles();
let failed = false;

for (const [name, bytes] of Object.entries(expected)) {
  const staged = join(TARGET, name);
  if (!existsSync(staged)) {
    console.error(`  missing from the staged package: ${name}`);
    failed = true;
    continue;
  }
  if (!readFileSync(staged).equals(bytes)) {
    console.error(`  staged ${name} differs from what this build produces.`);
    failed = true;
  }
}

/** Every file under the staged directory, as the keys `expectedFiles` uses. */
function stagedFiles(dir = TARGET) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? stagedFiles(join(dir, entry.name)) : [relative(TARGET, join(dir, entry.name))],
  );
}

const extra = stagedFiles().filter((name) => !(name.split('\\').join('/') in expected));
if (extra.length > 0) {
  console.error(`  staged package carries files this build does not produce: ${extra.join(', ')}`);
  failed = true;
}

/**
 * A host's program, against the staged package and nothing else.
 *
 * Compiled outside the repository, so no import resolves against its `node_modules` and the
 * declarations have only what the package carries. Strict, and without `skipLibCheck`, which a
 * host could use to silence a broken declaration and get `any` where a type belongs. The
 * directives expecting an error fail the compile if the type they test has become `any`.
 */
function compileHost(name) {
  return `import type {
  CedarEmbeddableTermPickerElement,
  CedarEmbeddableValueConstraintDesignerElement,
  CevcdArtifactVerdict,
  CevcdJsonObject,
  CevcdValidationReport,
  ConstraintLinks,
  ControlledTermSet,
  ControlledTermVersionRef,
  OntologyConstraint,
  PropertyConstraint,
  SelectedConstraint,
} from '${name}';

const designer: CedarEmbeddableValueConstraintDesignerElement | null = document.querySelector(
  'cedar-embeddable-value-constraint-designer',
);
if (designer) {
  designer.config = { terminologyBaseUrl: '/' };
  designer.newArtifact('text');
  const verdict: CevcdArtifactVerdict = designer.validateArtifact({ '@type': 'test' });
  void verdict.canSave;
}
const onArtifact = (event: CustomEvent<CevcdJsonObject>): void => void event.detail;
designer?.addEventListener('artifactChange', onArtifact);
designer?.removeEventListener('artifactChange', onArtifact);
const onValidation = (event: CustomEvent<CevcdValidationReport>): void => void event.detail.canSave;
designer?.addEventListener('validationChange', onValidation);
designer?.removeEventListener('validationChange', onValidation);

const picker: CedarEmbeddableTermPickerElement | null = document.querySelector('cedar-embeddable-term-picker');
const set: ControlledTermSet = {
  constraints: [{ sourceType: 'ontology', ontologyId: 'DOID', links: { landingPage: 'https://example.org/doid' } }],
  actions: [],
};
if (picker) picker.constraintSet = set;
picker?.addEventListener('selected', (event) => {
  const chosen: SelectedConstraint = (event as CustomEvent<SelectedConstraint>).detail;
  // @ts-expect-error a selection is not a number
  const wrong: number = chosen;
  void wrong;
});
// @ts-expect-error a link is an address, not a number
const link: ControlledTermSet = { constraints: [{ sourceType: 'ontology', ontologyId: 'DOID', links: { icon: 7 } }], actions: [] };
void link;
// A listener typed for one of the picker's events comes off as it went on, under strictFunctionTypes.
const onChosen = (event: CustomEvent<SelectedConstraint>): void => void event.detail;
picker?.addEventListener('selected', onChosen);
picker?.removeEventListener('selected', onChosen);
const onApplied = (event: CustomEvent<ControlledTermSet>): void => void event.detail.constraints;
picker?.addEventListener('constraintsSelected', onApplied);
picker?.removeEventListener('constraintsSelected', onApplied);
// Each kind of constraint, and the parts of one, can be named.
const release: ControlledTermVersionRef = { id: 'hash', declaredVersion: '2026-11' };
const links: ConstraintLinks = { landingPage: 'https://example.org/doid' };
const ontology: OntologyConstraint = { sourceType: 'ontology', ontologyId: 'DOID', version: release, links };
// @ts-expect-error a property constraint names its kind
const property: PropertyConstraint = { sourceType: 'ontology-property', sourceId: 'urn:p', sourceName: 'p', ontologyId: 'RO' };
void ontology;
void property;
`;
}

function hostCompiles() {
  const dir = mkdtempSync(join(tmpdir(), 'cevcd-host-'));
  try {
    const { name } = readJson(join(TARGET, 'package.json'));
    cpSync(TARGET, join(dir, 'node_modules', name), { recursive: true });
    writeFileSync(join(dir, 'host.ts'), compileHost(name));
    const compilerOptions = {
      strict: true,
      noEmit: true,
      skipLibCheck: false,
      target: 'es2022',
      module: 'esnext',
      moduleResolution: 'bundler',
      lib: ['es2022', 'dom'],
      types: [],
    };
    writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify({ compilerOptions, files: ['host.ts'] }));
    execFileSync(process.execPath, [join(ROOT, 'node_modules/typescript/bin/tsc'), '-p', dir], { stdio: 'pipe' });
    return true;
  } catch (error) {
    const output = `${error.stdout ?? ''}${error.stderr ?? ''}`.trim() || String(error);
    console.error(`  a host compiled against the staged package alone fails:\n${output.replace(/^/gm, '    ')}`);
    return false;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (!failed && !hostCompiles()) failed = true;

if (failed) {
  console.error('  Run: npm run package:npm');
  process.exit(1);
}
console.log(
  `  staged package matches this build (${Object.keys(expected).length} files), and a host compiles against it alone.`,
);
