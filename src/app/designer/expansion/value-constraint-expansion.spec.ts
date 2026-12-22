import { commands, historySeeds } from '../../../testing/seeded-history';
import { vi } from 'vitest';
import type { ExpandValueConstraintQuery, ExpandedTermMember } from '../../cevcd-public-api';
import {
  collectExport,
  csvField,
  type Expander,
  ExpansionFailure,
  expansionRequestBody,
  expansionRules,
  exportToJson,
  failureDetail,
  fileStem,
  saveFile,
  membersToCsv,
  readDiff,
  readExpansion,
  statelessExpander,
} from './value-constraint-expansion';

const CLASS = { type: 'class', sourceAcronym: 'DOID', termIri: 'http://purl.obolibrary.org/obo/DOID_1909' };

const query = (overrides: Partial<ExpandValueConstraintQuery> = {}): ExpandValueConstraintQuery => ({
  valueConstraints: { values: [CLASS] },
  id: null,
  version: null,
  unsavedChanges: true,
  limit: 50,
  offset: 0,
  activeOnly: false,
  ...overrides,
});

const member = (n: number, extra: Partial<ExpandedTermMember> = {}): ExpandedTermMember => ({
  iri: `http://example.org/term/${n}`,
  code: `T${n}`,
  display: `Term ${n}`,
  system: 'http://example.org/system',
  version: '1',
  inactive: false,
  sourceAcronym: 'EX',
  ...extra,
});

describe('expansion rules', () => {
  it('keeps values, a nonempty exclude and a true includeInactive, and nothing else the server would refuse', () => {
    const artifact = {
      '@type': 'https://schema.metadatacenter.org/core/ValueConstraint',
      _valueConstraints: {
        datatype: 'iri',
        values: [CLASS],
        exclude: [{ type: 'class', sourceAcronym: 'DOID', termIri: 'http://purl.obolibrary.org/obo/DOID_4' }],
        includeInactive: true,
      },
    };
    expect(expansionRules(artifact)).toEqual({
      values: [CLASS],
      exclude: [{ type: 'class', sourceAcronym: 'DOID', termIri: 'http://purl.obolibrary.org/obo/DOID_4' }],
      includeInactive: true,
    });
    expect(expansionRules({ _valueConstraints: { values: [CLASS], exclude: [], includeInactive: false } })).toEqual({
      values: [CLASS],
    });
    expect(expansionRules({ _valueConstraints: { datatype: 'xsd:string' } })).toBeNull();
    expect(expansionRules({})).toBeNull();
  });

  it('preserves an empty selection and omits absent or null exclusions', () => {
    for (const rules of [{ values: [] }, { values: [], exclude: null }]) {
      expect(expansionRules({ _valueConstraints: rules })).toStrictEqual({ values: [] });
    }
    expect(expansionRequestBody(query())).not.toHaveProperty('filter');
  });

  it('builds the request body from the query, leaving out a blank filter and an absent language', () => {
    expect(expansionRequestBody(query({ filter: '  mel ', offset: 50, activeOnly: true, lang: 'hu' }))).toEqual({
      valueConstraints: { values: [CLASS] },
      filter: 'mel',
      limit: 50,
      offset: 50,
      activeOnly: true,
      lang: 'hu',
    });
    expect(expansionRequestBody(query({ filter: '   ' }))).toEqual({
      valueConstraints: { values: [CLASS] },
      limit: 50,
      offset: 0,
      activeOnly: false,
    });
  });
});

