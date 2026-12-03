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
    const runButton = page.getByRole('button', { name: 'Run code', exact: true });
    await expect(runButton).toBeVisible();
    await expect(runButton).toBeDisabled();

    await prediction.fill('(2, 2, 3)');
    await page.getByRole('button', { name: 'Check prediction', exact: true }).click();
    await expect(page.getByText('Correct: (time, latitude, longitude) = (2, 2, 3).', { exact: true })).toBeVisible();
    await expect(runButton).toBeEnabled();
  });

  test('reveals hints progressively instead of exposing every answer immediately', async ({ page }) => {
    await seedCgeiWorkspace(page);
    await openNumpyLab(page);

    const hintsPanel = page.getByRole('region', { name: 'Work through the idea with progressive hints' });
    await expect(hintsPanel).toHaveClass(/bg-brand-50/);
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

    await page.getByLabel('Rainfall valid counts by station').fill('2, 3');
    await page.getByLabel('Rainfall means by station in millimetres').fill('8, 8.33');
    await page.getByRole('button', { name: 'Check rainfall calculations', exact: true }).click();
    await expect(page.getByText('Numerical checks match: 2 and 3 valid months; means 8.00 mm and 8.33 mm.', { exact: true })).toBeVisible();
  });

  test('requires checked rainfall calculations before saving the source practical attempt', async ({ page }) => {
    await seedCgeiWorkspace(page);
    await openNumpyLab(page);

    const save = page.getByRole('button', { name: 'Save practical attempt', exact: true });
    await expect(save).toBeDisabled();

    await page.getByLabel('Predicted temperature shape').fill('(2, 2, 3)');
    await page.getByRole('button', { name: 'Check prediction', exact: true }).click();
    await page.getByLabel('Python code editor').fill('print("calculation gate")');
    await page.getByRole('button', { name: 'Run code', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Python output' })).toContainText('calculation gate', { timeout: 60_000 });

    await page.getByLabel('Explain why the arrays cannot broadcast').fill('Trailing dimensions 3 and 4 differ.');
    await page.getByLabel('Shape and time-axis reasoning').fill('Axis 0 is time; the remaining axes are latitude and longitude.');
    await page.getByLabel('Missing-value and denominator reasoning').fill('Exclude NaN and -9999; zero is valid. Divide by each valid count.');
    await page.getByLabel('Seeded reproducibility reasoning').fill('The same seed reproduces the pseudo-random sequence.');
    await page.getByLabel('Rainfall interpretation and limitation').fill('Each mean uses its own valid-month denominator; the record is short.');

    const counts = page.getByLabel('Rainfall valid counts by station');
    const means = page.getByLabel('Rainfall means by station in millimetres');
    await counts.fill('2, 2');
    await means.fill('8, 8');
    await page.getByRole('button', { name: 'Check rainfall calculations', exact: true }).click();
    await expect(page.getByText(/Not yet\./)).toBeVisible();
    await expect(save).toBeDisabled();

    await counts.fill('2, 3');
    await means.fill('8, 8.33');
    await expect(save).toBeDisabled();
    await page.getByRole('button', { name: 'Check rainfall calculations', exact: true }).click();
    await expect(page.getByText(/Entered values match: 2 and 3 valid months; means 8.00 mm and 8.33 mm/)).toBeVisible();
    await expect(save).toBeEnabled();

    const editor = page.getByLabel('Python code editor');
    await editor.fill('print("edited after numerical check")');
    await expect(save).toBeDisabled();
    await page.getByRole('button', { name: 'Run code', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Python output' })).toContainText('edited after numerical check', { timeout: 60_000 });
    await expect(save).toBeDisabled();
    await page.getByRole('button', { name: 'Check rainfall calculations', exact: true }).click();
    await expect(save).toBeEnabled();

    await counts.fill('2, 2');
    await expect(save).toBeDisabled();
  });

  test('includes an explicit error-diagnosis response before independent transfer', async ({ page }) => {
    await seedCgeiWorkspace(page);
    await openNumpyLab(page);

    await expect(page.getByRole('heading', { name: 'Diagnose the broadcasting error', exact: true })).toBeVisible();
    await expect(page.getByLabel('Explain why the arrays cannot broadcast')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Independent transfer: rainfall', exact: true })).toBeVisible();
  });
});
