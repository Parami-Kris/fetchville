// Screenshots for checking the design: node shot.mjs <outDir> (needs the API on :8001)
import { chromium } from 'playwright-core'
const out = process.argv[2]
const browser = await chromium.launch({ channel: 'msedge' })
const errors = []
async function open(name, viewport, extra = {}) {
  const page = await browser.newPage({ viewport, ...extra })
  page.on('console', (m) => m.type() === 'error' && errors.push(`${name}: ${m.text()}`))
  page.on('pageerror', (e) => errors.push(`${name}: ${e}`))
  await page.goto(process.env.HUB_URL ?? 'http://127.0.0.1:8001')
  await page.waitForTimeout(700)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  if (overflow > 0) errors.push(`${name}: scrolls sideways by ${overflow}px`)
  return page
}
const set = async (p, mode) => { const b = p.getByRole('button', { name: `Switch to ${mode}` }); if (await b.count()) await b.click() }
await Promise.all([
  (async () => {
    const p = await open('desktop', { width: 1440, height: 860 })
    await set(p, 'day')
    await p.screenshot({ path: `${out}/1-day.png` })
    await p.getByRole('button', { name: /Compare the risk of TCS/ }).click()
    await p.locator('.steps li').first().waitFor({ timeout: 25000 })
    await p.waitForTimeout(500)
    await p.screenshot({ path: `${out}/2-working.png` })
    await p.locator('.answer').waitFor({ timeout: 45000 })
    await set(p, 'night')
    await p.waitForTimeout(2500)
    await p.screenshot({ path: `${out}/3-night-answer.png` })
  })(),
  (async () => {
    const p = await open('phone', { width: 390, height: 844 }, { deviceScaleFactor: 2, hasTouch: true, isMobile: true })
    await set(p, 'day')
    await p.screenshot({ path: `${out}/4-phone.png` })
    await p.getByRole('button', { name: 'Data house' }).click()
    await p.waitForTimeout(1500)
    await p.screenshot({ path: `${out}/5-phone-house.png` })
  })(),
])
await browser.close()
console.log(errors.length ? errors.join('\n') : 'no page errors')
