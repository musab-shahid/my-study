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

test.describe('CGEI NumPy learner lab', () => {
  test('opens the objective-linked lab inside the NumPy lesson with an accessible editor', async ({ page }) => {
    await seedCgeiWorkspace(page);
    await page.goto('/curriculum/lesson/cgei-ds-lesson-5-2-2');

    await expect(page.getByRole('heading', { name: 'NumPy arrays, broadcasting and missing values', exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('heading', { name: 'NumPy field lab', exact: true })).toBeVisible();
    await expect(page.getByLabel('Python code editor')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Run code', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Reset code', exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Python output' })).toBeVisible();
    await expect(page.getByText(/not a secure sandbox/i)).toBeVisible();
  });

  test('executes the learner code through the local NumPy worker and displays stdout', async ({ page }) => {
    await seedCgeiWorkspace(page);
    await page.goto('/curriculum/lesson/cgei-ds-lesson-5-2-2');

    const editor = page.getByLabel('Python code editor');
    await expect(editor).toBeVisible({ timeout: 20_000 });
    await page.getByLabel('Predicted temperature shape').fill('(2, 2, 3)');
    await page.getByRole('button', { name: 'Check prediction', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Run code', exact: true })).toBeEnabled();
    await editor.fill([
      'import numpy as np',
      'values = np.array([30.0, np.nan, 32.0])',
      'print(np.nanmean(values))',
    ].join(String.fromCharCode(10)));
    await page.getByRole('button', { name: 'Run code', exact: true }).click();

    const output = page.getByRole('region', { name: 'Python output' });
    await expect(output).toContainText('31.0', { timeout: 60_000 });
    await expect(output.getByRole('status')).toContainText('Execution complete');
  });

  test('reset restores the authored starter code without clearing lesson progress', async ({ page }) => {
    await seedCgeiWorkspace(page);
    await page.goto('/curriculum/lesson/cgei-ds-lesson-5-2-2');

    const editor = page.getByLabel('Python code editor');
    await expect(editor).toBeVisible({ timeout: 20_000 });
    const starter = await editor.inputValue();
    await editor.fill('print("changed")');
    await page.getByRole('button', { name: 'Reset code', exact: true }).click();
    await expect(editor).toHaveValue(starter);
    await expect(page.getByText('This lesson is marked as studied.', { exact: true })).toHaveCount(0);
  });
});
