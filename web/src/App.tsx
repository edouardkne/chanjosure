import { Keypair } from '@stellar/stellar-sdk'
import { useEffect, useState } from 'react'
import { LanguageSwitch, useTexts } from './i18n'
import { CONTRACT_ID, MAIN_PROGRAM } from './lib/config'
import { readLink } from './lib/links'
import type { Role } from './lib/registry'
import { useProgram } from './lib/useProgram'
import { type Account, forgetAccount } from './lib/vault'
import Family from './screens/Family'
import Home from './screens/Home'
import Login from './screens/Login'
import PickProgram from './screens/PickProgram'
import Register from './screens/Register'
import Space from './screens/Space'
import Page, { onBlue } from './ui/Page'

const IDLE = 10 * 60_000
const TRIAL = 'chanjosure-trial'

type View = { at: 'home' } | { at: 'family' } | { at: 'login'; idle?: boolean } | { at: 'register'; first?: Role }
interface Signed {
  key: Keypair
  program: number
  account?: Account
}

/** A trial link opens its member in this tab only, and its key leaves the address bar at once. */
function arrive(): { program?: number; signed?: Signed } {
  const link = readLink(location.hash)
  if (link?.secret) history.replaceState(null, '', `${location.pathname}${location.search}`)
  try {
    const saved = link ?? JSON.parse(sessionStorage.getItem(TRIAL) ?? 'null') ?? undefined
    if (saved?.secret) {
      const signed = { key: Keypair.fromSecret(saved.secret), program: saved.program }
      sessionStorage.setItem(TRIAL, JSON.stringify(saved))
      return { program: saved.program, signed }
    }
  } catch {
    // A damaged link opens the ordinary page.
  }
  return { program: link?.program }
}

export default function App() {
  const t = useTexts()
  const [start] = useState(arrive)
  const [program, setProgram] = useState<number | undefined>(start.program ?? MAIN_PROGRAM)
  const [signed, setSigned] = useState<Signed | undefined>(start.signed)
  const [view, setView] = useState<View>({ at: 'home' })
  const { state, events, error, refresh } = useProgram(signed?.program ?? program)

  // A phone left on a table locks itself. The key is only ever in memory.
  const account = signed?.account
  useEffect(() => {
    if (!account) return
    let last = Date.now()
    const active = () => (last = Date.now())
    const timer = setInterval(() => {
      if (Date.now() - last < IDLE) return
      setSigned(undefined)
      setView({ at: 'login', idle: true })
    }, 5000)
    addEventListener('pointerdown', active)
    addEventListener('keydown', active)
    return () => {
      clearInterval(timer)
      removeEventListener('pointerdown', active)
      removeEventListener('keydown', active)
    }
  }, [account])

  useEffect(() => {
    const onHash = () => readLink(location.hash) && location.reload()
    addEventListener('hashchange', onHash)
    return () => removeEventListener('hashchange', onHash)
  }, [])
  useEffect(() => {
    // Recent browsers return a promise here, which must not become the cleanup.
    void scrollTo(0, 0)
  }, [view, signed])

  const enter = (who: Account, key: Keypair) => setSigned({ key, program: who.program, account: who })
  const leave = () => {
    setSigned(undefined)
    setView({ at: 'home' })
  }
  const home = () => setView({ at: 'home' })
  const reading = (title: string) => (
    <Page title={title} aside={<button type="button" className={onBlue} onClick={leave}>{t.back}</button>}>
      {program && !error ? (
        <p role="status" className="text-lg">
          {t.loading}…
        </p>
      ) : (
        <PickProgram error={error} onPick={setProgram} />
      )}
    </Page>
  )

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="mx-auto flex w-full max-w-6xl items-center justify-between gap-4 px-5 py-4">
        <div>
          <p className="text-2xl leading-tight font-extrabold tracking-tight">ChanjoSure</p>
          <p className="leading-tight text-slate">{t.testMoney}</p>
        </div>
        <LanguageSwitch />
      </header>

      <div className="flex-1">
        {signed ? (
          state ? (
            <Space
              key={signed.key.publicKey()}
              state={state}
              events={events}
              me={signed.key}
              trial={!signed.account}
              refresh={refresh}
              onOut={leave}
              onForget={() => {
                forgetAccount(signed.key.publicKey())
                leave()
              }}
            />
          ) : (
            <Page title={t.login.title} aside={account && <button type="button" className={onBlue} onClick={leave}>{t.login.out}</button>}>
              <p role="status" className="text-lg">
                {t.loading}…
              </p>
              {Boolean(error) && (
                <button type="button" className="btn mt-4" onClick={() => void refresh()}>
                  {t.retry}
                </button>
              )}
            </Page>
          )
        ) : view.at === 'home' ? (
          <Home onFamily={() => setView({ at: 'family' })} onLogin={() => setView({ at: 'login' })} onTrial={() => setView({ at: 'register', first: 'Funder' })} />
        ) : view.at === 'login' ? (
          <Login idle={Boolean(view.idle)} onOpen={enter} onRegister={() => setView({ at: 'register' })} onBack={home} />
        ) : view.at === 'register' ? (
          <Register state={state} first={view.first} error={error} onProgram={setProgram} onDone={enter} onBack={home} />
        ) : state ? (
          <Page title={t.home.family} note={`${t.program.named(state.name, state.id)}. ${t.program.by(state.donor, state.website)}`} aside={<button type="button" className={onBlue} onClick={home}>{t.back}</button>}>
            <Family key={state.id} state={state} />
          </Page>
        ) : (
          reading(t.home.family)
        )}
      </div>

      <footer className="border-t border-ice">
        <div className="mx-auto flex max-w-6xl flex-wrap gap-x-6 gap-y-2 px-5 py-6">
          <p>{t.footer.name}</p>
          <a className="font-semibold text-box underline underline-offset-3" href={`https://stellar.expert/explorer/testnet/contract/${CONTRACT_ID}`} target="_blank" rel="noreferrer">
            {t.footer.contract}
          </a>
        </div>
      </footer>
    </div>
  )
}
