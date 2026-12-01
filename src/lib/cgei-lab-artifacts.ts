export const CGEI_LAB_ARTIFACT_SCHEMA_VERSION = 1;
export const CGEI_LAB_ARTIFACT_DB_NAME = 'my-study-lab-artifacts';
export const CGEI_LAB_ARTIFACT_MAX_SOURCE_BYTES = 256 * 1024;

const CURRENT_STORE = 'artifacts';
const RECOVERY_STORE = 'recovery';

export interface CgeiLabArtifact {
  id: string;
  activityId: string;
  language: 'python';
  schemaVersion: number;
  revision: number;
  source: string;
  updatedAt: string;
}

interface CgeiLabArtifactRecovery {
  activityId: string;
  source: string;
  revision: number;
  updatedAt: string;
  capturedAt: string;
}

export interface CgeiLabArtifactSnapshot {
  artifact: CgeiLabArtifact | null;
  hasRecovery: boolean;
}

export class CgeiLabArtifactError extends Error {
  readonly code:
    | 'idb_unavailable'
    | 'idb_open_failed'
    | 'idb_transaction_failed'
    | 'invalid_record'
    | 'source_too_large'
    | 'conflict'
    | 'no_recovery';

  constructor(code: CgeiLabArtifactError['code'], message: string) {
    super(message);
    this.name = 'CgeiLabArtifactError';
    this.code = code;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

function isArtifact(value: unknown, activityId: string): value is CgeiLabArtifact {
  if (!value || typeof value !== 'object') return false;
  const record = value as Partial<CgeiLabArtifact>;
  return record.id === activityId
    && record.activityId === activityId
    && record.language === 'python'
    && record.schemaVersion === CGEI_LAB_ARTIFACT_SCHEMA_VERSION
    && Number.isSafeInteger(record.revision)
    && (record.revision ?? 0) >= 1
    && typeof record.source === 'string'
    && typeof record.updatedAt === 'string'
    && Number.isFinite(Date.parse(record.updatedAt));
}

function isRecovery(value: unknown, activityId: string): value is CgeiLabArtifactRecovery {
  if (!value || typeof value !== 'object') return false;
  const record = value as Partial<CgeiLabArtifactRecovery>;
  return record.activityId === activityId
    && typeof record.source === 'string'
    && Number.isSafeInteger(record.revision)
    && (record.revision ?? 0) >= 1
    && typeof record.updatedAt === 'string'
    && Number.isFinite(Date.parse(record.updatedAt))
    && typeof record.capturedAt === 'string'
    && Number.isFinite(Date.parse(record.capturedAt));
}

function validateSource(source: string): void {
  if (typeof source !== 'string') {
    throw new CgeiLabArtifactError('invalid_record', 'Python source must be text.');
  }
  if (new TextEncoder().encode(source).byteLength > CGEI_LAB_ARTIFACT_MAX_SOURCE_BYTES) {
    throw new CgeiLabArtifactError('source_too_large', 'This draft exceeds the 256 KiB local source limit.');
  }
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new CgeiLabArtifactError('idb_unavailable', 'This browser does not provide IndexedDB.'));
      return;
    }

    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(CGEI_LAB_ARTIFACT_DB_NAME, CGEI_LAB_ARTIFACT_SCHEMA_VERSION);
    } catch (error) {
      reject(new CgeiLabArtifactError(
        'idb_open_failed',
        error instanceof Error ? error.message : 'Could not open local lab storage.',
      ));
      return;
    }

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(CURRENT_STORE)) {
        db.createObjectStore(CURRENT_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(RECOVERY_STORE)) {
        db.createObjectStore(RECOVERY_STORE, { keyPath: 'activityId' });
      }
    };
    request.onerror = () => reject(new CgeiLabArtifactError(
      'idb_open_failed',
      request.error?.message ?? 'Could not open local lab storage.',
    ));
    request.onblocked = () => reject(new CgeiLabArtifactError(
      'idb_open_failed',
      'Local lab storage is blocked by another open tab. Close older My Study tabs and retry.',
    ));
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
  });
}

