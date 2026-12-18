import { TestBed } from '@angular/core/testing';
import { CedarEmbeddableValueConstraintDesignerElementComponent } from './cedar-embeddable-value-constraint-designer.element';
import {
  newValueConstraintDraft,
  readValueConstraint,
  valueConstraintToJson,
  valueConstraintToYaml,
} from './model/value-constraint-draft';
import type { CevcdJsonObject } from '../cevcd-public-api';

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
});
