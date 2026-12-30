// Tries uploads in a real browser: node upload.mjs <folder with shop.csv, library.db, photo.csv> (uses HUB_URL)
import { chromium } from 'playwright-core'
const dir = process.argv[2]
const browser = await chromium.launch({ channel: 'msedge' })
const lines = []
const check = (name, ok, extra = '') => lines.push(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`)
async function open(options) {
  const p = await browser.newPage(options)
  p.on('pageerror', (e) => check('page error', false, String(e)))
  await p.goto(process.env.HUB_URL ?? 'http://127.0.0.1:8001')
  await p.waitForTimeout(700)
  return p
}
const pick = (p, name) => p.locator('input[type=file]').setInputFiles(`${dir}/${name}`)
const answer = async (p) => { await p.locator('.answer').last().waitFor({ timeout: 45000 }); return p.locator('.answer').last().innerText() }
const attempt = (name, run) => run().catch((e) => check(name, false, e.message.split('\n')[0]))
await Promise.all([
  attempt('desktop', async () => {
    const p = await open({ viewport: { width: 1440, height: 860 } })
    const at = () => p.locator('.follow').evaluate((e) => e.style.transform)
    const before = await at()
    await p.locator('body').click({ position: { x: 5, y: 850 } }).catch(() => {})
    await p.evaluate(() => document.activeElement?.blur())
    await p.keyboard.down('ArrowRight'); await p.waitForTimeout(600); await p.keyboard.up('ArrowRight')
    check('arrow keys walk', before !== (await at()), `${before} -> ${await at()}`)
    await pick(p, 'shop.csv')
    await p.locator('.tables').waitFor({ timeout: 10000 })
    await p.waitForTimeout(2500)
    await p.screenshot({ path: `${dir}/desktop-card.png` })
    await p.locator('textarea').fill('Which city had the most orders shipped, and how many?')
    await p.keyboard.press('Enter')
    check('csv answer', true, await answer(p))
    await p.screenshot({ path: `${dir}/desktop-answer.png` })
    await p.locator('textarea').fill('What is the average quantity per order?')
    await p.keyboard.press('Enter')
    await p.getByRole('button', { name: 'Stop' }).click()
    await p.getByText('Stopped.').waitFor({ timeout: 5000 })
    check('stop button', true)
    await pick(p, 'photo.csv')
    await p.locator('.file[role=status]').filter({ hasNotText: 'Reading' }).waitFor({ timeout: 10000 })
    check('bad file refused', await p.getByText('shop.csv').first().isVisible(), await p.locator('.file[role=status]').innerText())
    await p.getByRole('button', { name: 'Remove shop.csv' }).click()
    check('file removed', (await p.locator('.file').count()) === 0)
  }),
  attempt('phone', async () => {
    const p = await open({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true })
    await pick(p, 'library.db')
    await p.locator('.tables').waitFor({ timeout: 10000 })
    await p.waitForTimeout(2500)
    await p.screenshot({ path: `${dir}/phone-card.png` })
    await p.locator('textarea').fill('Which author has the most loans, and how many?')
    await p.getByRole('button', { name: 'Ask', exact: true }).click()
    check('database answer (join)', true, await answer(p))
    await p.screenshot({ path: `${dir}/phone-answer.png` })
    const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    check('no sideways scroll', over <= 0, `${over}px`)
  }),
])
await browser.close()
console.log(lines.join('\n'))