function readSnapshot(db: IDBDatabase, activityId: string): Promise<CgeiLabArtifactSnapshot> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction([CURRENT_STORE, RECOVERY_STORE], 'readonly');
    const currentRequest = tx.objectStore(CURRENT_STORE).get(activityId);
    const recoveryRequest = tx.objectStore(RECOVERY_STORE).get(activityId);
    let artifactValue: unknown;
    let recoveryValue: unknown;
    let currentDone = false;
    let recoveryDone = false;
    let result: CgeiLabArtifactSnapshot | null = null;
    let failure: Error | null = null;

    const finish = () => {
      if (!currentDone || !recoveryDone || failure) return;
      if (artifactValue !== undefined && !isArtifact(artifactValue, activityId)) {
        failure = new CgeiLabArtifactError('invalid_record', 'The saved Python draft is invalid. Existing local data was left untouched.');
        try { tx.abort(); } catch { /* transaction may already be inactive */ }
        return;
      }
      if (recoveryValue !== undefined && !isRecovery(recoveryValue, activityId)) {
        failure = new CgeiLabArtifactError('invalid_record', 'The recovery draft is invalid. Existing local data was left untouched.');
        try { tx.abort(); } catch { /* transaction may already be inactive */ }
        return;
      }
      result = {
        artifact: artifactValue === undefined ? null : artifactValue as CgeiLabArtifact,
        hasRecovery: recoveryValue !== undefined,
      };
    };

    currentRequest.onsuccess = () => { artifactValue = currentRequest.result; currentDone = true; finish(); };
    recoveryRequest.onsuccess = () => { recoveryValue = recoveryRequest.result; recoveryDone = true; finish(); };
    currentRequest.onerror = () => { failure = new CgeiLabArtifactError('idb_transaction_failed', 'Could not read the saved Python draft.'); };
    recoveryRequest.onerror = () => { failure = new CgeiLabArtifactError('idb_transaction_failed', 'Could not read the recovery draft.'); };
    tx.oncomplete = () => result && !failure
      ? resolve(result)
      : reject(failure ?? new CgeiLabArtifactError('idb_transaction_failed', 'Local lab storage returned no result.'));
    tx.onerror = () => reject(failure ?? new CgeiLabArtifactError('idb_transaction_failed', tx.error?.message ?? 'Could not read local lab storage.'));
    tx.onabort = () => reject(failure ?? new CgeiLabArtifactError('idb_transaction_failed', tx.error?.message ?? 'Local lab read was aborted.'));
  });
}

export async function loadCgeiLabArtifact(activityId: string): Promise<CgeiLabArtifactSnapshot> {
  const db = await openDatabase();
  try {
    return await readSnapshot(db, activityId);
  } finally {
    db.close();
  }
}

/**
 * Save one activity draft with compare-and-swap revision semantics.
 * The prior current version is retained atomically as the single recovery copy.
 */
export async function saveCgeiLabArtifact(
  activityId: string,
  source: string,
  expectedRevision: number,
): Promise<CgeiLabArtifactSnapshot> {
  if (!activityId.trim()) {
    throw new CgeiLabArtifactError('invalid_record', 'A stable activity ID is required.');
  }
  validateSource(source);
  const db = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction([CURRENT_STORE, RECOVERY_STORE], 'readwrite');
      const currentStore = tx.objectStore(CURRENT_STORE);
      const recoveryStore = tx.objectStore(RECOVERY_STORE);
      const currentRequest = currentStore.get(activityId);
      const recoveryRequest = recoveryStore.get(activityId);
      let current: CgeiLabArtifact | null = null;
      let recovery: CgeiLabArtifactRecovery | null = null;
      let currentDone = false;
      let recoveryDone = false;
      let result: CgeiLabArtifactSnapshot | null = null;
      let failure: Error | null = null;

      const fail = (error: Error) => {
        if (failure) return;
        failure = error;
        try { tx.abort(); } catch { /* transaction may already be inactive */ }
      };

      const finish = () => {
        if (!currentDone || !recoveryDone || failure) return;
        if (currentRequest.result !== undefined && !isArtifact(currentRequest.result, activityId)) {
          fail(new CgeiLabArtifactError('invalid_record', 'The saved Python draft is invalid; it was not overwritten.'));
          return;
        }
        if (recoveryRequest.result !== undefined && !isRecovery(recoveryRequest.result, activityId)) {
          fail(new CgeiLabArtifactError('invalid_record', 'The recovery draft is invalid; it was not overwritten.'));
          return;
        }
        current = currentRequest.result ?? null;
        recovery = recoveryRequest.result ?? null;
        const actualRevision = current?.revision ?? 0;
        if (actualRevision !== expectedRevision) {
          fail(new CgeiLabArtifactError('conflict', 'Draft changed in another tab. Reload the saved draft before continuing.'));
          return;
        }
        if (current?.source === source) {
          result = { artifact: current, hasRecovery: Boolean(recovery) };
          return;
        }

        const now = new Date().toISOString();
        if (current) {
          recoveryStore.put({
            activityId,
            source: current.source,
            revision: current.revision,
            updatedAt: current.updatedAt,
            capturedAt: now,
          } satisfies CgeiLabArtifactRecovery);
        }
        const next: CgeiLabArtifact = {
          id: activityId,
          activityId,
          language: 'python',
          schemaVersion: CGEI_LAB_ARTIFACT_SCHEMA_VERSION,
          revision: actualRevision + 1,
          source,
          updatedAt: now,
        };
        currentStore.put(next);
        result = { artifact: next, hasRecovery: Boolean(current) || Boolean(recovery) };
      };

      currentRequest.onsuccess = () => { currentDone = true; finish(); };
      recoveryRequest.onsuccess = () => { recoveryDone = true; finish(); };
      currentRequest.onerror = () => fail(new CgeiLabArtifactError('idb_transaction_failed', 'Could not read the current draft before saving.'));
      recoveryRequest.onerror = () => fail(new CgeiLabArtifactError('idb_transaction_failed', 'Could not read the recovery draft before saving.'));
      tx.oncomplete = () => result && !failure
        ? resolve(result)
        : reject(failure ?? new CgeiLabArtifactError('idb_transaction_failed', 'Local draft save returned no result.'));
      tx.onerror = () => reject(failure ?? new CgeiLabArtifactError('idb_transaction_failed', tx.error?.message ?? 'Could not save the local draft.'));
      tx.onabort = () => reject(failure ?? new CgeiLabArtifactError('idb_transaction_failed', tx.error?.message ?? 'Local draft save was aborted.'));
    });
  } finally {
    db.close();
  }
}

