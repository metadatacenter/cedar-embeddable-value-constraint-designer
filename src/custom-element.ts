import type { NgElement, NgElementConstructor } from '@angular/elements';
import type {
  CetpValidationReport,
  CevcdArtifactVerdict,
  CevcdJsonObject,
  CevcdValidationReport,
} from './app/cevcd-public-api';
import { validateValueConstraintArtifact } from './app/designer/model/value-constraint-draft';

export const CEVCD_TAG = 'cedar-embeddable-value-constraint-designer';

type CustomElementRegistryLike = Pick<CustomElementRegistry, 'define' | 'get'>;

/**
 * Resolve the page's CSP nonce for `<style>` tags installed by standalone bundles.
 *
 * Checks `ngCspNonce` on `<body>` or any descendant, then `<meta name="csp-nonce">`,
 * then the `<script>` element that loaded the bundle.
 */
export function resolveCspNonce(
  doc: Document | undefined = typeof document === 'undefined' ? undefined : document,
  scriptNonce: string | null = null,
): string | null {
  if (!doc) return null;
  const nonce =
    doc.body?.getAttribute('ngCspNonce') ||
    doc.body?.querySelector('[ngCspNonce]')?.getAttribute('ngCspNonce') ||
    doc.querySelector('meta[name="csp-nonce"]')?.getAttribute('content') ||
    scriptNonce;
  return nonce ? nonce.trim() || null : null;
}

/**
 * Attach read-only getters and non-writable methods to an Angular Elements constructor.
 *
 * Keeps getters and methods off `observedAttributes`, prevents accidental overwrites,
 * and provides safe pre-connect defaults or clear errors before `connectedCallback()`.
 */
export function withPublicMembers<T>(
  base: NgElementConstructor<T>,
  getters: Readonly<Record<string, () => unknown>>,
  methods: Readonly<Record<string, (...args: unknown[]) => unknown>>,
): CustomElementConstructor {
  class ExtendedElement extends (base as unknown as typeof HTMLElement) {}
  for (const [name, fallback] of Object.entries(getters)) {
    Object.defineProperty(ExtendedElement.prototype, name, {
      get(this: NgElement) {
        const value = this.ngElementStrategy.getInputValue(name);
        return value === undefined ? fallback() : value;
      },
      configurable: true,
      enumerable: true,
    });
  }
  for (const [name, fallback] of Object.entries(methods)) {
    Object.defineProperty(ExtendedElement.prototype, name, {
      value(this: NgElement, ...args: unknown[]) {
        const fn = this.ngElementStrategy.getInputValue(name);
        if (typeof fn === 'function') {
          return (fn as (...callArgs: unknown[]) => unknown)(...args);
        }
        return fallback(...args);
      },
      configurable: true,
      enumerable: false,
      writable: false,
    });
  }
  return ExtendedElement;
}

const emptyValidationReport = (): CevcdValidationReport => ({ valid: false, canSave: false, issues: [] });

const requireConnected = (tag: string, method: string): never => {
  throw new Error(`Connect <${tag}> to the document before calling ${method}().`);
};

const staticValidateArtifact = (artifact: unknown): CevcdArtifactVerdict =>
  validateValueConstraintArtifact(artifact as CevcdJsonObject);

export function createValueConstraintDesignerCustomElement<T>(base: NgElementConstructor<T>): CustomElementConstructor {
  return withPublicMembers(
    base,
    {
      currentArtifact: () => null,
      isDirty: () => false,
      canSave: () => false,
      validationReport: emptyValidationReport,
    },
    {
      loadArtifact: () => requireConnected(CEVCD_TAG, 'loadArtifact'),
      newArtifact: () => requireConnected(CEVCD_TAG, 'newArtifact'),
      revealValidationFinding: () => false,
      validate: emptyValidationReport,
      validateArtifact: staticValidateArtifact,
    },
  );
}

export function createTermPickerCustomElement<T>(base: NgElementConstructor<T>): CustomElementConstructor {
  class TermPickerElement extends (base as unknown as typeof HTMLElement) {}
  // Focusing the element focuses its search box, which is where an author who opens the picker starts.
  Object.defineProperty(TermPickerElement.prototype, 'focus', {
    value(this: NgElement, options?: FocusOptions): void {
      const focusSearch: unknown = this.ngElementStrategy.getInputValue('focusSearch');
      if (typeof focusSearch === 'function') focusSearch(options);
      else HTMLElement.prototype.focus.call(this, options);
    },
    configurable: true,
    enumerable: false,
    writable: true,
  });
  Object.defineProperty(TermPickerElement.prototype, 'validationReport', {
    get(this: NgElement): CetpValidationReport {
      const report = this.ngElementStrategy.getInputValue('currentValidationReport') as
        CetpValidationReport | undefined;
      return report ?? { valid: true, issues: [] };
    },
    configurable: true,
    enumerable: true,
  });
  return TermPickerElement;
}

export function defineCustomElementOnce(
  name: string,
  createElement: () => CustomElementConstructor,
  registry: CustomElementRegistryLike = customElements,
): boolean {
  if (registry.get(name)) {
    return false;
  }
  registry.define(name, createElement());
  return true;
}
