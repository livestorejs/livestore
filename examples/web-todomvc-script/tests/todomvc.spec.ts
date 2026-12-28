import { expect, test } from '@playwright/test'

test.setTimeout(60_000)

test.describe('TodoMVC (script)', () => {
  test('renders seeded todos and streams new items', async ({ baseURL, page }) => {
    if (!baseURL) throw new Error('baseURL is required')

    const storeId = `playwright-${Date.now()}`
    await page.goto(`${baseURL}?storeId=${storeId}`)

    await expect(page.getByRole('heading', { name: 'Todos' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText('Buy milk')).toBeVisible()

    await page.waitForFunction(() =>
      Array.from(document.querySelectorAll('li')).some((element) =>
        element.textContent?.toLowerCase().includes('do something'),
      ),
    )
  })

  /** Reloading or opening a second client re-runs the script against a store that already holds the seeded todos. */
  test('reload and a second client reuse the synced store without crashing', async ({ baseURL, browser, page }) => {
    if (baseURL === undefined) throw new Error('baseURL is required')

    const storeId = `playwright-reload-${Date.now()}`
    const url = `${baseURL}?storeId=${storeId}`
    const pageErrors: Error[] = []
    page.on('pageerror', (error) => pageErrors.push(error))

    await page.goto(url)
    await expect(page.getByText('Buy milk')).toBeVisible({ timeout: 30_000 })
    // Let at least one interval todo reach the sync backend before reloading.
    await expect(page.getByText('Do something').first()).toBeVisible()

    await page.reload()
    await expect(page.getByRole('heading', { name: 'Todos' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText('Buy milk')).toHaveCount(1)
    await expect(page.getByText('Do something').first()).toBeVisible()

    const secondContext = await browser.newContext()
    try {
      const secondPage = await secondContext.newPage()
      secondPage.on('pageerror', (error) => pageErrors.push(error))
      await secondPage.goto(url)
      await expect(secondPage.getByRole('heading', { name: 'Todos' })).toBeVisible({ timeout: 30_000 })
      await expect(secondPage.getByText('Buy milk')).toHaveCount(1)
    } finally {
      await secondContext.close()
    }

    expect(pageErrors).toEqual([])
  })
})
