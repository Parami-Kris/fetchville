// The backend is asleep when the page opens: node late.mjs <page url> <folder for a screenshot>
import { chromium } from 'playwright-core'
const browser = await chromium.launch({ channel: 'msedge' })
const p = await browser.newPage({ viewport: { width: 1280, height: 800 } })
const say = (ok, what) => console.log(ok ? 'PASS' : 'FAIL', what)
try {
  await p.goto(`${process.argv[2].replace(/#.*/, '')}#hall`)
  await p.getByText('The town is waking up').waitFor({ timeout: 8000 })
  say(true, 'says it is waking up')
  const type = async (q) => { await p.locator("textarea").fill(q); await p.keyboard.press('Enter') }
  await type('How many groups are there?')
  await p.waitForTimeout(500)
  await p.screenshot({ path: `${process.argv[3]}/waking.png` })
  await p.getByRole('button', { name: 'Stop' }).click()
  await p.getByText('Stopped.').waitFor({ timeout: 3000 })
  say(true, 'stop works while asleep')
  await type('How many groups are there?')
  await p.locator('.answer').nth(1).waitFor({ timeout: 60000 })
  const text = await p.locator('.answer').nth(1).innerText()
  say(text.includes('494'), `answers once awake: ${text}`)
  say((await p.getByText('The town is waking up').count()) === 0, 'waking note gone')
} catch (e) { say(false, e.message.split('\n')[0]) }
await browser.close()
