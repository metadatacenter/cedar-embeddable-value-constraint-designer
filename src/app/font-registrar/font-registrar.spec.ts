import { afterEach, describe, expect, it } from 'vitest';
import { CSP_NONCE } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { fontFaceSet } from '@org.metadatacenter/cedar-design-tokens/font-faces';
import { FontRegistrar } from './font-registrar';

const registered = () => document.head.querySelectorAll(`style[data-cedar-font-faces="${fontFaceSet}"]`);

describe('the font registrar', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
    registered().forEach((style) => style.remove());
  });

  it("puts the picker's faces into the document's head once, however many pickers start", () => {
    TestBed.createComponent(FontRegistrar);
    TestBed.createComponent(FontRegistrar);
    const styles = registered();
    expect(styles).toHaveLength(1);
    expect(styles[0]?.textContent).toMatch(/^@font-face\{font-family:"CEDAR Roboto"/);
    expect(styles[0]?.hasAttribute('nonce')).toBe(false);
  });

  it("carries the host's nonce, so a strict policy admits the faces", () => {
    TestBed.configureTestingModule({ providers: [{ provide: CSP_NONCE, useValue: 'host-nonce' }] });
    TestBed.createComponent(FontRegistrar);
    expect(registered()[0]?.getAttribute('nonce')).toBe('host-nonce');
  });

  it('leaves faces another CEDAR component registered as they are', () => {
    const earlier = document.createElement('style');
    earlier.setAttribute('data-cedar-font-faces', fontFaceSet);
    document.head.append(earlier);
    TestBed.configureTestingModule({ providers: [{ provide: CSP_NONCE, useValue: 'host-nonce' }] });
    TestBed.createComponent(FontRegistrar);
    expect([...registered()]).toEqual([earlier]);
  });
});
