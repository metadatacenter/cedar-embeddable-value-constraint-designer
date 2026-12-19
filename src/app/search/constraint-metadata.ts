import { Directive, effect, inject, input, output, signal } from '@angular/core';
import { TerminologyClient } from './terminology-client';
import { selectorOf, sourceKey } from './source-key';
import { servedAcronym } from './constraint-presentation';
import { isClassHit, type ClassHit, type VersionInfo } from './search-types';

/** Presentation only. Reads belong to the expanded row, never to the search or the saved draft. */
@Directive({ selector: 'dl[cetpMetadata]', exportAs: 'cetpMetadata' })
export class ConstraintMetadata {
  readonly cetpMetadata = input.required<string>();
  readonly acronym = input.required<string>();
  readonly system = input<string | undefined>();
  readonly releaseId = input<string | undefined>();
  readonly endpoint = input<string | null | undefined>();
  private readonly client = inject(TerminologyClient);
  readonly result = signal<{ hit: ClassHit; version?: VersionInfo | undefined } | null>(null);
  /** The class record each read finds, so a row can learn what it says, such as that the term is obsolete. */
  readonly resolved = output<ClassHit>();

  constructor() {
    effect((onCleanup) => {
      const iri = this.cetpMetadata();
      const sourceAcronym = servedAcronym(this.acronym());
      const ref = { sourceAcronym, sourceSystem: this.system() };
      const id = this.releaseId();
      this.result.set(null);
      if (!this.endpoint() || !iri || !sourceAcronym) return;
      const controller = new AbortController();
      onCleanup(() => controller.abort());
      // A branch's root is itself a class. Its class record also carries the definition.
      const source = { ...selectorOf(ref), ...(id ? { version: { id } } : {}) };
      const key = sourceKey(ref);
      void this.client
        .search({ query: iri, types: ['class'], sources: [source], pageSize: 1 }, controller.signal)
        .then((response) => {
          if (controller.signal.aborted) return;
          const block = response.sources.find((item) => sourceKey(item) === key);
          if (!block || block.served === 'unavailable' || (id && block.version?.id !== id)) return;
          const hit = response.results.class?.collection.find(
            (item) => isClassHit(item) && item.termIri === iri && sourceKey(item) === key,
          );
          if (hit && isClassHit(hit)) {
            this.result.set({ hit, version: block.version });
            this.resolved.emit(hit);
          }
        })
        .catch(() => {
          // Optional metadata must not block editing or retry against a different release.
        });
    });
  }
}
