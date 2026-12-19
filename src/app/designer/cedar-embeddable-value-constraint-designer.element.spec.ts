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
import type { BranchConstraint } from '../search/constraint-set';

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
    const iriJson = comp.currentArtifact!;
    const roundtripped = readValueConstraint(iriJson);
    expect(roundtripped.controlledTermSet.constraints[0]).toMatchObject({
      sourceType: 'ontology',
      ontologyId: 'DOID',
      exclusions: ['http://purl.obolibrary.org/obo/DOID_4'],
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
              exclusions: ['http://purl.obolibrary.org/obo/DOID_4'],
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
});
