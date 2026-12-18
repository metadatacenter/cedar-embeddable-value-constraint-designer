import { expect, test } from '@playwright/test';
import { classHit, results, source, stubHierarchy, stubSearch } from './support';

test('authors text and controlled-term value constraints and exposes public element API', async ({ page }) => {
  await stubSearch(page, () => ({
    sources: [source('DOID', { name: 'Human Disease Ontology' })],
    results: {
      class: results([classHit('DOID', 'melanoma')]),
    },
  }));
  await stubHierarchy(page, () => null);

  await page.goto('/');
  await page.evaluate(async () => {
    await customElements.whenDefined('cedar-embeddable-value-constraint-designer');
    await customElements.whenDefined('cedar-embeddable-term-picker');
    document.body.innerHTML = '';
    const el = document.createElement('cedar-embeddable-value-constraint-designer') as HTMLElement & {
      config: { terminologyBaseUrl: string };
      newArtifact: (family?: string) => void;
    };
    el.config = { terminologyBaseUrl: '/' };
    document.body.appendChild(el);
    el.newArtifact('iri');
  });

  const host = page.locator('cedar-embeddable-value-constraint-designer');
  await host.getByLabel('Name', { exact: true }).fill('Melanoma terms');

  // Embedded sibling term picker works directly inside CEVCD's shadow tree without double-upgrade.
  const searchBox = host.locator('cetp-term-picker input[type=search]');
  await expect(searchBox).toBeVisible();
  await searchBox.fill('melanoma');
  await host.locator('cetp-term-picker .rowhead').first().waitFor();
  await host.locator('cetp-term-picker .rowhead').first().click();
  await host.locator('cetp-term-picker .child button.pick, cetp-term-picker .child').first().click();

  // Switch to text and verify currentArtifact / validateArtifact / canSave.
  await host.getByRole('button', { name: 'Text', exact: true }).click();
  const confirmDialog = host.locator('dialog.vc-confirm-dialog[open]');
  if (await confirmDialog.isVisible()) {
    await confirmDialog.getByRole('button', { name: 'Switch value constraint type' }).click();
  }
  await host.getByLabel('Minimum length').fill('4');

  const snapshot = await host.evaluate((node) => {
    const el = node as HTMLElement & {
      canSave: boolean;
      isDirty: boolean;
      currentArtifact: Record<string, unknown> | null;
      validateArtifact: (artifact: Record<string, unknown>) => { valid: boolean; canSave: boolean };
    };
    const artifact = el.currentArtifact;
    return {
      canSave: el.canSave,
      isDirty: el.isDirty,
      artifactType: artifact?.['@type'],
      artifactName: artifact?.['schema:name'],
      verdict: artifact ? el.validateArtifact(artifact) : null,
    };
  });

  expect(snapshot.canSave).toBe(true);
  expect(snapshot.isDirty).toBe(true);
  expect(snapshot.artifactType).toBe('https://schema.metadatacenter.org/core/ValueConstraint');
  expect(snapshot.artifactName).toBe('Melanoma terms');
  expect(snapshot.verdict).toMatchObject({ valid: true, canSave: true });
});
