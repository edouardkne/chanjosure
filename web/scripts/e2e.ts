/** Plays ChanjoSure in real browsers on small phones: `npm run e2e [url]`. */
import assert from 'node:assert/strict'
import { type BrowserContext, chromium, type Page } from 'playwright'
import { preview } from 'vite'
import { en } from '../src/i18n/en'
import { fr } from '../src/i18n/fr'

type Texts = typeof en
const PIN = '480213'
const server = process.argv[2] ? undefined : await preview({ preview: { port: 4173 } })
const url = process.argv[2] ?? 'http://localhost:4173/'
const browser = await chromium.launch()
const problems: string[] = []
const began = Date.now()
const CODE = /[0-9A-Z]{5}-[0-9A-Z]{5}/
const CHECK = /\b[A-Z2-7]{4}-[A-Z2-7]{4}\b/

function watch(page: Page) {
  page.on('pageerror', (e) => problems.push(e.message))
  page.setDefaultTimeout(120_000)
  return page
}
async function phone(locale: string): Promise<[BrowserContext, Page]> {
  const context = await browser.newContext({ locale, viewport: { width: 360, height: 740 } })
  return [context, watch(await context.newPage())]
}
/** What one person does on one phone. */
function person(page: Page, t: Texts, who: string) {
  const press = (name: string | RegExp) => page.getByRole('button', { name }).first().click()
  const at = async (title: string) => {
    // An error on screen fails at once, with its words, instead of a silent timeout.
    const alert = page.getByRole('alert')
    await Promise.race([
      page.getByRole('heading', { level: 1, name: title, exact: true }).waitFor(),
      alert.waitFor().then(async () => assert.fail(`${who} sees: ${await alert.innerText()}`)),
    ])
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, `${who}: too wide`)
    console.log(`${who}: "${title}" after ${Math.round((Date.now() - began) / 1000)} s`)
  }
  return {
    page, press, at,
    async pin() {
      await press(t.register.next)
      await page.getByLabel(t.register.pin).fill(PIN)
      await page.getByLabel(t.register.again).fill(PIN)
    },
    // A click, not a check: once chosen, the list of roles leaves the page.
    role: (id: keyof Texts['roles']) => page.getByRole('radio', { name: t.roles[id].name }).click(),
    async checkCode() {
      const code = (await page.locator('main').innerText()).match(CHECK)
      assert.ok(code, `${who} shows a check code`)
      return code[0]
    },
    async openSlip(code: string) {
      await page.getByLabel(t.form.label).fill(code)
      await press(t.form.open)
    },
    async take(children: number) {
      await press(new RegExp(t.funder.trialClinic))
      for (let i = 1; i < children; i++) await press(t.parent.more)
      await press(t.parent.take)
      await page.getByRole('heading', { name: t.parent.current }).waitFor()
      const code = (await page.locator('.slip').first().innerText()).match(CODE)
      assert.ok(code, 'the slip shows its code')
      return code[0]
    },
    async missing(vaccine: string) {
      await page.getByRole('checkbox', { name: t.health.isMissing(t.vaccines[vaccine]) }).check()
      await press(t.health.openRefund)
      await page.getByText(t.form.not.Claimable).waitFor()
    },
  }
}

