/**
 * A ceiling on what an embedder downloads.
 *
 * The gate is on the shipped file rather than on Angular's intermediate output,
 * because the shipped file is what the limit is actually about. Both a raw and a
 * gzip figure, because a CDN serves the compressed one and a file: URL serves the
 * raw one, and the two do not move together.
 *
 * Baseline on 2026-08-29: 395,685 raw and 201,618 gzip-9 bytes, at Angular 22.
 * The limits leave headroom deliberately. Raising one is a decision to be taken
 * on evidence and recorded here, not a step in making a build pass.
 *
 * `angular.json`'s `initial` budget gates the same bytes: Angular sums main.js and
 * polyfills.js, which is exactly what make-bundle.mjs concatenates. It therefore carries
 * RAW_LIMIT below as its `maximumError` and no warning band, so the two cannot disagree
 * about the same artifact. Move both together, or neither. Angular cannot gate the gzip
 * figure, which stays this script's alone. The `host-fonts` configuration carries
 * HOST_FONTS_RAW_LIMIT as its own `initial` budget by the same rule.
 */
import { gzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { ROOT } from './build-output.mjs';
import { BUNDLES, HOST_FONTS_OUT, OUT, readManifest, sha256 } from './make-bundle.mjs';

// 2026-12-17: CEVCD initial unified bundle combining `<cedar-embeddable-value-constraint-designer>`
// and sibling `<cedar-embeddable-term-picker>` with cedar-model-typescript-library value-constraint
// JSON/YAML readers and writers (without SchemaArtifactValidator).
// Measured baseline: 1,015,050 raw (335,547 gzip-9) standalone; 892,410 raw (243,315 gzip-9) host-fonts.
//
// 2026-12-18: Compositional coded rules. The model library's reference, intersection and top-level
// exclude codecs, and the designer's composition authoring: referenced value constraints, intersection
// groups, the Exclude section, the reference and term dialogs, and their English and Hungarian strings.
// The read-only presentation and branch-operator features had already used the earlier headroom
// (1,039,861 raw before this change). The library alone took the standalone bundle to 1,043,120 raw.
// Measured: 1,087,654 raw (352,031 gzip-9) standalone; 965,014 raw (259,112 gzip-9) host-fonts. The
// limits keep the original headroom of about 24,000 raw and 19,000 gzip-9 bytes above these figures.
//
// 2026-12-19: Live expansion preview and semantic version diff. The Preview tab of a controlled-term
// value constraint, with its filter, paging and CSV and JSON downloads; the Version tab's comparison
// with the previous version; their response readers; and their English and Hungarian strings.
// Against the reactor's model library the bundle was already 1,111,326 raw (358,010 gzip-9)
// standalone and 988,686 raw (265,068 gzip-9) host-fonts before this change, at the earlier limits.
// Measured: 1,149,814 raw (367,074 gzip-9) standalone; 1,027,174 raw (274,205 gzip-9) host-fonts.
// The limits leave about 35,000 raw and 20,000 gzip-9 bytes of headroom above these figures.
//
// 2026-12-22: the Categories tab, with its panel, search and English and Hungarian strings, adds
// about 11,400 raw bytes: 1,176,816 raw standalone before it and 1,188,245 after. The gzip figure
// stays 10,436 bytes under its limit. Both raw limits rise by 12,000 bytes.
//
// 2026-12-24: the Categories tab is removed. The standalone bundle falls from 1,193,048 to 1,180,283
// raw bytes and the host-font bundle from 1,070,408 to 1,057,643. Both raw limits fall by the 12,000
// bytes the tab had added to them.
//
// 2026-12-26: the model library answers every field pattern with a matcher of its own, the one the Java
// validator runs, in place of a browser worker. The standalone bundle goes from 1,180,872 to 1,188,421 raw
// bytes (374,355 to 376,650 gzip-9) and the host-font bundle from 1,058,232 to 1,065,781 (281,827 to
// 284,840 gzip-9). Both raw limits rise by 8,000 bytes, as the metadata editor's did for the same change.
//
// 2026-12-26: both shadow roots relay each shared design token from the embedding page, and the shared
// recipes state each token's compiled value as a fallback. The standalone bundle goes from 1,188,421 to
// 1,206,286 raw bytes (376,650 to 379,813 gzip-9) and the host-font bundle from 1,065,781 to 1,083,646
// (284,840 to 286,162 gzip-9). The added text is stylesheet declarations that differ in a name and a
// value, so it compresses to about 3,000 bytes. Both raw limits rise by 18,000 bytes.
//
// 2026-12-26: strict IRI annotation keys and `@context._annotations = "@nest"` validation and emission
// across the model library and CEVCD (including `validateValueConstraintArtifact` and EN/HU messages).
// Measured: 1,212,174 raw (380,549 gzip-9) standalone; 1,089,534 raw (288,709 gzip-9) host-fonts.
// Both gzip figures stay >5,000 bytes under ceiling; both raw limits rise by 6,000 bytes.
//
// 2026-12-27: the term picker's audit. Excluding a term by its name, with its list of suggestions; one
// Tab stop and arrow keys for both trees; Select term and Select branch; the Done that waits; Try again;
// words for properties and types; and their English and Hungarian strings. The standalone bundle goes
// from 1,214,977 to 1,236,529 raw bytes (387,559 gzip-9) and the host-font bundle from 1,092,337 to
// 1,113,889 (293,948 gzip-9). The raw limits rise by 21,000 bytes, and the gzip limits by 5,000.
// 2026-12-27: Value constraints UI review fixes (composed fieldConstraints integrated search,
// per-row release history key, deferred rule errors while focused, debounced reference search,
// formatted metadata timestamps). Measured: 1,241,298 raw (387,970 gzip-9) standalone; 1,118,658
// raw (295,886 gzip-9) host-fonts. Both raw limits rise by 10,000 bytes to keep ~5 KB headroom.
//
// 2026-12-27: a close button and the question before terms are discarded, in the dialogs that choose
// excluded terms and intersection groups, with their English and Hungarian strings. The standalone
// bundle goes from 1,242,706 to 1,249,319 raw bytes (390,376 gzip-9) and the host-font bundle from
// 1,120,066 to 1,126,679 (296,792 gzip-9). Both raw limits rise by 6,000 bytes.
//
// 2026-12-28: re-audit fixes (reference dialog auto-search, close button and cursor pagination;
// inline candidatesError and loadMore retry; coded-only unsavedChanges and structured host error
// extraction; VersionDiff unsaved notice; focus restoration on composition removals; EN/HU strings).
// Measured: 1,260,185 raw (392,702 gzip-9) standalone; 1,137,545 raw (299,119 gzip-9) host-fonts.
// Both raw limits rise by 14,000 bytes and gzip limits by 4,000 bytes to keep headroom.
const RAW_LIMIT = 1_266_000;
const GZIP_LIMIT = 396_000;

const HOST_FONTS_RAW_LIMIT = 1_144_000;
const HOST_FONTS_GZIP_LIMIT = 303_000;

const LIMITS = {
  [OUT]: { raw: RAW_LIMIT, gzip: GZIP_LIMIT },
  [HOST_FONTS_OUT]: { raw: HOST_FONTS_RAW_LIMIT, gzip: HOST_FONTS_GZIP_LIMIT },
};

const format = (bytes) => `${bytes.toLocaleString('en-US')} bytes`;

const angular = JSON.parse(readFileSync(join(ROOT, 'angular.json'), 'utf8'));
const configurations = angular.projects['cedar-embeddable-value-constraint-designer'].architect.build.configurations;
const initialBudget = (name) =>
  Number(configurations[name].budgets.find((budget) => budget.type === 'initial')?.maximumError);

let failed = false;

for (const [name, expected] of [
  ['production', RAW_LIMIT],
  ['host-fonts', HOST_FONTS_RAW_LIMIT],
]) {
  const configured = initialBudget(name);
  if (configured !== expected) {
    console.error(
      `  angular.json ${name} initial budget (${format(configured)}) disagrees with check-bundle-size.mjs (${format(expected)}).`,
    );
    failed = true;
  }
}

for (const { out, manifest: manifestPath } of BUNDLES) {
  console.log(`  ${basename(out)}`);
  const bundle = readFileSync(out);
  const manifest = readManifest(manifestPath);

  if (bundle.length !== manifest.bytes) {
    console.error(`  bundle is ${format(bundle.length)} but its manifest says ${format(manifest.bytes)}.`);
    console.error('  Run: npm run bundle');
    process.exit(1);
  }
  if (sha256(bundle) !== manifest.sha256) {
    console.error(`  bundle digest differs from ${basename(manifestPath)}.`);
    console.error('  Run: npm run bundle');
    process.exit(1);
  }

  const gzip = gzipSync(bundle, { level: 9 }).length;

  for (const [label, actual, limit] of [
    ['raw', bundle.length, LIMITS[out].raw],
    ['gzip-9', gzip, LIMITS[out].gzip],
  ]) {
    const headroom = limit - actual;
    if (headroom < 0) {
      console.error(`  ${label}: ${format(actual)} exceeds its ${format(limit)} ceiling by ${format(-headroom)}.`);
      failed = true;
    } else {
      console.log(`  ${label}: ${format(actual)}, ${format(headroom)} under the ceiling.`);
    }
  }
}

process.exit(failed ? 1 : 0);
