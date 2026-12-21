import type {
  CevcdJsonObject,
  CevcdJsonValue,
  DiffLabelChange,
  DiffTermMember,
  ExpandedTermMember,
  ExpandValueConstraintQuery,
  ValueConstraintDiffResponse,
  ValueConstraintExpansionResponse,
} from '../../cevcd-public-api';

/** The rows one page of the Preview tab shows. */
export const PREVIEW_PAGE_SIZE = 50;
/** The rows each request of a download asks for: the most the server returns at once. */
export const EXPORT_PAGE_SIZE = 200;
/** The most rows a download holds, so a large expansion cannot stall the page. */
export const EXPORT_ROW_LIMIT = 5000;

/** How long the designer waits for the terminology server before it reports no answer. */
const REQUEST_TIMEOUT_MS = 30_000;

/** The rule keys of `_valueConstraints` an expansion reads. The server refuses any other key. */
const EXPANSION_RULE_KEYS = ['values', 'exclude', 'includeInactive'] as const;

/** Lists one page of an expansion. The signal, when given, withdraws a request no longer wanted. */
export type Expander = (query: ExpandValueConstraintQuery, signal?: AbortSignal) => Promise<unknown>;

/**
 * Why a request returned no expansion. It carries the server's own words where the server gave
 * any, which are English, and the HTTP status otherwise. It carries no text of the designer's own,
 * which the designer states in the author's language.
 */
export class ExpansionFailure {
  constructor(
    readonly httpStatus: number | null,
    readonly detail: string | null,
  ) {}
}

/**
 * The coded rules of a controlled-term value constraint, as an expansion request carries them:
 * `values`, and `exclude` and `includeInactive` when the artifact states them. Null for an
 * artifact that states no `values`.
 */
export function expansionRules(artifact: CevcdJsonObject): CevcdJsonObject | null {
  const rules = artifact['_valueConstraints'];
  if (!isObject(rules) || !Array.isArray(rules['values'])) return null;
  const picked: CevcdJsonObject = {};
  for (const key of EXPANSION_RULE_KEYS) {
    const value = rules[key];
    if (value === undefined || value === null) continue;
    if (key === 'exclude' && Array.isArray(value) && value.length === 0) continue;
    if (key === 'includeInactive' && value !== true) continue;
    picked[key] = value as CevcdJsonValue;
  }
  return picked;
}

/** The body of `POST /value-constraints/expand`, holding only the keys the server accepts. */
export function expansionRequestBody(query: ExpandValueConstraintQuery): CevcdJsonObject {
  const filter = query.filter?.trim() ?? '';
  return {
    valueConstraints: query.valueConstraints,
    ...(filter ? { filter } : {}),
    limit: query.limit,
    offset: query.offset,
    activeOnly: query.activeOnly,
    ...(query.lang ? { lang: query.lang } : {}),
  };
}

/**
 * The designer's own expander, which sends a draft's coded rules to
 * `POST {base}value-constraints/expand`. `base` is a terminology base URL as `serverBase`
 * normalizes it, ending in one slash.
 */
export function statelessExpander(base: string): Expander {
  const endpoint = `${base}value-constraints/expand`;
  return async (query, signal) => {
    const deadline = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(expansionRequestBody(query)),
        signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new ExpansionFailure(null, null);
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch (error) {
      if (signal?.aborted) throw error;
      if (deadline.aborted) throw new ExpansionFailure(null, null);
      body = null;
    }
    if (!response.ok) {
      const message = isObject(body) && typeof body['message'] === 'string' ? body['message'] : null;
      throw new ExpansionFailure(response.status, message);
    }
    return body;
  };
}

/** The server's words about a failure, where it gave any. */
export function failureDetail(failure: unknown): string | null {
  if (failure instanceof ExpansionFailure) return failure.detail;
  return null;
}

/**
 * An expansion answer, read defensively: a host's callback or a proxy may return a partial shape,
 * and a missing list reads as an empty one rather than breaking the panel. A value that is not an
 * object is refused.
 */
export function readExpansion(raw: unknown): ValueConstraintExpansionResponse {
  if (!isObject(raw)) throw new ExpansionFailure(null, null);
  const members = Array.isArray(raw['members']) ? raw['members'].flatMap(readExpandedMember) : [];
  return {
    status: raw['status'] === 'unavailable' ? 'unavailable' : 'complete',
    total: count(raw['total'], members.length),
    totalCapped: raw['totalCapped'] === true,
    offset: count(raw['offset'], 0),
    limit: count(raw['limit'], members.length),
    members,
    diagnostics: strings(raw['diagnostics']),
  };
}

/** A diff answer, read as defensively as an expansion. */
export function readDiff(raw: unknown): ValueConstraintDiffResponse {
  if (!isObject(raw)) throw new ExpansionFailure(null, null);
  const added = terms(raw['added']);
  const removed = terms(raw['removed']);
  const newlyObsolete = terms(raw['newlyObsolete']);
  const labelsChanged = Array.isArray(raw['labelsChanged']) ? raw['labelsChanged'].flatMap(readLabelChange) : [];
  const pathsChanged = strings(raw['pathsChanged']);
  const metadataChanged = Array.isArray(raw['metadataChanged'])
    ? raw['metadataChanged'].filter((entry): entry is Record<string, unknown> => isObject(entry))
    : [];
  return {
    status: raw['status'] === 'unavailable' ? 'unavailable' : 'complete',
    beforeTotal: count(raw['beforeTotal'], 0),
    afterTotal: count(raw['afterTotal'], 0),
    sharedCount: count(raw['sharedCount'], 0),
    totalCapped: raw['totalCapped'] === true,
    truncated: raw['truncated'] === true,
    addedCount: count(raw['addedCount'], added.length),
    removedCount: count(raw['removedCount'], removed.length),
    newlyObsoleteCount: count(raw['newlyObsoleteCount'], newlyObsolete.length),
    labelsChangedCount: count(raw['labelsChangedCount'], labelsChanged.length),
    pathsChangedCount: count(raw['pathsChangedCount'], pathsChanged.length),
    metadataChangedCount: count(raw['metadataChangedCount'], metadataChanged.length),
    added,
    removed,
    newlyObsolete,
    labelsChanged,
    pathsChanged,
    metadataChanged,
    diagnostics: strings(raw['diagnostics']),
  };
}

