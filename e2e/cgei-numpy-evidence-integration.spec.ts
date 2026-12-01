import { expect, test } from '@playwright/test';

const APP_DATA_KEY = 'examprep-data';
const SUBJECT_SELECTION_KEY = 'examprep-subject-selection';
const EVIDENCE_DB = 'my-study-activity-evidence';

async function seedCgeiWorkspace(page: import('@playwright/test').Page) {
  const now = new Date().toISOString();
  await page.goto('/');
  await page.evaluate(({ appKey, subjectKey, enrolledAt }) => {
    localStorage.setItem(appKey, JSON.stringify({
      studiedTopics: [],
      topicProgress: {},
      questionResults: {},
      quizHistory: [],
      revisionDates: {},
      lastOpenedTopic: '',
      trackMembership: {
        schemaVersion: 1,
        enrollments: {
          cgei: {
            enrolledAt,
            source: 'explicit',
            lastOpenedAt: enrolledAt,
            activeExamId: null,
          },
        },
        activeTrackId: 'cgei',
      },
    }));
    localStorage.setItem(subjectKey, JSON.stringify({
      activeTrack: 'cgei',
      byTrack: { cgei: { perScreen: {}, lastSelected: '', prefersAll: true } },
    }));
  }, { appKey: APP_DATA_KEY, subjectKey: SUBJECT_SELECTION_KEY, enrolledAt: now });
  await page.reload();
  await expect(page.locator('main')).toBeVisible({ timeout: 15_000 });
}

async function openNumpyLab(page: import('@playwright/test').Page) {
  await page.goto('/curriculum/lesson/cgei-ds-lesson-5-2-2');
  await expect(page.getByRole('heading', { name: 'NumPy field lab', exact: true })).toBeVisible({ timeout: 20_000 });
}

async function readAttemptEvents(page: import('@playwright/test').Page) {
  return page.evaluate(async (databaseName) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(databaseName);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      if (!db.objectStoreNames.contains('events')) return [];
      return await new Promise<Record<string, unknown>[]>((resolve, reject) => {
        const request = db.transaction('events', 'readonly').objectStore('events').getAll();
        request.onsuccess = () => resolve(request.result as Record<string, unknown>[]);
        request.onerror = () => reject(request.error);
      });
    } finally {
      db.close();
    }
  }, EVIDENCE_DB);
}

