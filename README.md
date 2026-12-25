# CipherBounty UI

Frontend for **CipherBounty** — confidential bug-bounty escrow and triage payouts on BNB Smart Chain, built with
Zama FHEVM. Reward tables, escrow, severity verdicts and payouts stay encrypted on-chain as ciphertext handles;
the app lets an owner, a whitehat researcher, a triager and a read-only observer drive the full lifecycle from a
browser.

- **Stack:** Vite 8 + React 19 + TypeScript 7, [viem](https://viem.sh) 2.58.15, [`@zama-fhe/sdk`](https://www.npmjs.com/package/@zama-fhe/sdk) 3.10.0 (v3).
- **Modes:**
  - `local` — Hardhat node from the sibling contract repo + `MockConfidentialToken` + `cleartext()` relayer. **Rehearsal only** (no real FHE).
  - `testnet` — BSC testnet (chain 97) + canonical `cUSDCMock` + `USDCMock` + `web()` relayer against Zama's shared testnet relayer (no API key).
- **Status (2026-12-25):** CipherBounty is deployed to BSC testnet at
  [`0xcD68922D229C2222ef872233FED7675F1cf593B3`](https://testnet.bscscan.com/address/0xcD68922D229C2222ef872233FED7675F1cf593B3)
  and verified end-to-end live (`scripts/rehearse-testnet.ts`: encrypted program creation, confidential funding,
  HIGH settlement of 2,000 cUSDC, escrow-capped Critical settlement of 1,500 cUSDC, ACL denials, 6,000 cUSDC
  refund). This UI builds in `testnet` mode against that deployment (see `.env.example`); it also retains the
  full local rehearsal mode below. Live app: <https://vedantdadhich21.github.io/cipherbounty-ui/>.

| Owner | Whitehat | Observer |
| --- | --- | --- |
| ![Owner tab after creating and funding a program](docs/screenshots/owner-program.png) | ![Whitehat tab after decrypting a 2,000 cUSDC payout](docs/screenshots/whitehat-settled.png) | ![Observer tab with ACL-denied probes](docs/screenshots/observer-panel.png) |

_Screenshots: headless Chrome (Playwright) against the local Hardhat deployment, using the public Hardhat
development accounts in burner mode._

---

## 1. What the app does

Four role tabs mirror the 2:45 demo script in the contract repo README:

| Tab | What you can do |
| --- | --- |
| **Owner** | Create a program with an encrypted reward table `[Critical, High, Medium, Low]` (one batched `euint64` encryption bound to CipherBounty). Decrypt your own reward table. Fund escrow (local: encrypted mock mint → `confidentialTransferAndCall`; testnet: `USDCMock.mint` → `approve` → `cUSDCMock.wrap` → `confidentialTransferAndCall`, with live step progress and tx hashes). Rotate the triager, pause/unpause new reports, close the program and decrypt your refunded cUSDC balance. Probe the escrow handle to see the ACL deny you. |
| **Whitehat** | Pick an open program, enter a report URI/description, and submit only `commitment = keccak256(abi.encode(keccak256(reportUri), salt))`. Watch your reports go `Pending → Settled`. Decrypt your own payout handle (`contractAddress = CipherBounty`) and your encrypted cUSDC balance (`contractAddress = cUSDCMock`). Optionally reveal the preimage saved in this browser. |
| **Triager** | See pending reports for programs you triage. Pick `Critical / High / Medium / Low` (= indices 0–3), encrypt it as `euint8` bound to CipherBounty, and call `triage(reportId, encSeverity, proof)` — one transaction settles the report. |
| **Observer** | Read-only view of every program and report with **handles only** (no plaintext amounts, ever — even if the connected wallet decrypted them elsewhere). Explainer “What the chain sees”, raw `getProgram`/`getReport` JSON, and **ACL probes** that run the real `sdk.decryption.decryptValues` request and show *Denied by on-chain ACL* gracefully for any wallet that is not on a handle's allow-list. |

Also present:

- **Network guard:** a banner for the configured network, links to faucets / `USDCMock.mint`, an in-app **“Get 10,000 test cUSDC”** faucet button (testnet: `USDCMock.mint` → `approve` → `cUSDCMock.wrap`; local: encrypted mock mint), and a **wrong-network warning** with a one-click `wallet_switchEthereumChain` (adds the chain if the wallet doesn't know it).
- **Wallet connection:** injected EIP-1193 wallet (MetaMask/Rabby/…) **or** a burner private key for local/testnet rehearsals without an extension. Burner mode is clearly labelled *testnet/local only*, keeps the key in tab memory only (gone on refresh, never persisted), and signs locally.
- **Activity log:** every transaction, decrypt error and denial in the session, with explorer links on testnet.
- **6-decimal amounts everywhere:** `cUSDC` has 6 decimals and the contracts store raw `euint64` base units, so the UI parses display amounts with `× 1e6` and formats decrypted base units back (`2,000,000,000n → “2,000”`). Defaults: `[5000, 2000, 500, 100]` cUSDC, fund `8000` cUSDC.
- **Demo map** card at the bottom of every tab: the six beats of the 2:45 demo, clickable to jump to the right tab.

---

## 2. Quick start — local rehearsal (works today, no accounts or faucets)

Requirements: Node **≥ 22.18** (native TypeScript stripping is used by `test:unit` and `rehearse:local`; verified on
22.22.2) and npm. The contract repo's dependencies must already be installed (`npm ci` there).

### Terminal 1 — local Hardhat node (cleartext FHEVM stack)

```bash
cd ../cipherbounty                        # the contract repo (sibling folder)
npx hardhat node --network hardhatMainnet # or: npm run chain
```

Wait for `Started HTTP and WebSocket JSON-RPC server at http://127.0.0.1:8545/`. The node deploys the cleartext
FHEVM host contracts from `@fhevm/host-contracts-cleartext` at fixed localhost addresses (ACL, executor, verifiers).
It prints 20 funded development accounts — those public keys are what burner mode below uses.

### Terminal 2 — deploy the local module

```bash
cd ../cipherbounty
npx hardhat ignition deploy --network localhost ignition/modules/CipherBounty.ts
```

Fresh-node deterministic addresses (confirm against the Ignition output; host contracts are deployed by account #5,
so the deployer account #0 starts again at nonce 0):

| Contract | Address |
| --- | --- |
| `CipherBountyLocalModule#MockConfidentialToken` (`cUSDCMock` locally) | `0x5FbDB2315678afecb367f032d93F642f64180aa3` |
| `CipherBountyLocalModule#CipherBounty` | `0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512` |

### Terminal 3 — run the UI

```bash
cd cipherbounty-ui                        # this folder
npm install                               # Node >= 22.18
cp .env.example .env                      # already filled for the deterministic local addresses
npm run dev                               # http://localhost:5173
```

`.env` for local rehearsal:

```dotenv
VITE_CHAIN_MODE=local
VITE_CIPHERBOUNTY_ADDRESS=0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512
VITE_CUSDCMOCK_ADDRESS=0x5FbDB2315678afecb367f032d93F642f64180aa3
VITE_RPC_URL=http://127.0.0.1:8545
```

If your Ignition output differs, paste those two addresses instead; `VITE_CHAIN_MODE=local` is required (otherwise
the app defaults to testnet mode and shows a configuration screen).

### Rehearse the demo in the browser (burner keys, local chain only)

The Hardhat node prints these public development keys. They are **only** for chain 31337 — never send real funds.

| Role | Hardhat account | Address | Private key (paste into “Burner private key”) |
| --- | --- | --- | --- |
| Owner | #0 | `0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266` | `0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80` |
| Triager | #1 | `0x70997970C51812dc3A010C7d01b50e0d17dc79C8` | `0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d` |
| Researcher | #2 | `0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC` | `0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a` |
| Observer / outsider | #4 | `0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65` | `0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a` |

1. **Connect** (top-right) → *Burner private key* → paste Owner key → **Use burner key**.
2. **Owner tab:** triager field → paste Triager address (`0x7099…79C8`) or click *Use my address* for a solo demo.
   Keep rewards `5000 / 2000 / 500 / 100` → **Encrypt rewards & create program**. The program card appears with
   four reward handles; **Decrypt reward table** shows `5,000 / 2,000 / 500 / 100 cUSDC`. **Probe decrypt escrow**
   shows *Denied by ACL*. **Fund program #1** runs the local pipeline (mock encrypted mint → encrypt for cUSDCMock
   → `confidentialTransferAndCall`); three steps turn green and the escrow handle changes.
3. **Disconnect → connect Researcher** (#2) → **Whitehat tab** → Program #1 → type
   `ipfs://cipherbounty/report-high.md` → **Submit report commitment**. Report #1 appears as **Pending** (payout
   not assigned). The preimage is saved in this browser for the optional reveal.
4. **Disconnect → connect Triager** (#1) → **Triager tab** → Report #1 appears → leave **High** selected →
   **Encrypt High severity & settle**. The queue empties; the report is Settled.
5. **Disconnect → connect Researcher** (#2) → **Whitehat tab** → Report #1 is **Settled** → **Decrypt my payout**
   → `2,000 cUSDC`; the balance card also shows `2,000 cUSDC` (on the local mock token the first incoming
   transfer handle becomes the balance handle, so the payout decrypt usually reveals the balance too).
6. **Observer tab:** handles, counters and statuses only — no plaintext. As the researcher, *Probe decrypt* on the
   payout says *Allowed for this wallet* (plaintext still hidden in this panel); on the escrow handle it says
   *Denied*. **Disconnect → connect Observer** (#4) → both probes report *Denied by on-chain ACL*.
7. **Disconnect → connect Owner** (#0) → **Owner tab** → **Close program… → Confirm close**. The remaining
   `6,000 cUSDC` (8,000 funded − 2,000 paid) is refunded confidentially; the balance card asks to decrypt again
   → `6,000 cUSDC`.
8. Optional escrow-cap beat: create a second program, fund `1500`, submit a report as Researcher, triage it as
   **Critical** — the payout decrypts to `1,500 cUSDC` (capped at escrow, no revert).
9. Optional **Get 10,000 test cUSDC** button in the banner: locally it mints encrypted mock cUSDC straight to your
   balance (decrypt the balance card to see it).

### Headless checks (no browser needed)

```bash
cd cipherbounty-ui
npm run test:unit        # 18 unit-ish tests (amounts, commitments, config, drafts, errors, plans) — node:test
npm run rehearse:local   # full multi-role rehearsal of src/lib/flows.ts on a FRESH local node (see below)
```

`npm run rehearse:local` uses the same `src/lib/flows.ts` code the UI calls, with burner accounts #0–#4 on
`http://127.0.0.1:8545`, and **expects a freshly restarted node + deployment** (`programCount = 0`). It checks:
create program → owner decrypts reward table → escrow/reward probes denied → fund 8,000 → report → unauthorized
triage reverts `NotTriager` → triage High → researcher decrypts `2,000` payout and balance → observer/owner/triager
payout probes denied → program 2 funded 1,500 + Critical report pays `1,500` → double settle reverts
`ReportNotPending` → Low report pays `100`, `revealReport` works, wrong salt reverts `InvalidReveal`, second reveal
reverts `AlreadyRevealed` → `setTriager` / `setPaused` / `closeProgram` checks → closing programs 1 & 2 refunds
`5,900 cUSDC` to the owner → faucet mint helper. It exits non-zero on any mismatch and prints `OK` at the end.

An optional headless browser run is also shipped as `scripts/e2e_ui.py` (Python + Playwright + installed Chrome; not
an npm dependency). It reproduces the whole browser walkthrough above, including the wrong-network guard with a fake
injected provider. See the header of that file for prerequisites.

---

## 3. Environment variables

Vite bakes `VITE_*` variables in at **build time** (and serves them in dev). Copy `.env.example` to `.env`.

| Variable | Required | Default | Notes |
| --- | --- | --- | --- |
| `VITE_CHAIN_MODE` | no | `testnet` | `local` (aliases `localhost`, `hardhat`) or `testnet` (aliases `bsc`, `bscTestnet`). |
| `VITE_CIPHERBOUNTY_ADDRESS` | **yes** | — | Deployed `CipherBounty`. Local: Ignition output. Testnet: from `CipherBountyTestnet.ts`. |
| `VITE_CUSDCMOCK_ADDRESS` | local: **yes**; testnet: optional | testnet: `0xbD875FBC6048461f703691793049Da082CeF9e78` | Local: `MockConfidentialToken`. Testnet: canonical Zama `cUSDCMock`. |
| `VITE_USDCMOCK_ADDRESS` | testnet only | `0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC` | Underlying `USDCMock` for the mint → approve → wrap pipeline. Ignored in local mode. |
| `VITE_RPC_URL` | no | local `http://127.0.0.1:8545`; testnet `https://bsc-testnet.bnbchain.org` | Also passed to the Zama SDK chain object (`network`). |
| `VITE_RELAYER_URL` | no | `https://relayer.testnet.zama.org` | Zama shared testnet relayer (no API key). Ignored in local mode, which uses `cleartext()`. |
| `VITE_GAS_LIMIT` | no | unset | Optional explicit gas limit (decimal) for every write. Escape hatch if a public RPC underestimates FHE transactions. |

Invalid or missing values never crash the app: it renders a **Configuration needed** screen listing the exact
problems plus copy-paste `.env` templates for both modes.

---

## 4. Switch-over checklist: local → BSC testnet

Live deployment is **not** part of this phase. When the operator is ready (contract repo `REPORT.md` §7):

1. **Deploy the contract** (contract repo): faucet tBNB to the Owner burner, `npx hardhat keystore set BSC_TESTNET_PRIVATE_KEY`,
   `npm run deploy:bscTestnet` → record `CipherBountyBscTestnetModule#CipherBounty`. The module wires the canonical
   `cUSDCMock` `0xbD875…e78`; the frontend never deploys anything.
2. **Switch config only.** In `cipherbounty-ui/.env` (or CI env) replace the local block with:

   ```dotenv
   VITE_CHAIN_MODE=testnet
   VITE_CIPHERBOUNTY_ADDRESS=0x…                       # from step 1
   VITE_CUSDCMOCK_ADDRESS=0xbD875FBC6048461f703691793049Da082CeF9e78
   VITE_USDCMOCK_ADDRESS=0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC
   VITE_RPC_URL=https://bsc-testnet.bnbchain.org        # or the data-seed-prebsc RPC if throttled
   # VITE_RELAYER_URL=https://relayer.testnet.zama.org  # default
   # VITE_GAS_LIMIT=                                    # only if gas estimation misbehaves
   ```

3. **Build and host** with env vars present at build time: `npm ci && npm run build`, serve `dist/` over HTTPS
   (Vercel/Netlify/Cloudflare Pages or any static host). Serve the two cross-origin-isolation headers configured in
   `vite.config.ts` (`Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Embedder-Policy: require-corp`) so the
   SDK can use multi-threaded FHE WASM; without them it falls back to single-threaded encryption automatically.
4. **Connect** an injected wallet switched to BNB Smart Chain Testnet (chain 97, tBNB) or a testnet-only burner key.
   For the full demo use three funded testnet accounts (Owner, Triager, Researcher) and any fourth address as the
   Observer. tBNB is needed for gas in each account that signs; use the banner's faucet links, and **Get 10,000 test
   cUSDC** for USDCMock/cUSDCMock (it mints, approves and wraps for the connected wallet).
5. **Smoke-test live once** (the parts that cannot be exercised offline are marked in `REPORT.md` §3):
   - connect wallet on 97; the banner shows `BSC TESTNET · 97` and no wrong-network warning;
   - **Get 10,000 test cUSDC** completes 3 tx hashes viewable on BscScan;
   - Owner: create program, decrypt reward table (wallet signs an EIP-712 decryption permit the first time);
   - Owner: fund 8,000 → 4 transactions (`mint`, `approve`, `wrap`, `confidentialTransferAndCall`) and a new escrow handle;
   - Researcher: submit report; Triager: triage High; Researcher: decrypt payout `2,000 cUSDC`, decrypt balance;
   - Observer wallet: probe payout/escrow → *Denied by on-chain ACL*; Owner: close program, decrypt refund `6,000 cUSDC`;
   - re-check the escrow-cap beat (program 2 funded 1,500, Critical → 1,500).
6. **Watch-outs for the live token:** the frontend calls `USDCMock.mint(address,uint256)`, `approve(address,uint256)`,
   `cUSDCMock.wrap(address,uint256)` and `cUSDCMock.confidentialTransferAndCall(address,bytes32,bytes,bytes)` using the
   verified implementation ABI (see §6). If any live call reverts, the decoded error (or raw revert) is shown in the
   feedback banner and activity log. `cUSDCMock` has owner-controlled pause/blocklist features outside this app's control.
7. **Rebuild for local again** by flipping `.env` back and restarting `npm run dev`; `dist/` is not committed.

---

## 5. Wallet modes & credential handling

| | Injected wallet | Burner private key |
| --- | --- | --- |
| Use for | judges/operators with MetaMask/Rabby | local rehearsal, testnet demos without an extension |
| Signing | wallet prompts via EIP-1193 (`custom(window.ethereum)`) | local `viem/accounts` account signing, broadcast over `VITE_RPC_URL` |
| Chain handling | `eth_chainId` tracked via `chainChanged`; wrong-network banner + `wallet_switchEthereumChain` / `wallet_addEthereumChain` | always the configured chain |
| Key storage | stays in the wallet | **memory only** in the React tab (never localStorage/IndexedDB; gone on refresh/disconnect) |
| EIP-712 decrypt permit | wallet prompt on first decrypt per contract/account (SDK caches the permit in IndexedDB) | signed silently by the local account |
| Accounts/chain changes | `accountsChanged`, `chainChanged`, `disconnect` listeners rebuild the SDK and clear decrypted values | n/a |

Other state: decrypted clear values live only in React memory and are wiped whenever the connected account or
deployment changes; the SDK's credential/decrypt cache is IndexedDB (SDK default) and `decryptValues` results are
cached per signer. Report preimages (`reportUri`, salt) are saved in `localStorage` under
`cipherbounty:drafts:v1:<chainId>:<bounty>:<account>` so the researcher can optionally reveal later; clearing site
data loses them, which only affects the optional reveal, not settlement.

---

## 6. Wiring: what is real, what is local-only, provenance

Everything in the UI talks to the deployed contracts; there is **no mock data, no stubbed chain layer and no demo
fallback mode**.

| Piece | Local mode (`VITE_CHAIN_MODE=local`) | Testnet mode (`VITE_CHAIN_MODE=testnet`) |
| --- | --- | --- |
| Program / report / admin / triage calls | real `CipherBounty` (local Ignition deployment) | real `CipherBounty` (operator deployment) |
| Encryption (`sdk.encrypt`) | real SDK call via `cleartext()` relayer → local cleartext coprocessor | real SDK call via `web()` relayer → Zama shared testnet relayer + KMS |
| Decryption (`sdk.decryption.decryptValues`) | real SDK call via `cleartext()`; ACL enforced by the local cleartext ACL | real user decryption: EIP-712 permit + relayer + KMS |
| Reward table | same contract & encryption (4 × `euint64`, `contractAddress = CipherBounty`) | same |
| Funding | **local-only stand-in:** `MockConfidentialToken.mint(you, encAmount, proof)` → `confidentialTransferAndCall(bounty, encAmount, proof, abi.encode(programId))` (the mock has no ERC-20/wrap layer) | `USDCMock.mint(you, amount)` → `USDCMock.approve(cUSDCMock, amount)` → `cUSDCMock.wrap(you, amount)` → encrypt amount with `contractAddress = cUSDCMock` → `confidentialTransferAndCall` |
| Balance | `MockConfidentialToken.confidentialBalanceOf(you)` + decrypt (`contractAddress = MockConfidentialToken`) | `cUSDCMock.confidentialBalanceOf(you)` + decrypt (`contractAddress = cUSDCMock`) |
| Faucet button | encrypted mock mint of 10,000 cUSDC | `USDCMock.mint` → `approve` → `cUSDCMock.wrap` |
| FHE | **cleartext** by design (local coprocessor stores plaintext; banner says so) | real FHE |

**Not exercised live yet** (operator smoke test, §4.5): the `wrap` → `confidentialTransferAndCall` sequence against the
real `cUSDCMock`, live `web()` encryption/decryption in a browser, EIP-712 permit prompts, and live triage/close via
the UI. `REPORT.md` §5 records what was verified offline (including a live relayer encryption probe).

### ABI provenance

| Module | Source | How |
| --- | --- | --- |
| `src/abi/CipherBounty.ts` | contract repo `artifacts/contracts/CipherBounty.sol/CipherBounty.json` (solc 0.8.27, Hardhat 3 output) | generated by `npm run sync:abi` (`scripts/sync-abi.mjs`), 44 entries |
| `src/abi/MockConfidentialToken.ts` | contract repo `artifacts/contracts/mocks/MockConfidentialToken.sol/MockConfidentialToken.json` | generated by the same script, 19 entries |
| `src/abi/external.ts` → `cusdcWrapperAbi` | verified implementation `0xc2200ccdB8900A7678F0223528536332c2496795` of BSC-testnet `cUSDCMock` `0xbD875FBC6048461f703691793049Da082CeF9e78` (exact match, OpenZeppelin confidential-contracts 0.5.3) | subset copied from Sourcify v2 ABI (`/v2/contract/97/0x…?fields=abi`), fetched 2026-12-25: `wrap`, `confidentialTransferAndCall` (external input + proof overload), `confidentialBalanceOf`, `confidentialTotalSupply`, `decimals`, `symbol`, `underlying`, events `ConfidentialTransfer`, `Wrap` |
| `src/abi/external.ts` → `usdcMockAbi` | underlying `USDCMock` `0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC` (standard mock ERC-20, 6 decimals) | hand-written subset: `mint`, `approve`, `allowance`, `balanceOf`, `decimals`, `symbol` |

Re-run `npm run sync:abi [path-to-contract-repo]` after changing the Solidity; default path is the sibling
`../cipherbounty`.

---

## 7. Version pinning & compatibility (read before upgrading)

`@zama-fhe/sdk` **3.10.0** is pinned exactly (latest stable v3; `latest` dist-tag) and so is **viem 2.58.15**.

- **SDK ↔ contract repo versions:** `@zama-fhe/sdk@3.10.0` bundles **`@fhevm/sdk@0.13.9`** (relayer/crypto client), while
  the contract repo uses `@fhevm/solidity@0.14.9` and `@fhevm/hardhat-plugin-v3@0.14.1` (+
  `@fhevm/host-contracts-cleartext@0.14.1`). No v3 release of `@zama-fhe/sdk` depends on `@fhevm/sdk@0.14.x` (3.4–3.8
  pin 0.13.2; 3.9+ and 3.11.0-beta pin 0.13.9). **3.10.0 was chosen because it is the newest v3 and explicitly supports
  the BSC testnet chain (97) and viem ≥ 2.58.13**; its 0.13.9 client was confirmed to encrypt against the live Zama
  testnet relayer for chain 97 (REPORT §4).
- **Local cleartext domain mismatch (fixed in `src/lib/chains.ts`):** the SDK's bundled `hardhat` chain preset carries
  stale gateway-domain values (`gatewayChainId 10901`, input verifying contract `0x812b06e1…9810`, decryption verifying
  contract `0x5ffdaAB0…1A64`). The local cleartext stack from the contract repo (`@fhevm/host-contracts-cleartext`
  0.14.1) uses `gatewayChainId 100733346448153`, input verifying contract
  `0x6189F6c0c3E40B4a3c72ec86262295D78d845297`, decryption verifying contract `0xEaaA2FC6BC259dF015Aa7Dc8e59e0B67df622721`.
  With the stale preset, the SDK recovers the wrong coprocessor signer when verifying cleartext input proofs
  (`UnknownSignerError`). The UI therefore reads `eip712Domain()` from the node's `CleartextInputVerifier`
  (`0x3677…825f`) and `CleartextKMSVerifier` (`0x901F…b030`) when building the SDK in local mode and overrides those three
  fields. The other local addresses (ACL, executor, verifiers) already match the preset.
- **BSC testnet preset (not modified):** `gatewayChainId 10901`, ACL `0x9Adac873…ac36`, KMS verifier
  `0x1F7CAD0c…cdcB`, input verifier `0xDd378841…c424`, decryption verifying contract `0x5D8BD78e…7478`, input-verification
  verifying contract `0x483b9dE0…D955`, relayer `https://relayer.testnet.zama.org`, registry
  `0x84c5B966…Db43`. These match `@fhevm/solidity@0.14.9`'s `ZamaMultiChainConfig` for chain 97; only `network`
  (RPC URL) and `relayerUrl` are overridden from env.
- **viem:** `@zama-fhe/sdk@3.10.0` declares `viem >= 2.58.13`, so the contract repo's `viem 2.55.19` cannot be reused
  here; the UI pins `2.58.15`. `@zama-fhe/sdk/viem` is used for config, viem clients for every read/write.
- **React/Vite/TS:** template defaults (React 19.3, Vite 8.4, TypeScript 7.1, oxlint). The template's tsconfig
  `erasableSyntaxOnly` keeps `src/lib` runnable by Node's native type stripping.
- **Build note:** `vite build` prints two benign warnings: `node:url` externalized (from `@fhevm/sdk`'s Node-only
  `wasmBaseUrl.js`, guarded by `isRealNode`) and a missing IIFE `output.name` for a WASM helper chunk. Both have been
  present in every successful build; the testnet FHE WASM chunks and `encrypt.worker-*.js` are emitted normally.

---

## 8. Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Vite dev server on `http://localhost:5173` with COOP/COEP headers. |
| `npm run build` | `tsc -b` then `vite build` → `dist/` (env is baked in). |
| `npm run preview` | Serve `dist/` locally on `http://localhost:4173` with the same headers. |
| `npm run typecheck` | TypeScript project build check only. |
| `npm run lint` | oxlint over the repo. |
| `npm run test:unit` | 18 Node `node:test` checks of the pure logic (`tests/unit.test.ts`). |
| `npm run rehearse:local` | Full multi-role flow against a fresh local Hardhat node (`scripts/rehearse-local.ts`). |
| `npm run sync:abi` | Regenerate `src/abi/CipherBounty.ts` and `src/abi/MockConfidentialToken.ts` from Hardhat artifacts. |
| `python3 scripts/e2e_ui.py` | Optional Playwright/Chrome UI run against a local preview + fresh node (not an npm dep). |

---

## 9. Project layout

```
cipherbounty-ui/
  .env.example                  local + testnet configuration template
  index.html, vite.config.ts    Vite entry, COOP/COEP headers, worker-friendly build
  docs/screenshots/             captures from the headless Chrome run (local Hardhat node)
  scripts/
    sync-abi.mjs                artifact → ABI module generator
    rehearse-local.ts           headless end-to-end flow using src/lib/flows.ts (fresh local node)
    e2e_ui.py                   optional headless-Chrome UI walkthrough
  src/
    App.tsx                     config gate, tabs, faucet action, demo map, activity
    abi/                        generated contract ABIs + verified cUSDCMock/USDCMock subsets
    lib/
      config.ts                 pure env → AppConfig resolver, explorer helpers, defaults
      amounts.ts                6-decimal parse/format, uint64 bounds, shorteners, severity labels
      commitment.ts             scopeHash / reportHash / salt / commitment helpers
      chains.ts                 viem clients, Zama chain resolution (incl. local EIP-712 domain override), SDK factory
      flows.ts                  all reads, transactions, funding pipelines, decrypt + ACL probe
      drafts.ts                 localStorage preimage drafts per chain/bounty/account
      errors.ts                 viem/SDK errors → readable hints + raw detail
      format.ts, types.ts       display helpers and Program/Report records
    hooks/
      useWallet.ts              injected + burner wallet state, chain guard, event listeners
      useCipherBounty.ts        polling snapshot, lazy SDK per signer, run/decrypt/probe, activity, feedback
    components/                 Header, NetworkBanner, WalletModal, Feedback, tabs, ActivityPanel, ui primitives
    index.css                   dark “cipher ledger” theme, responsive to 390 px
  tests/unit.test.ts            18 unit-ish checks
```

---

## 10. Known limitations

- **Local mode is cleartext by design.** The contract repo's local Hardhat stack stores plaintext handles; never
  present local mode as real FHE. The banner and modal say so.
- **Testnet mode is untested live from this environment** (no funded accounts/faucets here). See `REPORT.md` §3/§7 for the
  exact leftover steps and the read-only compatibility checks that were run.
- **Local mock token differences:** no `approve`/`wrap` (funding uses encrypted `mint`); an account's first incoming
  transfer handle becomes its balance handle, so one decrypt can reveal both payout and balance. Real `cUSDCMock`
  handles differ; the UI reads them dynamically either way.
- **MVP scale:** every poll (8 s while the tab is visible, plus window focus and after each action) reads
  `programCount`, `reportCount` and all programs/reports via individual `eth_call`s (no Multicall3 dependency, works on a
  bare Hardhat node). Fine for hackathon scale, not for thousands of programs.
- **Single program triager per program**, no appeals, no report storage (only hashes/commitments), as in the contracts.
  Triager honesty and reward-table honesty are trust assumptions of the protocol, not of the UI.
- **Testnet UX latency:** the first testnet encrypt/decrypt fetches FHE keys/WASM (~tens of MB) and asks for a permit;
  expect several seconds. Public RPC rate limits may require `VITE_RPC_URL` pointing to a private RPC.
- **No mainnet mode.** The BSC mainnet config would need a relayer/API-key decision; only chains 97 and 31337 are supported.
- **Burner mode is convenience, not custody.** It is clearly testnet/local-only; the key is in tab memory and shown in a
  password field with a reveal toggle.

---

## 11. License

MIT (matching the CipherBounty contract repository).
