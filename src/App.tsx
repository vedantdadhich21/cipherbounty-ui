import { useCallback, useEffect, useState } from 'react'
import { resolveConfig, type AppConfig } from './lib/config.ts'
import { parseCusdc } from './lib/amounts.ts'
import { faucetCusdc } from './lib/flows.ts'
import { useWallet } from './hooks/useWallet.ts'
import { useCipherBounty } from './hooks/useCipherBounty.ts'
import { Header } from './components/Header.tsx'
import { NetworkBanner } from './components/NetworkBanner.tsx'
import { Feedback } from './components/Feedback.tsx'
import { WalletModal } from './components/WalletModal.tsx'
import { ActivityPanel } from './components/ActivityPanel.tsx'
import { OwnerTab } from './components/OwnerTab.tsx'
import { WhitehatTab } from './components/WhitehatTab.tsx'
import { TriagerTab } from './components/TriagerTab.tsx'
import { ObserverTab } from './components/ObserverTab.tsx'

type TabId = 'owner' | 'whitehat' | 'triager' | 'observer'

const TABS: readonly { id: TabId; label: string; hint: string }[] = [
  { id: 'owner', label: 'Owner', hint: 'create · fund · administer' },
  { id: 'whitehat', label: 'Whitehat', hint: 'commit report · decrypt payout' },
  { id: 'triager', label: 'Triager', hint: 'encrypted severity verdict' },
  { id: 'observer', label: 'Observer', hint: 'read-only · what the chain sees' },
]

const DEMO_STEPS: readonly { tab: TabId; title: string; body: string }[] = [
  {
    tab: 'owner',
    title: '1 · Program sets secret rewards',
    body: 'The owner encrypts the reward table (Critical 5,000 → Low 100 cUSDC). Nobody else can read it.',
  },
  {
    tab: 'owner',
    title: '2 · Escrow is funded confidentially',
    body: '8,000 cUSDC moves into escrow encrypted — the balance itself never appears on-chain in plaintext.',
  },
  {
    tab: 'whitehat',
    title: '3 · Researcher commits a report',
    body: 'Only a hash of the report goes on-chain. The report itself stays off-chain, where only the program sees it.',
  },
  {
    tab: 'triager',
    title: '4 · Verdict is encrypted too',
    body: 'The triager submits “HIGH” encrypted. The contract picks the payout and caps it at the escrow — all under encryption.',
  },
  {
    tab: 'whitehat',
    title: '5 · Only the researcher decrypts',
    body: 'The researcher decrypts their own payout (2,000 cUSDC). Anyone else probing it is denied by the on-chain ACL.',
  },
  {
    tab: 'observer',
    title: '6 · What the public sees',
    body: 'Just opaque handles and Pending/Settled. No amounts, no severity, no escrow balance — try the ACL probes.',
  },
]

export default function App() {
  const [initial] = useState(() => resolveConfig(import.meta.env as unknown as Record<string, string | undefined>))
  if (!initial.config) return <SetupScreen errors={initial.errors} />
  return <CipherBountyApp config={initial.config} />
}

function SetupScreen({ errors }: { errors: string[] }) {
  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <div className="brand-mark brand-mark-fallback" aria-hidden="true">
              ⚿
            </div>
            <div className="brand-text">
              <div className="brand-name">
                Cipher<span>Bounty</span>
              </div>
              <div className="brand-sub">Confidential bug-bounty escrow · BNB Chain × Zama FHEVM</div>
            </div>
          </div>
        </div>
      </header>
      <main className="container">
        <section className="card setup-card">
          <div className="eyebrow">Configuration needed</div>
          <h1>Point CipherBounty at a deployment</h1>
          <p className="card-lede">
            Create a <code>.env</code> file in <code>cipherbounty-ui/</code> (start from{' '}
            <code>.env.example</code>), then restart <code>npm run dev</code> or rebuild.
          </p>
          <div className="alert alert-error" role="alert">
            <ul className="setup-errors">
              {errors.map((error) => (
                <li key={error}>{error}</li>
              ))}
            </ul>
          </div>
          <div className="setup-grid">
            <div>
              <h3>Local rehearsal (Hardhat node)</h3>
              <pre className="raw-json mono">{`VITE_CHAIN_MODE=local
VITE_CIPHERBOUNTY_ADDRESS=0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512
VITE_CUSDCMOCK_ADDRESS=0x5FbDB2315678afecb367f032d93F642f64180aa3
VITE_RPC_URL=http://127.0.0.1:8545`}</pre>
              <p className="hint">
                Addresses are the deterministic output of <code>ignition/modules/CipherBounty.ts</code> on a
                fresh node — always confirm against the Ignition deploy output.
              </p>
            </div>
            <div>
              <h3>BSC testnet (after the operator deploys)</h3>
              <pre className="raw-json mono">{`VITE_CHAIN_MODE=testnet
VITE_CIPHERBOUNTY_ADDRESS=0x…   # from CipherBountyTestnet.ts deploy
VITE_CUSDCMOCK_ADDRESS=0xbD875FBC6048461f703691793049Da082CeF9e78
VITE_USDCMOCK_ADDRESS=0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC`}</pre>
              <p className="hint">See README.md for the full run instructions and switch-over checklist.</p>
            </div>
          </div>
        </section>
      </main>
    </div>
  )
}

