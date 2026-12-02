/**
 * Versioned, append-only evidence for practical learning activities.
 *
 * This contract deliberately preserves the semantics of practical work:
 * predictions, hints, executions, written responses and submissions are not
 * reduced to quiz correctness or automatically converted into mastery.
 */
export const ACTIVITY_EVIDENCE_SCHEMA_VERSION = 3;
export const ACTIVITY_EVIDENCE_MAX_SOURCE_BYTES = 256 * 1024;

export type ActivityEvidenceResponseType =
  | 'broadcasting-diagnosis'
  | 'rainfall-valid-counts'
  | 'rainfall-means'
  | 'numpy-transfer-valid-counts'
  | 'numpy-transfer-means'
  | 'rainfall-interpretation'
  | 'shape-axis-rationale'
  | 'missingness-rationale'
  | 'reproducibility-rationale';

export type ActivityExecutionOutcome = 'success' | 'error' | 'timeout' | 'stopped';

export interface ActivityEvidenceEnvelope {
  schemaVersion: number;
  id: string;
  /** Zero-based, strictly unique within an attempt. */
  sequence: number;
  attemptId: string;
  sessionId: string;
  activityId: string;
  assessmentId?: string;
  objectiveIds: string[];
  /** Explicit content revision; increment when the activity's evidence contract changes. */
  activityVersion: number;
  /** Epoch milliseconds. */
  occurredAt: number;
}

export type ActivityStartedEvidence = ActivityEvidenceEnvelope & {
  kind: 'activity_started';
};

export type PredictionSubmittedEvidence = ActivityEvidenceEnvelope & {
  kind: 'prediction_submitted';
  response: string;
};

export type HintRevealedEvidence = ActivityEvidenceEnvelope & {
  kind: 'hint_revealed';
  hintId: string;
  ordinal: number;
};

export type CodeExecutedEvidence = ActivityEvidenceEnvelope & {
  kind: 'code_executed';
  sourceSha256: string;
  outcome: ActivityExecutionOutcome;
  durationMs: number;
  runtimeVersion: string;
};

export type ActivityResponseEvidence = ActivityEvidenceEnvelope & {
  kind: 'response_submitted';
  responseType: ActivityEvidenceResponseType;
  value: string | number[];
};

export type ActivitySubmittedEvidence = ActivityEvidenceEnvelope & {
  kind: 'activity_submitted';
  /** Immutable code snapshot at submission time, separate from the editable draft. */
  sourceSnapshot: string;
  sourceSha256: string;
  /** IDs of the response_submitted events included in this submission. */
  responseEventIds: string[];
  assistance: {
    hintsRevealed: number;
    codeRuns: number;
  };
};

export type ActivityEvidenceEvent =
  | ActivityStartedEvidence
  | PredictionSubmittedEvidence
  | HintRevealedEvidence
  | CodeExecutedEvidence
  | ActivityResponseEvidence
  | ActivitySubmittedEvidence;

export type ActivityEvidenceValidationError =
  | 'invalid_event'
  | 'invalid_schemaVersion'
  | 'invalid_id'
  | 'invalid_sequence'
  | 'missing_attemptId'
  | 'missing_sessionId'
  | 'missing_activityId'
  | 'invalid_assessmentId'
  | 'missing_objectiveIds'
  | 'invalid_activityVersion'
  | 'invalid_occurredAt'
  | 'invalid_kind'
  | 'invalid_response'
  | 'invalid_hint'
  | 'invalid_execution'
  | 'invalid_source'
  | 'invalid_responseEventIds'
  | 'invalid_assistance';