describe('the stateless expander', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each(['Bad Gateway', 'null', '{"message":42}'])('preserves the HTTP refusal for %s', async (body) => {
    vi.stubGlobal('fetch', async () => new Response(body, { status: 502 }));
    await expect(statelessExpander('/')(query())).rejects.toEqual(new ExpansionFailure(502, null));
  });

  it('posts the draft rules to value-constraints/expand beneath the terminology base', async () => {
    const answer = {
      status: 'complete',
      total: 0,
      totalCapped: false,
      offset: 0,
      limit: 50,
      members: [],
      diagnostics: [],
    };
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(answer), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(statelessExpander('https://terminology.example.org/')(query({ filter: 'mel' }))).resolves.toEqual(
      answer,
    );
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://terminology.example.org/value-constraints/expand');
    expect(init.method).toBe('POST');
    expect(new Headers(init.headers).get('Accept')).toBe('application/json');
    expect(new Headers(init.headers).get('Content-Type')).toBe('application/json');
    expect(JSON.parse(init.body as string)).toEqual({
      valueConstraints: { values: [CLASS] },
      filter: 'mel',
      limit: 50,
      offset: 0,
      activeOnly: false,
    });
  });

  it("reports a refusal with the server's status and message, and an unreachable server with neither", async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () => new Response(JSON.stringify({ message: 'The value constraints are malformed.' }), { status: 400 }),
      ),
    );
    await expect(statelessExpander('/')(query())).rejects.toEqual(
      new ExpansionFailure(400, 'The value constraints are malformed.'),
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );
    await expect(statelessExpander('/')(query())).rejects.toEqual(new ExpansionFailure(null, null));
  });
});

describe('reading answers', () => {
  it('keeps server counts for a truncated comparison and derives missing counts from valid changes', () => {
    const term = { iri: 'urn:old', code: 'A', system: 'urn:system', version: '1', inactive: true, display: 'Old' };
    const label = { iri: term.iri, code: term.code, system: term.system, beforeDisplay: 'Old', afterDisplay: 'New' };
    const changes = {
      removed: [term],
      newlyObsolete: [term],
      labelsChanged: [label],
      pathsChanged: ['name'],
      metadataChanged: [{ name: 'A' }],
    };
    expect(readDiff({})).toMatchObject({
      metadataChanged: [],
      metadataChangedCount: 0,
      truncated: false,
      totalCapped: false,
      labelsChanged: [],
      labelsChangedCount: 0,
    });
    expect(readDiff(changes)).toMatchObject({
      ...changes,
      status: 'complete',
      removedCount: 1,
      newlyObsoleteCount: 1,
      labelsChangedCount: 1,
      pathsChangedCount: 1,
      metadataChangedCount: 1,
    });
    const totals = {
      beforeTotal: 100,
      afterTotal: 110,
      sharedCount: 90,
      totalCapped: true,
      truncated: true,
      removedCount: 10,
      newlyObsoleteCount: 5,
      labelsChangedCount: 7,
      pathsChangedCount: 4,
      metadataChangedCount: 2,
    };
    expect(readDiff({ ...changes, ...totals })).toMatchObject({ ...changes, ...totals });
    expect(readDiff({ status: 'unavailable' })).toMatchObject({
      status: 'unavailable',
      labelsChanged: [],
      removed: [],
      newlyObsolete: [],
    });
  });

  it('keeps zero counts and falls back to the valid rows for invalid counts', () => {
    const members = [member(1, { code: '', display: '' })];
    expect(readExpansion({ members, total: 0, limit: 0 })).toMatchObject({
      total: 0,
      limit: 0,
      members: [{ code: null, display: null }],
    });
    for (const count of [-1, '5', Infinity, NaN]) {
      expect(readExpansion({ members, total: count, limit: count })).toMatchObject({ total: 1, limit: 1 });
    }
    expect(readExpansion({ total: 2.9 }).total).toBe(2);
    expect(readExpansion({ total: null, members }).total).toBe(1);
  });

  it('reads a partial expansion defensively and refuses one that is not an object', () => {
    expect(readExpansion({ members: [{ iri: 'http://x.org/1', inactive: true }, { code: 'no iri' }, 7] })).toEqual({
      status: 'complete',
      total: 1,
      totalCapped: false,
      offset: 0,
      limit: 1,
      members: [
        {
          iri: 'http://x.org/1',
          code: null,
          display: null,
          system: null,
          version: null,
          inactive: true,
          sourceAcronym: null,
        },
      ],
      diagnostics: [],
    });
    expect(readExpansion({ status: 'unavailable', diagnostics: ['No local snapshot of NCIT.', 3] })).toMatchObject({
      status: 'unavailable',
      members: [],
      diagnostics: ['No local snapshot of NCIT.'],
    });
    expect(() => readExpansion(null)).toThrow();
    expect(() => readExpansion([])).toThrow();
  });

  it('reads a diff, keeping the path changes the designer does not show', () => {
    const diff = readDiff({
      status: 'complete',
      addedCount: 3,
      added: [{ iri: 'http://x.org/a', display: 'A', inactive: false }],
      labelsChanged: [{ iri: 'http://x.org/l', beforeDisplay: 'Old', afterDisplay: 'New' }],
      pathsChanged: ['http://x.org/p'],
      truncated: true,
    });
    expect(diff).toMatchObject({
      addedCount: 3,
      removedCount: 0,
      labelsChangedCount: 1,
      pathsChangedCount: 1,
      truncated: true,
      added: [{ iri: 'http://x.org/a', display: 'A', inactive: false }],
      labelsChanged: [{ iri: 'http://x.org/l', beforeDisplay: 'Old', afterDisplay: 'New' }],
      pathsChanged: ['http://x.org/p'],
    });
    expect(() => readDiff('nope')).toThrow();
  });
});