/** The rows a download holds, and whether they are every row the expansion admits. */
export interface ExpansionExport {
  status: 'complete' | 'unavailable';
  total: number;
  totalCapped: boolean;
  /** True when the download holds fewer rows than match: the server's or the download's limit cut it. */
  truncated: boolean;
  members: ExpandedTermMember[];
  diagnostics: string[];
}

/**
 * Collects up to `rowLimit` rows of an expansion, `EXPORT_PAGE_SIZE` at a time, from its first
 * row. An unavailable page makes the whole download unavailable, with the server's diagnostics.
 */
export async function collectExport(
  expand: Expander,
  query: Omit<ExpandValueConstraintQuery, 'limit' | 'offset'>,
  rowLimit = EXPORT_ROW_LIMIT,
  signal?: AbortSignal,
): Promise<ExpansionExport> {
  const members: ExpandedTermMember[] = [];
  const diagnostics = new Set<string>();
  let total = 0;
  let totalCapped = false;
  while (members.length < rowLimit) {
    const page = readExpansion(
      await expand(
        { ...query, limit: Math.min(EXPORT_PAGE_SIZE, rowLimit - members.length), offset: members.length },
        signal,
      ),
    );
    for (const diagnostic of page.diagnostics) diagnostics.add(diagnostic);
    if (page.status === 'unavailable') {
      return {
        status: 'unavailable',
        total: 0,
        totalCapped: false,
        truncated: false,
        members: [],
        diagnostics: [...diagnostics],
      };
    }
    total = page.total;
    totalCapped = page.totalCapped;
    members.push(...page.members.slice(0, rowLimit - members.length));
    if (page.members.length === 0 || members.length >= total) break;
  }
  return {
    status: 'complete',
    total,
    totalCapped,
    truncated: totalCapped || members.length < total,
    members,
    diagnostics: [...diagnostics],
  };
}

/** The columns of a CSV download, in order. */
export const CSV_COLUMNS = ['iri', 'code', 'display', 'system', 'version', 'inactive', 'sourceAcronym'] as const;

/**
 * One CSV field as RFC 4180 writes it: quoted, with each quote doubled, when it holds a comma, a
 * quote or a line break, and as it is otherwise.
 */
export function csvField(value: string | boolean | null | undefined): string {
  const text = value === null || value === undefined ? '' : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Members as an RFC 4180 CSV document: a header row, then one row per member, each ended by CRLF. */
export function membersToCsv(members: readonly ExpandedTermMember[]): string {
  const rows = [CSV_COLUMNS.join(',')];
  for (const member of members) {
    rows.push(
      [member.iri, member.code, member.display, member.system, member.version, member.inactive, member.sourceAcronym]
        .map(csvField)
        .join(','),
    );
  }
  return rows.join('\r\n') + '\r\n';
}

/** A download as formatted JSON. */
export function exportToJson(result: ExpansionExport): string {
  const { status, total, totalCapped, truncated, members, diagnostics } = result;
  return JSON.stringify({ status, total, totalCapped, truncated, members, diagnostics }, null, 2) + '\n';
}

/** A file name stem built from a value constraint's name, safe on every file system. */
export function fileStem(name: string): string {
  const safe = name
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return safe || 'value-constraint';
}

/** Offers text to the browser as a file to save. */
export function saveFile(name: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
  } finally {
    // Delay revocation for Safari, and release the blob even if the host refuses the click.
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function count(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function readExpandedMember(raw: unknown): ExpandedTermMember[] {
  if (!isObject(raw) || typeof raw['iri'] !== 'string') return [];
  return [
    {
      iri: raw['iri'],
      code: text(raw['code']),
      display: text(raw['display']),
      system: text(raw['system']),
      version: text(raw['version']),
      inactive: raw['inactive'] === true,
      sourceAcronym: text(raw['sourceAcronym']),
    },
  ];
}

function terms(value: unknown): DiffTermMember[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((raw) => {
    if (!isObject(raw) || typeof raw['iri'] !== 'string') return [];
    return [
      {
        iri: raw['iri'],
        code: text(raw['code']),
        display: text(raw['display']),
        system: text(raw['system']),
        version: text(raw['version']),
        inactive: raw['inactive'] === true,
      },
    ];
  });
}

function readLabelChange(raw: unknown): DiffLabelChange[] {
  if (!isObject(raw) || typeof raw['iri'] !== 'string') return [];
  return [
    {
      iri: raw['iri'],
      code: text(raw['code']),
      system: text(raw['system']),
      beforeDisplay: text(raw['beforeDisplay']),
      afterDisplay: text(raw['afterDisplay']),
    },
  ];
}