test.describe('CGEI NumPy durable practical evidence', () => {
  test('records a practical attempt, saves an immutable submission, and restores it after reload', async ({ page }) => {
    await seedCgeiWorkspace(page);
    await openNumpyLab(page);

    const prediction = page.getByLabel('Predicted temperature shape');
    await prediction.fill('(2, 2, 3)');
    await page.getByRole('button', { name: 'Check prediction', exact: true }).click();
    await expect(page.getByText('Correct: (time, latitude, longitude) = (2, 2, 3).', { exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Show hint 1', exact: true }).click();
    await page.getByLabel('Python code editor').fill('print("evidence run")');
    await page.getByRole('button', { name: 'Run code', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Python output' })).toContainText('evidence run', { timeout: 60_000 });

    const diagnosis = 'The trailing dimensions 3 and 4 differ and neither is 1.';
    const interpretation = 'The means use only valid months; the short record may not represent long-term climate.';
    await page.getByLabel('Explain why the arrays cannot broadcast').fill(diagnosis);
    await page.getByLabel('Rainfall valid counts by station').fill('2, 3');
    await page.getByLabel('Rainfall means by station in millimetres').fill('8, 8.33');
    await page.getByLabel('Rainfall interpretation and limitation').fill(interpretation);

    const editor = page.getByLabel('Python code editor');
    const submittedSource = await editor.inputValue();
    await page.getByRole('button', { name: 'Save practical attempt', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: /attempt saved/i })).toBeVisible();

    const events = await readAttemptEvents(page);
    const attemptEvents = events.filter((event) => event.activityId === 'cgei-ds-a-52-numpy');
    const kinds = attemptEvents.map((event) => event.kind);
    for (const kind of [
      'activity_started',
      'prediction_submitted',
      'hint_revealed',
      'code_executed',
      'response_submitted',
      'activity_submitted',
    ]) {
      expect(kinds).toContain(kind);
    }

    const responses = attemptEvents.filter((event) => event.kind === 'response_submitted');
    expect(responses.map((event) => event.responseType).sort()).toEqual([
      'broadcasting-diagnosis',
      'rainfall-interpretation',
      'rainfall-means',
      'rainfall-valid-counts',
    ]);
    expect(responses.find((event) => event.responseType === 'broadcasting-diagnosis')?.value).toBe(diagnosis);
    expect(responses.find((event) => event.responseType === 'rainfall-interpretation')?.value).toBe(interpretation);

    const submissions = attemptEvents.filter((event) => event.kind === 'activity_submitted');
    expect(submissions).toHaveLength(1);
    expect(submissions[0].sourceSnapshot).toBe(submittedSource);
    expect(submissions[0].responseEventIds).toHaveLength(4);
    expect(submissions[0]).not.toHaveProperty('score');
    expect(submissions[0]).not.toHaveProperty('mastery');

    const countBeforeReload = attemptEvents.length;
    await page.reload();
    await expect(page.getByRole('heading', { name: 'NumPy field lab', exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByLabel('Predicted temperature shape')).toHaveValue('(2, 2, 3)');
    await expect(page.getByLabel('Explain why the arrays cannot broadcast')).toHaveValue(diagnosis);
    await expect(page.getByLabel('Rainfall valid counts by station')).toHaveValue('2, 3');
    await expect(page.getByLabel('Rainfall means by station in millimetres')).toHaveValue('8, 8.33');
    await expect(page.getByLabel('Rainfall interpretation and limitation')).toHaveValue(interpretation);
    await expect(page.getByLabel('Python code editor')).toHaveValue(submittedSource);

    const restoredEvents = await readAttemptEvents(page);
    expect(restoredEvents.filter((event) => event.activityId === 'cgei-ds-a-52-numpy')).toHaveLength(countBeforeReload);
    expect(restoredEvents.filter((event) => event.kind === 'activity_submitted')).toHaveLength(1);
  });
  test('restores an unfinished practical response draft after reload without submitting it', async ({ page }) => {
    await seedCgeiWorkspace(page);
    await openNumpyLab(page);
    await page.getByLabel('Predicted temperature shape').fill('(2, 2, 3)');
    await page.getByRole('button', { name: 'Check prediction', exact: true }).click();
    await page.getByLabel('Explain why the arrays cannot broadcast').fill('Trailing dimensions 3 and 4 are incompatible.');
    await page.getByLabel('Rainfall valid counts by station').fill('2, 3');
    await page.getByLabel('Rainfall means by station in millimetres').fill('8, 8.33');
    await page.getByLabel('Rainfall interpretation and limitation').fill('The short record may not represent long-term climate.');
    await page.reload();
    await expect(page.getByRole('heading', { name: 'NumPy field lab', exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByLabel('Predicted temperature shape')).toHaveValue('(2, 2, 3)');
    await expect(page.getByLabel('Explain why the arrays cannot broadcast')).toHaveValue('Trailing dimensions 3 and 4 are incompatible.');
    await expect(page.getByLabel('Rainfall valid counts by station')).toHaveValue('2, 3');
    await expect(page.getByLabel('Rainfall means by station in millimetres')).toHaveValue('8, 8.33');
    await expect(page.getByLabel('Rainfall interpretation and limitation')).toHaveValue('The short record may not represent long-term climate.');
    await expect(page.getByRole('button', { name: 'Save practical attempt', exact: true })).toBeEnabled();
    const events = await readAttemptEvents(page);
    expect(events.filter((event) => event.kind === 'activity_submitted')).toHaveLength(0);
  });

});