/** Atomically swap the current draft with its previous recovery copy. */
export async function restorePreviousCgeiLabArtifact(
  activityId: string,
  expectedRevision: number,
): Promise<CgeiLabArtifactSnapshot> {
  const db = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction([CURRENT_STORE, RECOVERY_STORE], 'readwrite');
      const currentStore = tx.objectStore(CURRENT_STORE);
      const recoveryStore = tx.objectStore(RECOVERY_STORE);
      const currentRequest = currentStore.get(activityId);
      const recoveryRequest = recoveryStore.get(activityId);
      let currentDone = false;
      let recoveryDone = false;
      let result: CgeiLabArtifactSnapshot | null = null;
      let failure: Error | null = null;

      const fail = (error: Error) => {
        if (failure) return;
        failure = error;
        try { tx.abort(); } catch { /* transaction may already be inactive */ }
      };
      const finish = () => {
        if (!currentDone || !recoveryDone || failure) return;
        const currentValue = currentRequest.result;
        const recoveryValue = recoveryRequest.result;
        if (currentValue !== undefined && !isArtifact(currentValue, activityId)) {
          fail(new CgeiLabArtifactError('invalid_record', 'The saved Python draft is invalid; it was not changed.'));
          return;
        }
        if (!isRecovery(recoveryValue, activityId)) {
          fail(new CgeiLabArtifactError('no_recovery', 'There is no valid previous draft to recover.'));
          return;
        }
        const current = (currentValue ?? null) as CgeiLabArtifact | null;
        if ((current?.revision ?? 0) !== expectedRevision) {
          fail(new CgeiLabArtifactError('conflict', 'Draft changed in another tab. Reload the saved draft before recovering.'));
          return;
        }
        const now = new Date().toISOString();
        const next: CgeiLabArtifact = {
          id: activityId,
          activityId,
          language: 'python',
          schemaVersion: CGEI_LAB_ARTIFACT_SCHEMA_VERSION,
          revision: expectedRevision + 1,
          source: recoveryValue.source,
          updatedAt: now,
        };
        if (current) {
          recoveryStore.put({
            activityId,
            source: current.source,
            revision: current.revision,
            updatedAt: current.updatedAt,
            capturedAt: now,
          } satisfies CgeiLabArtifactRecovery);
        } else {
          // A recovery record must always represent a real, previously saved
          // draft. A synthetic revision-0 record is invalid and would make
          // the restored draft fail validation on the next load.
          recoveryStore.delete(activityId);
        }
        currentStore.put(next);
        result = { artifact: next, hasRecovery: Boolean(current) };
      };
      currentRequest.onsuccess = () => { currentDone = true; finish(); };
      recoveryRequest.onsuccess = () => { recoveryDone = true; finish(); };
      currentRequest.onerror = () => fail(new CgeiLabArtifactError('idb_transaction_failed', 'Could not read the current draft.'));
      recoveryRequest.onerror = () => fail(new CgeiLabArtifactError('idb_transaction_failed', 'Could not read the recovery draft.'));
      tx.oncomplete = () => result && !failure
        ? resolve(result)
        : reject(failure ?? new CgeiLabArtifactError('idb_transaction_failed', 'Draft recovery returned no result.'));
      tx.onerror = () => reject(failure ?? new CgeiLabArtifactError('idb_transaction_failed', tx.error?.message ?? 'Could not recover the previous draft.'));
      tx.onabort = () => reject(failure ?? new CgeiLabArtifactError('idb_transaction_failed', tx.error?.message ?? 'Draft recovery was aborted.'));
    });
  } finally {
    db.close();
  }
}
