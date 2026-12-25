import {
  CUSDCMOCK_DOCS_URL,
  FAUCET_LINKS,
  explorerAddressUrl,
  explorerWriteUrl,
  type AppConfig,
} from '../lib/config.ts'
import type { WalletApi } from '../hooks/useWallet.ts'
import { ExternalLink } from './ui.tsx'

export function NetworkBanner({
  config,
  wallet,
  busy,
  onFaucet,
}: {
  config: AppConfig
  wallet: WalletApi
  busy: string | null
  onFaucet: () => void
}) {
  const faucetBusy = busy?.startsWith('Faucet') ?? false
  const faucetDisabled = !wallet.address || !wallet.chainOk || busy !== null
  const faucetTitle = !wallet.address
    ? 'Connect a wallet first'
    : !wallet.chainOk
      ? `Switch your wallet to chain ${config.chainId} first`
      : busy
        ? 'Another action is in progress'
        : config.isLocal
          ? 'Calls MockConfidentialToken.mint(you, enc(10,000 cUSDC), proof) on the local node'
          : 'Calls USDCMock.mint → approve → cUSDCMock.wrap for 10,000 test cUSDC'

  const usdcUrl = config.usdcAddress ? explorerAddressUrl(config, config.usdcAddress) : null
  const usdcWriteUrl = config.usdcAddress ? explorerWriteUrl(config, config.usdcAddress) : null
  const cusdcUrl = explorerAddressUrl(config, config.cusdcAddress)

  return (
    <section className={`network-banner ${config.isLocal ? 'banner-local' : 'banner-testnet'}`} aria-label="Network">
      <div className="banner-row">
        <div className="banner-main">
          {config.isLocal ? (
            <>
              <span className="banner-tag">LOCAL REHEARSAL</span>
              <span>
                Hardhat node <code>chain {config.chainId}</code> · cleartext FHEVM stack — values are stored
                in plaintext by the local coprocessor, so this mode is for the local demo only (real FHE on
                testnet).
              </span>
            </>
          ) : (
            <>
              <span className="banner-tag">TESTNET</span>
              <span>
                BNB Smart Chain Testnet <code>chain 97</code> · test funds only (tBNB / test cUSDC). Escrow
                token <code>cUSDCMock</code>{' '}
                {cusdcUrl ? <ExternalLink href={cusdcUrl}>0xbD87…e78</ExternalLink> : null}
              </span>
            </>
          )}
        </div>

        <div className="banner-actions">
          <button
            type="button"
            className="btn btn-faucet btn-sm"
            onClick={onFaucet}
            disabled={faucetDisabled}
            title={faucetTitle}
          >
            {faucetBusy ? 'Minting…' : 'Get 10,000 test cUSDC'}
          </button>
        </div>
      </div>

      <div className="banner-links">
        <span className="banner-links-label">{config.isLocal ? 'Local references' : 'Faucet helpers'}</span>
        {config.isLocal ? (
          <>
            {cusdcUrl ? <ExternalLink href={cusdcUrl}>Mock token</ExternalLink> : null}
            <ExternalLink href={CUSDCMOCK_DOCS_URL}>cUSDCMock docs</ExternalLink>
          </>
        ) : (
          <>
            {usdcUrl ? <ExternalLink href={usdcUrl}>USDCMock</ExternalLink> : null}
            {usdcWriteUrl ? <ExternalLink href={usdcWriteUrl}>USDCMock.mint (BscScan)</ExternalLink> : null}
            {FAUCET_LINKS.map((link) => (
              <ExternalLink key={link.url} href={link.url}>
                {link.label}
              </ExternalLink>
            ))}
          </>
        )}
        <span className="banner-links-note">
          {config.isLocal
            ? 'Faucet button mints encrypted mock cUSDC directly.'
            : 'Faucet button runs USDCMock.mint → approve → cUSDCMock.wrap in one go.'}
        </span>
      </div>

      {wallet.wrongNetwork && (
        <div className="wrong-network" role="alert">
          <div>
            <strong>Wrong network.</strong> Your wallet is on chain {wallet.chainId ?? 'unknown'} — switch to{' '}
            {config.chainName} (chain {config.chainId}) to sign transactions or decrypt.
            {wallet.error && <span className="wrong-network-error"> {wallet.error.title}</span>}
          </div>
          <button type="button" className="btn btn-danger btn-sm" onClick={wallet.switchNetwork}>
            Switch to chain {config.chainId}
          </button>
        </div>
      )}
    </section>
  )
}
