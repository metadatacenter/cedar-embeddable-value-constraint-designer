import { CSP_NONCE } from '@angular/core';
import { createCustomElement } from '@angular/elements';
import { createApplication } from '@angular/platform-browser';
import { CETP_TAG, CedarEmbeddableTermPicker } from './app/cedar-embeddable-term-picker';
import { CedarEmbeddableValueConstraintDesignerElementComponent } from './app/designer/cedar-embeddable-value-constraint-designer.element';
import {
  CEVCD_TAG,
  createTermPickerCustomElement,
  createValueConstraintDesignerCustomElement,
  defineCustomElementOnce,
  resolveCspNonce,
} from './custom-element';
import { version } from '../package.json';

interface CedarValueConstraintDesignerBootstrapState {
  cedarEmbeddableValueConstraintDesignerBootstrap?: Promise<unknown>;
  cedarEmbeddableValueConstraintDesignerVersion?: string;
}

/**
 * Register `<cedar-embeddable-value-constraint-designer>` and its sibling
 * `<cedar-embeddable-term-picker>` from one zoneless Angular application.
 *
 * `createApplication` rather than `bootstrapApplication`: nothing on the page is
 * bootstrapped by us. The host decides where and when either custom element appears,
 * and the application exists only to give both elements an injector.
 *
 * Without Angular's global error listeners, so a host page's own failures remain the host's.
 *
 * Registration is guarded so a second copy of this bundle leaves already-defined custom elements
 * to the first copy without starting a redundant Angular application.
 */
const TAGS = [CEVCD_TAG, CETP_TAG] as const;

const servedElsewhere = (): boolean => {
  const existing = TAGS.filter((tag) => customElements.get(tag));
  for (const tag of existing) {
    console.warn(`<${tag}> is already defined; this bundle is not the one serving it.`);
  }
  return existing.length === TAGS.length;
};

const scriptNonce =
  typeof document !== 'undefined' && document.currentScript instanceof HTMLScriptElement
    ? document.currentScript.nonce || document.currentScript.getAttribute('nonce')
    : null;

const bootstrapState =
  typeof window === 'undefined'
    ? ({} as CedarValueConstraintDesignerBootstrapState)
    : (window as Window & CedarValueConstraintDesignerBootstrapState);

if (!servedElsewhere() && !bootstrapState.cedarEmbeddableValueConstraintDesignerBootstrap) {
  bootstrapState.cedarEmbeddableValueConstraintDesignerVersion = version;
  const nonce = resolveCspNonce(typeof document === 'undefined' ? undefined : document, scriptNonce);
  const bootstrap = createApplication(
    nonce ? { providers: [{ provide: CSP_NONCE, useValue: nonce }] } : undefined,
  ).then((application) => {
    if (servedElsewhere()) {
      application.destroy();
      return;
    }
    defineCustomElementOnce(CEVCD_TAG, () =>
      createValueConstraintDesignerCustomElement(
        createCustomElement(CedarEmbeddableValueConstraintDesignerElementComponent, {
          injector: application.injector,
        }),
      ),
    );
    defineCustomElementOnce(CETP_TAG, () =>
      createTermPickerCustomElement(createCustomElement(CedarEmbeddableTermPicker, { injector: application.injector })),
    );
  });
  bootstrapState.cedarEmbeddableValueConstraintDesignerBootstrap = bootstrap;
  void bootstrap.catch((error: unknown) => {
    if (bootstrapState.cedarEmbeddableValueConstraintDesignerBootstrap === bootstrap) {
      delete bootstrapState.cedarEmbeddableValueConstraintDesignerBootstrap;
      delete bootstrapState.cedarEmbeddableValueConstraintDesignerVersion;
    }
    console.error(error);
  });
}