function CipherBountyApp({ config }: { config: AppConfig }) {
  const wallet = useWallet(config)
  const api = useCipherBounty(config, wallet)
  const [tab, setTab] = useState<TabId>('owner')
  const [walletOpen, setWalletOpen] = useState(false)

  const { clearError: clearWalletError, address: walletAddress } = wallet
  const { clearFeedback } = api

  const openWallet = useCallback(() => {
    clearWalletError()
    setWalletOpen(true)
  }, [clearWalletError])

  useEffect(() => {
    if (walletAddress) setWalletOpen(false)
  }, [walletAddress])

  useEffect(() => {
    clearFeedback()
  }, [tab, clearFeedback])

  // Switching or disconnecting the wallet clears any stale note/error from the previous account.
  useEffect(() => {
    clearFeedback()
  }, [walletAddress, clearFeedback])

  const onFaucet = useCallback(async () => {
    if (!walletAddress || !wallet.chainOk) return
    const amount = parseCusdc('10000')
    await api.run('Faucet: 10,000 test cUSDC', async (ctx) => {
      const out = await faucetCusdc(ctx, amount)
      return {
        value: out,
        hashes: out.hashes,
        message: ctx.config.isLocal
          ? 'Minted 10,000 cUSDC from the local mock token (encrypted mint). Decrypt your balance to see it.'
          : 'Minted 10,000 USDCMock, approved cUSDCMock and wrapped it into your encrypted cUSDC balance.',
      }
    })
  }, [api, walletAddress, wallet.chainOk])

  return (
    <div className="app-shell">
      <Header config={config} wallet={wallet} onOpenWallet={openWallet} />
      <NetworkBanner config={config} wallet={wallet} busy={api.busy} onFaucet={() => void onFaucet()} />

      <main className="container">
        <section className="hero" aria-label="What this is">
          <div className="eyebrow">BNB Privacy Hackathon · Zama track · live on BSC testnet</div>
          <h1 className="hero-title">Bug bounties where the payout stays secret.</h1>
          <p className="hero-sub">
            On a normal bounty platform, everyone can see the escrow, the severity and who got paid what.
            CipherBounty encrypts all three with Zama FHEVM — the program funds a confidential escrow, the
            triager sends an encrypted verdict, and <strong>only the researcher who earned it can decrypt
            their payout</strong>.
          </p>
          <div className="hero-chips">
            <a
              className="hero-chip"
              href="https://testnet.bscscan.com/address/0xcD68922D229C2222ef872233FED7675F1cf593B3"
              target="_blank"
              rel="noreferrer"
            >
              ◆ Live contract 0xcD68…93B3 ↗
            </a>
            <span className="hero-chip hero-chip-static">Sourcify-verified</span>
            <span className="hero-chip hero-chip-static">Public sees handles only — no amounts</span>
          </div>
          <p className="hero-try">
            Try it in 20 seconds: connect the wallet (top right) → <strong>Owner</strong> tab decrypts the
            secret reward table → <strong>Whitehat</strong> tab decrypts a 2,000 cUSDC payout →{' '}
            <strong>Observer</strong> tab shows what strangers see: nothing.
          </p>
        </section>

        <nav className="tabs" role="tablist" aria-label="Roles">
          {TABS.map((item, index) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              id={`tab-${item.id}`}
              aria-selected={tab === item.id}
              aria-controls={`panel-${item.id}`}
              className={`tab${tab === item.id ? ' is-active' : ''}`}
              onClick={() => setTab(item.id)}
            >
              <span className="tab-index mono">0{index + 1}</span>
              <span className="tab-text">
                <span className="tab-label">{item.label}</span>
                <span className="tab-hint">{item.hint}</span>
              </span>
            </button>
          ))}
        </nav>

        <Feedback api={api} />

        <section className="tab-panel" role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
          {tab === 'owner' && <OwnerTab config={config} wallet={wallet} api={api} onOpenWallet={openWallet} />}
          {tab === 'whitehat' && <WhitehatTab config={config} wallet={wallet} api={api} onOpenWallet={openWallet} />}
          {tab === 'triager' && <TriagerTab config={config} wallet={wallet} api={api} onOpenWallet={openWallet} />}
          {tab === 'observer' && <ObserverTab config={config} wallet={wallet} api={api} />}
        </section>

        <section className="card demo-path" aria-label="Demo path">
          <div className="section-head">
            <div>
              <div className="eyebrow">60-second walkthrough</div>
              <h2>Follow the confidential bounty lifecycle</h2>
            </div>
            <span className="muted small">click a step to jump to its tab</span>
          </div>
          <div className="demo-grid">
            {DEMO_STEPS.map((step) => (
              <button
                key={step.title}
                type="button"
                className={`demo-step${step.tab === tab ? ' is-current' : ''}`}
                onClick={() => setTab(step.tab)}
              >
                <span className="demo-title">{step.title}</span>
                <span className="demo-body">{step.body}</span>
                <span className="demo-tab">→ {TABS.find((t) => t.id === step.tab)?.label}</span>
              </button>
            ))}
          </div>
        </section>

        <ActivityPanel config={config} api={api} />

        <footer className="footer">
          <span>
            CipherBounty · confidential escrow on BNB Smart Chain with Zama FHEVM · amounts in cUSDC (6
            decimals).
          </span>
          <span className="mono">
            {config.isLocal ? 'local · cleartext FHEVM' : 'bsc testnet · 97'} · CipherBounty{' '}
            {config.bountyAddress.slice(0, 8)}…{config.bountyAddress.slice(-6)}
          </span>
        </footer>
      </main>

      {walletOpen && <WalletModal config={config} wallet={wallet} onClose={() => setWalletOpen(false)} />}
    </div>
  )
}
