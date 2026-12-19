import { TestBed } from '@angular/core/testing';
import { CedarEmbeddableValueConstraintDesignerElementComponent } from './cedar-embeddable-value-constraint-designer.element';
import {
  newValueConstraintDraft,
  readValueConstraint,
  ValueConstraintDraft,
  valueConstraintToJson,
  valueConstraintToYaml,
} from './model/value-constraint-draft';
import type { CevcdJsonObject } from '../cevcd-public-api';
import type { BranchConstraint, ClassConstraint } from '../search/constraint-set';

describe('CedarEmbeddableValueConstraintDesignerElementComponent', () => {
  const createComponent = () => {
    const fixture = TestBed.createComponent(CedarEmbeddableValueConstraintDesignerElementComponent);
    fixture.detectChanges();
    return fixture;
  };

  it('authors and serializes text, numeric, temporal, duration, boolean, and controlled-term constraints', () => {
    const fixture = createComponent();
    const comp = fixture.componentInstance;

    // Text
    comp.newArtifact('text');
    comp.onNameChange('Specimen code');
    comp.onNumberInput('minLength', '3');
    comp.onNumberInput('maxLength', '12');
    comp.onTextField('regex', '^SP-[0-9]+$');
    expect(comp.canSave).toBe(true);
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
          exclusions: ['http://purl.obolibrary.org/obo/DOID_4'],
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
    comp.updateAnnotation(0, { name: 'rdfs:comment', kind: 'literal', value: 'Yes or no' });
    expect(comp.canSave).toBe(true);
    expect(comp.isDirty).toBe(true);
    expect(comp.draft().name).toBe('Flag');
    expect(comp.draft().annotations).toHaveLength(1);

    const sourceYaml = valueConstraintToYaml({
      ...newValueConstraintDraft('text'),
      name: 'Imported text',
      minLength: 5,
    });
    comp.importText.set(sourceYaml);
    comp.applyImport();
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
      expect(text(root(fixture).querySelector('.vc-composition-part .vc-version-badge'))).toBe('Version 1.2.0');
      expect(text(root(fixture).querySelector('.vc-composition-part .vc-operand-iri'))).toBe(TUMOURS);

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
        .querySelector<HTMLButtonElement>(`.vc-composition-part button[aria-label="Remove ${TUMOURS}"]`)!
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
      expect(queries).toEqual(['tumour']);
      expect(comp.referenceResults().map((candidate) => candidate.unavailable)).toEqual([
        null,
        'notPublished',
        'notCoded',
        'selfReference',
      ]);
      expect(texts(fixture, '.vc-reference-reason')).toEqual([
        'Only a published revision can be referenced.',
        'Only a controlled-term value constraint can be referenced.',
        'A value constraint cannot reference itself.',
      ]);
      const select = dialog.querySelectorAll<HTMLButtonElement>('.vc-reference-result button');
      expect(select).toHaveLength(1);
      expect(select[0]!.getAttribute('aria-label')).toBe('Select Tumours, version 1.0.0');
      select[0]!.click();
      fixture.detectChanges();
      expect(comp.draft().references).toEqual([{ id: TUMOURS, version: '1.0.0', name: 'Tumours' }]);
      expect(text(root(fixture).querySelector('.vc-composition-part .vc-operand-label'))).toBe(`Tumours ${TUMOURS}`);

      comp.config = { searchValueConstraints: () => Promise.reject(new Error('offline')) };
      comp.openReferenceDialog({ scope: 'exclude', group: null });
      await comp.runReferenceSearch();
      fixture.detectChanges();
      expect(text(root(fixture).querySelector('.vc-reference-status'))).toBe('The search failed. Try again.');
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
      expect(texts(fixture, 'details.vc-exclude .vc-operand-label')).toEqual(['melanoma', BENIGN]);

      const saved = comp.currentArtifact!;
      expect((saved['_valueConstraints'] as Record<string, unknown>)['exclude']).toHaveLength(2);
      comp.newArtifact('iri');
      fixture.detectChanges();
      expect(details().open).toBe(false);
      comp.loadArtifact(saved);
      fixture.detectChanges();
      expect(comp.excludeExpanded()).toBe(true);
      expect(details().open).toBe(true);

      details().querySelector<HTMLButtonElement>('button[aria-label="Remove melanoma"]')!.click();
      details().querySelector<HTMLButtonElement>(`button[aria-label="Remove ${BENIGN}"]`)!.click();
      fixture.detectChanges();
      expect(comp.draft().exclude).toEqual({ terms: [], references: [], intersections: [] });
      expect(text(details().querySelector('summary'))).toBe('Exclude terms or value constraints…');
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
        expect(readonly.querySelectorAll('button, input, details')).toHaveLength(0);
        expect(shadow.querySelector('.vc-exclude')).toBeNull();
        expect(texts(fixture, '.vc-composition--readonly .vc-composition-heading')).toEqual([
          'Referenced value constraints',
          'All of:',
          'Excluding:',
        ]);
        expect(texts(fixture, '.vc-composition--readonly .vc-version-badge')).toEqual([
          'Version 1.0.0',
          'Version 2.0.0',
        ]);
        expect(texts(fixture, '.vc-intersection-readonly .vc-operand-label')).toEqual(['melanoma', 'Neoplasm']);
        expect(texts(fixture, '.vc-exclude-readonly .vc-operand-label')).toEqual(['melanoma', BENIGN]);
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
});
