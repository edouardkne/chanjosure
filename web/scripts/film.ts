/**
 * Films the whole story on the live site, on one phone, for the demo video:
 * `npx tsx scripts/film.ts <site url> <contract id> <out dir>`.
 * Every screen is the real app on Stellar testnet; scenes.json says which
 * part of which recording shows each step, for scripts/compose.py.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { chromium, type Page } from 'playwright'
import { en as t } from '../src/i18n/en'

const [url = 'https://edouardkne.github.io/chanjosure/', contract = '', out = 'film'] = process.argv.slice(2)
mkdirSync(out, { recursive: true })
const PIN = '480213'
const CODE = /[0-9A-Z]{5}-[0-9A-Z]{5}/

const browser = await chromium.launch()
const context = await browser.newContext({
  locale: 'en-US',
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  // The recording keeps the screen's own size; a larger one only adds a grey margin.
  recordVideo: { dir: out, size: { width: 390, height: 844 } },
})
// A finger mark where the screen is touched, since a recording shows no pointer.
await context.addInitScript(() => {
  addEventListener(
    'pointerdown',
    (e) => {
      const dot = document.createElement('div')
      dot.style.cssText = `position:fixed;left:${e.clientX - 22}px;top:${e.clientY - 22}px;width:44px;height:44px;border-radius:50%;background:rgba(255,196,0,.55);border:3px solid #ffc400;pointer-events:none;z-index:99999;transition:opacity .6s,transform .6s`
      document.body.append(dot)
      requestAnimationFrame(() => {
        dot.style.opacity = '0'
        dot.style.transform = 'scale(1.8)'
      })
      setTimeout(() => dot.remove(), 700)
    },
    true,
  )
})

const born = new Map<Page, number>()
context.on('page', (page) => {
  born.set(page, Date.now())
  page.setDefaultTimeout(150_000)
})
const scenes: { caption: string; video: string; from: number; to: number }[] = []

const pause = (page: Page, ms = 900) => page.waitForTimeout(ms)
const tap = async (page: Page, name: string | RegExp) => {
  await pause(page, 700)
  await page.getByRole('button', { name }).first().click()
}
const type = async (page: Page, label: string | RegExp, text: string) => {
  await pause(page, 500)
  await page.getByLabel(label).pressSequentially(text, { delay: 55 })
}
async function scene(caption: string, page: Page, act: () => Promise<void>) {
  // A tab in the background is not painted, so its recording would stay on an old screen.
  await page.bringToFront()
  await pause(page, 600)
  const from = Date.now()
  await act()
  await pause(page, 1800)
  scenes.push({ caption, video: (await page.video()!.path()), from: (from - born.get(page)!) / 1000, to: (Date.now() - born.get(page)!) / 1000 })
  console.log(`filmed: ${caption}`)
}
async function newTab(from: Page, name: string): Promise<Page> {
  const [page] = await Promise.all([context.waitForEvent('page'), from.getByRole('link', { name }).first().click()])
  return page
}

const donor = await context.newPage()
born.set(donor, Date.now())
donor.setDefaultTimeout(150_000)
await donor.goto(url)
await donor.getByRole('heading', { level: 1 }).first().waitFor()

await scene('A clinic says which vaccines it has today. If it is wrong, the family’s transport is paid back.', donor, async () => {
  await pause(donor, 2500)
  for (let i = 0; i < 6; i++) await donor.mouse.wheel(0, 140).then(() => pause(donor, 250))
  await pause(donor, 2500)
  await donor.evaluate(() => scrollTo({ top: 0, behavior: 'smooth' }))
  await pause(donor, 1200)
})

await scene('A donor opens a program: an organisation, with its public website. No personal data.', donor, async () => {
  await tap(donor, t.home.trial)
  await pause(donor, 800)
  await donor.getByRole('radio', { name: new RegExp(`^${t.register.organization}`) }).click()
  await type(donor, t.register.programName, 'Health Fund Demo')
  await type(donor, t.register.website, 'github.com/edouardkne/chanjosure')
  await tap(donor, t.register.next)
  await donor.getByLabel(t.register.pin).fill(PIN)
  await donor.getByLabel(t.register.again).fill(PIN)
  await tap(donor, t.register.open)
  await donor.getByRole('heading', { level: 1, name: t.roles.Funder.name, exact: true }).waitFor()
})

await scene('The refund money is locked in a Soroban contract. The donor approves clinics and agents; here, trial members play each role.', donor, async () => {
  await pause(donor, 1500)
  await tap(donor, t.funder.trialMake)
  await donor.getByRole('link', { name: t.funder.trialOpen(t.roles.Clerk.name) }).first().waitFor()
})

const clerk = await newTab(donor, t.funder.trialOpen(t.roles.Clerk.name))
await scene('Each morning, the clinic clerk announces the vaccines of the day. After 24 hours without news, the promise lapses.', clerk, async () => {
  await clerk.getByRole('heading', { level: 1, name: t.roles.Clerk.name, exact: true }).waitFor()
  await pause(clerk, 1500)
  await tap(clerk, t.health.announce)
  await clerk.getByText(t.stock.available).first().waitFor()
})

const family = await newTab(donor, t.funder.trialFamily)
let code = ''
await scene('A caregiver needs no account. She picks her clinic, says how many children need a vaccine, and takes one free slip.', family, async () => {
  await tap(family, new RegExp(`^${t.home.family}`))
  await tap(family, new RegExp(t.funder.trialClinic))
  await tap(family, t.parent.more)
  await tap(family, t.parent.more)
  await tap(family, t.parent.take)
  await family.getByRole('heading', { name: t.parent.current }).waitFor()
  code = (await family.locator('.slip').first().innerText()).match(CODE)![0]
})

await scene('At the clinic, BCG turns out to be missing. The clerk settles the slip, and the refund opens.', clerk, async () => {
  await type(clerk, t.form.label, code)
  await tap(clerk, t.form.open)
  await pause(clerk, 800)
  await clerk.getByRole('checkbox', { name: t.health.isMissing(t.vaccines.bcg) }).check()
  await tap(clerk, t.health.openRefund)
  await clerk.getByText(t.form.not.Claimable).waitFor()
})

await scene('Her phone shows it at once: she can collect her transport money within 7 days.', family, async () => {
  const refund = family.getByText(t.parent.refund)
  await refund.waitFor()
  // The refund notice sits under the slip: bring it into view.
  await refund.evaluate((el) => el.closest('section, article, div')?.scrollIntoView({ behavior: 'smooth', block: 'center' }))
  await pause(family, 2500)
})

const agent = await newTab(donor, t.funder.trialOpen(t.roles.Agent.name))
await scene('An approved mobile money agent types her code and pays her fare. The contract repays the agent, once per trip.', agent, async () => {
  await agent.getByRole('heading', { level: 1, name: t.roles.Agent.name, exact: true }).waitFor()
  await type(agent, t.form.label, code)
  await tap(agent, t.form.open)
  await tap(agent, t.agent.pay)
  await agent.getByText(t.form.not.Paid).waitFor()
})

await scene('The donor sees every promise kept or broken, and every payment.', donor, async () => {
  await donor.getByText(t.funder.keptOf(0, 1)).waitFor()
  await pause(donor, 1200)
  for (let i = 0; i < 6; i++) await donor.mouse.wheel(0, 160).then(() => pause(donor, 300))
  await pause(donor, 2000)
})

if (contract) {
  await scene('Each step is a public transaction on Stellar testnet, open to anyone to check.', donor, async () => {
    await donor.goto(`https://stellar.expert/explorer/testnet/contract/${contract}`)
    await donor.waitForLoadState('networkidle').catch(() => undefined)
    await pause(donor, 4000)
  })
}

await context.close()
await browser.close()
// Paths are final only once the context is closed.
writeFileSync(`${out}/scenes.json`, JSON.stringify(scenes, null, 2))
console.log(`${scenes.length} scenes in ${out}/scenes.json`)