/** A judge alone: opens a program, creates trial members, plays every role in tabs. */
async function alone() {
  const t = fr
  const [context, page] = await phone('fr-CD')
  const donor = person(page, t, 'donor alone')
  await page.goto(url)
  await donor.press(t.home.trial)
  await page.getByRole('radio', { name: new RegExp(`^${t.register.individual}`) }).check()
  await page.getByLabel(t.register.programName).fill('Programme e2e')
  await donor.pin()
  await donor.press(t.register.open)
  await donor.at(t.roles.Funder.name)
  await donor.press(t.funder.trialMake)
  const tab = async (name: string, who: string) => {
    const link = page.getByRole('link', { name }).first()
    // Creating the trial members takes about 30 seconds.
    await Promise.race([link.waitFor(), page.getByRole('alert').waitFor().then(async () => assert.fail(await page.getByRole('alert').innerText()))])
    const [opened] = await Promise.all([context.waitForEvent('page'), link.click()])
    return person(watch(opened), t, who)
  }
  const clerk = await tab(t.funder.trialOpen(t.roles.Clerk.name), 'trial clerk')
  await clerk.at(t.roles.Clerk.name)
  assert.ok(!clerk.page.url().includes('trial'), 'the key leaves the address bar')
  assert.equal(await clerk.page.getByText(t.funder.title).count(), 0)
  await clerk.press(t.health.announce)
  await clerk.page.getByText(t.stock.available).first().waitFor()

  const family = await tab(t.funder.trialFamily, 'family')
  await family.press(new RegExp(`^${t.home.family}`))
  const code = await family.take(3)
  await clerk.page.getByText(t.health.expected(1, 3)).waitFor()
  await clerk.openSlip(code)
  await clerk.missing('bcg')
  await family.page.getByText(t.parent.refund).waitFor()

  const agent = await tab(t.funder.trialOpen(t.roles.Agent.name), 'trial agent')
  await agent.at(t.roles.Agent.name)
  await agent.openSlip(code)
  await agent.press(t.agent.pay)
  await agent.page.getByText(t.form.not.Paid).waitFor()

  await page.getByText(t.funder.keptOf(0, 1)).waitFor()
  await donor.press(t.money.names.USD)
  await page.getByText(/49,00/).waitFor()
  // A refresh locks the account: the PIN is needed again.
  await page.reload()
  await donor.press(new RegExp(`^${t.home.login}`))
  await page.getByLabel(t.login.pin).fill('480214')
  await donor.press(t.login.open)
  await page.getByText(t.errors.wrongPin).waitFor()
  await page.getByLabel(t.login.pin).fill(PIN)
  await donor.press(t.login.open)
  await donor.at(t.roles.Funder.name)
  // Changing the language translates what is already recorded.
  await donor.press('English')
  await page.getByText(en.events.paid(1)).waitFor()
  await context.close()
}

/** Three phones: each person registers and is approved by the right one. */
async function together() {
  const t = en
  const [[c1, p1], [c2, p2], [c3, p3]] = await Promise.all([phone('en-US'), phone('en-US'), phone('en-US')])
  const [donor, manager, clerk] = [person(p1, t, 'donor'), person(p2, t, 'manager'), person(p3, t, 'clerk')]
  await p1.goto(url)
  await donor.press(t.home.trial)
  await p1.getByRole('radio', { name: new RegExp(`^${t.register.organization}`) }).check()
  await p1.getByLabel(t.register.programName).fill('Program e2e')
  await p1.getByLabel(t.register.website).fill('https://github.com/edouardkne/chanjosure')
  await donor.pin()
  await donor.press(t.register.open)
  await donor.at(t.roles.Funder.name)
  const link = (await p1.locator('main').innerText()).match(/http\S+#p=\d+/)![0]

  await p2.goto(link)
  await manager.press(new RegExp(`^${t.home.login}`))
  await manager.press(t.login.register)
  // Who opened the program is shown to everyone who joins it.
  await p2.getByText(t.program.by('Organization', 'https://github.com/edouardkne/chanjosure')).waitFor()
  await manager.role('Manager')
  await p2.getByRole('combobox').selectOption('new')
  await p2.getByLabel(t.register.clinicName).fill('Clinic E2E')
  await p2.getByLabel(t.register.town).fill('Town E2E')
  await manager.pin()
  await manager.press(t.register.send)
  await manager.at(t.waiting.title)
  await p1.getByText(await manager.checkCode()).waitFor()
  await donor.press(t.trust.approveWho('Clinic E2E'))
  // Nobody touches the manager's phone: it opens by itself.
  await manager.at(t.roles.Manager.name)
  await manager.press(t.health.save)
  await p2.getByText(t.stock.unconfirmed).first().waitFor()

  await p3.goto(link)
  await clerk.press(new RegExp(`^${t.home.login}`))
  await clerk.press(t.login.register)
  await clerk.role('Clerk')
  await p3.getByRole('combobox').selectOption({ label: 'Clinic E2E, Town E2E' })
  await clerk.pin()
  await clerk.press(t.register.send)
  await clerk.at(t.waiting.title)
  const code = await clerk.checkCode()
  await manager.press(t.trust.approveWho(`${t.roles.Clerk.name} ${code}`))
  await clerk.at(t.roles.Clerk.name)
  await clerk.press(t.health.announce)
  await p3.getByText(t.stock.available).first().waitFor()
  await manager.press(t.trust.suspendWho(`${t.roles.Clerk.name} ${code}`))
  await clerk.at(t.denied.suspended)
  await Promise.all([c1.close(), c2.close(), c3.close()])
}

await alone()
await together()
assert.deepEqual(problems, [])
console.log('OK: a person alone plays every role, and three phones approve each other.')
await browser.close()
await server?.close()
process.exit(0)
