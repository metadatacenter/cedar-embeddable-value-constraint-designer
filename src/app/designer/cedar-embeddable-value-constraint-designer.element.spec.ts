import { TestBed } from '@angular/core/testing';
import { RegexPolicy } from 'cedar-model-typescript-library';
import { vi } from 'vitest';
import {
  CedarEmbeddableValueConstraintDesignerElementComponent,
  excludedTermSource,
} from './cedar-embeddable-value-constraint-designer.element';
import {
  newValueConstraintDraft,
  readValueConstraint,
  ValueConstraintDraft,
  valueConstraintToJson,
} from './model/value-constraint-draft';
import type { CevcdConfig, CevcdJsonObject, CevcdValueConstraintSummary } from '../cevcd-public-api';
import { cachedReferenceOutcome, clearReferenceIdentities } from './reference-identity';
import type { BranchConstraint, ClassConstraint } from '../search/constraint-set';
import { valueConstraintToYaml } from '../../testing/value-constraint-yaml';

describe('CedarEmbeddableValueConstraintDesignerElementComponent', () => {
  // Headless unit tests control worker completion. The browser tests run the model's real worker.
  afterEach(() => vi.restoreAllMocks());

  const createComponent = () => {
    const fixture = TestBed.createComponent(CedarEmbeddableValueConstraintDesignerElementComponent);
    fixture.detectChanges();
    return fixture;
  };

  it('authors and serializes text, numeric, temporal, duration, boolean, and controlled-term constraints', async () => {
    const fixture = createComponent();
    const comp = fixture.componentInstance;

    // Text
    comp.newArtifact('text');
    comp.onNameChange('Specimen code');
    comp.onNumberInput('minLength', '3');
    comp.onNumberInput('maxLength', '12');
    vi.spyOn(RegexPolicy.prototype, 'evaluate').mockResolvedValue('valid');
    comp.onTextField('regex', '^SP-[0-9]+$');
    expect(comp.validationReport.pendingValidation).toBe(true);
    expect(comp.canSave).toBe(false);
    expect(comp.currentArtifact).toBeNull();
    await expect.poll(() => comp.canSave).toBe(true);
    const textJson = comp.currentArtifact!;
    expect(textJson['@type']).toBe('https://schema.metadatacenter.org/core/ValueConstraint');
    expect(textJson['schema:name']).toBe('Specimen code');
    const textYaml = valueConstraintToYaml(comp.draft());
    expect(textYaml).toContain('type: value-constraint');
    expect(readValueConstraint(textYaml).regex).toBe('^SP-[0-9]+$');

    // Numeric
    comp.newArtifact('numeric');
    comp.onNameChange('Body weight');
    comp.onNumericDatatypeChange('xsd:decimal');
    comp.onTextField('minValue', '0');
    comp.onTextField('maxValue', '500');
    comp.onNumberInput('decimalPlaces', '1');
    comp.onTextField('unit', 'kg');
    expect(comp.canSave).toBe(true);
    expect(comp.validateArtifact(comp.currentArtifact!).canSave).toBe(true);

    // Temporal
    comp.newArtifact('temporal');
    comp.onNameChange('Visit timestamp');
    comp.onTemporalDatatypeChange('xsd:dateTime');
    comp.onTemporalGranularityChange('minute');
    comp.onTimezoneChange(true);
    expect(comp.canSave).toBe(true);

    // Duration
    comp.newArtifact('duration');
    comp.onNameChange('Study window');
    comp.onDurationEndpointChange('coarsestGranularity', 'day');
    comp.onDurationEndpointChange('finestGranularity', 'hour');
    comp.onDurationBoundChange('minValue', 'P1D');
    comp.onDurationBoundChange('maxValue', 'P30D');
    expect(comp.canSave).toBe(true);

    // Boolean
    comp.newArtifact('boolean');
    comp.onNameChange('Consent given');
    expect(comp.canSave).toBe(true);

    // Controlled term (embedded sibling picker)
    comp.newArtifact('iri');
    comp.onNameChange('Human diseases');
    expect(comp.canSave).toBe(false);
    comp.onControlledTermsSelected({
      constraints: [
        {
          sourceType: 'ontology',
          ontologyId: 'DOID',
          ontologyName: 'Human Disease Ontology',
          sourceSystem: 'bioportal',
          exclusions: ['http://purl.obolibrary.org/obo/DOID_4', 'http://purl.obolibrary.org/obo/DOID_4'],
        },
      ],
      actions: [],
    });
    expect(comp.canSave).toBe(true);
    // Per-ontology exclusions are retired on a standalone value constraint: the excluded term moves
    // to the top-level exclude list, and the ontology row keeps none.
    expect(comp.draft().controlledTermSet.constraints[0]).not.toHaveProperty('exclusions');
    expect(comp.draft().exclude.terms).toEqual([
      expect.objectContaining({ sourceType: 'ontology-term', sourceId: 'http://purl.obolibrary.org/obo/DOID_4' }),
    ]);
    expect(comp.excludeExpanded()).toBe(true);
    const iriJson = comp.currentArtifact!;
    const roundtripped = readValueConstraint(iriJson);
    expect(roundtripped.controlledTermSet.constraints[0]).toMatchObject({ sourceType: 'ontology', ontologyId: 'DOID' });
    expect(roundtripped.controlledTermSet.constraints[0]).not.toHaveProperty('exclusions');
    expect(roundtripped.exclude.terms[0]).toMatchObject({
      sourceType: 'ontology-term',
      sourceId: 'http://purl.obolibrary.org/obo/DOID_4',
    });
    comp.loadArtifact(iriJson);
    comp.removeExcludedTerm(0);
    expect(readValueConstraint(comp.currentArtifact!).exclude.terms).toEqual([]);
  });

  it('tracks branch operator and includeInactive edits as unsaved changes and keeps them through save and reload', () => {
    const fixture = createComponent();
    const comp = fixture.componentInstance;
    const branch = {
      sourceType: 'ontology-branch' as const,
      sourceId: 'NCIT',
      source: 'NCIT',
      branchRootId: 'http://ncicb.nci.nih.gov/xml/owl/EVS/Thesaurus.owl#C3262',
      branchRootName: 'Neoplasm',
      searchDepth: 0,
    };
    comp.loadArtifact(
      valueConstraintToJson({
        ...newValueConstraintDraft('iri'),
        name: 'Neoplasms',
        controlledTermSet: { constraints: [branch], actions: [] },
      }),
    );
    expect(comp.isDirty).toBe(false);
    const loaded = comp.draft().controlledTermSet.constraints[0] as BranchConstraint;
    expect(loaded.sourceType).toBe('ontology-branch');

    comp.onControlledTermsSelected({ constraints: [{ ...loaded, operator: 'descendant-leaf' }], actions: [] });
    expect(comp.isDirty).toBe(true);
    comp.onControlledTermsSelected({ constraints: [loaded], actions: [] });
    expect(comp.isDirty).toBe(false);

    comp.onControlledTermsSelected({
      constraints: [{ ...loaded, operator: 'descendant-of' }],
      actions: [],
      includeInactive: true,
    });
    expect(comp.isDirty).toBe(true);
    const saved = comp.currentArtifact!;
    expect((saved['_valueConstraints'] as Record<string, unknown>)['includeInactive']).toBe(true);

    comp.loadArtifact(saved);
    expect(comp.isDirty).toBe(false);
    expect(comp.draft().controlledTermSet.includeInactive).toBe(true);
    expect(comp.draft().controlledTermSet.constraints[0]).toMatchObject({ operator: 'descendant-of' });
    comp.loadArtifact(valueConstraintToYaml(comp.draft()));
    expect(comp.draft().controlledTermSet.includeInactive).toBe(true);
    expect(comp.draft().controlledTermSet.constraints[0]).toMatchObject({ operator: 'descendant-of' });

    // A set that admits inactive terms holds a rule, so leaving the family asks first and resets it.
    comp.onControlledTermsSelected({ constraints: [], actions: [], includeInactive: true });
    comp.requestFamilyChange('text');
    expect(comp.pendingFamilySwitch()).toBe('text');
    comp.confirmFamilySwitch();
    comp.requestFamilyChange('iri');
    expect(comp.draft().controlledTermSet.includeInactive).toBeUndefined();
  });

  it('confirms before switching datatype family when draft rules exist, and locks published revisions', () => {
    const fixture = createComponent();
    const comp = fixture.componentInstance;

    comp.newArtifact('text');
    comp.onNameChange('Code');
    comp.onNumberInput('minLength', '4');

    comp.requestFamilyChange('numeric');
    expect(comp.pendingFamilySwitch()).toBe('numeric');
    expect(comp.draft().family).toBe('text');

    comp.cancelFamilySwitch();
    expect(comp.pendingFamilySwitch()).toBeNull();
    expect(comp.draft().minLength).toBe(4);

    comp.requestFamilyChange('numeric');
    comp.confirmFamilySwitch();
    expect(comp.draft().family).toBe('numeric');
    expect(comp.draft().minLength).toBeNull();

    const publishedDraft = {
      ...newValueConstraintDraft('text'),
      id: 'https://repo.metadatacenter.org/value-constraints/11111111-1111-4111-8111-111111111111',
      name: 'Published code',
      version: '1.0.0',
      status: 'bibo:published' as const,
      minLength: 2,
    };
    comp.loadArtifact(valueConstraintToJson(publishedDraft) as CevcdJsonObject);
    expect(comp.locked()).toBe(true);
    expect(comp.canSave).toBe(false);
    comp.requestFamilyChange('boolean');
    expect(comp.draft().family).toBe('text');
  });

  it('supports annotations, YAML import, and language switching', () => {
    const fixture = createComponent();
    const comp = fixture.componentInstance;

    comp.language = 'hu-HU';
    expect(comp.language).toBe('hu');
    comp.language = 'en';
    expect(comp.language).toBe('en');

    comp.newArtifact('boolean');
    comp.onNameChange('Flag');
    comp.addAnnotation();
    comp.updateAnnotation(0, {
      name: 'http://www.w3.org/2000/01/rdf-schema#comment',
      kind: 'literal',
      value: 'Yes or no',
    });
    comp.addAnnotation();
    comp.updateAnnotation(1, { name: 'https://datacite.com/doi', kind: 'iri', value: 'https://doi.org/10.1234/abcd' });
    expect(comp.canSave).toBe(true);
    expect(comp.isDirty).toBe(true);
    expect(comp.draft().name).toBe('Flag');
    expect(comp.draft().annotations).toHaveLength(2);
    const annotated = comp.currentArtifact!;
    expect(annotated).toMatchObject({
      '@context': { _annotations: '@nest' },
      _annotations: {
        'http://www.w3.org/2000/01/rdf-schema#comment': { '@value': 'Yes or no' },
        'https://datacite.com/doi': { '@id': 'https://doi.org/10.1234/abcd' },
      },
    });
    expect(comp.validateArtifact(annotated).canSave).toBe(true);

    const sourceYaml = valueConstraintToYaml({
      ...newValueConstraintDraft('text'),
      name: 'Imported text',
      minLength: 5,
    });
    comp.loadArtifact(sourceYaml);
    expect(comp.draft().name).toBe('Imported text');
    expect(comp.draft().minLength).toBe(5);
  });

  it('validates standalone value constraint artifacts without SchemaArtifactValidator', () => {
    const fixture = createComponent();
    const comp = fixture.componentInstance;

    const validJson = valueConstraintToJson({
      ...newValueConstraintDraft('text'),
      name: 'Valid text constraint',
      minLength: 1,
    });
    expect(comp.validateArtifact(validJson)).toMatchObject({
      structurallyValid: true,
      canSave: true,
      valid: true,
      isValid: true,
      findings: [],
    });

    const missingName = { ...validJson, 'schema:name': '   ' };
    const missingNameVerdict = comp.validateArtifact(missingName);
    expect(missingNameVerdict).toMatchObject({
      canSave: false,
      valid: false,
      isValid: false,
    });
    expect(missingNameVerdict.findings.length).toBeGreaterThan(0);

    const invalid = comp.validateArtifact({ '@type': 'https://example.org/NotAValueConstraint' });
    expect(invalid.structurallyValid).toBe(false);
    expect(invalid.canSave).toBe(false);
  });

  describe('read-only presentation', () => {
    type Fixture = ReturnType<typeof createComponent>;

    const root = (fixture: Fixture) => fixture.nativeElement.shadowRoot as ShadowRoot;
    const text = (node: Element | null | undefined) => node?.textContent?.replace(/\s+/g, ' ').trim() ?? null;

    /** Loads a published revision built from a fresh draft of `family` with `overrides` applied. */
    const showPublished = (
      fixture: Fixture,
      family: ValueConstraintDraft['family'],
      overrides: Partial<ValueConstraintDraft> = {},
    ) => {
      const draft: ValueConstraintDraft = {
        ...newValueConstraintDraft(family),
        id: 'https://repo.metadatacenter.org/value-constraints/22222222-2222-4222-8222-222222222222',
        name: 'Published constraint',
        version: '1.0.0',
        status: 'bibo:published',
        ...overrides,
      };
      fixture.componentInstance.loadArtifact(valueConstraintToJson(draft));
      fixture.detectChanges();
    };

    /** The label and value of each entry in the read-only rule list, or null when there is none. */
    const ruleEntries = (fixture: Fixture) => {
      const list = root(fixture).querySelector('.vc-readonly-rules dl');
      return list ? [...list.querySelectorAll('dt')].map((term) => [text(term), text(term.nextElementSibling)]) : null;
    };
    const ruleNote = (fixture: Fixture) =>
      [...root(fixture).querySelectorAll('.vc-readonly-rules p')].map((paragraph) => text(paragraph));
    const identityEntries = (fixture: Fixture) =>
      [...root(fixture).querySelectorAll('.vc-panel dl.identity dt')].map((term) => [
        text(term),
        text(term.nextElementSibling),
      ]);
    const showTab = (fixture: Fixture, tab: 'rules' | 'annotations' | 'metadata' | 'version') => {
      fixture.componentInstance.activeTab.set(tab);
      fixture.detectChanges();
    };

    it('states the header as text and shows the active type as a badge instead of the switcher', () => {
      const fixture = createComponent();
      showPublished(fixture, 'text', { description: 'Codes assigned\nat intake.' });
      const shadow = root(fixture);

      expect(fixture.componentInstance.locked()).toBe(true);
      expect(shadow.querySelectorAll('textarea, input, select, fieldset')).toHaveLength(0);
      expect(text(shadow.querySelector('h2.vc-title'))).toBe('Published constraint');
      expect(shadow.querySelector('p.vc-description-text')?.textContent).toBe('Codes assigned\nat intake.');
      expect(text(shadow.querySelector('.vc-version-text'))).toBe('1.0.0');
      const status = shadow.querySelector('.publication-status');
      expect(status?.classList.contains('vc-badge')).toBe(true);
      expect(text(status)).toBe('Published');

      expect(shadow.querySelector('.vc-family-bar')).toBeNull();
      expect(shadow.querySelectorAll('.vc-family-btn')).toHaveLength(0);
      expect(text(shadow.querySelector('.vc-family-current .vc-badge'))).toBe('Text');

      expect([...shadow.querySelectorAll('[role=tab]')].map(text)).toEqual([
        'Constraint',
        'Annotations',
        'Metadata',
        'Version',
      ]);

      showPublished(fixture, 'text', { description: '' });
      expect(shadow.querySelector('.vc-description-text')).toBeNull();

      // A stored artifact always has a name. Only a new draft that a host locks can lack one.
      fixture.componentInstance.newArtifact('text');
      fixture.componentInstance.readOnly = true;
      fixture.detectChanges();
      expect(text(shadow.querySelector('h2.vc-title--untitled'))).toBe('Untitled value constraint');
    });

    it('lists only the text rules that are set', () => {
      const fixture = createComponent();
      showPublished(fixture, 'text', { minLength: 3, regex: '^SP-[0-9]+$' });
      expect(ruleEntries(fixture)).toEqual([
        ['Minimum length', '3'],
        ['Regular expression', '^SP-[0-9]+$'],
      ]);
      expect(text(root(fixture).querySelector('.vc-readonly-rules dd code'))).toBe('^SP-[0-9]+$');
      expect(ruleNote(fixture)).toEqual([]);

      showPublished(fixture, 'text');
      expect(ruleEntries(fixture)).toBeNull();
      expect(ruleNote(fixture)).toEqual(['No optional rules are set.']);
    });

    it('lists the exact numeric datatype and the numeric rules that are set', () => {
      const fixture = createComponent();
      showPublished(fixture, 'numeric', { minValue: '0', maxValue: '500', decimalPlaces: 1, unit: 'kg' });
      expect(ruleEntries(fixture)).toEqual([
        ['Datatype', 'xsd:decimal'],
        ['Minimum value', '0'],
        ['Maximum value', '500'],
        ['Decimal places', '1'],
        ['Unit of measure', 'kg'],
      ]);
      expect(text(root(fixture).querySelector('.vc-readonly-rules dd code'))).toBe('xsd:decimal');
      expect(ruleNote(fixture)).toEqual([]);

      showPublished(fixture, 'numeric', { datatype: 'xsd:int' });
      expect(ruleEntries(fixture)).toEqual([['Datatype', 'xsd:int']]);
      expect(ruleNote(fixture)).toEqual(['No optional rules are set.']);
    });

    it('names the temporal type with its ISO shape, its granularity, and a timezone only where one applies', () => {
      const fixture = createComponent();
      showPublished(fixture, 'temporal');
      expect(ruleEntries(fixture)).toEqual([
        ['Temporal type', 'Date (YYYY-MM-DD)'],
        ['Granularity', 'Day'],
      ]);
      expect(ruleNote(fixture)).toEqual([]);

      showPublished(fixture, 'temporal', { datatype: 'xsd:dateTime', granularity: 'minute', timezoneEnabled: true });
      expect(ruleEntries(fixture)).toEqual([
        ['Temporal type', 'Date and time (YYYY-MM-DDThh:mm:ss)'],
        ['Granularity', 'Minute'],
        ['Timezone', 'Enabled'],
      ]);

      showPublished(fixture, 'temporal', { datatype: 'xsd:time', granularity: 'second', timezoneEnabled: false });
      expect(ruleEntries(fixture)).toEqual([
        ['Temporal type', 'Time (hh:mm:ss)'],
        ['Granularity', 'Second'],
        ['Timezone', 'Disabled'],
      ]);

      showPublished(fixture, 'temporal', { datatype: 'xsd:dateTime', granularity: 'day', timezoneEnabled: null });
      expect(ruleEntries(fixture)).toEqual([
        ['Temporal type', 'Date and time (YYYY-MM-DDThh:mm:ss)'],
        ['Granularity', 'Day'],
      ]);
    });

    it('states duration bounds in words beside their ISO 8601 literals', () => {
      const fixture = createComponent();
      showPublished(fixture, 'duration', {
        coarsestGranularity: 'day',
        finestGranularity: 'hour',
        durationMin: 'P1D',
        durationMax: 'P1DT12H',
      });
      expect(ruleEntries(fixture)).toEqual([
        ['Coarsest granularity', 'Day'],
        ['Finest granularity', 'Hour'],
        ['Minimum duration', '1 day P1D'],
        ['Maximum duration', '1 day, 12 hours P1DT12H'],
      ]);
      expect([...root(fixture).querySelectorAll('.vc-readonly-rules dd code')].map(text)).toEqual(['P1D', 'P1DT12H']);

      // Every digit of a fractional second survives, written as the active language writes decimals.
      showPublished(fixture, 'duration', { durationMin: '-PT1.0005S' });
      expect(ruleEntries(fixture)).toEqual([['Minimum duration', 'minus 1.0005 seconds -PT1.0005S']]);
      fixture.componentInstance.language = 'hu';
      fixture.detectChanges();
      expect(ruleEntries(fixture)).toEqual([['Minimális időtartam', 'mínusz 1,0005 másodperc -PT1.0005S']]);
      fixture.componentInstance.language = 'en';

      showPublished(fixture, 'duration');
      expect(ruleEntries(fixture)).toBeNull();
      expect(ruleNote(fixture)).toEqual(['No optional rules are set.']);
    });

    it('falls back to the literal alone when a duration bound cannot be stated in the permitted units', () => {
      const fixture = createComponent();
      fixture.componentInstance.draft.set({
        ...newValueConstraintDraft('duration'),
        name: 'Stored window',
        status: 'bibo:published',
        finestGranularity: 'hour',
        durationMin: 'PT30M',
      });
      fixture.detectChanges();
      expect(ruleEntries(fixture)).toEqual([
        ['Finest granularity', 'Hour'],
        ['Minimum duration', 'PT30M'],
      ]);
      expect(text(root(fixture).querySelector('.vc-readonly-rules dd code'))).toBe('PT30M');
    });

    it('keeps the Boolean note beside the xsd:boolean datatype', () => {
      const fixture = createComponent();
      showPublished(fixture, 'boolean');
      expect(ruleEntries(fixture)).toEqual([['Datatype', 'xsd:boolean']]);
      expect(ruleNote(fixture)).toEqual([
        'This value constraint permits Boolean (true or false) values. A default value can be configured at the field level.',
      ]);
    });

    it('keeps the read-only constraint table for controlled terms', () => {
      const fixture = createComponent();
      showPublished(fixture, 'iri', {
        controlledTermSet: {
          constraints: [
            {
              sourceType: 'ontology',
              ontologyId: 'DOID',
              ontologyName: 'Human Disease Ontology',
              sourceSystem: 'bioportal',
            },
          ],
          actions: [],
        },
      });
      const shadow = root(fixture);
      expect(text(shadow.querySelector('.vc-family-current .vc-badge'))).toBe('Controlled term');
      expect(shadow.querySelector('.vc-readonly-rules')).toBeNull();
      const picker = shadow.querySelector('cetp-term-picker');
      expect(picker?.hasAttribute('cetp-read-only')).toBe(true);
      const pickerRoot = picker?.shadowRoot as ShadowRoot;
      expect(pickerRoot.querySelector('section.picker')).toBeNull();
      const table = pickerRoot.querySelector('cetp-constraint-table');
      expect(table?.querySelector('.constraint-row-actions')).toBeNull();
      expect(table?.textContent).toContain('Human Disease Ontology');
    });

    it('states the branch scope and the inactive-term policy in the published and preview tables', () => {
      for (const previewMode of [false, true]) {
        const fixture = createComponent();
        fixture.componentInstance.config = { previewMode };
        showPublished(fixture, 'iri', {
          controlledTermSet: {
            constraints: [
              {
                sourceType: 'ontology-branch',
                sourceId: 'NCIT',
                source: 'NCIT',
                branchRootId: 'http://ncicb.nci.nih.gov/xml/owl/EVS/Thesaurus.owl#C3262',
                branchRootName: 'Neoplasm',
                searchDepth: 2,
                operator: 'descendant-of',
              },
            ],
            actions: [],
            includeInactive: true,
          },
        });
        const pickerRoot = root(fixture).querySelector('cetp-term-picker')?.shadowRoot as ShadowRoot;
        const table = pickerRoot.querySelector('cetp-constraint-table')!;
        expect(text(table.querySelector('.constraint-scope'))).toBe('Descendants only');
        expect(text(table.querySelector('.include-inactive-pill'))).toBe('Includes retired / obsolete terms');
        expect(table.querySelector('.include-inactive input')).toBeNull();
        table.querySelector<HTMLButtonElement>('button.constraint-toggle')!.click();
        fixture.detectChanges();
        expect(table.querySelector('.scope-editor select')).toBeNull();
        expect(text(table.querySelector('.scope-editor'))).toBe('Descendants only (exclude root)');
      }
    });

    it('shows annotations, metadata and version as static entries', () => {
      const fixture = createComponent();
      showPublished(fixture, 'boolean', {
        schemaIdentifier: 'consent-flag',
        language: 'en',
        annotations: [
          { name: 'http://www.w3.org/2000/01/rdf-schema#comment', kind: 'literal', value: 'Yes or no' },
          { name: 'http://www.w3.org/2000/01/rdf-schema#seeAlso', kind: 'iri', value: 'https://example.org/consent' },
        ],
      });
      const shadow = root(fixture);

      showTab(fixture, 'annotations');
      expect(shadow.querySelectorAll('.vc-annotations :is(input, select, button)')).toHaveLength(0);
      expect(
        [...shadow.querySelectorAll('.vc-annotation-list dt')].map((term) => [
          text(term),
          text(term.nextElementSibling?.querySelector('.vc-badge')),
          text(term.nextElementSibling?.querySelector('.vc-annotation-value')),
        ]),
      ).toEqual([
        ['http://www.w3.org/2000/01/rdf-schema#comment', 'Literal text', 'Yes or no'],
        ['http://www.w3.org/2000/01/rdf-schema#seeAlso', 'IRI reference', 'https://example.org/consent'],
      ]);

      showTab(fixture, 'metadata');
      expect(shadow.querySelector('.vc-metadata-panel fieldset')).toBeNull();
      expect(identityEntries(fixture)).toEqual(
        expect.arrayContaining([
          ['Schema identifier', 'consent-flag'],
          ['Language', 'en'],
        ]),
      );

      showTab(fixture, 'version');
      expect(identityEntries(fixture)).toEqual([
        ['Version', '1.0.0'],
        ['Publication status', 'Published'],
      ]);

      showPublished(fixture, 'boolean');
      showTab(fixture, 'annotations');
      expect(shadow.querySelector('.vc-annotation-list')).toBeNull();
      expect(text(shadow.querySelector('.vc-annotations .vc-muted'))).toBe('No annotations recorded.');
      showTab(fixture, 'metadata');
      expect(identityEntries(fixture)).toEqual(
        expect.arrayContaining([
          ['Schema identifier', 'None'],
          ['Language', 'None'],
        ]),
      );
    });

    it('follows the readOnly property and leaves the editor unchanged when unlocked', () => {
      const fixture = createComponent();
      const comp = fixture.componentInstance;
      comp.newArtifact('numeric');
      comp.onNameChange('Body weight');
      fixture.detectChanges();
      const shadow = root(fixture);

      const readOnlySurfaces = '.vc-title, .vc-family-current, .vc-readonly-rules, .vc-annotation-list, .vc-badge';
      expect(shadow.querySelectorAll(readOnlySurfaces)).toHaveLength(0);
      expect(shadow.querySelector('#vc-name-input')).not.toBeNull();
      expect(shadow.querySelectorAll('.vc-family-btn')).toHaveLength(6);

      comp.readOnly = true;
      fixture.detectChanges();
      expect(comp.locked()).toBe(true);
      expect(comp.canSave).toBe(false);
      expect(shadow.querySelector('#vc-name-input')).toBeNull();
      expect(text(shadow.querySelector('h2.vc-title'))).toBe('Body weight');
      expect(text(shadow.querySelector('.publication-status'))).toBe('Draft');
      expect(ruleEntries(fixture)).toEqual([['Datatype', 'xsd:decimal']]);

      comp.readOnly = false;
      fixture.detectChanges();
      expect(shadow.querySelectorAll(readOnlySurfaces)).toHaveLength(0);
      expect((shadow.querySelector('#vc-name-input') as HTMLTextAreaElement).value).toBe('Body weight');
      expect(shadow.querySelectorAll('.vc-family-btn')).toHaveLength(6);
    });

    it('keeps the muted inspection summary for host findings', () => {
      const fixture = createComponent();
      showPublished(fixture, 'text', { minLength: 2 });
      fixture.componentInstance.validationFindings = [
        { location: '/minLength', message: 'The stored minimum is below the policy.', severity: 'warning' },
      ];
      fixture.detectChanges();
      const summary = root(fixture).querySelector('details.validation-summary');
      expect(summary?.classList.contains('validation-summary--readonly')).toBe(true);
      expect(text(summary?.querySelector('summary'))).toBe('Validation issues (1)');
      expect(text(summary?.querySelector('li'))).toContain('The stored minimum is below the policy.');
    });

    it('hides the identity header card and keeps the description in previewMode', () => {
      const fixture = createComponent();
      const comp = fixture.componentInstance;
      comp.config = { previewMode: true };
      showPublished(fixture, 'text', { minLength: 2, description: 'Short study code' });
      const shadow = root(fixture);

      expect(fixture.nativeElement.classList.contains('cevcd-preview-mode')).toBe(true);
      expect(shadow.querySelector('.vc-header-card')).toBeNull();
      expect(text(shadow.querySelector('.vc-preview-description'))).toBe('Short study code');

      showPublished(fixture, 'text', { minLength: 2, description: '' });
      expect(shadow.querySelector('.vc-preview-description')).toBeNull();
    });
  });
  describe('composition', () => {
    type Fixture = ReturnType<typeof createComponent>;
    const SELF = 'https://repo.metadatacenter.org/value-constraints/77777777-7777-4777-8777-777777777777';
    const TUMOURS = 'https://repo.metadatacenter.org/value-constraints/88888888-8888-4888-8888-888888888888';
    const BENIGN = 'https://repo.metadatacenter.org/value-constraints/99999999-9999-4999-8999-999999999999';
    const melanoma: ClassConstraint = {
      sourceType: 'ontology-term',
      sourceId: 'http://purl.obolibrary.org/obo/DOID_1909',
      sourceName: 'melanoma',
      label: 'melanoma',
      ontologyId: 'DOID',
      source: 'DOID',
      sourceSystem: 'bioportal',
      termType: 'OntologyClass',
    };
    const neoplasm: BranchConstraint = {
      sourceType: 'ontology-branch',
      sourceId: 'NCIT',
      source: 'NCIT',
      branchRootId: 'http://ncicb.nci.nih.gov/xml/owl/EVS/Thesaurus.owl#C3262',
      branchRootName: 'Neoplasm',
      searchDepth: 0,
    };

    const root = (fixture: Fixture) => fixture.nativeElement.shadowRoot as ShadowRoot;
    const text = (node: Element | null | undefined) => node?.textContent?.replace(/\s+/g, ' ').trim() ?? null;
    const texts = (fixture: Fixture, selector: string) => [...root(fixture).querySelectorAll(selector)].map(text);

    /** A saved, unpublished controlled-term draft with one branch, so it can be referenced and composed. */
    const savedDraft = (fixture: Fixture, overrides: Partial<ValueConstraintDraft> = {}) => {
      fixture.componentInstance.loadArtifact(
        valueConstraintToJson({
          ...newValueConstraintDraft('iri'),
          id: SELF,
          name: 'Neoplasms',
          controlledTermSet: { constraints: [neoplasm], actions: [] },
          ...overrides,
        }),
      );
      fixture.detectChanges();
    };

    it('keeps the flat editor uncluttered: two buttons and a closed Exclude line', () => {
      const fixture = createComponent();
      savedDraft(fixture);
      const shadow = root(fixture);
      expect(shadow.querySelectorAll('.vc-composition-part, .vc-intersection-card')).toHaveLength(0);
      expect(texts(fixture, '.vc-composition > .vc-composition-actions button')).toEqual([
        'Reference value constraint…',
        'Add intersection group…',
      ]);
      const exclude = shadow.querySelector<HTMLDetailsElement>('details.vc-exclude')!;
      expect(exclude.open).toBe(false);
      expect(text(exclude.querySelector('summary'))).toBe('Exclude terms or value constraints…');
      expect(shadow.querySelector('dialog')).toBeNull();
    });

    it('adds a reference by identifier and exact version, refuses a bad one, and removes it', () => {
      const fixture = createComponent();
      const comp = fixture.componentInstance;
      savedDraft(fixture);
      root(fixture).querySelector<HTMLButtonElement>('.vc-composition > .vc-composition-actions button')!.click();
      fixture.detectChanges();
      expect(comp.referenceTarget()).toEqual({ scope: 'include', group: null });
      const dialog = root(fixture).querySelector('dialog.vc-reference-dialog')!;
      expect(text(dialog.querySelector('h3'))).toBe('Reference a published value constraint');
      const inputs = dialog.querySelectorAll('input');
      expect([...inputs].map((input) => input.getAttribute('spellcheck'))).toEqual(['false', 'false']);

      for (const [id, version, message] of [
        [SELF, '1.0.0', 'A value constraint cannot reference itself.'],
        [TUMOURS, 'latest', 'Enter an exact version, such as 1.0.0.'],
        [
          'https://example.org/not-a-value-constraint',
          '1.0.0',
          expect.stringContaining('Enter a value constraint IRI'),
        ],
      ] as const) {
        comp.manualReferenceId.set(id);
        comp.manualReferenceVersion.set(version);
        comp.addManualReference();
        fixture.detectChanges();
        expect(text(dialog.querySelector('.ced-field-error'))).toEqual(message);
        expect(comp.draft().references).toEqual([]);
      }

      comp.manualReferenceId.set(TUMOURS);
      comp.manualReferenceVersion.set('1.2.0');
      comp.addManualReference();
      fixture.detectChanges();
      expect(comp.referenceTarget()).toBeNull();
      expect(comp.draft().references).toEqual([{ id: TUMOURS, version: '1.2.0' }]);
      expect(comp.isDirty).toBe(true);
      expect(comp.canSave).toBe(true);
      // With no host to read it from, the reference names its kind; its identifier is the tooltip.
      const name = root(fixture).querySelector('.vc-composition-part .vc-reference-name');
      expect(text(name)).toBe('Shared value constraint');
      expect(name?.getAttribute('title')).toBe(TUMOURS);
      expect(text(root(fixture).querySelector('.vc-composition-part .vc-reference-meta'))).toBe('1.2.0');
      expect(root(fixture).querySelector('.vc-composition-part cetp-icon[name="field-multi-list"]')).not.toBeNull();
      expect(root(fixture).querySelector('.vc-reference-open')).toBeNull();

      comp.openReferenceDialog({ scope: 'include', group: null });
      comp.manualReferenceId.set(TUMOURS);
      comp.manualReferenceVersion.set('1.2.0');
      expect(comp.addManualReference()).toBeUndefined();
      expect(comp.referenceErrorKey()).toBe('valueConstraint.composition.errors.duplicate');
      comp.closeReferenceDialog();
      fixture.detectChanges();

      const saved = comp.currentArtifact!;
      comp.loadArtifact(saved);
      fixture.detectChanges();
      expect(comp.isDirty).toBe(false);
      expect(comp.draft().references).toEqual([{ id: TUMOURS, version: '1.2.0' }]);

      root(fixture)
        .querySelector<HTMLButtonElement>('.vc-composition-part button[aria-label="Remove Shared value constraint"]')!
        .click();
      fixture.detectChanges();
      expect(comp.draft().references).toEqual([]);
      expect(comp.isDirty).toBe(true);
    });

    it("offers a host's search results, refusing drafts, other types and the value constraint itself", async () => {
      const fixture = createComponent();
      const comp = fixture.componentInstance;
      const queries: string[] = [];
      comp.config = {
        searchValueConstraints: (query) => {
          queries.push(query);
          return Promise.resolve([
            { id: TUMOURS, version: '1.0.0', name: 'Tumours', status: 'bibo:published', datatype: 'iri' },
            { id: BENIGN, version: '0.1.0', name: 'Benign draft', status: 'bibo:draft', datatype: 'iri' },
            { id: BENIGN, version: '1.0.0', name: 'Benign codes', status: 'bibo:published', datatype: 'xsd:string' },
            { id: SELF, version: '1.0.0', name: 'Neoplasms', status: 'bibo:published', datatype: 'iri' },
            {
              id: SELF.replace('https://repo', 'https://REPO'),
              version: '1.1.0',
              name: 'Neoplasms',
              status: 'bibo:published',
              datatype: 'iri',
            },
          ]);
        },
      };
      savedDraft(fixture);
      comp.openReferenceDialog({ scope: 'include', group: null });
      fixture.detectChanges();
      const dialog = root(fixture).querySelector('dialog.vc-reference-dialog')!;
      expect(dialog.querySelector('input[type=search]')?.getAttribute('spellcheck')).toBe('false');
      expect(dialog.querySelector('.vc-reference-manual')).toBeNull();
      comp.referenceQuery.set(' tumour ');
      await comp.runReferenceSearch();
      fixture.detectChanges();
      expect(queries).toEqual(['', 'tumour']);
      expect(comp.referenceResults().map((candidate) => candidate.unavailable)).toEqual([
        null,
        'notPublished',
        'notCoded',
        'selfReference',
        'selfReference',
      ]);
      expect(texts(fixture, '.vc-reference-reason')).toEqual([
        'Only a published revision can be referenced.',
        'Only a controlled-term value constraint can be referenced.',
        'A value constraint cannot reference itself.',
        'A value constraint cannot reference itself.',
      ]);
      const select = dialog.querySelectorAll<HTMLButtonElement>('.vc-reference-result button');
      expect(select).toHaveLength(1);
      expect(select[0]!.getAttribute('aria-label')).toBe('Select Tumours, version 1.0.0');
      select[0]!.click();
      fixture.detectChanges();
      expect(comp.draft().references).toEqual([
        { id: TUMOURS, version: '1.0.0', name: 'Tumours', status: 'bibo:published' },
      ]);
      expect(text(root(fixture).querySelector('.vc-composition-part .vc-reference-name'))).toBe('Tumours');
      expect(text(root(fixture).querySelector('.vc-composition-part .vc-reference-meta'))).toBe('1.0.0 · Published');

      comp.config = { searchValueConstraints: () => Promise.reject(new Error('offline')) };
      comp.openReferenceDialog({ scope: 'exclude', group: null });
      await comp.runReferenceSearch();
      fixture.detectChanges();
      expect(text(root(fixture).querySelector('.vc-reference-status'))).toBe('The search failed. Try again.');
    });

    it("reads a reloaded reference's name, description and status from the host once, and opens it", async () => {
      clearReferenceIdentities();
      const fixture = createComponent();
      const comp = fixture.componentInstance;
      const loads: string[] = [];
      const opened: string[] = [];
      const config: CevcdConfig = {
        loadValueConstraint: (id, version) => {
          loads.push(`${id}@${version}`);
          return Promise.resolve({
            id,
            version: version ?? '',
            name: 'Count (2018392v1)',
            description: 'Whole counts of specimens.',
            status: 'bibo:published',
            datatype: 'iri',
          });
        },
        openValueConstraint: (id) => opened.push(id),
      };
      comp.config = config;
      savedDraft(fixture, { references: [{ id: TUMOURS, version: '1.0.0' }] });
      const part = root(fixture).querySelector('.vc-composition-part')!;
      await vi.waitFor(() => {
        fixture.detectChanges();
        expect(text(part.querySelector('.vc-reference-name'))).toBe('Count (2018392v1)');
      });
      expect(part.querySelector('.vc-reference-name')?.getAttribute('title')).toBe(TUMOURS);
      expect(text(part.querySelector('.vc-reference-meta'))).toBe('1.0.0 · Published');
      expect(text(part.querySelector('.vc-reference-description'))).toBe('Whole counts of specimens.');
      const open = part.querySelector<HTMLButtonElement>('.vc-reference-open')!;
      expect(text(open)).toBe('');
      expect(open.getAttribute('aria-label')).toBe('Open the value constraint');
      expect(open.getAttribute('title')).toBe('Open the value constraint');
      expect(open.querySelector('cetp-icon[name="external"]')).not.toBeNull();
      open.click();
      expect(opened).toEqual([TUMOURS]);
      expect(comp.isDirty).toBe(false);

      // Another designer on the page reads the same revision from the cache.
      const other = createComponent();
      other.componentInstance.config = config;
      savedDraft(other, { references: [{ id: TUMOURS, version: '1.0.0' }] });
      await vi.waitFor(() => {
        other.detectChanges();
        expect(text(root(other).querySelector('.vc-reference-name'))).toBe('Count (2018392v1)');
      });
      expect(loads).toEqual([`${TUMOURS}@1.0.0`]);
    });

    it('keeps a late result for a revisited draft without putting it on the current reference', async () => {
      const fixture = createComponent();
      const ref = { id: TUMOURS, version: '1.0.0' };
      const next = { id: BENIGN, version: '2.0.0' };
      const first = { ...ref, name: 'First', description: 'Only on first' };
      let finish!: (summary: typeof first) => void;
      const pending = new Promise<typeof first>((resolve) => {
        finish = resolve;
      });
      const loader = vi.fn(async (id: string) => (id === ref.id ? pending : { ...next, name: 'Second' }));
      fixture.componentInstance.config = { loadValueConstraint: loader };
      savedDraft(fixture, { references: [ref] });
      await vi.waitFor(() => expect(loader).toHaveBeenCalledTimes(1));
      savedDraft(fixture, { references: [next] });
      await vi.waitFor(() => {
        fixture.detectChanges();
        expect(texts(fixture, '.vc-reference-name')).toEqual(['Second']);
      });
      finish(first);
      // Angular stability does not wait for the host loader's promise chain.
      await vi.waitFor(() => expect(cachedReferenceOutcome(loader, ref)).toMatchObject({ name: 'First' }));
      fixture.detectChanges();
      expect(texts(fixture, '.vc-reference-name')).toEqual(['Second']);
      expect(texts(fixture, '.vc-reference-description')).toEqual([]);
      savedDraft(fixture, { references: [ref] });
      expect(texts(fixture, '.vc-reference-name')).toEqual(['First']);
      expect(texts(fixture, '.vc-reference-description')).toEqual(['Only on first']);
      expect(loader).toHaveBeenCalledTimes(2);
    });

    it('forgets labels when a host replaces or removes its loader, including a late reply', async () => {
      const fixture = createComponent();
      const comp = fixture.componentInstance;
      const ref = { id: TUMOURS, version: '1.0.0' };
      const summary = { ...ref, name: 'Specimens', description: 'First host', status: 'bibo:published' };
      const label = async (expected: string) =>
        vi.waitFor(() => {
          fixture.detectChanges();
          expect(texts(fixture, '.vc-reference-name')).toEqual([expected]);
        });
      comp.config = { loadValueConstraint: async () => summary };
      savedDraft(fixture, { references: [ref] });
      await label('Specimens');
      comp.config = {};
      await label('Shared value constraint');
      expect(texts(fixture, '.vc-reference-description')).toEqual([]);

      let finish!: (value: typeof summary) => void;
      const pending = new Promise<typeof summary>((resolve) => {
        finish = resolve;
      });
      const waiting = vi.fn(() => pending);
      comp.config = { loadValueConstraint: waiting };
      fixture.detectChanges();
      await vi.waitFor(() => expect(waiting).toHaveBeenCalledWith(ref.id, ref.version));
      comp.config = {
        loadValueConstraint: () => Promise.reject(Object.assign(new Error('Forbidden'), { status: 403 })),
      };
      await label('Private value constraint');
      finish(summary);
      await fixture.whenStable();
      await label('Private value constraint');
      expect(texts(fixture, '.vc-reference-description')).toEqual([]);
      expect(comp.isDirty).toBe(false);
    });

    it('names a reference the host cannot read as private or shared, never by its identifier', async () => {
      for (const [failure, label] of [
        [() => Promise.reject(Object.assign(new Error('Forbidden'), { status: 403 })), 'Private value constraint'],
        [() => Promise.resolve(null), 'Shared value constraint'],
        [() => Promise.reject(new Error('offline')), 'Shared value constraint'],
      ] as const) {
        clearReferenceIdentities();
        const fixture = createComponent();
        fixture.componentInstance.config = { loadValueConstraint: failure };
        savedDraft(fixture, { references: [{ id: BENIGN, version: '2.0.0' }] });
        const name = root(fixture).querySelector('.vc-composition-part .vc-reference-name');
        await vi.waitFor(() => {
          fixture.detectChanges();
          expect(text(name)).toBe(label);
        });
        expect(name?.getAttribute('title')).toBe(BENIGN);
        expect(text(root(fixture).querySelector('.vc-reference-meta'))).toBe('2.0.0');
        expect(root(fixture).querySelector('.vc-reference-description')).toBeNull();
      }
    });

    it('opens the Exclude section for exclusions, and adds and removes excluded terms and references', () => {
      const fixture = createComponent();
      const comp = fixture.componentInstance;
      savedDraft(fixture);
      const details = () => root(fixture).querySelector<HTMLDetailsElement>('details.vc-exclude')!;

      details().open = true;
      details().dispatchEvent(new Event('toggle'));
      fixture.detectChanges();
      expect(comp.excludeExpanded()).toBe(true);
      expect(text(details().querySelector('.vc-muted'))).toBe('Nothing is excluded.');

      comp.openTermDialog({ scope: 'exclude', group: null });
      fixture.detectChanges();
      const termDialog = root(fixture).querySelector('dialog.vc-term-dialog')!;
      expect(text(termDialog.querySelector('h3'))).toBe('Choose excluded terms');
      const dialogPicker = termDialog.querySelector('cetp-term-picker')!;
      expect(dialogPicker.hasAttribute('cetp-inline')).toBe(false);
      comp.onTermDialogSelected({ constraints: [melanoma], actions: [] });
      fixture.detectChanges();
      expect(comp.termTarget()).toBeNull();
      expect(comp.draft().exclude.terms).toEqual([melanoma]);

      comp.openReferenceDialog({ scope: 'exclude', group: null });
      fixture.detectChanges();
      expect(text(root(fixture).querySelector('dialog.vc-reference-dialog h3'))).toBe(
        'Exclude a published value constraint',
      );
      comp.manualReferenceId.set(BENIGN);
      comp.manualReferenceVersion.set('2.0.0');
      comp.addManualReference();
      fixture.detectChanges();
      expect(text(details().querySelector('summary'))).toBe('Excluded terms and value constraints');
      expect(texts(fixture, 'details.vc-exclude .constraint-label')).toEqual(['melanoma']);
      expect(texts(fixture, 'details.vc-exclude .vc-operand-label')).toEqual(['Shared value constraint']);

      const saved = comp.currentArtifact!;
      expect((saved['_valueConstraints'] as Record<string, unknown>)['exclude']).toHaveLength(2);
      comp.newArtifact('iri');
      fixture.detectChanges();
      expect(details().open).toBe(false);
      comp.loadArtifact(saved);
      fixture.detectChanges();
      expect(comp.excludeExpanded()).toBe(true);
      expect(details().open).toBe(true);

      details()
        .querySelector<HTMLButtonElement>(
          'button[aria-label="Remove melanoma, IRI: http://purl.obolibrary.org/obo/DOID_1909, Source: DOID · BioPortal, Release: latest"]',
        )!
        .click();
      details().querySelector<HTMLButtonElement>('button[aria-label="Remove Shared value constraint"]')!.click();
      fixture.detectChanges();
      expect(comp.draft().exclude).toEqual({ terms: [], references: [], intersections: [] });
      expect(text(details().querySelector('summary'))).toBe('Exclude terms or value constraints…');
    });

    describe('the source and release of each excluded term', () => {
      const HASH_A = 'a'.repeat(64);
      const HASH_B = 'b'.repeat(64);
      const DOID_IRI = 'http://purl.obolibrary.org/obo/doid.owl';
      // Three exclusions of one label: a pinned release with every fact, a pin at another system, and the latest.
      const pinned: ClassConstraint = {
        ...melanoma,
        ontologyName: 'Human Disease Ontology',
        iri: DOID_IRI,
        version: { id: HASH_A, effectiveDate: '2026-06-01', declaredVersion: '2026-05-30' },
      };
      const elsewhere: ClassConstraint = { ...melanoma, sourceSystem: 'agroportal', version: { id: HASH_B } };
      const latest: ClassConstraint = { ...melanoma };

      const toggles = (scope: ParentNode) => [...scope.querySelectorAll<HTMLButtonElement>('.constraint-toggle')];
      /** Opens every collapsed row of the constraint tables under a scope. */
      const expandAll = (fixture: Fixture, scope: string) => {
        for (const within of root(fixture).querySelectorAll(scope)) {
          for (const toggle of toggles(within)) {
            if (toggle.getAttribute('aria-expanded') !== 'true') toggle.click();
          }
        }
        fixture.detectChanges();
      };
      /** Each row of the constraint tables under an element: its collapsed line, and the facts it shows now. */
      const tableRows = (within: ParentNode) =>
        [...within.querySelectorAll('cetp-constraint-table tbody tr:not(.constraint-details)')].map((row) => ({
          kind: text(row.querySelector('.constraint-kind')),
          label: text(row.querySelector('.constraint-label')),
          source: text(row.querySelector('.source-release'))?.replace(/\s*·\s*/g, ' · '),
          details: [...row.nextElementSibling!.querySelectorAll('dl.stored-details dt')].map((term) => [
            text(term),
            text(term.nextElementSibling),
          ]),
        }));
      /** The excluded terms under a scope, each expanded to the facts it stores. */
      const rows = (fixture: Fixture, scope: string) => {
        expandAll(fixture, scope);
        return [...root(fixture).querySelectorAll(scope)].flatMap((within) =>
          tableRows(within).map(({ kind, label, details }) => ({ kind, label, details })),
        );
      };
      const removeNames = (fixture: Fixture) =>
        [...root(fixture).querySelectorAll('details.vc-exclude .constraint-row-actions button')].map((button) =>
          button.getAttribute('aria-label'),
        );

      const pinnedDetails = [
        ['IRI', melanoma.sourceId],
        ['Source', 'DOID · BioPortal'],
        ['Ontology', 'Human Disease Ontology'],
        ['Ontology IRI', DOID_IRI],
        ['Release', '2026-05-30'],
        ['Effective date', '2026-06-01'],
        ['Content hash', HASH_A],
      ];
      const elsewhereDetails = [
        ['IRI', melanoma.sourceId],
        ['Source', 'DOID · agroportal'],
        ['Release', 'pinned'],
        ['Content hash', HASH_B],
      ];
      const latestDetails = [
        ['IRI', melanoma.sourceId],
        ['Source', 'DOID · BioPortal'],
        ['Release', 'latest'],
      ];
      const pinnedName = `Remove melanoma, IRI: ${melanoma.sourceId}, Source: DOID · BioPortal, Ontology: Human Disease Ontology, Ontology IRI: ${DOID_IRI}, Release: 2026-05-30, Effective date: 2026-06-01, Content hash: ${HASH_A}`;
      const elsewhereName = `Remove melanoma, IRI: ${melanoma.sourceId}, Source: DOID · agroportal, Release: pinned, Content hash: ${HASH_B}`;
      const latestName = `Remove melanoma, IRI: ${melanoma.sourceId}, Source: DOID · BioPortal, Release: latest`;

      /** An editable draft whose excluded terms were chosen in the dialog, as the picker gives them. */
      const excluding = (fixture: Fixture, terms: ClassConstraint[]) => {
        const comp = fixture.componentInstance;
        savedDraft(fixture);
        comp.openTermDialog({ scope: 'exclude', group: null });
        comp.onTermDialogSelected({ constraints: terms, actions: [] });
        fixture.detectChanges();
      };

      it('lists excluded terms as collapsed rows of the constraint table, under its own headings', () => {
        const fixture = createComponent();
        excluding(fixture, [pinned, elsewhere, latest]);
        const exclude = root(fixture).querySelector('details.vc-exclude')!;
        const tables = exclude.querySelectorAll('cetp-constraint-table');
        expect(tables).toHaveLength(1);
        expect([...tables[0]!.querySelectorAll('thead th')].map(text)).toEqual([
          'Constraint',
          'Source and release',
          'Remove',
        ]);
        // The Exclude section heads the table, which adds no heading, policy or search of its own.
        expect(tables[0]!.querySelector('h2')).toBeNull();
        expect(tables[0]!.querySelector('.include-inactive, .obsolete-warning, input, select')).toBeNull();
        expect(tables[0]!.querySelector('section')!.hasAttribute('aria-label')).toBe(false);

        // Each row starts collapsed: kind, label, then acronym, system, release and the short hash.
        expect(toggles(exclude).map((toggle) => toggle.getAttribute('aria-expanded'))).toEqual([
          'false',
          'false',
          'false',
        ]);
        expect(exclude.querySelector('dl')).toBeNull();
        expect(tableRows(exclude)).toEqual([
          { kind: 'term', label: 'melanoma', source: 'DOID · BioPortal · 2026-05-30 · aaaaaaaaaaaa', details: [] },
          { kind: 'term', label: 'melanoma', source: 'DOID · agroportal · pinned · bbbbbbbbbbbb', details: [] },
          { kind: 'term', label: 'melanoma', source: 'DOID · BioPortal · latest', details: [] },
        ]);
        expect(text(exclude.querySelector('tbody tr:nth-child(5) .source-release em'))).toBe('latest');
        expect(exclude.querySelector('code.hash')!.getAttribute('title')).toBe(HASH_A);
        expect(exclude.textContent).not.toContain(HASH_A);
        expect(exclude.querySelectorAll('.constraint-details:not([hidden])')).toHaveLength(0);
      });

      it('expands one row to the facts it stores and collapses it again, leaving the other rows closed', () => {
        const fixture = createComponent();
        excluding(fixture, [pinned, elsewhere, latest]);
        const exclude = root(fixture).querySelector('details.vc-exclude')!;
        toggles(exclude)[0]!.click();
        fixture.detectChanges();
        expect(toggles(exclude).map((toggle) => toggle.getAttribute('aria-expanded'))).toEqual([
          'true',
          'false',
          'false',
        ]);
        expect(tableRows(exclude).map((row) => row.details)).toEqual([pinnedDetails, [], []]);
        const facts = exclude.querySelector('.constraint-details:not([hidden])')!;
        expect(toggles(exclude)[0]!.getAttribute('aria-controls')).toBe(facts.id);

        toggles(exclude)[0]!.click();
        fixture.detectChanges();
        expect(tableRows(exclude).map((row) => row.details)).toEqual([[], [], []]);
        expect(exclude.querySelectorAll('.constraint-details:not([hidden])')).toHaveLength(0);
      });

      it('shows every fact a term states, the full release identifier and nothing it does not state', () => {
        const fixture = createComponent();
        excluding(fixture, [pinned, elsewhere, latest]);
        expect(rows(fixture, 'details.vc-exclude')).toEqual([
          { kind: 'term', label: 'melanoma', details: pinnedDetails },
          { kind: 'term', label: 'melanoma', details: elsewhereDetails },
          { kind: 'term', label: 'melanoma', details: latestDetails },
        ]);
        const shadow = root(fixture);
        // The latest release reads as the constraint table writes it, and no value is shortened.
        expect(text(shadow.querySelector('details.vc-exclude tbody tr:nth-child(6) dd em'))).toBe('latest');
        expect(shadow.querySelector('details.vc-exclude cetp-constraint-table')!.textContent).not.toContain('…');
        expect([...shadow.querySelectorAll('dd.stored-literal')].map((node) => node.textContent?.trim())).toEqual([
          melanoma.sourceId,
          DOID_IRI,
          HASH_A,
          melanoma.sourceId,
          HASH_B,
          melanoma.sourceId,
        ]);
      });

      it('names each Remove control by its source and release, and removes only that exclusion', () => {
        const fixture = createComponent();
        const comp = fixture.componentInstance;
        excluding(fixture, [pinned, elsewhere, latest]);
        expect(removeNames(fixture)).toEqual([pinnedName, elsewhereName, latestName]);

        root(fixture).querySelector<HTMLButtonElement>(`button[aria-label="${elsewhereName}"]`)!.click();
        fixture.detectChanges();
        expect(comp.draft().exclude.terms).toEqual([pinned, latest]);
        expect(removeNames(fixture)).toEqual([pinnedName, latestName]);
        expect(rows(fixture, 'details.vc-exclude').map((row) => row.details)).toEqual([pinnedDetails, latestDetails]);

        root(fixture).querySelector<HTMLButtonElement>(`button[aria-label="${latestName}"]`)!.click();
        fixture.detectChanges();
        expect(comp.draft().exclude.terms).toEqual([pinned]);
        expect(removeNames(fixture)).toEqual([pinnedName]);
        // The control is the constraint table's own, with its title.
        expect(
          root(fixture).querySelector('details.vc-exclude .constraint-row-actions button')?.getAttribute('title'),
        ).toBe('Remove constraint');

        // Removing the last term takes the table with it.
        root(fixture).querySelector<HTMLButtonElement>(`button[aria-label="${pinnedName}"]`)!.click();
        fixture.detectChanges();
        expect(comp.draft().exclude.terms).toEqual([]);
        expect(root(fixture).querySelector('details.vc-exclude cetp-constraint-table')).toBeNull();
      });

      it('keeps a row open when a row above it is removed', () => {
        const fixture = createComponent();
        const comp = fixture.componentInstance;
        excluding(fixture, [pinned, elsewhere, latest]);
        const exclude = root(fixture).querySelector('details.vc-exclude')!;
        toggles(exclude)[2]!.click();
        fixture.detectChanges();
        root(fixture).querySelector<HTMLButtonElement>(`button[aria-label="${pinnedName}"]`)!.click();
        fixture.detectChanges();
        expect(comp.draft().exclude.terms).toEqual([elsewhere, latest]);
        expect(tableRows(exclude).map((row) => row.details)).toEqual([[], latestDetails]);
      });

      it('states the source and release in the active language', () => {
        const fixture = createComponent();
        const comp = fixture.componentInstance;
        excluding(fixture, [pinned, elsewhere, latest]);
        comp.language = 'hu';
        fixture.detectChanges();
        expect(rows(fixture, 'details.vc-exclude').map((row) => row.details)).toEqual([
          [
            ['IRI-azonosító', melanoma.sourceId],
            ['Forrás', 'DOID · BioPortal'],
            ['Ontológia', 'Human Disease Ontology'],
            ['Ontológia IRI', DOID_IRI],
            ['Kiadás', '2026-05-30'],
            ['Hatálybalépés dátuma', '2026-06-01'],
            ['Tartalmi hash', HASH_A],
          ],
          [
            ['IRI-azonosító', melanoma.sourceId],
            ['Forrás', 'DOID · agroportal'],
            ['Kiadás', 'rögzített'],
            ['Tartalmi hash', HASH_B],
          ],
          [
            ['IRI-azonosító', melanoma.sourceId],
            ['Forrás', 'DOID · BioPortal'],
            ['Kiadás', 'legújabb'],
          ],
        ]);
        expect(removeNames(fixture)[2]).toBe(
          `melanoma, IRI-azonosító: ${melanoma.sourceId}, Forrás: DOID · BioPortal, Kiadás: legújabb eltávolítása`,
        );
        comp.language = 'en';
        fixture.detectChanges();
        expect(removeNames(fixture)[2]).toBe(latestName);
      });

      it('shows the same facts on a published revision, where the artifact keeps no ontology name', () => {
        for (const previewMode of [false, true]) {
          const fixture = createComponent();
          fixture.componentInstance.config = { previewMode };
          savedDraft(fixture, {
            status: 'bibo:published',
            version: '1.0.0',
            exclude: { terms: [pinned, elsewhere, latest], references: [], intersections: [] },
          });
          const readonly = root(fixture).querySelector('.vc-exclude-readonly')!;
          // The rows start collapsed under the table's two headings, with no Remove column.
          expect([...readonly.querySelectorAll('thead th')].map(text)).toEqual(['Constraint', 'Source and release']);
          expect(tableRows(readonly).map(({ source, details }) => ({ source, details }))).toEqual([
            { source: 'DOID · BioPortal · 2026-05-30 · aaaaaaaaaaaa', details: [] },
            { source: 'DOID · agroportal · pinned · bbbbbbbbbbbb', details: [] },
            { source: 'DOID · BioPortal · latest', details: [] },
          ]);
          expect(rows(fixture, '.vc-exclude-readonly')).toEqual([
            {
              kind: 'term',
              label: 'melanoma',
              details: pinnedDetails.filter(([label]) => label !== 'Ontology'),
            },
            { kind: 'term', label: 'melanoma', details: elsewhereDetails },
            { kind: 'term', label: 'melanoma', details: latestDetails },
          ]);
          // A published revision offers the disclosure of each row and no other control.
          expect(
            root(fixture).querySelectorAll('.vc-composition--readonly button:not(.constraint-toggle)'),
          ).toHaveLength(0);
          expect(toggles(readonly)).toHaveLength(3);
        }
      });

      it('states where an answer its own list defines comes from, and no BioPortal release', () => {
        const iri = 'https://repo.metadatacenter.org/cadsr/value-domains/2015151/codes/Alive';
        const cadsr: ClassConstraint = {
          sourceType: 'ontology-term',
          sourceId: iri,
          label: 'ALIVE',
          ontologyId: 'LOCAL',
          source: 'LOCAL',
          termType: 'Value',
        };
        const own: ClassConstraint = { ...cadsr, sourceId: 'https://example.org/values/other', label: 'Other' };
        const fixture = createComponent();
        excluding(fixture, [cadsr, own]);
        const exclude = root(fixture).querySelector('details.vc-exclude')!;
        expect(tableRows(exclude).map((row) => row.source)).toEqual(['caDSR', 'Defined in this list']);
        expect(rows(fixture, 'details.vc-exclude').map((row) => row.details)).toEqual([
          [
            ['IRI', iri],
            ['Source', 'caDSR'],
          ],
          [
            ['IRI', own.sourceId],
            ['Source', 'Defined in this list'],
          ],
        ]);
        expect(removeNames(fixture)[0]).toContain('Source: caDSR');
        expect(exclude.textContent).not.toMatch(/LOCAL|BioPortal|latest/);
      });

      it('reads the facts from the term alone, keeping a legacy source name and inventing nothing', () => {
        // A legacy class stores its source as a display string.
        expect(
          excludedTermSource({
            sourceType: 'ontology-term',
            sourceId: melanoma.sourceId,
            label: 'melanoma',
            ontologyId: 'Human Disease Ontology (DOID)',
          }),
        ).toEqual({
          termIri: melanoma.sourceId,
          acronym: 'DOID',
          system: 'BioPortal',
          ontologyName: 'Human Disease Ontology (DOID)',
          sourceIri: null,
          release: null,
        });
        // A term lifted from an ontology's exclusions has its IRI for a label, so the IRI is not repeated.
        const lifted: ClassConstraint = {
          sourceType: 'ontology-term',
          sourceId: melanoma.sourceId,
          sourceName: melanoma.sourceId,
          label: melanoma.sourceId,
          ontologyId: 'DOID',
          source: 'DOID',
        };
        expect(excludedTermSource(lifted)).toMatchObject({ termIri: null, acronym: 'DOID', system: 'BioPortal' });
        // An ontology names no term, and its name is already its label.
        expect(
          excludedTermSource({
            sourceType: 'ontology',
            ontologyId: 'DOID',
            ontologyName: 'Human Disease Ontology',
            uri: 'https://data.bioontology.org/ontologies/DOID',
          }),
        ).toEqual({
          termIri: null,
          acronym: 'DOID',
          system: 'BioPortal',
          ontologyName: null,
          sourceIri: null,
          release: null,
        });
        expect(excludedTermSource(neoplasm)).toMatchObject({ termIri: neoplasm.branchRootId, acronym: 'NCIT' });
        // A blank release identifier pins nothing, and a full one is kept exactly as stored.
        expect(excludedTermSource({ ...melanoma, version: { id: '  ' } }).release).toBeNull();
        expect(excludedTermSource(pinned).release).toEqual({
          id: HASH_A,
          declaredVersion: '2026-05-30',
          effectiveDate: '2026-06-01',
        });
      });

      it('leaves intersection operands and included terms as they were', () => {
        const fixture = createComponent();
        savedDraft(fixture, {
          intersections: [
            {
              of: [
                { kind: 'term', term: pinned },
                { kind: 'term', term: neoplasm },
              ],
            },
          ],
          exclude: { terms: [pinned], references: [], intersections: [] },
        });
        const card = root(fixture).querySelector('.vc-intersection-card')!;
        expect(card.querySelector('cetp-constraint-table')).toBeNull();
        expect([...card.querySelectorAll('.vc-operand-label')].map(text)).toEqual(['melanoma', 'Neoplasm']);
        expect(card.querySelector('button[aria-label="Remove melanoma"]')).not.toBeNull();
        // The one table outside the picker holds the excluded term.
        expect(root(fixture).querySelectorAll('cetp-constraint-table')).toHaveLength(1);
        expect(root(fixture).querySelector('details.vc-exclude cetp-constraint-table')).not.toBeNull();
      });

      it('shows the same facts for each term of an excluded intersection, editable and read-only', () => {
        const fixture = createComponent();
        const comp = fixture.componentInstance;
        savedDraft(fixture, {
          intersections: [
            {
              of: [
                { kind: 'term', term: pinned },
                { kind: 'term', term: neoplasm },
              ],
            },
          ],
          exclude: {
            terms: [],
            references: [],
            intersections: [
              {
                of: [
                  { kind: 'term', term: pinned },
                  { kind: 'term', term: elsewhere },
                  { kind: 'reference', reference: { id: BENIGN, version: '2.0.0' } },
                ],
              },
              {
                of: [
                  { kind: 'term', term: latest },
                  { kind: 'reference', reference: { id: TUMOURS, version: '1.0.0' } },
                ],
              },
            ],
          },
        });
        const shadow = root(fixture);
        /** Each excluded group's operands in order: the label, and the facts a term's expanded row states. */
        const groups = (scope: string) => {
          expandAll(fixture, scope);
          return [...shadow.querySelectorAll(`${scope} .vc-excluded-group`)].map((group) =>
            [...group.querySelectorAll('.vc-excluded-group-operands > .vc-operand')].flatMap((operand) =>
              operand.querySelector('cetp-constraint-table')
                ? tableRows(operand).map(({ label, details }) => ({ label, details }))
                : [{ label: text(operand.querySelector('.vc-operand-label')), details: [] }],
            ),
          );
        };
        // The stored artifact keeps no ontology name. A reference states no source of its own.
        const storedPinnedDetails = pinnedDetails.filter(([label]) => label !== 'Ontology');
        const reference = { label: 'Shared value constraint', details: [] };
        const first = [
          { label: 'melanoma', details: storedPinnedDetails },
          { label: 'melanoma', details: elsewhereDetails },
          reference,
        ];
        const second = [{ label: 'melanoma', details: latestDetails }, reference];

        const exclude = shadow.querySelector('details.vc-exclude')!;
        // The consecutive terms of a group share one table, whose rows start collapsed.
        expect(exclude.querySelectorAll('cetp-constraint-table')).toHaveLength(2);
        expect(tableRows(exclude).map(({ source, details }) => ({ source, details }))).toEqual([
          { source: 'DOID · BioPortal · 2026-05-30 · aaaaaaaaaaaa', details: [] },
          { source: 'DOID · agroportal · pinned · bbbbbbbbbbbb', details: [] },
          { source: 'DOID · BioPortal · latest', details: [] },
        ]);
        expect(groups('details.vc-exclude')).toEqual([first, second]);
        const controls = toggles(shadow.querySelector('details.vc-exclude')!).map((toggle) =>
          toggle.getAttribute('aria-controls'),
        );
        expect(new Set(controls).size).toBe(controls.length);
        expect(exclude.querySelector('.vc-operand-list')!.textContent).not.toContain('…');
        expect(text(exclude.querySelector('.vc-excluded-group:nth-child(2) dd em'))).toBe('latest');
        // Each group keeps its one Remove control, and its terms gain none of their own.
        const removes = () => [...shadow.querySelectorAll<HTMLButtonElement>('details.vc-exclude button.vc-icon-btn')];
        expect(removes()).toHaveLength(2);
        expect(removes().every((button) => button.parentElement!.classList.contains('vc-excluded-group-header'))).toBe(
          true,
        );
        expect(removes().map((button) => button.getAttribute('title'))).toEqual(['Remove', 'Remove']);
        expect(removes().map((button) => button.getAttribute('aria-label'))).toEqual([
          'Remove intersection group 1',
          'Remove intersection group 2',
        ]);
        expect(exclude.querySelectorAll('.constraint-row-actions')).toHaveLength(0);
        // The included group still shows a kind and a label for each term, on one line.
        const card = shadow.querySelector('.vc-intersection-card')!;
        expect(card.querySelector('cetp-constraint-table')).toBeNull();
        expect([...card.querySelectorAll('.vc-operand-label')].map(text)).toEqual(['melanoma', 'Neoplasm']);

        comp.readOnly = true;
        fixture.detectChanges();
        expect(shadow.querySelectorAll('.vc-exclude-readonly .constraint-toggle[aria-expanded="true"]')).toHaveLength(
          0,
        );
        expect(groups('.vc-exclude-readonly')).toEqual([first, second]);
        expect(text(shadow.querySelector('.vc-exclude-readonly .vc-excluded-group:nth-child(2) dd em'))).toBe('latest');
        expect(shadow.querySelectorAll('.vc-composition--readonly button:not(.constraint-toggle)')).toHaveLength(0);
        const includedGroup = shadow.querySelector('.vc-intersection-readonly')!;
        expect(includedGroup.querySelector('cetp-constraint-table')).toBeNull();
        expect([...includedGroup.querySelectorAll('.vc-operand-label')].map(text)).toEqual(['melanoma', 'Neoplasm']);

        // Removing the first group leaves the second with its facts.
        comp.readOnly = false;
        fixture.detectChanges();
        removes()[0]!.click();
        fixture.detectChanges();
        expect(comp.draft().exclude.intersections).toHaveLength(1);
        expect(groups('details.vc-exclude')).toEqual([second]);
      });
    });

    it('retains unapplied terms on native dialog cancel, then allows dismissal after undo', () => {
      const fixture = createComponent();
      const comp = fixture.componentInstance;
      savedDraft(fixture);
      comp.addIntersectionGroup();
      fixture.detectChanges();
      const dialog = root(fixture).querySelector('dialog.vc-term-dialog')!;
      const picker = dialog.querySelector('cetp-term-picker')!;
      picker.setAttribute('cetp-pending', '');
      expect(dialog.dispatchEvent(new Event('cancel', { cancelable: true }))).toBe(false);
      fixture.detectChanges();
      expect(comp.termTarget()).toEqual({ scope: 'include', group: 0 });
      expect(text(dialog.querySelector('[role=alertdialog] p'))).toBe(
        'The terms you changed for the intersection group have not been applied.',
      );
      dialog.querySelector<HTMLElement>('[role=alertdialog] .keep')!.click();
      fixture.detectChanges();
      expect(dialog.querySelector('[role=alertdialog]')).toBeNull();
      picker.removeAttribute('cetp-pending');
      dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
      expect(comp.termTarget()).toBeNull();
      expect(comp.draft().intersections).toEqual([]);
    });

    it('closes the term dialog from its close button, and asks first when terms have not been applied', () => {
      const fixture = createComponent();
      const comp = fixture.componentInstance;
      savedDraft(fixture);
      comp.openTermDialog({ scope: 'exclude', group: null });
      comp.onTermDialogSelected({ constraints: [melanoma], actions: [] });
      const dialog = () => root(fixture).querySelector('dialog.vc-term-dialog');
      const press = (selector: string) => {
        dialog()!.querySelector<HTMLElement>(selector)!.click();
        fixture.detectChanges();
      };

      comp.openTermDialog({ scope: 'exclude', group: null });
      fixture.detectChanges();
      expect(dialog()!.querySelector('.vc-term-dialog-close')!.getAttribute('aria-label')).toBe('Close');
      press('.vc-term-dialog-close');
      expect(dialog()).toBeNull();

      comp.openTermDialog({ scope: 'exclude', group: null });
      fixture.detectChanges();
      dialog()!.querySelector('cetp-term-picker')!.setAttribute('cetp-pending', '');
      press('.vc-term-dialog-close');
      expect(text(dialog()!.querySelector('[role=alertdialog] h4'))).toBe('Discard your changes?');
      expect(text(dialog()!.querySelector('[role=alertdialog] p'))).toBe(
        'The excluded terms you changed have not been applied.',
      );
      press('[role=alertdialog] .discard');
      expect(dialog()).toBeNull();
      expect(comp.draft().exclude.terms).toEqual([melanoma]);

      // The question does not wait for the next dialog.
      comp.openTermDialog({ scope: 'exclude', group: null });
      fixture.detectChanges();
      expect(dialog()!.querySelector('[role=alertdialog]')).toBeNull();
    });

    it('adds an intersection group, requires two operands, and removes operands and groups', () => {
      const fixture = createComponent();
      const comp = fixture.componentInstance;
      savedDraft(fixture);

      // A group the author adds and then chooses nothing for leaves again.
      comp.addIntersectionGroup();
      fixture.detectChanges();
      expect(comp.termTarget()).toEqual({ scope: 'include', group: 0 });
      expect(text(root(fixture).querySelector('dialog.vc-term-dialog h3'))).toBe(
        'Choose the terms of the intersection group',
      );
      comp.closeTermDialog();
      fixture.detectChanges();
      expect(comp.draft().intersections).toEqual([]);

      comp.addIntersectionGroup();
      comp.onTermDialogSelected({ constraints: [melanoma], actions: [] });
      fixture.detectChanges();
      expect(comp.draft().intersections).toEqual([{ of: [{ kind: 'term', term: melanoma }] }]);
      const card = () => root(fixture).querySelector('.vc-intersection-card')!;
      expect(card().getAttribute('aria-label')).toBe('Intersection group 1');
      expect(text(card().querySelector('.ced-field-error'))).toBe('An intersection group needs at least two operands.');
      expect(comp.canSave).toBe(false);
      expect(comp.validationReport.issues).toContainEqual(
        expect.objectContaining({ code: 'invalidComposition', shown: true }),
      );

      comp.openReferenceDialog({ scope: 'include', group: 0 });
      comp.manualReferenceId.set(TUMOURS);
      comp.manualReferenceVersion.set('1.0.0');
      comp.addManualReference();
      fixture.detectChanges();
      expect(card().querySelector('.ced-field-error')).toBeNull();
      expect(comp.canSave).toBe(true);
      const intersection = (
        comp.currentArtifact!['_valueConstraints'] as { values: Array<Record<string, unknown>> }
      ).values.find((entry) => entry['type'] === 'intersection')!;
      expect((intersection['of'] as Array<Record<string, unknown>>).map((operand) => operand['type'])).toEqual([
        'class',
        'reference',
      ]);

      // Choosing the group's terms again keeps its references.
      comp.openTermDialog({ scope: 'include', group: 0 });
      expect(comp.termDialogSet().constraints).toEqual([melanoma]);
      comp.onTermDialogSelected({ constraints: [melanoma, neoplasm], actions: [] });
      fixture.detectChanges();
      expect(comp.draft().intersections[0]!.of.map((operand) => operand.kind)).toEqual(['term', 'term', 'reference']);

      card().querySelector<HTMLButtonElement>('button[aria-label="Remove melanoma"]')!.click();
      fixture.detectChanges();
      expect(comp.draft().intersections[0]!.of).toHaveLength(2);
      [...card().querySelectorAll<HTMLButtonElement>('.vc-intersection-header button')]
        .find((button) => text(button) === 'Remove group')!
        .click();
      fixture.detectChanges();
      expect(comp.draft().intersections).toEqual([]);
      expect(root(fixture).querySelector('.vc-intersection-card')).toBeNull();
    });

    it('asks before a family switch drops a composition, and clears it on confirmation', () => {
      const fixture = createComponent();
      const comp = fixture.componentInstance;
      savedDraft(fixture, {
        controlledTermSet: { constraints: [], actions: [] },
        references: [{ id: TUMOURS, version: '1.0.0' }],
        exclude: { terms: [melanoma], references: [], intersections: [] },
      });
      comp.requestFamilyChange('text');
      expect(comp.pendingFamilySwitch()).toBe('text');
      comp.confirmFamilySwitch();
      comp.requestFamilyChange('iri');
      expect(comp.draft().references).toEqual([]);
      expect(comp.draft().exclude.terms).toEqual([]);
      expect(comp.excludeExpanded()).toBe(false);
    });

    it('shows a published composition as text: references with versions, groups and exclusions', () => {
      for (const previewMode of [false, true]) {
        const fixture = createComponent();
        const comp = fixture.componentInstance;
        comp.config = { previewMode };
        comp.loadArtifact(
          valueConstraintToJson({
            ...newValueConstraintDraft('iri'),
            id: SELF,
            name: 'Published composition',
            version: '1.0.0',
            status: 'bibo:published',
            references: [{ id: TUMOURS, version: '1.0.0' }],
            intersections: [
              {
                of: [
                  { kind: 'term', term: melanoma },
                  { kind: 'term', term: neoplasm },
                ],
              },
            ],
            exclude: {
              terms: [melanoma],
              references: [{ id: BENIGN, version: '2.0.0' }],
              intersections: [],
            },
          }),
        );
        fixture.detectChanges();
        const shadow = root(fixture);
        expect(comp.locked()).toBe(true);
        // No flat terms, so no empty table claiming there are no constraints.
        expect(shadow.querySelector('cetp-term-picker')).toBeNull();
        const readonly = shadow.querySelector('.vc-composition--readonly')!;
        // The excluded term's row discloses its stored facts. A published composition has no other control.
        expect(readonly.querySelectorAll('button:not(.constraint-toggle), input, details')).toHaveLength(0);
        expect(readonly.querySelectorAll('button.constraint-toggle')).toHaveLength(1);
        expect(shadow.querySelector('.vc-exclude')).toBeNull();
        expect(texts(fixture, '.vc-composition--readonly .vc-composition-heading')).toEqual([
          'Referenced value constraints',
          'All of:',
          'Excluding:',
        ]);
        expect(texts(fixture, '.vc-composition--readonly .vc-reference-meta')).toEqual(['1.0.0', '2.0.0']);
        expect(texts(fixture, '.vc-intersection-readonly .vc-operand-label')).toEqual(['melanoma', 'Neoplasm']);
        expect(texts(fixture, '.vc-exclude-readonly .constraint-label')).toEqual(['melanoma']);
        expect(texts(fixture, '.vc-exclude-readonly .vc-operand-label')).toEqual(['Shared value constraint']);
      }
    });

    it('keeps the table beside a published composition that has flat terms too', () => {
      const fixture = createComponent();
      savedDraft(fixture, {
        status: 'bibo:published',
        version: '1.0.0',
        exclude: { terms: [melanoma], references: [], intersections: [] },
      });
      const shadow = root(fixture);
      expect(shadow.querySelector('cetp-term-picker')?.hasAttribute('cetp-read-only')).toBe(true);
      expect(texts(fixture, '.vc-composition--readonly .vc-composition-heading')).toEqual(['Excluding:']);
    });
  });

  describe('drafts the model cannot take yet', () => {
    type Fixture = ReturnType<typeof createComponent>;
    const shadowOf = (fixture: Fixture) => fixture.nativeElement.shadowRoot as ShadowRoot;
    const select = (fixture: Fixture, selector: string) =>
      shadowOf(fixture).querySelector<HTMLSelectElement>(selector)!;
    const constraintsOf = (artifact: CevcdJsonObject | null) =>
      (artifact?.['_valueConstraints'] ?? {}) as Record<string, unknown>;
    const branch: BranchConstraint = {
      sourceType: 'ontology-branch',
      sourceId: 'NCIT',
      source: 'NCIT',
      branchRootId: 'http://ncicb.nci.nih.gov/xml/owl/EVS/Thesaurus.owl#C3262',
      branchRootName: 'Neoplasm',
      searchDepth: 0,
    };

    it('shows the option each select holds, whose options are drawn after the select, through edits and redraws', () => {
      const fixture = createComponent();
      const comp = fixture.componentInstance;
      const redraw = () => {
        comp.selectTab('annotations');
        fixture.detectChanges();
        comp.selectTab('rules');
        fixture.detectChanges();
        comp.readOnly = true;
        fixture.detectChanges();
        comp.readOnly = false;
        fixture.detectChanges();
      };

      comp.newArtifact('temporal');
      comp.onNameChange('Visit date');
      fixture.detectChanges();
      const granularity = () => select(fixture, 'cevcd-temporal-rules select[name="granularity"]');
      // Day is not the first option, so a select that fell back to its first would show Year.
      expect(granularity().options[0]?.value).toBe('year');
      expect(granularity().value).toBe('day');
      expect(constraintsOf(comp.currentArtifact)['granularity']).toBe('day');
      comp.onTemporalDatatypeChange('xsd:time');
      fixture.detectChanges();
      expect(granularity().value).toBe(comp.draft().granularity);
      expect(constraintsOf(comp.currentArtifact)['granularity']).toBe(granularity().value);
      expect(granularity().value).not.toBe(granularity().options[0]?.value);
      redraw();
      expect(granularity().value).toBe(comp.draft().granularity);

      comp.loadArtifact(
        valueConstraintToJson({ ...newValueConstraintDraft('numeric'), name: 'Count', datatype: 'xsd:int' }),
      );
      fixture.detectChanges();
      expect(select(fixture, '#vc-datatype').value).toBe('xsd:int');
      redraw();
      expect(select(fixture, '#vc-datatype').value).toBe('xsd:int');
      expect(constraintsOf(comp.currentArtifact)['datatype']).toBe('xsd:int');

      comp.newArtifact('duration');
      comp.onNameChange('Window');
      comp.onDurationEndpointChange('coarsestGranularity', 'day');
      comp.onDurationEndpointChange('finestGranularity', 'hour');
      fixture.detectChanges();
      redraw();
      expect(select(fixture, '#vc-coarsestGranularity').value).toBe('day');
      expect(select(fixture, '#vc-finestGranularity').value).toBe('hour');
      expect(constraintsOf(comp.currentArtifact)).toMatchObject({
        coarsestGranularity: 'day',
        finestGranularity: 'hour',
      });
      comp.onDurationEndpointChange('coarsestGranularity', '');
      fixture.detectChanges();
      expect(select(fixture, '#vc-coarsestGranularity').value).toBe('');
    });

    it('holds a cleared branch depth apart without throwing, keeps later edits and recovers', () => {
      const fixture = createComponent();
      const comp = fixture.componentInstance;
      comp.loadArtifact(
        valueConstraintToJson({
          ...newValueConstraintDraft('iri'),
          name: 'Neoplasms',
          controlledTermSet: { constraints: [branch], actions: [] },
        }),
      );
      fixture.detectChanges();
      const saved = comp.currentArtifact;
      const loaded = comp.draft().controlledTermSet.constraints[0] as BranchConstraint;
      const dirty: boolean[] = [];
      comp.dirtyChange.subscribe((value) => dirty.push(value));

      // The inline picker reports a cleared depth as NaN, which a JSON copy refuses.
      expect(() =>
        comp.onControlledTermsSelected({ constraints: [{ ...loaded, searchDepth: Number.NaN }], actions: [] }),
      ).not.toThrow();
      fixture.detectChanges();
      expect(comp.isDirty).toBe(true);
      expect(dirty.at(-1)).toBe(true);
      expect(comp.canSave).toBe(false);
      expect(comp.currentArtifact).toBeNull();
      expect(comp.validationReport.issues).toContainEqual(
        expect.objectContaining({ setting: 'controlledTerms', code: 'invalidControlledTerms', shown: true }),
      );
      // The draft itself keeps the last set the model could write.
      expect(comp.draft().controlledTermSet.constraints[0]).toMatchObject({ searchDepth: 0 });

      // A scope chosen while the depth is still empty is kept, and the edit outlives a change of tab.
      comp.onControlledTermsSelected({
        constraints: [{ ...loaded, searchDepth: Number.NaN, operator: 'descendant-leaf' }],
        actions: [],
      });
      comp.selectTab('metadata');
      fixture.detectChanges();
      comp.selectTab('rules');
      fixture.detectChanges();
      expect(comp.pickerConstraintSet().constraints[0]).toMatchObject({ operator: 'descendant-leaf' });
      expect(Number.isNaN((comp.pickerConstraintSet().constraints[0] as BranchConstraint).searchDepth)).toBe(true);
      expect(comp.canSave).toBe(false);

      comp.onControlledTermsSelected({
        constraints: [{ ...loaded, searchDepth: 3, operator: 'descendant-leaf' }],
        actions: [],
      });
      fixture.detectChanges();
      expect(comp.canSave).toBe(true);
      expect(comp.invalidTermSet()).toBeNull();
      expect((constraintsOf(comp.currentArtifact)['values'] as Record<string, unknown>[])[0]).toMatchObject({
        type: 'branch',
        termMaxDepth: 3,
        operator: 'descendant-leaf',
      });

      // Put back as it was loaded, the draft is clean again.
      comp.onControlledTermsSelected({ constraints: [loaded], actions: [] });
      expect(comp.isDirty).toBe(false);
      expect(comp.currentArtifact).toEqual(saved);
    });

    it('asks before a switch of type discards a pending invalid duration, and withdraws the question when locked', () => {
      const fixture = createComponent();
      const comp = fixture.componentInstance;
      comp.newArtifact('duration');
      comp.onNameChange('Window');
      comp.setDurationDraft('minValue', JSON.stringify({ parts: { day: 'x' }, negative: false }));
      fixture.detectChanges();
      expect(comp.isDirty).toBe(true);

      comp.requestFamilyChange('text');
      expect(comp.pendingFamilySwitch()).toBe('text');
      comp.cancelFamilySwitch();
      expect(comp.draft().family).toBe('duration');
      expect(comp.durationDrafts().minValue).toBeDefined();

      comp.requestFamilyChange('text');
      expect(comp.pendingFamilySwitch()).toBe('text');
      comp.readOnly = true;
      fixture.detectChanges();
      expect(comp.pendingFamilySwitch()).toBeNull();
      expect(shadowOf(fixture).querySelector('dialog')).toBeNull();
      comp.pendingFamilySwitch.set('text');
      comp.confirmFamilySwitch();
      expect(comp.draft().family).toBe('duration');
      expect(comp.durationDrafts().minValue).toBeDefined();

      comp.readOnly = false;
      comp.requestFamilyChange('text');
      comp.confirmFamilySwitch();
      expect(comp.draft().family).toBe('text');
      expect(comp.durationDrafts()).toEqual({});
    });

    it('keeps controlled terms in the order the artifact states them, through reading, editing and writing', () => {
      const fixture = createComponent();
      const comp = fixture.componentInstance;
      const yaml = [
        'type: value-constraint',
        'name: "Mixed"',
        'status: draft',
        'version: 0.0.1',
        'modelVersion: 1.7.0',
        'datatype: iri',
        'values:',
        '  - type: term',
        '    vocabulary:',
        '      system: "bioportal"',
        '      acronym: "DOID"',
        '    termIri: "http://purl.obolibrary.org/obo/DOID_4"',
        '    termLabel: "disease"',
        '  - type: branch',
        '    vocabulary:',
        '      system: "bioportal"',
        '      acronym: "DOID"',
        '      name: "DOID"',
        '    termBaseIri: "http://purl.obolibrary.org/obo/DOID_162"',
        '    termBaseLabel: "cancer"',
        '    termMaxDepth: 0',
        '',
      ].join('\n');
      comp.loadArtifact(yaml);
      const kinds = () => comp.draft().controlledTermSet.constraints.map((entry) => entry.sourceType);
      const written = () =>
        (constraintsOf(comp.currentArtifact)['values'] as Record<string, unknown>[]).map((entry) => entry['type']);
      expect(kinds()).toEqual(['ontology-term', 'ontology-branch']);
      expect(comp.isDirty).toBe(false);
      expect(written()).toEqual(['class', 'branch']);

      const [term, cancer] = comp.draft().controlledTermSet.constraints;
      comp.onControlledTermsSelected({
        constraints: [term!, { ...(cancer as BranchConstraint), operator: 'descendant-of' }],
        actions: [],
      });
      expect(written()).toEqual(['class', 'branch']);
      comp.loadArtifact(comp.currentArtifact!);
      expect(kinds()).toEqual(['ontology-term', 'ontology-branch']);
      comp.loadArtifact(valueConstraintToYaml(comp.draft()));
      expect(written()).toEqual(['class', 'branch']);
    });
  });

  describe('validation feedback', () => {
    type Fixture = ReturnType<typeof createComponent>;
    const shadowOf = (fixture: Fixture) => fixture.nativeElement.shadowRoot as ShadowRoot;
    const words = (node: Element | null | undefined) => node?.textContent?.replace(/\s+/g, ' ').trim() ?? null;
    const settle = async (fixture: Fixture) => {
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
    };
    const focused = (fixture: Fixture) => shadowOf(fixture).activeElement;

    it('marks the annotation control at fault, its tab and its summary line, and reveals it from the summary', async () => {
      const fixture = createComponent();
      const comp = fixture.componentInstance;
      comp.newArtifact('boolean');
      comp.onNameChange('Flag');
      comp.addAnnotation();
      comp.updateAnnotation(0, { name: 'http://www.w3.org/2000/01/rdf-schema#comment', value: 'Yes' });
      comp.addAnnotation();
      comp.updateAnnotation(1, {
        name: 'http://www.w3.org/2000/01/rdf-schema#seeAlso',
        kind: 'iri',
        value: 'not an iri',
      });
      fixture.detectChanges();
      const shadow = shadowOf(fixture);

      expect(comp.validationReport.issues).toEqual([
        expect.objectContaining({ setting: 'annotation-1-value', tab: 'annotations', label: 'Annotation 2 value' }),
      ]);
      const annotationsTab = shadow.querySelector('#vc-tab-annotations')!;
      expect(annotationsTab.classList.contains('has-errors')).toBe(true);
      expect(annotationsTab.getAttribute('aria-description')).toBe('Contains errors');
      expect(shadow.querySelector('#vc-tab-rules')!.classList.contains('has-errors')).toBe(false);
      const line = shadow.querySelector<HTMLButtonElement>('details.validation-summary li button')!;
      expect(words(line)).toBe('Annotation 2 value: Annotation value must be a valid IRI.');

      line.click();
      await settle(fixture);
      expect(comp.activeTab()).toBe('annotations');
      const value = shadow.querySelector<HTMLInputElement>('#vc-annotation-1-value')!;
      expect(focused(fixture)).toBe(value);
      expect(value.getAttribute('aria-invalid')).toBe('true');
      const message = shadow.querySelector(`#${value.getAttribute('aria-describedby')}`);
      expect(words(message)).toBe('Annotation value must be a valid IRI.');
      expect(shadow.querySelector('#vc-annotation-0-value')!.hasAttribute('aria-invalid')).toBe(false);
    });

    it.each([
      ['rdfs:comment', 'Annotation property must be an absolute IRI.', 'nameIri'],
      ['ex:note', 'Annotation property must be an absolute IRI.', 'nameIri'],
      ['note', 'Annotation property must be an absolute IRI.', 'nameIri'],
      ['relative/path', 'Annotation property must be an absolute IRI.', 'nameIri'],
      ['_:b0', 'Annotation property must be an absolute IRI.', 'nameIri'],
      ['  ', 'Each annotation needs a name.', 'nameRequired'],
    ])('refuses the annotation property %j at its input until it is an absolute IRI', async (name, message, code) => {
      const fixture = createComponent();
      const comp = fixture.componentInstance;
      comp.newArtifact('boolean');
      comp.onNameChange('Flag');
      comp.selectTab('annotations');
      comp.addAnnotation();
      comp.updateAnnotation(0, { name: 'https://example.org/note', value: 'Yes' });
      await settle(fixture);
      const shadow = shadowOf(fixture);
      const property = shadow.querySelector<HTMLInputElement>('#vc-annotation-0-name')!;
      expect(property.hasAttribute('aria-invalid')).toBe(false);
      expect(shadow.querySelector('#vc-annotation-0-name-error')).toBeNull();
      expect(comp.canSave).toBe(true);

      const type = (value: string) => {
        property.value = value;
        property.dispatchEvent(new Event('input'));
        fixture.detectChanges();
      };
      type(name);
      expect(comp.validationReport.issues).toEqual([
        expect.objectContaining({
          setting: 'annotation-0-name',
          tab: 'annotations',
          label: 'Annotation 1 property',
          code,
          message,
        }),
      ]);
      expect(comp.canSave).toBe(false);
      expect(comp.currentArtifact).toBeNull();
      expect(property.getAttribute('aria-invalid')).toBe('true');
      expect(property.getAttribute('aria-describedby')).toBe('vc-annotation-0-name-error');
      expect(words(shadow.querySelector('#vc-annotation-0-name-error'))).toBe(message);
      expect(shadow.querySelector('#vc-annotation-0-value')!.hasAttribute('aria-invalid')).toBe(false);

      comp.selectTab('version');
      fixture.detectChanges();
      shadow.querySelector<HTMLButtonElement>('details.validation-summary li button')!.click();
      await settle(fixture);
      expect(comp.activeTab()).toBe('annotations');
      expect(focused(fixture)).toBe(shadow.querySelector('#vc-annotation-0-name'));

      comp.updateAnnotation(0, { name: 'https://example.org/note' });
      fixture.detectChanges();
      expect(comp.validationReport.issues).toEqual([]);
      expect(comp.canSave).toBe(true);
      expect(shadow.querySelector('#vc-annotation-0-name-error')).toBeNull();
    });

    it('asks for an absolute property IRI in both languages, in the row it has always had', () => {
      const fixture = createComponent();
      const comp = fixture.componentInstance;
      comp.newArtifact('boolean');
      comp.addAnnotation();
      comp.updateAnnotation(0, { name: 'note', value: 'Yes' });
      comp.selectTab('annotations');
      const shadow = shadowOf(fixture);
      for (const [language, label, error] of [
        ['en', 'Property IRI', 'Annotation property must be an absolute IRI.'],
        ['hu', 'Tulajdonság IRI', 'Az annotáció tulajdonságának abszolút IRI-nek kell lennie.'],
      ] as const) {
        comp.language = language;
        fixture.detectChanges();
        const row = shadow.querySelector('.vc-annotation-row')!;
        expect([...row.children].map((control) => control.tagName)).toEqual(['INPUT', 'SELECT', 'INPUT', 'BUTTON']);
        const property = row.querySelector('input')!;
        expect(property.getAttribute('aria-label')).toBe(label);
        expect(property.placeholder).toBe('https://example.org/property');
        expect(words(shadow.querySelector('#vc-annotation-0-name-error'))).toBe(error);
      }
    });

    it('states rule problems at their control in the active language, never as the model exception', () => {
      const fixture = createComponent();
      const comp = fixture.componentInstance;
      comp.language = 'hu';
      comp.newArtifact('numeric');
      comp.onNameChange('Súly');
      comp.onTextField('minValue', 'sok');
      fixture.detectChanges();
      const shadow = shadowOf(fixture);
      expect(comp.validationReport.issues).toEqual([
        expect.objectContaining({
          setting: 'minValue',
          label: 'Minimális érték',
          message: 'Adjon meg egy számot tizedesponttal, például 12 vagy 0.5.',
        }),
      ]);
      const min = shadow.querySelector<HTMLInputElement>('#vc-minValue')!;
      expect(min.getAttribute('aria-invalid')).toBe('true');
      expect(words(shadow.querySelector('#vc-minValue-error'))).toBe(
        'Adjon meg egy számot tizedesponttal, például 12 vagy 0.5.',
      );
      expect(shadow.querySelector('#vc-maxValue')!.hasAttribute('aria-invalid')).toBe(false);

      comp.onTextField('minValue', '1.5');
      comp.onNumericDatatypeChange('xsd:int');
      fixture.detectChanges();
      // The model refuses a fractional bound on an integer type in English; the designer says it in Hungarian.
      expect(comp.validationReport.issues).toEqual([
        expect.objectContaining({
          setting: 'minValue',
          message: 'Ez az érték nem felel meg a kiválasztott értékmegkötés-típusnak.',
        }),
      ]);

      comp.newArtifact('text');
      comp.onNameChange('Kód');
      comp.onNumberInput('minLength', '5');
      comp.onNumberInput('maxLength', '2');
      fixture.detectChanges();
      expect(comp.validationReport.issues).toEqual([
        expect.objectContaining({
          setting: 'maxLength',
          label: 'Maximális hossz',
          message: 'A maximális hossz nem lehet kisebb a minimális hossznál.',
        }),
      ]);
      expect(shadow.querySelector('#vc-tab-rules')!.classList.contains('has-errors')).toBe(true);
      comp.onNumberInput('maxLength', '9');
      fixture.detectChanges();
      expect(comp.validationReport.issues).toEqual([]);
      expect(shadow.querySelector('#vc-tab-rules')!.classList.contains('has-errors')).toBe(false);
    });

    it('opens the control a host finding names by its JSON Pointer, and refuses a location it has none for', async () => {
      const fixture = createComponent();
      const comp = fixture.componentInstance;
      comp.newArtifact('numeric');
      comp.onNameChange('Weight');
      comp.addAnnotation();
      comp.updateAnnotation(0, { name: 'http://www.w3.org/2000/01/rdf-schema#comment', value: 'Mass' });
      fixture.detectChanges();
      const shadow = shadowOf(fixture);

      expect(comp.revealValidationFinding('/schema:identifier')).toBe(true);
      await settle(fixture);
      expect(comp.activeTab()).toBe('metadata');
      expect(focused(fixture)).toBe(shadow.querySelector('#vc-schemaIdentifier'));

      const annotationValue = '/_annotations/http:~1~1www.w3.org~12000~101~1rdf-schema#comment/@value';
      expect(comp.revealValidationFinding(annotationValue)).toBe(true);
      await settle(fixture);
      expect(comp.activeTab()).toBe('annotations');
      expect(focused(fixture)).toBe(shadow.querySelector('#vc-annotation-0-value'));

      comp.selectTab('rules');
      expect(comp.revealValidationFinding('/@context/_annotations')).toBe(true);
      await settle(fixture);
      expect(comp.activeTab()).toBe('annotations');
      expect(focused(fixture)).toBe(shadow.querySelector('#vc-annotation-0-name'));

      expect(comp.revealValidationFinding('/_valueConstraints/minValue')).toBe(true);
      await settle(fixture);
      expect(comp.activeTab()).toBe('rules');
      expect(focused(fixture)).toBe(shadow.querySelector('#vc-minValue'));

      comp.selectTab('version');
      fixture.detectChanges();
      for (const unknown of ['/properties/x', '/_valueConstraints/regex', 'schema:identifier', '', '/']) {
        expect(comp.revealValidationFinding(unknown)).toBe(false);
      }
      expect(comp.activeTab()).toBe('version');

      comp.validationFindings = [
        { location: '/schema:identifier', message: 'The identifier is taken.', severity: 'error' },
        { location: '/properties/x', message: 'Unknown.', severity: 'error' },
      ];
      fixture.detectChanges();
      const [identifier, unknown] = comp.validationReport.issues;
      expect(identifier).toMatchObject({ setting: 'schemaIdentifier', tab: 'metadata', unmapped: false });
      expect(unknown).toMatchObject({ setting: 'host', unmapped: true });
      expect(shadow.querySelector('#vc-tab-metadata')!.classList.contains('has-errors')).toBe(true);
      const items = [...shadow.querySelectorAll('details.validation-summary li')];
      expect(items.map((item) => item.firstElementChild?.tagName)).toEqual(['BUTTON', 'SPAN']);
      expect(words(items[1])).toBe('/properties/x: Unknown.');
      items[0]!.querySelector('button')!.click();
      await settle(fixture);
      const input = shadow.querySelector('#vc-schemaIdentifier')!;
      expect(focused(fixture)).toBe(input);
      expect(input.getAttribute('aria-invalid')).toBe('true');
      expect(words(shadow.querySelector('#vc-schemaIdentifier-error'))).toBe('The identifier is taken.');
    });

    it('does not mark an untouched name before the author leaves it', () => {
      const fixture = createComponent();
      const comp = fixture.componentInstance;
      comp.newArtifact('text');
      fixture.detectChanges();
      const shadow = shadowOf(fixture);
      expect(shadow.querySelector('#vc-name-input')!.hasAttribute('aria-invalid')).toBe(false);
      expect(shadow.querySelector('details.validation-summary')).toBeNull();
      expect(shadow.querySelector('#vc-tab-rules')!.classList.contains('has-errors')).toBe(false);
      comp.nameTouched.set(true);
      fixture.detectChanges();
      expect(shadow.querySelector('#vc-name-input')!.getAttribute('aria-invalid')).toBe('true');
      // The name sits above the tabs, so no tab claims its error.
      expect(shadow.querySelector('#vc-tab-rules')!.classList.contains('has-errors')).toBe(false);
    });

    it('summarizes a host warning as a warning that leaves saving open, and counts errors and warnings apart', () => {
      const fixture = createComponent();
      const comp = fixture.componentInstance;
      comp.newArtifact('text');
      comp.onNameChange('Code');
      comp.validationFindings = [
        { location: '/_valueConstraints/minLength', message: 'Short codes are discouraged.', severity: 'warning' },
      ];
      fixture.detectChanges();
      const shadow = shadowOf(fixture);
      expect(comp.canSave).toBe(true);
      let summaries = [...shadow.querySelectorAll('details.validation-summary')];
      expect(summaries).toHaveLength(1);
      expect(summaries[0]!.classList.contains('validation-summary--warning')).toBe(true);
      expect(words(summaries[0]!.querySelector('summary'))).toBe('1 warning — warnings do not block saving');
      // A warning marks neither its control nor its tab invalid.
      expect(shadow.querySelector('#vc-minLength')!.hasAttribute('aria-invalid')).toBe(false);
      expect(shadow.querySelector('#vc-tab-rules')!.classList.contains('has-errors')).toBe(false);

      comp.validationFindings = [
        { location: '/_valueConstraints/minLength', message: 'Short codes are discouraged.', severity: 'warning' },
        { location: '/_valueConstraints/regex', message: 'Use a stricter pattern.', severity: 'warning' },
        { location: '/schema:name', message: 'The name is taken.', severity: 'error' },
      ];
      fixture.detectChanges();
      expect(comp.canSave).toBe(false);
      summaries = [...shadow.querySelectorAll('details.validation-summary')];
      expect(summaries.map((summary) => words(summary.querySelector('summary')))).toEqual([
        '1 error — fix before saving',
        '2 warnings — warnings do not block saving',
      ]);
      expect(summaries.map((summary) => summary.querySelectorAll('li').length)).toEqual([1, 2]);
      expect(words(shadow.querySelector('#vc-name-error'))).toBe('The name is taken.');

      comp.language = 'hu';
      comp.validationFindings = [{ location: '/schema:name', message: 'Figyelem.', severity: 'warning' }];
      fixture.detectChanges();
      expect(words(shadow.querySelector('details.validation-summary summary'))).toBe(
        '1 figyelmeztetés – a figyelmeztetések nem akadályozzák a mentést',
      );
    });
  });

  describe('tabs and focus', () => {
    type Fixture = ReturnType<typeof createComponent>;
    const shadowOf = (fixture: Fixture) => fixture.nativeElement.shadowRoot as ShadowRoot;
    const tabs = (fixture: Fixture) => [...shadowOf(fixture).querySelectorAll<HTMLButtonElement>('[role=tab]')];
    const press = (target: Element, key: string) =>
      target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

    it('moves between the tabs with the arrow keys, Home and End, with one tab stop tied to its panel', () => {
      const fixture = createComponent();
      fixture.componentInstance.newArtifact('text');
      fixture.detectChanges();
      const panel = shadowOf(fixture).querySelector('[role=tabpanel]')!;
      const state = () =>
        tabs(fixture).map((tab) => [
          tab.id,
          tab.tabIndex,
          tab.getAttribute('aria-selected'),
          tab.getAttribute('aria-controls'),
        ]);
      expect(state()).toEqual([
        ['vc-tab-rules', 0, 'true', panel.id],
        ['vc-tab-annotations', -1, 'false', panel.id],
        ['vc-tab-metadata', -1, 'false', panel.id],
        ['vc-tab-version', -1, 'false', panel.id],
      ]);
      expect(panel.getAttribute('aria-labelledby')).toBe('vc-tab-rules');

      for (const [key, expected] of [
        ['ArrowRight', 'vc-tab-annotations'],
        ['End', 'vc-tab-version'],
        ['ArrowRight', 'vc-tab-rules'],
        ['ArrowLeft', 'vc-tab-version'],
        ['Home', 'vc-tab-rules'],
      ] as const) {
        const current = tabs(fixture).find((tab) => tab.tabIndex === 0)!;
        current.focus();
        press(current, key);
        fixture.detectChanges();
        expect(shadowOf(fixture).activeElement?.id).toBe(expected);
        expect(
          tabs(fixture)
            .filter((tab) => tab.tabIndex === 0)
            .map((tab) => tab.id),
        ).toEqual([expected]);
        expect(panel.getAttribute('aria-labelledby')).toBe(expected);
      }
    });

    it('keeps focus in the annotation list when a row is removed', async () => {
      const fixture = createComponent();
      const comp = fixture.componentInstance;
      comp.newArtifact('boolean');
      comp.onNameChange('Flag');
      comp.addAnnotation();
      comp.addAnnotation();
      comp.selectTab('annotations');
      fixture.detectChanges();
      const removes = () => [...shadowOf(fixture).querySelectorAll<HTMLButtonElement>('.vc-annotation-remove')];

      removes()[1]!.click();
      fixture.detectChanges();
      await fixture.whenStable();
      expect(shadowOf(fixture).activeElement).toBe(removes()[0]);
      removes()[0]!.click();
      fixture.detectChanges();
      await fixture.whenStable();
      expect(shadowOf(fixture).activeElement).toBe(shadowOf(fixture).querySelector('.vc-annotation-add'));
    });
  });

  describe('text as written', () => {
    type Fixture = ReturnType<typeof createComponent>;
    const shadowOf = (fixture: Fixture) => fixture.nativeElement.shadowRoot as ShadowRoot;

    it('does not treat an unavailable pattern check as a pass and recovers when cleared', async () => {
      vi.spyOn(RegexPolicy.prototype, 'evaluate').mockResolvedValue('unavailable');
      const comp = createComponent().componentInstance;
      comp.newArtifact('text');
      comp.onNameChange('Code');
      comp.onTextField('regex', '[0-9]+');
      expect(comp.validationReport.pendingValidation).toBe(true);
      await expect.poll(() => comp.validationReport.issues[0]?.code).toBe('patternEvaluation');
      expect(comp.canSave).toBe(false);
      comp.onTextField('regex', '');
      expect(comp.canSave).toBe(true);
    });

    it('keeps a pattern of spaces alone, asks before a switch discards it and shows it when read only', async () => {
      const fixture = createComponent();
      const comp = fixture.componentInstance;
      comp.newArtifact('text');
      comp.onNameChange('Spaced');
      vi.spyOn(RegexPolicy.prototype, 'evaluate').mockResolvedValue('valid');
      comp.onTextField('regex', '  ');
      await expect.poll(() => comp.canSave).toBe(true);
      expect(comp.currentArtifact!['_valueConstraints']).toMatchObject({ regex: '  ' });
      expect(readValueConstraint(valueConstraintToYaml(comp.draft())).regex).toBe('  ');

      comp.requestFamilyChange('boolean');
      expect(comp.pendingFamilySwitch()).toBe('boolean');
      comp.cancelFamilySwitch();
      expect(comp.draft().regex).toBe('  ');

      comp.readOnly = true;
      fixture.detectChanges();
      const code = shadowOf(fixture).querySelector('.vc-readonly-rules code.vc-regex-literal');
      expect(code?.textContent).toBe('  ');
    });

    it('keeps the line breaks of a pattern in the editor and in read-only mode', async () => {
      const fixture = createComponent();
      const comp = fixture.componentInstance;
      vi.spyOn(RegexPolicy.prototype, 'evaluate').mockResolvedValue('valid');
      comp.loadArtifact(valueConstraintToJson({ ...newValueConstraintDraft('text'), name: 'Lines', regex: 'x\ny' }));
      fixture.detectChanges();
      const shadow = shadowOf(fixture);
      const editor = shadow.querySelector<HTMLTextAreaElement>('textarea#vc-regex')!;
      expect(editor.value).toBe('x\ny');
      expect(editor.rows).toBe(2);
      await expect.poll(() => comp.canSave).toBe(true);
      expect(comp.isDirty).toBe(false);
      expect(comp.currentArtifact!['_valueConstraints']).toMatchObject({ regex: 'x\ny' });

      comp.readOnly = true;
      fixture.detectChanges();
      expect(shadow.querySelector('code.vc-regex-literal')?.textContent).toBe('x\ny');
    });
  });

  describe('expansion preview and version comparison', () => {
    type Fixture = ReturnType<typeof createComponent>;
    const SELF = 'https://repo.metadatacenter.org/value-constraints/55555555-5555-4555-8555-555555555555';
    const PREVIOUS = 'https://repo.metadatacenter.org/value-constraints/44444444-4444-4444-8444-444444444444';
    const melanoma: ClassConstraint = {
      sourceType: 'ontology-term',
      sourceId: 'http://purl.obolibrary.org/obo/DOID_1909',
      sourceName: 'melanoma',
      label: 'melanoma',
      ontologyId: 'DOID',
      source: 'DOID',
      sourceSystem: 'bioportal',
      termType: 'OntologyClass',
    };
    const retired: ClassConstraint = {
      ...melanoma,
      sourceId: 'http://purl.obolibrary.org/obo/DOID_4',
      label: 'retired',
    };

    const root = (fixture: Fixture) => fixture.nativeElement.shadowRoot as ShadowRoot;
    const text = (node: Element | null | undefined) => node?.textContent?.replace(/\s+/g, ' ').trim() ?? null;
    const texts = (fixture: Fixture, selector: string) => [...root(fixture).querySelectorAll(selector)].map(text);
    const tabNames = (fixture: Fixture) => texts(fixture, '[role=tab]');
    const buttonNamed = (fixture: Fixture, name: string) =>
      [...root(fixture).querySelectorAll<HTMLButtonElement>('button')].find((button) => text(button) === name)!;

    /** A saved controlled-term draft of melanoma, which excludes a retired term and admits obsolete ones. */
    const savedDraft = (fixture: Fixture, overrides: Partial<ValueConstraintDraft> = {}) => {
      fixture.componentInstance.loadArtifact(
        valueConstraintToJson({
          ...newValueConstraintDraft('iri'),
          id: SELF,
          name: 'Melanomas',
          controlledTermSet: { constraints: [melanoma], actions: [], includeInactive: true },
          exclude: { terms: [retired], references: [], intersections: [] },
          ...overrides,
        }),
      );
      fixture.detectChanges();
    };

    /** A page of `total` terms, the first of each page obsolete, as the server would answer. */
    const expansionPage = (
      query: { offset: number; limit: number },
      total: number,
      extra: Record<string, unknown> = {},
    ) => ({
      status: 'complete',
      total,
      totalCapped: false,
      offset: query.offset,
      limit: query.limit,
      members: Array.from({ length: Math.max(0, Math.min(query.limit, total - query.offset)) }, (_, i) => ({
        iri: `http://purl.obolibrary.org/obo/DOID_${1000 + query.offset + i}`,
        code: `DOID:${1000 + query.offset + i}`,
        display: `melanoma ${query.offset + i + 1}`,
        system: 'http://purl.obolibrary.org/obo/doid.owl',
        inactive: i === 0,
        sourceAcronym: 'DOID',
      })),
      diagnostics: [],
      ...extra,
    });

    const openPreview = async (fixture: Fixture) => {
      root(fixture).querySelector<HTMLButtonElement>('#vc-tab-preview')!.click();
      fixture.detectChanges();
      await vi.waitFor(() => expect(fixture.componentInstance.preview.phase()).not.toBe('loading'));
      fixture.detectChanges();
    };

    afterEach(() => vi.unstubAllGlobals());

    it('offers the Preview tab beside the rules of a controlled-term value constraint alone', () => {
      const fixture = createComponent();
      const comp = fixture.componentInstance;
      for (const family of ['text', 'numeric', 'temporal', 'duration', 'boolean'] as const) {
        comp.newArtifact(family);
        fixture.detectChanges();
        expect(tabNames(fixture)).toEqual(['Constraint', 'Annotations', 'Metadata', 'Version']);
      }
      comp.newArtifact('iri');
      fixture.detectChanges();
      expect(tabNames(fixture)).toEqual(['Constraint', 'Preview', 'Annotations', 'Metadata', 'Version']);

      // Published and read only, the tab stays.
      savedDraft(fixture, { status: 'bibo:published', version: '1.0.0' });
      expect(comp.locked()).toBe(true);
      expect(tabNames(fixture)).toContain('Preview');

      // A reload that keeps the view leaves a tab its type no longer has.
      comp.activeTab.set('preview');
      comp.loadArtifact(valueConstraintToJson({ ...newValueConstraintDraft('text'), name: 'Codes' }), {
        preserveView: true,
      });
      expect(comp.activeTab()).toBe('rules');
    });

    it('posts the draft rules to the terminology server, and pages, filters and narrows to active terms', async () => {
      const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
        const body = JSON.parse(init.body as string) as { offset: number; limit: number; filter?: string };
        return new Response(JSON.stringify(expansionPage(body, body.filter ? 3 : 120)), { status: 200 });
      });
      vi.stubGlobal('fetch', fetchMock);
      const fixture = createComponent();
      const comp = fixture.componentInstance;
      comp.config = { terminologyBaseUrl: 'https://terminology.example.org' };
      savedDraft(fixture);
      await openPreview(fixture);

      const [url, init] = fetchMock.mock.calls[0]!;
      expect(url).toBe('https://terminology.example.org/value-constraints/expand');
      const body = JSON.parse(init.body as string);
      expect(Object.keys(body).sort()).toEqual(['activeOnly', 'lang', 'limit', 'offset', 'valueConstraints']);
      expect(body).toMatchObject({ limit: 50, offset: 0, activeOnly: false, lang: 'en' });
      expect(Object.keys(body.valueConstraints).sort()).toEqual(['exclude', 'includeInactive', 'values']);
      expect(body.valueConstraints.values).toEqual([
        expect.objectContaining({ type: 'class', termIri: melanoma.sourceId }),
      ]);
      expect(body.valueConstraints.exclude).toEqual([
        expect.objectContaining({ type: 'class', termIri: retired.sourceId }),
      ]);
      expect(body.valueConstraints.includeInactive).toBe(true);

      const shadow = root(fixture);
      expect(text(shadow.querySelector('.vc-preview-status'))).toBe('Showing 1–50 of 120 matching terms');
      expect(texts(fixture, '.vc-term-table th')).toEqual(['Display label', 'Code', 'System / Source', 'IRI']);
      expect(shadow.querySelectorAll('.vc-term-table tbody tr')).toHaveLength(50);
      const first = [...shadow.querySelectorAll('.vc-term-table tbody tr')[0]!.querySelectorAll('td')].map(text);
      expect(first).toEqual(['melanoma 1 Obsolete', 'DOID:1000', 'DOID', 'http://purl.obolibrary.org/obo/DOID_1000']);
      const filter = shadow.querySelector<HTMLInputElement>('#vc-preview-filter')!;
      expect([filter.type, filter.getAttribute('autocomplete'), filter.getAttribute('spellcheck')]).toEqual([
        'search',
        'off',
        'false',
      ]);
      const check = shadow.querySelector<HTMLInputElement>('.vc-preview-check input')!;
      expect([check.getAttribute('autocomplete'), check.getAttribute('spellcheck')]).toEqual(['off', 'false']);
      expect(buttonNamed(fixture, 'Previous').disabled).toBe(true);

      buttonNamed(fixture, 'Next').click();
      await vi.waitFor(() => expect(comp.preview.page()?.offset).toBe(50));
      fixture.detectChanges();
      expect(text(shadow.querySelector('.vc-preview-status'))).toBe('Showing 51–100 of 120 matching terms');
      expect(buttonNamed(fixture, 'Previous').disabled).toBe(false);

      check.click();
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
      expect(JSON.parse(fetchMock.mock.calls[2]![1].body as string)).toMatchObject({ activeOnly: true, offset: 0 });

      filter.value = 'mel';
      filter.dispatchEvent(new Event('input'));
      filter.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
      expect(JSON.parse(fetchMock.mock.calls[3]![1].body as string)).toMatchObject({ filter: 'mel', offset: 0 });
      await vi.waitFor(() => expect(comp.preview.page()?.total).toBe(3));
      fixture.detectChanges();
      expect(text(shadow.querySelector('.vc-preview-status'))).toBe('Showing 1–3 of 3 matching terms');
      expect(buttonNamed(fixture, 'Next').disabled).toBe(true);
    });

    it("prefers the host's expansion, which learns the saved revision and whether the draft differs from it", async () => {
      vi.stubGlobal('fetch', vi.fn());
      const expandValueConstraint = vi.fn(async (query: { offset: number; limit: number }) => expansionPage(query, 2));
      const fixture = createComponent();
      const comp = fixture.componentInstance;
      comp.config = { terminologyBaseUrl: '/', expandValueConstraint } as never;
      savedDraft(fixture);
      await openPreview(fixture);
      expect(fetch).not.toHaveBeenCalled();
      expect(expandValueConstraint).toHaveBeenCalledWith(
        expect.objectContaining({
          id: SELF,
          version: '0.0.1',
          unsavedChanges: false,
          limit: 50,
          offset: 0,
          activeOnly: false,
          lang: 'en',
          valueConstraints: expect.objectContaining({ includeInactive: true }),
        }),
        expect.any(AbortSignal),
      );
      expect(text(root(fixture).querySelector('.vc-preview-status'))).toBe('Showing 1–2 of 2 matching terms');
    });

    it('marks the preview stale when the rules change, and opening the tab again reloads it', async () => {
      const expandValueConstraint = vi.fn(async (query: { offset: number; limit: number }) => expansionPage(query, 2));
      const fixture = createComponent();
      const comp = fixture.componentInstance;
      comp.config = { expandValueConstraint } as never;
      savedDraft(fixture);
      await openPreview(fixture);
      // The host reloads a changed revision without leaving the tab.
      comp.loadArtifact(
        valueConstraintToJson({
          ...newValueConstraintDraft('iri'),
          id: SELF,
          name: 'Melanomas',
          controlledTermSet: { constraints: [melanoma, retired], actions: [] },
        }),
        { preserveView: true },
      );
      fixture.detectChanges();
      expect(text(root(fixture).querySelector('.vc-notice--warning'))).toBe(
        'The rules changed after this preview was loaded. Refresh to update it.',
      );
      expect(root(fixture).querySelector('.vc-preview-check')).toBeNull();
      root(fixture).querySelector<HTMLButtonElement>('#vc-tab-rules')!.click();
      fixture.detectChanges();
      await openPreview(fixture);
      expect(expandValueConstraint).toHaveBeenCalledTimes(2);
      expect(root(fixture).querySelector('.vc-notice--warning')).toBeNull();
    });

    it('says why it cannot preview: no terminology server, or no valid rules', () => {
      const fixture = createComponent();
      const comp = fixture.componentInstance;
      comp.newArtifact('iri');
      comp.activeTab.set('preview');
      fixture.detectChanges();
      expect(text(root(fixture).querySelector('.vc-preview .vc-notice'))).toBe(
        'The preview needs a terminology server, and none is configured.',
      );
      comp.config = { terminologyBaseUrl: '/' };
      fixture.detectChanges();
      expect(text(root(fixture).querySelector('.vc-preview .vc-notice'))).toBe(
        'Add at least one valid controlled-term rule to preview the terms it admits.',
      );
    });

    it('states the safety limit, an unavailable answer with every diagnostic, and a failed request', async () => {
      let answer: (query: { offset: number; limit: number }) => unknown = (query) =>
        expansionPage(query, 50_000, { totalCapped: true, diagnostics: ['NCIT is read at its latest release.'] });
      const fixture = createComponent();
      const comp = fixture.componentInstance;
      comp.config = { expandValueConstraint: async (query: never) => answer(query) } as never;
      savedDraft(fixture);
      await openPreview(fixture);
      const shadow = root(fixture);
      expect(text(shadow.querySelector('.vc-preview-status'))).toBe('Showing 1–50 of 50,000 matching terms');
      expect(texts(fixture, '.vc-preview .vc-notice > p, p.vc-notice')).toEqual([
        'The server stopped at its safety limit of 50,000 terms. Matching terms beyond it were not enumerated.',
        'Notes from the terminology server',
      ]);
      expect(texts(fixture, '.vc-preview .vc-diagnostics li')).toEqual(['NCIT is read at its latest release.']);

      answer = () => ({
        status: 'unavailable',
        total: 0,
        totalCapped: false,
        offset: 0,
        limit: 50,
        members: [],
        diagnostics: ['A reference has no resolved rules.', 'No local snapshot of NCIT.'],
      });
      buttonNamed(fixture, 'Refresh').click();
      await vi.waitFor(() => expect(comp.preview.page()?.status).toBe('unavailable'));
      fixture.detectChanges();
      const banner = shadow.querySelector('.vc-preview .vc-notice[role=alert]')!;
      expect(text(banner.querySelector('p'))).toBe('The terminology server cannot list the terms these rules admit.');
      expect([...banner.querySelectorAll('li')].map(text)).toEqual([
        'A reference has no resolved rules.',
        'No local snapshot of NCIT.',
      ]);
      expect(banner.querySelector('ul')?.getAttribute('lang')).toBe('en');
      expect(shadow.querySelector('.vc-term-table')).toBeNull();
      expect(text(shadow.querySelector('.vc-preview-status'))).toBe('');

      answer = () => Promise.reject(new Error('offline'));
      buttonNamed(fixture, 'Refresh').click();
      await vi.waitFor(() => expect(comp.preview.phase()).toBe('failed'));
      fixture.detectChanges();
      expect(text(shadow.querySelector('.vc-preview .vc-notice--error'))).toBe(
        'The terms could not be loaded. Try again.',
      );
    });

    it('downloads CSV and JSON, and says when the download holds only the first 5,000 terms', async () => {
      const fixture = createComponent();
      const comp = fixture.componentInstance;
      comp.config = {
        expandValueConstraint: async (query: { offset: number; limit: number }) => expansionPage(query, 7200),
      } as never;
      savedDraft(fixture);
      await openPreview(fixture);
      const saver = vi.fn();
      comp.preview.saver = saver;

      buttonNamed(fixture, 'Download CSV').click();
      await vi.waitFor(() => expect(saver).toHaveBeenCalledTimes(1));
      fixture.detectChanges();
      const [name, csv, type] = saver.mock.calls[0]!;
      expect([name, type]).toEqual(['Melanomas-terms.csv', 'text/csv']);
      const rows = (csv as string).split('\r\n');
      expect(rows[0]).toBe('iri,code,display,system,version,inactive,sourceAcronym');
      expect(rows[1]).toBe(
        'http://purl.obolibrary.org/obo/DOID_1000,DOID:1000,melanoma 1,http://purl.obolibrary.org/obo/doid.owl,,true,DOID',
      );
      expect(rows).toHaveLength(5002);
      expect(text(root(fixture).querySelector('.vc-preview-export'))).toBe(
        'The download holds the first 5,000 of 7,200 matching terms.',
      );

      buttonNamed(fixture, 'Download JSON').click();
      await vi.waitFor(() => expect(saver).toHaveBeenCalledTimes(2));
      const [jsonName, json] = saver.mock.calls[1]!;
      expect(jsonName).toBe('Melanomas-terms.json');
      const parsed = JSON.parse(json as string);
      expect(Object.keys(parsed)).toEqual(['status', 'total', 'totalCapped', 'truncated', 'members', 'diagnostics']);
      expect(parsed).toMatchObject({ status: 'complete', total: 7200, totalCapped: false, truncated: true });
      expect(parsed.members).toHaveLength(5000);
    });

    describe('the Version tab', () => {
      const diffAnswer = (overrides: Record<string, unknown> = {}) => ({
        status: 'complete',
        beforeTotal: 1200,
        afterTotal: 1203,
        sharedCount: 1190,
        totalCapped: false,
        truncated: false,
        addedCount: 13,
        removedCount: 10,
        newlyObsoleteCount: 1,
        labelsChangedCount: 1,
        pathsChangedCount: 40,
        metadataChangedCount: 0,
        added: [
          {
            iri: 'http://purl.obolibrary.org/obo/DOID_9',
            code: 'DOID:9',
            display: 'nodular melanoma',
            inactive: false,
          },
        ],
        removed: [{ iri: 'http://purl.obolibrary.org/obo/DOID_8', display: 'old melanoma', inactive: false }],
        newlyObsolete: [{ iri: 'http://purl.obolibrary.org/obo/DOID_7', display: 'retired melanoma', inactive: true }],
        labelsChanged: [
          {
            iri: 'http://purl.obolibrary.org/obo/DOID_6',
            code: 'DOID:6',
            beforeDisplay: 'skin melanoma',
            afterDisplay: 'cutaneous melanoma',
          },
        ],
        pathsChanged: ['http://purl.obolibrary.org/obo/DOID_PATH'],
        metadataChanged: [],
        diagnostics: [],
        ...overrides,
      });

      const openVersion = (fixture: Fixture) => {
        root(fixture).querySelector<HTMLButtonElement>('#vc-tab-version')!.click();
        fixture.detectChanges();
      };

      const openSection = (fixture: Fixture, section: string) => {
        const details = root(fixture).querySelector<HTMLDetailsElement>(`details[data-section="${section}"]`)!;
        details.open = true;
        details.dispatchEvent(new Event('toggle'));
        fixture.detectChanges();
        return details;
      };

      it('offers a comparison only for a saved revision with a previous version and a host that compares', () => {
        const fixture = createComponent();
        const comp = fixture.componentInstance;
        savedDraft(fixture, { previousVersion: PREVIOUS });
        openVersion(fixture);
        expect(root(fixture).querySelector('cevcd-version-diff')).toBeNull();
        comp.config = { diffValueConstraints: vi.fn() } as never;
        fixture.detectChanges();
        expect(root(fixture).querySelector('cevcd-version-diff')).not.toBeNull();
        savedDraft(fixture, { previousVersion: null });
        openVersion(fixture);
        expect(root(fixture).querySelector('cevcd-version-diff')).toBeNull();
      });

      it('compares with the previous version and lists added, removed, newly obsolete and relabeled terms', async () => {
        let finish: (value: unknown) => void = () => undefined;
        const diffValueConstraints = vi.fn(() => new Promise((resolve) => (finish = resolve)));
        const fixture = createComponent();
        const comp = fixture.componentInstance;
        comp.config = { diffValueConstraints } as never;
        savedDraft(fixture, { previousVersion: PREVIOUS, status: 'bibo:published', version: '2.0.0' });
        openVersion(fixture);
        buttonNamed(fixture, 'Compare with previous version').click();
        fixture.detectChanges();
        expect(diffValueConstraints).toHaveBeenCalledWith(SELF, PREVIOUS, 'en');
        expect(text(root(fixture).querySelector('.vc-diff-status'))).toBe('Comparing versions…');
        expect(buttonNamed(fixture, 'Compare with previous version').disabled).toBe(true);

        finish(diffAnswer());
        await vi.waitFor(() => expect(comp.versionDiff.phase()).toBe('done'));
        fixture.detectChanges();
        const shadow = root(fixture);
        expect(texts(fixture, '.vc-diff-totals dt')).toEqual([
          'Terms in the previous version',
          'Terms in this version',
        ]);
        expect(texts(fixture, '.vc-diff-totals dd')).toEqual(['1,200', '1,203']);
        expect(texts(fixture, '.vc-diff-section summary')).toEqual([
          'Added (13)',
          'Removed (10)',
          'Newly obsolete (1)',
          'Labels changed (1)',
        ]);
        // Hierarchy path changes stay out of the review.
        expect(shadow.querySelector('.vc-diff')!.textContent).not.toContain('DOID_PATH');
        expect(shadow.querySelector('details[data-section="pathsChanged"]')).toBeNull();
        // A closed section draws none of its rows.
        expect(shadow.querySelectorAll('.vc-diff tbody tr')).toHaveLength(0);

        const added = openSection(fixture, 'added');
        expect([...added.querySelectorAll('tbody td')].map(text)).toEqual([
          'nodular melanoma',
          'DOID:9',
          '',
          'http://purl.obolibrary.org/obo/DOID_9',
        ]);
        const obsolete = openSection(fixture, 'newlyObsolete');
        expect(text(obsolete.querySelector('tbody td'))).toBe('retired melanoma Obsolete');
        const labels = openSection(fixture, 'labelsChanged');
        expect(texts(fixture, 'details[data-section="labelsChanged"] th')).toEqual([
          'Label change',
          'Code',
          'System / Source',
          'IRI',
        ]);
        expect(labels.querySelector('tbody td cetp-icon')?.getAttribute('name')).toBe('chevron-right');
        expect(text(labels.querySelector('tbody td'))).toBe('skin melanoma changed to cutaneous melanoma');
        expect(shadow.querySelectorAll('.vc-diff .vc-notice')).toHaveLength(0);

        // The comparison survives a change of tab.
        root(fixture).querySelector<HTMLButtonElement>('#vc-tab-rules')!.click();
        fixture.detectChanges();
        openVersion(fixture);
        expect(texts(fixture, '.vc-diff-section summary')[0]).toBe('Added (13)');
      });

      it('says when the lists are cut short, when nothing changed, and when the comparison is unavailable', async () => {
        let answer: unknown = diffAnswer({ truncated: true });
        const fixture = createComponent();
        const comp = fixture.componentInstance;
        comp.config = { diffValueConstraints: async () => answer } as never;
        savedDraft(fixture, { previousVersion: PREVIOUS });
        openVersion(fixture);
        const compare = async () => {
          buttonNamed(fixture, 'Compare with previous version').click();
          await vi.waitFor(() => expect(comp.versionDiff.phase()).toBe('done'));
          fixture.detectChanges();
        };

        await compare();
        expect(texts(fixture, '.vc-diff .vc-notice')).toEqual([
          'Showing the first 1 changes in each section. The counts include every change.',
        ]);

        answer = diffAnswer({
          addedCount: 0,
          removedCount: 0,
          newlyObsoleteCount: 0,
          labelsChangedCount: 0,
          added: [],
          removed: [],
          newlyObsolete: [],
          labelsChanged: [],
        });
        await compare();
        expect(text(root(fixture).querySelector('.vc-diff-none'))).toBe('No term membership or label changes.');
        expect(root(fixture).querySelectorAll('.vc-diff-section')).toHaveLength(0);

        answer = {
          ...diffAnswer(),
          status: 'unavailable',
          totalCapped: true,
          diagnostics: ['DOID has no local release.'],
        };
        await compare();
        const banner = root(fixture).querySelector('.vc-diff .vc-notice[role=alert]')!;
        expect(text(banner.querySelector('p'))).toBe('The terminology server cannot compare these versions.');
        expect([...banner.querySelectorAll('li')].map(text)).toEqual(['DOID has no local release.']);
        expect(root(fixture).querySelector('.vc-diff-section')).toBeNull();

        answer = { ...diffAnswer(), totalCapped: true };
        await compare();
        expect(texts(fixture, '.vc-diff .vc-notice')).toEqual([
          "A version admits more terms than the server's safety limit, so the comparison is incomplete.",
        ]);

        comp.config = { diffValueConstraints: () => Promise.reject(new Error('offline')) } as never;
        fixture.detectChanges();
        buttonNamed(fixture, 'Compare with previous version').click();
        await vi.waitFor(() => expect(comp.versionDiff.phase()).toBe('failed'));
        fixture.detectChanges();
        expect(text(root(fixture).querySelector('.vc-diff .vc-notice--error'))).toBe(
          'The versions could not be compared. Try again.',
        );
      });

      it('resets open diff sections on re-compare and retarget, and formats large section counts', async () => {
        const firstDiff = vi.fn(async () =>
          diffAnswer({
            truncated: true,
            addedCount: 1234,
            removedCount: 2500,
            newlyObsoleteCount: 1001,
            labelsChangedCount: 1000,
          }),
        );
        const secondDiff = vi.fn(async () => diffAnswer({ addedCount: 2 }));
        const fixture = createComponent();
        const comp = fixture.componentInstance;
        comp.config = { diffValueConstraints: firstDiff } as never;
        savedDraft(fixture, { previousVersion: PREVIOUS });
        openVersion(fixture);

        buttonNamed(fixture, 'Compare with previous version').click();
        await vi.waitFor(() => expect(comp.versionDiff.phase()).toBe('done'));
        fixture.detectChanges();
        expect(texts(fixture, '.vc-diff-section summary')).toEqual([
          'Added (1,234)',
          'Removed (2,500)',
          'Newly obsolete (1,001)',
          'Labels changed (1,000)',
        ]);

        const added = openSection(fixture, 'added');
        expect(added.open).toBe(true);

        // Re-comparing resets openSections and collapses <details>.
        buttonNamed(fixture, 'Compare with previous version').click();
        await vi.waitFor(() => expect(comp.versionDiff.phase()).toBe('done'));
        fixture.detectChanges();
        expect(root(fixture).querySelector<HTMLDetailsElement>('details[data-section="added"]')?.open).toBe(false);

        // Changing config.diffValueConstraints retargets and resets diff state.
        openSection(fixture, 'added');
        comp.config = { diffValueConstraints: secondDiff } as never;
        fixture.detectChanges();
        expect(comp.versionDiff.phase()).toBe('idle');
      });
    });

    describe('audit regression guards', () => {
      it('clears stale invalid duration input state when starting a new duration artifact', () => {
        const fixture = createComponent();
        const comp = fixture.componentInstance;
        comp.newArtifact('duration');
        comp.onNameChange('Window');
        fixture.detectChanges();

        const minYears = root(fixture).querySelector<HTMLInputElement>('cevcd-duration-input input[data-unit="year"]')!;
        minYears.value = 'abc';
        minYears.dispatchEvent(new Event('input'));
        fixture.detectChanges();
        expect(comp.durationDrafts().minValue).toBeDefined();
        expect(minYears.value).toBe('abc');

        comp.newArtifact('duration');
        fixture.detectChanges();
        expect(comp.durationDrafts().minValue).toBeUndefined();
        expect(
          root(fixture).querySelector<HTMLInputElement>('cevcd-duration-input input[data-unit="year"]')!.value,
        ).toBe('');
      });

      it('rejects browser badInput on whole-number inputs without erasing user text and resets on reload', () => {
        const fixture = createComponent();
        const comp = fixture.componentInstance;
        comp.newArtifact('text');
        comp.onNameChange('Code');
        fixture.detectChanges();

        const minInput = root(fixture).querySelector<HTMLInputElement>('#vc-minLength')!;
        const fakeInput = { value: '', validity: { badInput: true } } as unknown as HTMLInputElement;
        comp.onNumberInput('minLength', fakeInput);
        fixture.detectChanges();
        expect(Number.isNaN(comp.draft().minLength)).toBe(true);
        expect(comp.canSave).toBe(false);

        comp.newArtifact('text');
        fixture.detectChanges();
        expect(comp.draft().minLength).toBeNull();
        expect(minInput.value).toBe('');
      });

      it('reports rule and composition errors even when an annotation is invalid', () => {
        const fixture = createComponent();
        const comp = fixture.componentInstance;
        comp.newArtifact('numeric');
        comp.onNameChange('Score');
        comp.onTextField('minValue', '10');
        comp.onTextField('maxValue', '5');
        comp.addAnnotation();
        comp.updateAnnotation(0, { name: '', kind: 'iri', value: 'bad iri' });
        fixture.detectChanges();

        const settings = comp.validationReport.issues.map((issue) => issue.setting);
        expect(settings).toContain('maxValue');
        expect(settings).toContain('annotation-0-name');

        // Self-reference composition error is also surfaced alongside an invalid annotation.
        const selfDraft = {
          ...newValueConstraintDraft('iri'),
          id: SELF,
          name: 'Self loop',
          references: [{ id: SELF, version: '1.0.0' }],
          annotations: [{ name: '', kind: 'literal' as const, value: 'Note' }],
        };
        comp.draft.set(selfDraft);
        fixture.detectChanges();
        const iriSettings = comp.validationReport.issues.map((issue) => issue.setting);
        expect(iriSettings).toContain('composition');
        expect(iriSettings).toContain('annotation-0-name');
      });

      it('keeps expansion preview available despite invalid annotations and invalidates on save or expander swap', async () => {
        const firstExpand = vi.fn(async () => ({
          status: 'complete',
          total: 1,
          members: [{ iri: 'urn:a', display: 'A' }],
        }));
        const secondExpand = vi.fn(async () => ({
          status: 'complete',
          total: 1,
          members: [{ iri: 'urn:b', display: 'B' }],
        }));
        const previewKey = (source: ReturnType<typeof comp.previewSource>) =>
          source && 'key' in source ? source.key : null;
        const fixture = createComponent();
        const comp = fixture.componentInstance;
        comp.config = { expandValueConstraint: firstExpand } as never;
        savedDraft(fixture);
        comp.addAnnotation();
        comp.updateAnnotation(0, { name: '', kind: 'iri', value: 'not an iri' });
        fixture.detectChanges();

        const beforeSave = previewKey(comp.previewSource());
        expect(beforeSave).not.toBeNull();
        await comp.preview.load(0);
        expect(comp.preview.stale()).toBe(false);

        // Reloading after save with preserveView: true updates the preview key so it refreshes against the new revision.
        const savedDoc = {
          ...valueConstraintToJson({ ...comp.draft(), annotations: [], version: '1.1.0' }),
          '@id': SELF,
        } as CevcdJsonObject;
        comp.loadArtifact(savedDoc, { preserveView: true });
        fixture.detectChanges();
        const afterSaveKey = previewKey(comp.previewSource());
        expect(afterSaveKey).not.toBe(beforeSave);

        // Swapping expandValueConstraint invalidates the preview key too.
        comp.config = { expandValueConstraint: secondExpand } as never;
        fixture.detectChanges();
        expect(previewKey(comp.previewSource())).not.toBe(afterSaveKey);
      });

      it('leaves no phantom empty intersection group when toggling readOnly mid-dialog', () => {
        const fixture = createComponent();
        const comp = fixture.componentInstance;
        comp.newArtifact('iri');
        comp.onNameChange('Composed');
        fixture.detectChanges();

        comp.addIntersectionGroup();
        expect(comp.draft().intersections).toHaveLength(0);
        expect(comp.termTarget()).toEqual({ scope: 'include', group: 0 });

        comp.readOnly = true;
        fixture.detectChanges();
        expect(comp.draft().intersections).toHaveLength(0);
        expect(comp.termTarget()).toBeNull();
      });

      it('does not invent a Draft badge when status is null, deduplicates dirtyChange/artifactChange, and trims chosen references', () => {
        const fixture = createComponent();
        const comp = fixture.componentInstance;
        const dirtyEvents: boolean[] = [];
        const artifactEvents: unknown[] = [];
        comp.dirtyChange.subscribe((v) => dirtyEvents.push(v));
        comp.artifactChange.subscribe((v) => artifactEvents.push(v));

        const statuslessDoc = {
          ...valueConstraintToJson({ ...newValueConstraintDraft('text'), name: 'Statusless' }),
        } as Record<string, unknown>;
        delete statuslessDoc['bibo:status'];
        comp.loadArtifact(statuslessDoc as CevcdJsonObject);
        comp.draft.update((d) => ({ ...d, status: null }));
        fixture.detectChanges();
        expect(root(fixture).querySelector('.vc-status-badge')).toBeNull();

        const dirtyBefore = dirtyEvents.length;
        const artifactBefore = artifactEvents.length;
        comp.language = 'hu';
        fixture.detectChanges();
        comp.language = 'en';
        fixture.detectChanges();
        expect(dirtyEvents.length).toBe(dirtyBefore);
        expect(artifactEvents.length).toBe(artifactBefore);

        // Duplicate references render cleanly without NG0955 and chooseReference trims id/version.
        comp.newArtifact('iri');
        comp.onNameChange('Refs');
        comp.openReferenceDialog({ scope: 'include', group: null });
        comp.chooseReference({
          summary: { id: `  ${PREVIOUS}  `, version: '  1.0.0  ', name: 'Prev', status: 'bibo:published' },
          unavailable: null,
        });
        expect(comp.draft().references).toEqual([expect.objectContaining({ id: PREVIOUS, version: '1.0.0' })]);
        comp.draft.update((d) => ({
          ...d,
          references: [
            { id: PREVIOUS, version: '1.0.0' },
            { id: PREVIOUS, version: '1.0.0' },
          ],
        }));
        expect(() => fixture.detectChanges()).not.toThrow();
      });

      it('keeps preview fresh after saving unchanged rules at the same version', async () => {
        const expand = vi.fn(async () => ({
          status: 'complete',
          total: 1,
          members: [{ iri: 'urn:a', display: 'A' }],
        }));
        const fixture = createComponent();
        const comp = fixture.componentInstance;
        comp.config = { expandValueConstraint: expand } as never;
        comp.newArtifact('iri');
        comp.onNameChange('Unsaved coded');
        comp.onControlledTermsSelected({
          constraints: [
            {
              sourceType: 'ontology',
              ontologyId: 'DOID',
              ontologyName: 'Human Disease Ontology',
              sourceSystem: 'bioportal',
            },
          ],
          actions: [],
        });
        fixture.detectChanges();

        await comp.preview.load(0);
        expect(comp.preview.stale()).toBe(false);

        const savedDoc = {
          ...valueConstraintToJson(comp.draft()),
          '@id': SELF,
        } as CevcdJsonObject;
        comp.loadArtifact(savedDoc, { preserveView: true });
        fixture.detectChanges();
        expect(comp.preview.stale()).toBe(false);
      });

      it('tracks unsavedChanges from coded rules alone, ignores 0-term new groups, preserves reference order, and pages reference search', async () => {
        const fixture = createComponent();
        const comp = fixture.componentInstance;
        const refA = 'https://repo.metadatacenter.org/value-constraints/88888888-8888-4888-8888-888888888888';
        const refB = 'https://repo.metadatacenter.org/value-constraints/99999999-9999-4999-8999-999999999999';
        const pages = new Map<
          string | undefined,
          { results: CevcdValueConstraintSummary[]; nextCursor: string | null }
        >([
          [
            undefined,
            {
              results: [{ id: refA, version: '1.0.0', name: 'Tumours', status: 'bibo:published', datatype: 'iri' }],
              nextCursor: 'page-2',
            },
          ],
          [
            'page-2',
            {
              results: [{ id: refB, version: '2.0.0', name: 'Benign', status: 'bibo:published', datatype: 'iri' }],
              nextCursor: null,
            },
          ],
        ]);
        comp.config = {
          expandValueConstraint: vi.fn(async () => ({ status: 'complete', total: 1, members: [] })),
          searchValueConstraints: vi.fn(
            async (_q, opts) => pages.get(opts?.cursor) ?? { results: [], nextCursor: null },
          ),
        } as never;
        savedDraft(fixture);
        fixture.detectChanges();

        comp.onDescriptionChange('Updated description only');
        fixture.detectChanges();
        const source = comp.previewSource();
        expect(source && 'query' in source ? source.query.unsavedChanges : null).toBe(false);

        comp.addIntersectionGroup();
        comp.onTermDialogSelected({ constraints: [], actions: [] });
        expect(comp.draft().intersections).toHaveLength(0);

        const t1 = {
          sourceType: 'ontology-term' as const,
          sourceId: 'http://purl.obolibrary.org/obo/DOID_1',
          sourceName: 'A',
          ontologyId: 'DOID',
          sourceSystem: 'bioportal',
        };
        const t2 = {
          sourceType: 'ontology-term' as const,
          sourceId: 'http://purl.obolibrary.org/obo/DOID_2',
          sourceName: 'B',
          ontologyId: 'DOID',
          sourceSystem: 'bioportal',
        };
        comp.draft.update((d) => ({
          ...d,
          intersections: [
            {
              of: [
                { kind: 'reference', reference: { id: refA, version: '1.0.0' } },
                { kind: 'term', term: t1 },
              ],
            },
          ],
        }));
        comp.openTermDialog({ scope: 'include', group: 0 });
        comp.onTermDialogSelected({ constraints: [t1, t2], actions: [] });
        expect(comp.draft().intersections[0]?.of.map((o) => o.kind)).toEqual(['reference', 'term', 'term']);

        comp.openReferenceDialog({ scope: 'include', group: null });
        await vi.waitFor(() => expect(comp.referenceResults()).toHaveLength(1));
        expect(comp.referenceNextCursor()).toBe('page-2');
        await comp.runReferenceSearch(true);
        expect(comp.referenceResults().map((c) => c.summary.id)).toEqual([refA, refB]);
        expect(comp.referenceNextCursor()).toBeNull();
        comp.closeReferenceDialog();
      });

      it('surfaces emptyControlledTerms once a new controlled-term draft becomes dirty', () => {
        const fixture = createComponent();
        const comp = fixture.componentInstance;
        comp.newArtifact('iri');
        fixture.detectChanges();
        expect(comp.shownErrors()).toEqual([]);

        comp.onNameChange('Named but empty');
        fixture.detectChanges();
        expect(comp.shownErrors()).toEqual([expect.objectContaining({ code: 'emptyControlledTerms' })]);
        expect(comp.controlledTermsError()).toContain('controlled-term source');
      });

      it('defers inline cross-field errors briefly while typing and reveals them after a pause or blur', async () => {
        vi.useFakeTimers();
        try {
          const fixture = createComponent();
          const comp = fixture.componentInstance;
          comp.newArtifact('text');
          comp.onNameChange('Code');
          comp.onNumberInput('minLength', '10');
          comp.onSettingFocus('maxLength');
          comp.onNumberInput('maxLength', '5');
          fixture.detectChanges();

          expect(comp.validationReport.valid).toBe(false);
          expect(comp.errorFor('maxLength')).toBeNull();

          await vi.advanceTimersByTimeAsync(450);
          fixture.detectChanges();
          expect(comp.errorFor('maxLength')).toContain('maximum length');

          comp.onNumberInput('maxLength', '2');
          fixture.detectChanges();
          expect(comp.errorFor('maxLength')).toBeNull();
          comp.onSettingBlur('maxLength');
          fixture.detectChanges();
          expect(comp.errorFor('maxLength')).toContain('maximum length');
        } finally {
          vi.useRealTimers();
        }
      });

      it('debounces live reference search on input and cancels pending timers on manual search', async () => {
        vi.useFakeTimers();
        try {
          const queries: string[] = [];
          const fixture = createComponent();
          const comp = fixture.componentInstance;
          comp.config = {
            searchValueConstraints: (q) => {
              queries.push(q);
              return Promise.resolve([]);
            },
          };
          savedDraft(fixture);
          comp.openReferenceDialog({ scope: 'include', group: null });
          expect(queries).toEqual(['']);
          comp.onReferenceQueryInput('mammal');
          expect(queries).toEqual(['']);
          await vi.advanceTimersByTimeAsync(200);
          expect(queries).toEqual(['', 'mammal']);

          comp.onReferenceQueryInput('disease');
          await comp.runReferenceSearch();
          await vi.advanceTimersByTimeAsync(300);
          expect(queries).toEqual(['', 'mammal', 'disease']);
        } finally {
          vi.useRealTimers();
        }
      });

      it('renders draft version as static text and formats metadata timestamps with exact ISO title', () => {
        const fixture = createComponent();
        const comp = fixture.componentInstance;
        const iso = '2026-12-27T17:20:00-08:00';
        comp.loadArtifact({
          ...valueConstraintToJson({
            ...newValueConstraintDraft('text'),
            name: 'With dates',
            createdOn: iso,
            lastUpdatedOn: iso,
          }),
          '@id': SELF,
        } as CevcdJsonObject);
        fixture.detectChanges();

        const shadow = root(fixture);
        expect(shadow.querySelector('#vc-version-input')).toBeNull();
        expect(text(shadow.querySelector('.vc-version-text'))).toBe('0.0.1');

        comp.selectTab('metadata');
        fixture.detectChanges();
        const times = shadow.querySelectorAll('time');
        expect(times).toHaveLength(2);
        expect(times[0]!.getAttribute('datetime')).toBe(iso);
        expect(times[0]!.getAttribute('title')).toBe(iso);
        expect(times[0]!.textContent?.trim()).not.toBe(iso);
      });
    });
  });
});