describe('downloads', () => {
  it('stops at an empty page even if the server still advertises more rows', async () => {
    const expand = vi
      .fn<Expander>()
      .mockResolvedValueOnce({ total: 4, members: [member(1)] })
      .mockResolvedValueOnce({ total: 4, members: [] })
      .mockRejectedValue(new Error('Repeated empty page'));
    const result = await collectExport(expand, query());
    expect(result).toMatchObject({ total: 4, truncated: true, members: [member(1)] });
    expect(expand).toHaveBeenCalledTimes(2);
  });

  it('limits an oversized response and makes no request for a zero-row export', async () => {
    const expand = vi.fn<Expander>().mockResolvedValueOnce({ total: 3, members: [member(1), member(2), member(3)] });
    expect(await collectExport(expand, query(), 0)).toMatchObject({ total: 0, totalCapped: false, members: [] });
    expect(expand).not.toHaveBeenCalled();
    expect(await collectExport(expand, query(), 2)).toMatchObject({
      total: 3,
      truncated: true,
      members: [member(1), member(2)],
    });
    expect(expand).toHaveBeenCalledTimes(1);
  });

  it('takes only the remaining rows from an oversized second page', async () => {
    const expand = vi
      .fn<Expander>()
      .mockResolvedValueOnce({ total: 3, members: [member(1)] })
      .mockResolvedValueOnce({ total: 3, members: [member(2), member(3)] });
    const result = await collectExport(expand, query(), 2);
    expect(result.members).toEqual([member(1), member(2)]);
    expect(result.truncated).toBe(true);
  });

  it('leaves an absent field empty and keeps a literal false', () => {
    expect([csvField(null), csvField(undefined), csvField(false)]).toEqual(['', '', 'false']);
  });

  it('escapes CSV fields as RFC 4180 requires and ends each row with CRLF', () => {
    expect(csvField('plain')).toBe('plain');
    expect(csvField('a,b')).toBe('"a,b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField('two\nlines')).toBe('"two\nlines"');
    expect(csvField('cr\rhere')).toBe('"cr\rhere"');
    expect(csvField(null)).toBe('');
    expect(csvField(true)).toBe('true');
    expect(
      membersToCsv([
        member(1, { display: 'Melanoma, malignant', inactive: true }),
        member(2, { code: null, display: 'The "big" one', sourceAcronym: null }),
      ]),
    ).toBe(
      [
        'iri,code,display,system,version,inactive,sourceAcronym',
        'http://example.org/term/1,T1,"Melanoma, malignant",http://example.org/system,1,true,EX',
        'http://example.org/term/2,,"The ""big"" one",http://example.org/system,1,false,',
        '',
      ].join('\r\n'),
    );
  });

  it('writes the JSON download with its status, totals, truncation, members and diagnostics', () => {
    const text = exportToJson({
      status: 'complete',
      total: 7,
      totalCapped: false,
      truncated: true,
      members: [member(1)],
      diagnostics: ['note'],
    });
    expect(JSON.parse(text)).toEqual({
      status: 'complete',
      total: 7,
      totalCapped: false,
      truncated: true,
      members: [member(1)],
      diagnostics: ['note'],
    });
    expect(text).toContain('\n  "status"');
    expect(text.endsWith('\n')).toBe(true);
  });

  /** An expander over `total` terms that serves the pages asked for. */
  const pages = (total: number, totalCapped = false) =>
    vi.fn<Expander>(async (q) => {
      if (q.offset >= total) throw new Error('Read past the last row');
      return {
        status: 'complete',
        total,
        totalCapped,
        offset: q.offset,
        limit: q.limit,
        members: Array.from({ length: Math.max(0, Math.min(q.limit, total - q.offset)) }, (_, i) =>
          member(q.offset + i),
        ),
        diagnostics: [],
      };
    });

  it('collects every row in pages of 200 when the matching terms fit the download', async () => {
    const expand = pages(450);
    const result = await collectExport(expand, { ...query(), filter: 'term' });
    expect(result).toMatchObject({ status: 'complete', total: 450, totalCapped: false, truncated: false });
    expect(result.members).toHaveLength(450);
    expect(expand.mock.calls.map(([q]) => [q.offset, q.limit, q.filter])).toEqual([
      [0, 200, 'term'],
      [200, 200, 'term'],
      [400, 200, 'term'],
    ]);
  });

  it('stops at the row limit and says the download is cut short, or that the server capped it', async () => {
    const expand = pages(12_000);
    const cut = await collectExport(expand, query(), 500);
    expect(cut).toMatchObject({ total: 12_000, truncated: true, totalCapped: false });
    expect(cut.members).toHaveLength(500);
    expect(expand.mock.calls.map(([q]) => q.limit)).toEqual([200, 200, 100]);

    const capped = await collectExport(pages(300, true), query(), 5000);
    expect(capped).toMatchObject({ total: 300, truncated: true, totalCapped: true });
  });

  it('is unavailable, with the diagnostics, when a page is', async () => {
    const expand = vi.fn<Expander>(async () => ({
      status: 'unavailable',
      total: 0,
      members: [],
      diagnostics: ['A reference has no resolved rules.'],
    }));
    expect(await collectExport(expand, query())).toEqual({
      status: 'unavailable',
      total: 0,
      totalCapped: false,
      truncated: false,
      members: [],
      diagnostics: ['A reference has no resolved rules.'],
    });
  });

  it('names a file after the value constraint, safely', () => {
    expect(fileStem('Human diseases (DOID)')).toBe('Human-diseases-DOID');
    expect(fileStem('---ICD_10.R1---')).toBe('ICD_10.R1');
    expect(fileStem(' --- ')).toBe('value-constraint');
    expect(fileStem('   ')).toBe('value-constraint');
  });
});

describe('generated expansion boundaries', () => {
  for (const seed of historySeeds(8)) {
    it(`paginates short responses with no repeated or missing rows, seed ${seed}`, async () => {
      const { a, b, c } = commands(seed, 1, 1)[0]!;
      const total = 210 + (a % 400);
      const pageSize = 10 + (b % 69);
      const cap = c % 2 ? total + 10 : total - 1;
      const offsets: number[] = [];
      const collected = await collectExport(
        async ({ limit, offset }) => {
          offsets.push(offset);
          const count = Math.min(limit, pageSize, total - offset);
          if (count < 1) throw new Error('Read past the last row');
          return {
            status: 'complete',
            total,
            limit,
            offset,
            diagnostics: ['same note'],
            members: Array.from({ length: count }, (_, i) => ({ iri: 'urn:test:' + (i + offset) })),
          };
        },
        query(),
        cap,
      );
      const expected = Math.min(total, cap);
      expect(offsets).toEqual(Array.from({ length: Math.ceil(expected / pageSize) }, (_, i) => i * pageSize));
      expect(collected.members.map((m) => m.iri)).toEqual(Array.from({ length: expected }, (_, i) => 'urn:test:' + i));
      expect(collected).toMatchObject({ total, truncated: cap < total, diagnostics: ['same note'] });
    });
  }
  it('discards every prior page if the next one becomes unavailable', async () => {
    const result = await collectExport(
      async ({ offset }) =>
        offset === 0
          ? { status: 'complete', total: 2, members: [{ iri: 'urn:first' }], diagnostics: ['initial'] }
          : { status: 'unavailable', diagnostics: ['offline'], members: [] },
      query(),
    );
    expect(result).toEqual({
      status: 'unavailable',
      total: 0,
      totalCapped: false,
      truncated: false,
      members: [],
      diagnostics: ['initial', 'offline'],
    });
  });
});

describe('export resources and host failure details', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it.each([true, false])('releases the download URL after the click, including a refused click (%s)', (refused) => {
    vi.useFakeTimers();
    const url = 'blob:https://example.org/export';
    const createObjectURL = vi.fn(() => url);
    const revokeObjectURL = vi.fn();
    const click = vi.fn(() => {
      if (refused) throw new Error('refused');
    });
    const link = { href: '', download: '', click };
    const createElement = vi.fn(() => link);
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
    vi.stubGlobal('document', { createElement });
    const save = () => saveFile('terms.csv', 'iri', 'text/csv');
    if (refused) expect(save).toThrow('refused');
    else save();
    expect(createElement).toHaveBeenCalledWith('a');
    expect(createObjectURL).toHaveBeenCalledWith(expect.objectContaining({ size: 3, type: 'text/csv' }));
    expect(link).toMatchObject({ href: url, download: 'terms.csv' });
    expect(click).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).not.toHaveBeenCalled();
    vi.advanceTimersByTime(0);
    expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith(url);
  });

  it('propagates caller cancellation without replacing it with a network failure', async () => {
    const controller = new AbortController();
    const reason = new Error('closed');
    const fetchMock = vi.fn(
      (_url: string, { signal }: RequestInit) =>
        new Promise<Response>((_, reject) => {
          signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const answer = statelessExpander('https://example.org/')(query(), controller.signal);
    const sent = fetchMock.mock.calls[0]?.[1].signal;
    expect(sent?.aborted).toBe(false);
    controller.abort(reason);
    expect(sent?.aborted).toBe(true);
    await expect(answer).rejects.toBe(reason);
    expect(failureDetail(reason)).toBeNull();
    expect(failureDetail(new ExpansionFailure(403, 'Forbidden'))).toBe('Forbidden');
  });

  it('retains valid metadata and term changes alongside malformed rows', () => {
    const metadata = { key: 'version', before: '1.0.0', after: '1.1.0' };
    const valid = { iri: CLASS.termIri, beforeDisplay: 'old', afterDisplay: 'new' };
    const rows = [null, { iri: false }, valid];
    const diff = readDiff({ added: rows, labelsChanged: rows, metadataChanged: [null, [], metadata, 'bad'] });
    expect(diff.metadataChanged).toEqual([metadata]);
    expect(diff.added).toEqual([expect.objectContaining({ iri: CLASS.termIri })]);
    expect(diff.labelsChanged).toEqual([expect.objectContaining(valid)]);
  });

  it('propagates aborts and timeouts raised while reading the response body', async () => {
    const controller = new AbortController();
    const reason = new Error('cancelled mid-stream');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => {
          controller.abort(reason);
          throw reason;
        },
      })),
    );
    await expect(statelessExpander('https://example.org/')(query(), controller.signal)).rejects.toBe(reason);

    const timedOut = new AbortController();
    timedOut.abort(new DOMException('timed out', 'TimeoutError'));
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timedOut.signal);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => {
          throw new DOMException('timed out', 'TimeoutError');
        },
      })),
    );
    await expect(statelessExpander('https://example.org/')(query())).rejects.toMatchObject({
      httpStatus: null,
      detail: null,
    });
  });
});
