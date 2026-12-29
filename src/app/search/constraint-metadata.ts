import { Directive, effect, inject, input, output, signal } from '@angular/core';
import { TerminologyClient } from './terminology-client';
import { selectorOf, sourceKey, type SourceRef } from './source-key';
import { servedAcronym } from './constraint-presentation';
import { isClassHit, type ClassHit, type VersionInfo } from './search-types';

/** What the server holds about one source, at the release asked for or its current one. */
export interface ClassRecord {
  /** The class asked for. Absent where only the release was, or where that release lacks the class. */
  readonly hit?: ClassHit;
  readonly version?: VersionInfo | undefined;
}

/**
 * A class as one release of its source records it, with that release, or null where the source did
 * not answer at it. An empty `iri` asks for the release alone.
 */
export async function readClassRecord(
  client: TerminologyClient,
  ref: SourceRef,
  iri: string,
  release: string | undefined,
  signal?: AbortSignal,
): Promise<ClassRecord | null> {
  const key = sourceKey(ref);
  const response = await client.search(
    {
      query: iri || ref.sourceAcronym,
      types: [iri ? 'class' : 'ontology'],
      sources: [{ ...selectorOf(ref), ...(release ? { version: { id: release } } : {}) }],
      pageSize: 1,
    },
    signal,
  );
  const block = response.sources.find((item) => sourceKey(item) === key);
  if (!block || block.served === 'unavailable' || (release && block.version?.id !== release)) return null;
  const hit = response.results.class?.collection.find(
    (item): item is ClassHit => isClassHit(item) && item.termIri === iri && sourceKey(item) === key,
  );
  return { ...(hit === undefined ? {} : { hit }), version: block.version };
}

/** Presentation only. Reads belong to the expanded row, never to the search or the saved draft. */
@Directive({ selector: 'dl[cetpMetadata]', exportAs: 'cetpMetadata' })
export class ConstraintMetadata {
  /** The class the row names, or empty for a row that names none. */
  readonly cetpMetadata = input.required<string>();
  /** Whether a row that names no class still needs its source's release. */
  readonly releaseWanted = input(false);
  readonly acronym = input.required<string>();
  readonly system = input<string | undefined>();
  readonly releaseId = input<string | undefined>();
  readonly endpoint = input<string | null | undefined>();
  private readonly client = inject(TerminologyClient);
  readonly result = signal<ClassRecord | null>(null);
  /** The class record each read finds, so a row can learn what it says, such as that the term is obsolete. */
  readonly resolved = output<ClassHit>();

  constructor() {
    effect((onCleanup) => {
      const iri = this.cetpMetadata();
      const releaseWanted = this.releaseWanted();
      const sourceAcronym = servedAcronym(this.acronym());
      const ref = { sourceAcronym, sourceSystem: this.system() };
      const id = this.releaseId();
      this.result.set(null);
      if (!this.endpoint() || !(iri || releaseWanted) || !sourceAcronym) return;
      const controller = new AbortController();
      onCleanup(() => controller.abort());
      // A branch's root is itself a class. Its class record also carries the definition.
      void readClassRecord(this.client, ref, iri, id, controller.signal)
        .then((record) => {
          if (controller.signal.aborted || record === null || (iri && !record.hit)) return;
          this.result.set(record);
          if (record.hit) this.resolved.emit(record.hit);
        })
        .catch(() => {
          // Optional metadata must not block editing or retry against a different release.
        });
    });
  }
}
