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

    const saveAttempt = page.getByRole('button', { name: 'Save practical attempt', exact: true });
    await expect(saveAttempt).toBeDisabled();
    const prediction = page.getByLabel('Predicted temperature shape');
    await prediction.fill('(2, 2, 3)');
    await page.getByRole('button', { name: 'Check prediction', exact: true }).click();
    await expect(page.getByText('Correct: (time, latitude, longitude) = (2, 2, 3).', { exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Show hint 1', exact: true }).click();
    await page.getByLabel('Python code editor').fill('print("evidence run")');
    await page.getByRole('button', { name: 'Run code', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Python output' })).toContainText('evidence run', { timeout: 60_000 });
    // Code execution alone is insufficient: the independent rainfall transfer check must also pass.
    await expect(saveAttempt).toBeDisabled();
    await prediction.fill('(2, 3, 2)');
    await page.getByRole('button', { name: 'Check prediction', exact: true }).click();
    await expect(saveAttempt).toBeDisabled();
    await prediction.fill('(2, 2, 3)');
    await page.getByRole('button', { name: 'Check prediction', exact: true }).click();
    // Prediction and execution are prerequisites, but response evidence and the checked transfer remain required.
    await expect(saveAttempt).toBeDisabled();

    const diagnosis = 'The trailing dimensions 3 and 4 differ and neither is 1.';
    const shapeAxisRationale = 'The first axis indexes time, so axis 0 is the time dimension; latitude and longitude remain.';
    const missingnessRationale = 'NaN and -9999 are invalid; zero rainfall is valid. Each cell mean divides by its own valid count.';
    const reproducibilityRationale = 'The same seed restarts the same pseudo-random sequence for this generator/runtime; it does not prove scientific validity.';
    const interpretation = 'The means use only valid months; the short record may not represent long-term climate.';
    await page.getByLabel('Explain why the arrays cannot broadcast').fill(diagnosis);
    await page.getByLabel('Shape and time-axis reasoning').fill(shapeAxisRationale);
    await page.getByLabel('Missing-value and denominator reasoning').fill(missingnessRationale);
    await page.getByLabel('Seeded reproducibility reasoning').fill(reproducibilityRationale);
    await page.getByLabel('Rainfall valid counts by station').fill('2, 3');
    await page.getByLabel('Rainfall means by station in millimetres').fill('8, 8.33');
    await page.getByLabel('Rainfall interpretation and limitation').fill(interpretation);

    // Numerical transfer evidence must be checked, not merely present as parseable text.
    await expect(saveAttempt).toBeDisabled();
    await page.getByLabel('Rainfall valid counts by station').fill('2, 2');
    await page.getByLabel('Rainfall means by station in millimetres').fill('8, 12.5');
    await page.getByRole('button', { name: 'Check rainfall calculations', exact: true }).click();
    await expect(page.getByText('Not yet. Recheck the mask for both NaN and -9999, then divide each station total by its own valid-observation count.', { exact: true })).toBeVisible();
    await expect(saveAttempt).toBeDisabled();

    await page.getByLabel('Rainfall valid counts by station').fill('2, 3');
    await page.getByLabel('Rainfall means by station in millimetres').fill('8, 8.33');
    await page.getByRole('button', { name: 'Check rainfall calculations', exact: true }).click();
    await expect(page.getByText('Numerical checks match: 2 and 3 valid months; means 8.00 mm and 8.33 mm.', { exact: true })).toBeVisible();
    await expect(saveAttempt).toBeEnabled();

    // Editing either checked value invalidates the prior check until rechecked.
    await page.getByLabel('Rainfall means by station in millimetres').fill('8, 8.5');
    await expect(saveAttempt).toBeDisabled();
    await page.getByLabel('Rainfall means by station in millimetres').fill('8, 8.33');
    await page.getByRole('button', { name: 'Check rainfall calculations', exact: true }).click();
    await expect(saveAttempt).toBeEnabled();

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
      'missingness-rationale',
      'rainfall-interpretation',
      'rainfall-means',
      'rainfall-valid-counts',
      'reproducibility-rationale',
      'shape-axis-rationale',
    ]);
    expect(responses.find((event) => event.responseType === 'broadcasting-diagnosis')?.value).toBe(diagnosis);
    expect(responses.find((event) => event.responseType === 'rainfall-interpretation')?.value).toBe(interpretation);
    expect(responses.find((event) => event.responseType === 'shape-axis-rationale')?.value).toBe(shapeAxisRationale);
    expect(responses.find((event) => event.responseType === 'missingness-rationale')?.value).toBe(missingnessRationale);
    expect(responses.find((event) => event.responseType === 'reproducibility-rationale')?.value).toBe(reproducibilityRationale);

    const submissions = attemptEvents.filter((event) => event.kind === 'activity_submitted');
    expect(submissions).toHaveLength(1);
    expect(submissions[0].sourceSnapshot).toBe(submittedSource);
    expect(submissions[0].responseEventIds).toHaveLength(7);
    expect(attemptEvents.every((event) => event.activityVersion === 2)).toBe(true);
    expect(attemptEvents.every((event) => event.schemaVersion === 2)).toBe(true);
    expect(submissions[0]).not.toHaveProperty('score');
    expect(submissions[0]).not.toHaveProperty('mastery');

    const countBeforeReload = attemptEvents.length;
    await page.reload();
    await expect(page.getByRole('heading', { name: 'NumPy field lab', exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByLabel('Predicted temperature shape')).toHaveValue('(2, 2, 3)');
    await expect(page.getByLabel('Explain why the arrays cannot broadcast')).toHaveValue(diagnosis);
    await expect(page.getByLabel('Shape and time-axis reasoning')).toHaveValue(shapeAxisRationale);
    await expect(page.getByLabel('Missing-value and denominator reasoning')).toHaveValue(missingnessRationale);
    await expect(page.getByLabel('Seeded reproducibility reasoning')).toHaveValue(reproducibilityRationale);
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
    await page.getByLabel('Shape and time-axis reasoning').fill('Axis 0 indexes time.');
    await page.getByLabel('Missing-value and denominator reasoning').fill('Exclude NaN and the documented fill value; use valid counts.');
    await page.getByLabel('Seeded reproducibility reasoning').fill('The same seed reproduces this generator sequence.');
    await page.getByLabel('Rainfall valid counts by station').fill('2, 3');
    await page.getByLabel('Rainfall means by station in millimetres').fill('8, 8.33');
    await page.getByLabel('Rainfall interpretation and limitation').fill('The short record may not represent long-term climate.');
    await page.reload();
    await expect(page.getByRole('heading', { name: 'NumPy field lab', exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByLabel('Predicted temperature shape')).toHaveValue('(2, 2, 3)');
    await expect(page.getByLabel('Explain why the arrays cannot broadcast')).toHaveValue('Trailing dimensions 3 and 4 are incompatible.');
    await expect(page.getByLabel('Shape and time-axis reasoning')).toHaveValue('Axis 0 indexes time.');
    await expect(page.getByLabel('Missing-value and denominator reasoning')).toHaveValue('Exclude NaN and the documented fill value; use valid counts.');
    await expect(page.getByLabel('Seeded reproducibility reasoning')).toHaveValue('The same seed reproduces this generator sequence.');
    await expect(page.getByLabel('Rainfall valid counts by station')).toHaveValue('2, 3');
    await expect(page.getByLabel('Rainfall means by station in millimetres')).toHaveValue('8, 8.33');
    await expect(page.getByLabel('Rainfall interpretation and limitation')).toHaveValue('The short record may not represent long-term climate.');
    await expect(page.getByRole('button', { name: 'Save practical attempt', exact: true })).toBeDisabled();
    const events = await readAttemptEvents(page);
    expect(events.filter((event) => event.kind === 'activity_submitted')).toHaveLength(0);
  });

});
