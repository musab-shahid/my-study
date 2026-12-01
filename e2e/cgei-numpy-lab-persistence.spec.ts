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
  await expect(page.getByLabel('Python code editor')).toBeEnabled();
}

test.describe('CGEI NumPy lab artifact persistence', () => {
  test('autosaves learner code locally and restores it after a reload', async ({ page }) => {
    await seedCgeiWorkspace(page);
    await openNumpyLab(page);

    const code = 'import numpy as np\nvalues = np.array([1, 2, 3])\nprint(values.mean())';
    const editor = page.getByLabel('Python code editor');
    await editor.fill(code);

    await expect(page.getByText('Saved on this device', { exact: true })).toBeVisible({ timeout: 10_000 });
    await page.reload();
    await openNumpyLab(page);
    await expect(page.getByLabel('Python code editor')).toHaveValue(code);
  });

  test('reset preserves the prior draft as a recoverable version', async ({ page }) => {
    await seedCgeiWorkspace(page);
    await openNumpyLab(page);

    const editor = page.getByLabel('Python code editor');
    await editor.fill('print("my independent work")');
    await expect(page.getByText('Saved on this device', { exact: true })).toBeVisible({ timeout: 10_000 });

    await page.getByRole('button', { name: 'Reset code', exact: true }).click();
    await expect(page.getByText('Saved on this device', { exact: true })).toBeVisible({ timeout: 10_000 });
    await page.getByRole('button', { name: 'Recover previous draft', exact: true }).click();
    await expect(editor).toHaveValue('print("my independent work")');
  });


  test('recovery-only records remain valid after restoring without a current draft', async ({ page }) => {
    await seedCgeiWorkspace(page);
    // Visit the lab once so its versioned IndexedDB stores are initialized.
    await openNumpyLab(page);
    await page.evaluate(async () => {
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('my-study-lab-artifacts', 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      await new Promise<void>((resolve, reject) => {
        const transaction = database.transaction(['artifacts', 'recovery'], 'readwrite');
        // Remove the starter draft created while initializing the lab so this
        // fixture truly represents a recovery-only state.
        transaction.objectStore('artifacts').delete('cgei-ds-a-52-numpy');
        transaction.objectStore('recovery').put({
          activityId: 'cgei-ds-a-52-numpy',
          source: 'print("recovered from recovery-only state")',
          revision: 1,
          updatedAt: new Date().toISOString(),
          capturedAt: new Date().toISOString(),
        });
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error);
      });
      database.close();
    });

    await openNumpyLab(page);
    await page.getByRole('button', { name: 'Recover previous draft', exact: true }).click();
    await expect(page.getByLabel('Python code editor')).toHaveValue('print("recovered from recovery-only state")');
    await expect(page.getByText('Saved on this device', { exact: true })).toBeVisible();

    await page.reload();
    await openNumpyLab(page);
    await expect(page.getByLabel('Python code editor')).toHaveValue('print("recovered from recovery-only state")');
    await expect(page.getByText('Saved on this device', { exact: true })).toBeVisible();
  });

  test('a stale tab preserves its unsaved code and can safely load the newer draft', async ({ context, page }) => {
    await seedCgeiWorkspace(page);
    await openNumpyLab(page);

    const secondPage = await context.newPage();
    await openNumpyLab(secondPage);

    await page.getByLabel('Python code editor').fill('print("newer tab")');
    await expect(page.getByText('Saved on this device', { exact: true })).toBeVisible({ timeout: 10_000 });

    const staleCode = 'print("stale tab work that must not be lost")';
    await secondPage.getByLabel('Python code editor').fill(staleCode);
    await expect(secondPage.getByText('Draft changed in another tab', { exact: true })).toBeVisible({ timeout: 10_000 });

    // Conflict recovery must expose the stale tab's unsaved source before
    // allowing the learner to switch to the latest persisted revision.
    await expect(secondPage.getByRole('textbox', { name: 'Unsaved code from this tab' })).toHaveValue(staleCode);
    await secondPage.getByRole('button', { name: 'Load latest saved draft', exact: true }).click();
    await expect(secondPage.getByLabel('Python code editor')).toHaveValue('print("newer tab")');
    await expect(secondPage.getByRole('textbox', { name: 'Unsaved code from this tab' })).toHaveValue(staleCode);

    // The stale tab's recovery action must not overwrite the current or
    // previous-version records belonging to the newer saved draft.
    await page.reload();
    await openNumpyLab(page);
    await expect(page.getByLabel('Python code editor')).toHaveValue('print("newer tab")');
    await secondPage.close();
  });
});
