import { useEffect, useState } from 'react'
import { isConfigured } from './config'
import { AuthScreen } from './modules/auth/AuthScreen'
import { useSession } from './modules/auth/useSession'
import { BudgetScreen } from './modules/budget/BudgetScreen'
import { NetWorthScreen } from './modules/networth/NetWorthScreen'
import { SettingsScreen } from './modules/settings/SettingsScreen'
import { ScanScreen } from './modules/slips/ScanScreen'
import { TransactionsScreen } from './modules/transactions/TransactionsScreen'

type Page = 'week' | 'add' | 'scan' | 'networth' | 'settings'

const PAGES: { id: Page; label: string }[] = [
  { id: 'week', label: 'Week' },
  { id: 'add', label: 'Add' },
  { id: 'scan', label: 'Scan' },
  { id: 'networth', label: 'Net worth' },
  { id: 'settings', label: 'Settings' },
]

// The tab lives in the address (#scan, #settings…), so the phone's back button
// or back gesture returns to the previous tab instead of closing the app.
const pageFromHash = (): Page => {
  const id = window.location.hash.slice(1)
  return PAGES.some((p) => p.id === id) ? (id as Page) : 'week'
}

export function App() {
  const session = useSession()
  const [page, setPageState] = useState<Page>(pageFromHash)

  useEffect(() => {
    const sync = () => setPageState(pageFromHash())
    window.addEventListener('popstate', sync)
    return () => window.removeEventListener('popstate', sync)
  }, [])

  function setPage(next: Page) {
    if (next === page) return
    window.history.pushState(null, '', `#${next}`)
    setPageState(next)
    window.scrollTo(0, 0)
  }

  if (!isConfigured) {
    return (
      <main className="auth">
        <div className="card">
          <h1>Budgeter</h1>
          <p>The Supabase Project URL has not been set yet. Add it in src/config.ts.</p>
        </div>
      </main>
    )
  }
  if (session === undefined) return <main className="auth">Loading…</main>
  if (session === null) return <AuthScreen />

  return (
    <div className="shell">
      {/* Sidebar on a PC, bottom tab bar on a phone (see styles.css). */}
      <nav className="nav">
        <strong>Budgeter</strong>
        {PAGES.map((p) => (
          <button key={p.id} className={page === p.id ? 'on' : ''} onClick={() => setPage(p.id)}>
            {p.label}
          </button>
        ))}
      </nav>
      <main className="page">
        {page === 'week' && <BudgetScreen onAdd={() => setPage('add')} />}
        {page === 'add' && <TransactionsScreen />}
        {page === 'scan' && <ScanScreen />}
        {page === 'networth' && <NetWorthScreen />}
        {page === 'settings' && <SettingsScreen />}
      </main>
    </div>
  )
}
