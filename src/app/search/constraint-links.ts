/**
 * The links a constraint can carry: a page about the term and an icon for it.
 *
 * Declared here rather than taken from the model library because it is part of the contract a host
 * compiles against. The npm package ships this declaration and not the library, so a declaration
 * that named the library left every host that did not install it with an import it could not
 * resolve. `constraint-links.spec.ts` holds it identical to the library's.
 */
export interface ConstraintLinks {
  readonly landingPage?: string;
  readonly icon?: string;
}