export function createActivityEvidenceEventId(attemptId: string, sequence: number): string {
  if (!attemptId.trim() || !Number.isSafeInteger(sequence) || sequence < 0) {
    throw new Error('A non-empty attempt ID and non-negative integer sequence are required.');
  }
  return `${attemptId}:${sequence}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isDigest(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/i.test(value);
}

function isNonNegativeInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function isUniqueNonEmptyStringArray(value: unknown): value is string[] {
  return Array.isArray(value)
    && value.length > 0
    && value.every(isNonEmptyString)
    && new Set(value).size === value.length;
}

const LEGACY_ACTIVITY_EVIDENCE_RESPONSE_TYPES = new Set([
  'broadcasting-diagnosis',
  'rainfall-valid-counts',
  'rainfall-means',
  'rainfall-interpretation',
]);

function isValidResponse(type: unknown, value: unknown, schemaVersion: number): boolean {
  if (schemaVersion === 1 && !LEGACY_ACTIVITY_EVIDENCE_RESPONSE_TYPES.has(String(type))) return false;
  if (type === 'broadcasting-diagnosis'
      || type === 'rainfall-interpretation'
      || type === 'shape-axis-rationale'
      || type === 'missingness-rationale'
      || type === 'reproducibility-rationale') {
    return isNonEmptyString(value);
  }
  if (type === 'rainfall-valid-counts') {
    return Array.isArray(value)
      && value.length === 2
      && value.every((item) => isNonNegativeInteger(item));
  }
  if (type === 'rainfall-means') {
    return Array.isArray(value)
      && value.length === 2
      && value.every((item) => typeof item === 'number' && Number.isFinite(item));
  }
  if (type === 'numpy-transfer-valid-counts') {
    return schemaVersion >= 3
      && Array.isArray(value)
      && value.length === 3
      && value.every((item) => isNonNegativeInteger(item));
  }
  if (type === 'numpy-transfer-means') {
    return schemaVersion >= 3
      && Array.isArray(value)
      && value.length === 3
      && value.every((item) => typeof item === 'number' && Number.isFinite(item));
  }
  return false;
}

export function validateActivityEvidenceEvent(
  value: unknown,
): { valid: true } | { valid: false; errors: ActivityEvidenceValidationError[] } {
  if (!isRecord(value)) return { valid: false, errors: ['invalid_event'] };

  const errors: ActivityEvidenceValidationError[] = [];
  if (value.schemaVersion !== 1 && value.schemaVersion !== 2 && value.schemaVersion !== ACTIVITY_EVIDENCE_SCHEMA_VERSION) errors.push('invalid_schemaVersion');
  const expectedId = isNonEmptyString(value.attemptId) && isNonNegativeInteger(value.sequence)
    ? createActivityEvidenceEventId(value.attemptId, value.sequence)
    : null;
  if (!isNonEmptyString(value.id) || expectedId === null || value.id !== expectedId) errors.push('invalid_id');
  if (!isNonNegativeInteger(value.sequence)) errors.push('invalid_sequence');
  if (!isNonEmptyString(value.attemptId)) errors.push('missing_attemptId');
  if (!isNonEmptyString(value.sessionId)) errors.push('missing_sessionId');
  if (!isNonEmptyString(value.activityId)) errors.push('missing_activityId');
  if (value.assessmentId !== undefined && !isNonEmptyString(value.assessmentId)) errors.push('invalid_assessmentId');
  if (!isUniqueNonEmptyStringArray(value.objectiveIds)) errors.push('missing_objectiveIds');
  if (!Number.isSafeInteger(value.activityVersion) || (value.activityVersion as number) < 1) errors.push('invalid_activityVersion');
  if (typeof value.occurredAt !== 'number' || !Number.isFinite(value.occurredAt) || value.occurredAt < 0) errors.push('invalid_occurredAt');

  switch (value.kind) {
    case 'activity_started':
      break;
    case 'prediction_submitted':
      if (!isNonEmptyString(value.response)) errors.push('invalid_response');
      break;
    case 'hint_revealed':
      if (!isNonEmptyString(value.hintId) || !Number.isSafeInteger(value.ordinal) || (value.ordinal as number) < 1) {
        errors.push('invalid_hint');
      }
      break;
    case 'code_executed':
      if (!isDigest(value.sourceSha256)
          || !['success', 'error', 'timeout', 'stopped'].includes(String(value.outcome))
          || typeof value.durationMs !== 'number'
          || !Number.isFinite(value.durationMs)
          || value.durationMs < 0
          || !isNonEmptyString(value.runtimeVersion)) errors.push('invalid_execution');
      break;
    case 'response_submitted':
      if (!isValidResponse(value.responseType, value.value, value.schemaVersion as number)) errors.push('invalid_response');
      break;
    case 'activity_submitted': {
      const sourceBytes = typeof value.sourceSnapshot === 'string'
        ? new TextEncoder().encode(value.sourceSnapshot).byteLength
        : Number.POSITIVE_INFINITY;
      if (!isNonEmptyString(value.sourceSnapshot)
          || sourceBytes > ACTIVITY_EVIDENCE_MAX_SOURCE_BYTES
          || !isDigest(value.sourceSha256)) errors.push('invalid_source');
      if (!isUniqueNonEmptyStringArray(value.responseEventIds)) errors.push('invalid_responseEventIds');
      if (!isRecord(value.assistance)
          || !isNonNegativeInteger(value.assistance.hintsRevealed)
          || !isNonNegativeInteger(value.assistance.codeRuns)) errors.push('invalid_assistance');
      break;
    }
    default:
      errors.push('invalid_kind');
  }

  return errors.length === 0 ? { valid: true } : { valid: false, errors };
}

export type ActivityEvidencePersistenceErrorCategory =
  | 'invalid_event'
  | 'duplicate_id_conflict'
  | 'batch_conflict'
  | 'sequence_conflict'
  | 'idb_unavailable'
  | 'idb_open_failed'
  | 'idb_transaction_failed';

export class ActivityEvidencePersistenceError extends Error {
  readonly category: ActivityEvidencePersistenceErrorCategory;
  readonly conflictingId?: string;

  constructor(
    category: ActivityEvidencePersistenceErrorCategory,
    message: string,
    conflictingId?: string,
  ) {
    super(message);
    this.name = 'ActivityEvidencePersistenceError';
    this.category = category;
    this.conflictingId = conflictingId;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export interface ActivityEvidenceLog {
  append(event: ActivityEvidenceEvent): Promise<void>;
  appendMany(events: ActivityEvidenceEvent[]): Promise<void>;
  getAll(): Promise<ActivityEvidenceEvent[]>;
  getByAttempt(attemptId: string): Promise<ActivityEvidenceEvent[]>;
  count(): Promise<number>;
  clear(): Promise<void>;
}

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    Object.entries(value).sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => [key, stableValue(item)]),
  );
}

function eventKey(event: ActivityEvidenceEvent): string {
  return JSON.stringify(stableValue(event));
}

function validateBatch(events: ActivityEvidenceEvent[]): Map<string, ActivityEvidenceEvent> {
  const byId = new Map<string, ActivityEvidenceEvent>();
  const bySequence = new Map<string, string>();

  for (const event of events) {
    const validation = validateActivityEvidenceEvent(event);
    if (!validation.valid) {
      throw new ActivityEvidencePersistenceError(
        'invalid_event',
        `Activity evidence validation failed: ${validation.errors.join(', ')}`,
      );
    }

    const prior = byId.get(event.id);
    if (prior && eventKey(prior) !== eventKey(event)) {
      throw new ActivityEvidencePersistenceError(
        'batch_conflict',
        `Batch contains conflicting payloads for event ${event.id}.`,
        event.id,
      );
    }

    const sequenceKey = `${event.attemptId}:${event.sequence}`;
    const priorId = bySequence.get(sequenceKey);
    if (priorId && priorId !== event.id) {
      throw new ActivityEvidencePersistenceError(
        'sequence_conflict',
        `Attempt ${event.attemptId} contains more than one event at sequence ${event.sequence}.`,
        event.id,
      );
    }

    byId.set(event.id, event);
    bySequence.set(sequenceKey, event.id);
  }

  return byId;
}

export class MemoryActivityEvidenceLog implements ActivityEvidenceLog {
  private readonly events = new Map<string, ActivityEvidenceEvent>();

  async append(event: ActivityEvidenceEvent): Promise<void> {
    await this.appendMany([event]);
  }

  async appendMany(events: ActivityEvidenceEvent[]): Promise<void> {
    if (events.length === 0) return;
    const batch = validateBatch(events);

    for (const [id, event] of batch) {
      const existing = this.events.get(id);
      if (existing && eventKey(existing) !== eventKey(event)) {
        throw new ActivityEvidencePersistenceError(
          'duplicate_id_conflict',
          `Event ID ${id} already exists with a different payload.`,
          id,
        );
      }
      if (existing) continue;

      const sequenceCollision = [...this.events.values()].find((saved) =>
        saved.attemptId === event.attemptId && saved.sequence === event.sequence && saved.id !== event.id
      );
      if (sequenceCollision) {
        throw new ActivityEvidencePersistenceError(
          'sequence_conflict',
          `Attempt ${event.attemptId} already has an event at sequence ${event.sequence}.`,
          event.id,
        );
      }
    }

    // Commit only after every event and sequence has passed validation.
    for (const [id, event] of batch) {
      if (!this.events.has(id)) this.events.set(id, event);
    }
  }

  async getAll(): Promise<ActivityEvidenceEvent[]> {
    return [...this.events.values()].sort((a, b) =>
      a.occurredAt - b.occurredAt || a.attemptId.localeCompare(b.attemptId) || a.sequence - b.sequence
    );
  }

  async getByAttempt(attemptId: string): Promise<ActivityEvidenceEvent[]> {
    return [...this.events.values()]
      .filter((event) => event.attemptId === attemptId)
      .sort((a, b) => a.sequence - b.sequence);
  }

  async count(): Promise<number> {
    return this.events.size;
  }

  async clear(): Promise<void> {
    this.events.clear();
  }
}

const DB_NAME = 'my-study-activity-evidence';
const DB_VERSION = 1;
const STORE_NAME = 'events';

function openActivityEvidenceDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new ActivityEvidencePersistenceError('idb_unavailable', 'IndexedDB is unavailable; practical evidence cannot be durably saved.'));
      return;
    }

    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (error) {
      reject(new ActivityEvidencePersistenceError(
        'idb_open_failed',
        error instanceof Error ? error.message : 'Could not open activity evidence storage.',
      ));
      return;
    }

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('by_attempt', 'attemptId', { unique: false });
        store.createIndex('by_attempt_sequence', ['attemptId', 'sequence'], { unique: true });
        store.createIndex('by_occurred_at', 'occurredAt', { unique: false });
      }
    };
    request.onerror = () => reject(new ActivityEvidencePersistenceError(
      'idb_open_failed',
      request.error?.message ?? 'Could not open activity evidence storage.',
    ));
    request.onblocked = () => reject(new ActivityEvidencePersistenceError(
      'idb_open_failed',
      'Activity evidence storage is blocked by an older open tab. Close older My Study tabs and retry.',
    ));
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
  });
}

/** Browser IndexedDB-backed append-only evidence log. */
export class IndexedDbActivityEvidenceLog implements ActivityEvidenceLog {
  async append(event: ActivityEvidenceEvent): Promise<void> {
    await this.appendMany([event]);
  }

  async appendMany(events: ActivityEvidenceEvent[]): Promise<void> {
    if (events.length === 0) return;
    const batch = validateBatch(events);
    const db = await openActivityEvidenceDatabase();

    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const sequenceIndex = store.index('by_attempt_sequence');
        let settled = false;

        const fail = (error: ActivityEvidencePersistenceError) => {
          if (settled) return;
          settled = true;
          try { tx.abort(); } catch { /* transaction may already be inactive */ }
          reject(error);
        };

        tx.oncomplete = () => {
          if (!settled) {
            settled = true;
            resolve();
          }
        };
        tx.onerror = () => {
          if (!settled) {
            settled = true;
            reject(new ActivityEvidencePersistenceError(
              'idb_transaction_failed',
              tx.error?.message ?? 'Activity evidence transaction failed.',
            ));
          }
        };
        tx.onabort = () => {
          if (!settled) {
            settled = true;
            reject(new ActivityEvidencePersistenceError(
              'idb_transaction_failed',
              tx.error?.message ?? 'Activity evidence transaction was aborted.',
            ));
          }
        };

        for (const [id, event] of batch) {
          const byId = store.get(id);
          const bySequence = sequenceIndex.get([event.attemptId, event.sequence]);
          let idDone = false;
          let sequenceDone = false;
          let existingById: ActivityEvidenceEvent | undefined;
          let existingBySequence: ActivityEvidenceEvent | undefined;

          const check = () => {
            if (settled || !idDone || !sequenceDone) return;
            if (existingById) {
              if (eventKey(existingById) !== eventKey(event)) {
                fail(new ActivityEvidencePersistenceError(
                  'duplicate_id_conflict',
                  `Event ID ${id} already exists with a different payload.`,
                  id,
                ));
                return;
              }
              if (existingBySequence && existingBySequence.id !== id) {
                fail(new ActivityEvidencePersistenceError(
                  'sequence_conflict',
                  `Attempt ${event.attemptId} already has an event at sequence ${event.sequence}.`,
                  id,
                ));
              }
              return;
            }
            if (existingBySequence) {
              fail(new ActivityEvidencePersistenceError(
                'sequence_conflict',
                `Attempt ${event.attemptId} already has an event at sequence ${event.sequence}.`,
                id,
              ));
              return;
            }
            const add = store.add(event);
            add.onerror = () => fail(new ActivityEvidencePersistenceError(
              'idb_transaction_failed',
              add.error?.message ?? 'Could not append activity evidence.',
            ));
          };

          byId.onerror = () => fail(new ActivityEvidencePersistenceError(
            'idb_transaction_failed',
            byId.error?.message ?? 'Could not check activity evidence event ID.',
          ));
          bySequence.onerror = () => fail(new ActivityEvidencePersistenceError(
            'idb_transaction_failed',
            bySequence.error?.message ?? 'Could not check activity evidence sequence.',
          ));
          byId.onsuccess = () => {
            existingById = byId.result as ActivityEvidenceEvent | undefined;
            idDone = true;
            check();
          };
          bySequence.onsuccess = () => {
            existingBySequence = bySequence.result as ActivityEvidenceEvent | undefined;
            sequenceDone = true;
            check();
          };
        }
      });
    } finally {
      db.close();
    }
  }

  async getAll(): Promise<ActivityEvidenceEvent[]> {
    const db = await openActivityEvidenceDatabase();
    try {
      const rows = await new Promise<ActivityEvidenceEvent[]>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const request = tx.objectStore(STORE_NAME).index('by_occurred_at').getAll();
        request.onsuccess = () => resolve((request.result as ActivityEvidenceEvent[]) ?? []);
        request.onerror = () => reject(new ActivityEvidencePersistenceError(
          'idb_transaction_failed',
          request.error?.message ?? 'Could not read activity evidence.',
        ));
      });
      return rows;
    } finally {
      db.close();
    }
  }

  async getByAttempt(attemptId: string): Promise<ActivityEvidenceEvent[]> {
    const db = await openActivityEvidenceDatabase();
    try {
      const rows = await new Promise<ActivityEvidenceEvent[]>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const request = tx.objectStore(STORE_NAME).index('by_attempt').getAll(attemptId);
        request.onsuccess = () => resolve((request.result as ActivityEvidenceEvent[]) ?? []);
        request.onerror = () => reject(new ActivityEvidencePersistenceError(
          'idb_transaction_failed',
          request.error?.message ?? 'Could not read activity attempt evidence.',
        ));
      });
      return rows.sort((a, b) => a.sequence - b.sequence);
    } finally {
      db.close();
    }
  }

  async count(): Promise<number> {
    const db = await openActivityEvidenceDatabase();
    try {
      return await new Promise<number>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const request = tx.objectStore(STORE_NAME).count();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(new ActivityEvidencePersistenceError(
          'idb_transaction_failed',
          request.error?.message ?? 'Could not count activity evidence.',
        ));
      });
    } finally {
      db.close();
    }
  }

  async clear(): Promise<void> {
    const db = await openActivityEvidenceDatabase();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(new ActivityEvidencePersistenceError(
          'idb_transaction_failed',
          tx.error?.message ?? 'Could not clear activity evidence.',
        ));
        tx.onabort = () => reject(new ActivityEvidencePersistenceError(
          'idb_transaction_failed',
          tx.error?.message ?? 'Activity evidence clear was aborted.',
        ));
        tx.objectStore(STORE_NAME).clear();
      });
    } finally {
      db.close();
    }
  }
}

let defaultActivityEvidenceLog: ActivityEvidenceLog | null = null;

/** Use durable IndexedDB only; never silently fall back to volatile memory. */
export function getDefaultActivityEvidenceLog(): ActivityEvidenceLog {
  if (!defaultActivityEvidenceLog) defaultActivityEvidenceLog = new IndexedDbActivityEvidenceLog();
  return defaultActivityEvidenceLog;
}

export function setDefaultActivityEvidenceLogForTests(log: ActivityEvidenceLog | null): void {
  defaultActivityEvidenceLog = log;
}

export interface ActivityAttemptReplay {
  /** Highest evidence schema version observed in this append-only attempt. */
  schemaVersion: number;
  attemptId: string;
  sessionId: string;
  activityId: string;
  assessmentId?: string;
  objectiveIds: string[];
  /** Highest activity version observed in this append-only attempt. */
  activityVersion: number;
  started: boolean;
  hintIds: string[];
  predictions: PredictionSubmittedEvidence[];
  codeRuns: CodeExecutedEvidence[];
  responses: ActivityResponseEvidence[];
  submission: ActivitySubmittedEvidence | null;
  events: ActivityEvidenceEvent[];
}

/** Reconstruct a practical attempt without inventing scores or mastery values. */
export function replayActivityAttempt(
  events: ActivityEvidenceEvent[],
  attemptId: string,
): ActivityAttemptReplay {
  const selected = events.filter((event) => event.attemptId === attemptId);
  if (selected.length === 0) {
    throw new ActivityEvidencePersistenceError('invalid_event', `No activity evidence exists for attempt ${attemptId}.`);
  }

  const ordered = [...selected].sort((a, b) => a.sequence - b.sequence);
  const seenSequences = new Set<number>();
  const first = ordered[0];
  let latestSchemaVersion = first.schemaVersion;
  let latestActivityVersion = first.activityVersion;
  for (const event of ordered) {
    const validation = validateActivityEvidenceEvent(event);
    if (!validation.valid) {
      throw new ActivityEvidencePersistenceError(
        'invalid_event',
        `Activity evidence replay validation failed: ${validation.errors.join(', ')}.`,
        event.id,
      );
    }
    if (seenSequences.has(event.sequence)) {
      throw new ActivityEvidencePersistenceError(
        'sequence_conflict',
        `Attempt ${attemptId} has duplicate sequence ${event.sequence}.`,
        event.id,
      );
    }
    seenSequences.add(event.sequence);
    if (event.sessionId !== first.sessionId
        || event.activityId !== first.activityId
        || event.assessmentId !== first.assessmentId
        || JSON.stringify(event.objectiveIds) !== JSON.stringify(first.objectiveIds)) {
      throw new ActivityEvidencePersistenceError(
        'batch_conflict',
        `Attempt ${attemptId} contains inconsistent curriculum provenance.`,
        event.id,
      );
    }
    if (event.schemaVersion < latestSchemaVersion) {
      throw new ActivityEvidencePersistenceError(
        'batch_conflict',
        `Attempt ${attemptId} contains an evidence-schema downgrade.`,
        event.id,
      );
    }
    latestSchemaVersion = event.schemaVersion;
    if (event.activityVersion < latestActivityVersion) {
      throw new ActivityEvidencePersistenceError(
        'batch_conflict',
        `Attempt ${attemptId} contains an activity-version downgrade.`,
        event.id,
      );
    }
    latestActivityVersion = event.activityVersion;
  }

  const responses = ordered.filter((event): event is ActivityResponseEvidence => event.kind === 'response_submitted');
  const responsesById = new Map(responses.map((event) => [event.id, event]));
  const submission = [...ordered].reverse().find(
    (event): event is ActivitySubmittedEvidence => event.kind === 'activity_submitted',
  ) ?? null;
  if (submission && submission.responseEventIds.some((id) => {
    const response = responsesById.get(id);
    return !response || response.sequence >= submission.sequence;
  })) {
    throw new ActivityEvidencePersistenceError(
      'batch_conflict',
      'Activity submission references response events that are missing from this attempt or were recorded after submission.',
      submission.id,
    );
  }

  return {
    schemaVersion: latestSchemaVersion,
    attemptId,
    sessionId: first.sessionId,
    activityId: first.activityId,
    assessmentId: first.assessmentId,
    objectiveIds: [...first.objectiveIds],
    activityVersion: latestActivityVersion,
    started: ordered.some((event) => event.kind === 'activity_started'),
    hintIds: ordered
      .filter((event): event is HintRevealedEvidence => event.kind === 'hint_revealed')
      .map((event) => event.hintId),
    predictions: ordered.filter((event): event is PredictionSubmittedEvidence => event.kind === 'prediction_submitted'),
    codeRuns: ordered.filter((event): event is CodeExecutedEvidence => event.kind === 'code_executed'),
    responses,
    submission,
    events: ordered,
  };
}
