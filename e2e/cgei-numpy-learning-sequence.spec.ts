import { expect, test } from '@playwright/test';

const APP_DATA_KEY = 'examprep-data';
const SUBJECT_SELECTION_KEY = 'examprep-subject-selection';

async function seedCgeiWorkspace(page: import('@playwright/test').Page) {
  const now = new Date().toISOString();
  await page.goto('/');
  await page.evaluate(
    ({ appKey, subjectKey, enrolledAt }) => {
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
    },
    { appKey: APP_DATA_KEY, subjectKey: SUBJECT_SELECTION_KEY, enrolledAt: now },
  );
  await page.reload();
  await expect(page.locator('main')).toBeVisible({ timeout: 15_000 });
}

async function openNumpyLab(page: import('@playwright/test').Page) {
  await page.goto('/curriculum/lesson/cgei-ds-lesson-5-2-2');
  await expect(page.getByRole('heading', { name: 'NumPy field lab', exact: true })).toBeVisible({ timeout: 20_000 });
}

test.describe('CGEI NumPy learning sequence', () => {
  test('presents prediction before the worked example can be run', async ({ page }) => {
    await seedCgeiWorkspace(page);
    await openNumpyLab(page);

    const prediction = page.getByLabel('Predicted temperature shape');
    await expect(page.getByRole('heading', { name: 'Predict before running', exact: true })).toBeVisible();
    await expect(prediction).toBeVisible();
    await expect(page.getByRole('button', { name: 'Check prediction', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Run code', exact: true })).toBeVisible();

    await prediction.fill('(2, 2, 3)');
    await page.getByRole('button', { name: 'Check prediction', exact: true }).click();
    await expect(page.getByText('Correct: (time, latitude, longitude) = (2, 2, 3).', { exact: true })).toBeVisible();
  });

  test('reveals hints progressively instead of exposing every answer immediately', async ({ page }) => {
    await seedCgeiWorkspace(page);
    await openNumpyLab(page);

    await expect(page.getByText('Compare dimensions from the right.', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Show hint 2', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Show hint 1', exact: true }).click();
    await expect(page.getByText('Compare dimensions from the right.', { exact: true })).toBeVisible();

    await expect(page.getByText('For a time mean, reduce over axis 0.', { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Show hint 2', exact: true }).click();
    await expect(page.getByText('For a time mean, reduce over axis 0.', { exact: true })).toBeVisible();
  });

  test('requires independent rainfall-transfer reasoning separate from the worked example', async ({ page }) => {
    await seedCgeiWorkspace(page);
    await openNumpyLab(page);

    await expect(page.getByRole('heading', { name: 'Independent transfer: rainfall', exact: true })).toBeVisible();
    await expect(page.getByLabel('Rainfall valid counts by station')).toBeVisible();
    await expect(page.getByLabel('Rainfall means by station in millimetres')).toBeVisible();
    await expect(page.getByLabel('Rainfall interpretation and limitation')).toBeVisible();
    await expect(page.getByText(/different shape and missingness pattern/i)).toBeVisible();
  });

  test('includes an explicit error-diagnosis response before independent transfer', async ({ page }) => {
    await seedCgeiWorkspace(page);
    await openNumpyLab(page);

    await expect(page.getByRole('heading', { name: 'Diagnose the broadcasting error', exact: true })).toBeVisible();
    await expect(page.getByLabel('Explain why the arrays cannot broadcast')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Independent transfer: rainfall', exact: true })).toBeVisible();
  });
});
