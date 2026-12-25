# CipherBounty UI — Build Report (Phase 2: frontend)

**Date:** 2026-12-25
**Workspace:** `/private/var/folders/wq/h65r98655tz83wp028101vlc0000gn/T/opencode/cipherbounty-ui/`
**Deadline context:** BNB Chain Privacy Hackathon, Zama track — submissions by 2027-01-15 23:59 UTC.
**Scope of this phase:** frontend only. No deployment, no testnet transactions, no faucets, no accounts, no wallet extensions, no real keys touched. Everything below ran against the **local Hardhat node** (mock token + cleartext FHEVM stack) on chain 31337, plus one read-only encryption probe against the shared Zama testnet relayer.

---

## 1. TL;DR

- **Delivered:** a complete Vite 8 + React 19 + TypeScript 7 frontend (`@zama-fhe/sdk` 3.10.0, viem 2.58.15) in `cipherbounty-ui/` with:
  - four role tabs matching the 2:45 demo script: **Owner** (create program with encrypted rewards, decrypt reward table, fund escrow, rotate triager, pause, close, decrypt balance), **Whitehat** (commit report, see status, decrypt payout, decrypt balance, optional reveal), **Triager** (encrypted severity verdict), **Observer** (all programs/reports as handles + Pending/Settled only, "what the chain sees" explainer, raw JSON, ACL probes);
  - injected-wallet connection **and** a clearly-labelled testnet/local-only burner private-key mode (memory only);
  - network guard: configured-network banner, testnet/local info, faucet helper links and an in-app "Get 10,000 test cUSDC" pipeline, wrong-network warning with one-click chain switch;
  - 6-decimal cUSDC scaling (`× 1e6`) everywhere;
  - configuration-by-env switching between `local` (cleartext) and `testnet` (BSC testnet + `web()` relayer).
  - `.env.example`, `README.md` (local rehearsal + testnet switch-over checklist), this report, ABI-sync script, unit tests, headless local rehearsal script, optional Playwright UI script, and 3 screenshots in `docs/screenshots/`.
- **Verification (all green):** `tsc -b` clean, `vite build` clean (976 modules, ~0.4–0.7 s), `oxlint` clean, **18/18 unit tests**, **full local rehearsal** (`npm run rehearse:local`, exit 0; 3 programs, 3 reports, refunds reconcile), **headless-Chrome UI E2E** (real clicks through the whole demo flow + wrong-network guard, exit 0, **0 console errors, 0 page errors**), and a **live read-only testnet relayer encryption probe** (~15.7 s, 2 ciphertext handles + 262-byte input proof for chain 97).
- **Not done by design:** live BSC-testnet deployment, live `cUSDCMock` funding/decrypt smoke test, hosting. Operator steps are in §7.
- **Key engineering finding:** `@zama-fhe/sdk@3.10.0` bundles `@fhevm/sdk@0.13.9`, whose `hardhat` chain preset carries **stale EIP-712 gateway domain values** relative to the contract repo's local cleartext stack (`@fhevm/host-contracts-cleartext@0.14.1`). Encryption locally fails with `UnknownSignerError` until the three domain fields are refreshed from the running node — the UI now does that at runtime (§5.1).

---

## 2. What was built

```
cipherbounty-ui/
  .env.example                      local (active) + BSC testnet (commented) configuration, annotated
  .gitignore                        adds .env*, .scratch, tmp
  index.html, vite.config.ts        title/meta/favicon; COOP+COEP headers for dev/preview; ES2022 build
  package.json / package-lock.json  pins: @zama-fhe/sdk 3.10.0, viem 2.58.15; engines node >=22.18
  README.md                         quick start, demo walkthrough, env table, testnet switch-over checklist
  REPORT.md                         this file
  docs/screenshots/                 owner-program.png, whitehat-settled.png, observer-panel.png (headless Chrome, local node)
  scripts/
    sync-abi.mjs                    regenerates src/abi/CipherBounty.ts + MockConfidentialToken.ts from Hardhat artifacts
    rehearse-local.ts               end-to-end local rehearsal using the UI's own src/lib/flows.ts
    e2e_ui.py                       optional Playwright/Chrome UI run (not an npm dependency)
  src/
    main.tsx, App.tsx               config gate, shell, tabs, faucet action, feedback, demo map, activity
    index.css                       dark theme, responsive down to 390 px (no external fonts/assets)
    abi/                            generated CipherBounty + MockConfidentialToken ABIs; verified cUSDCMock/USDCMock subsets
    lib/
      config.ts                     pure env → AppConfig; canonical 97/31337 defaults; explorer + faucet links
      amounts.ts                    6-decimal parse/format, uint64 bounds, zero-handle detection, shorteners
      commitment.ts                 scopeHashOf, reportHashOf, randomSalt, commitmentOf, buildReportCommitment
      chains.ts                     viem chain/clients, Zama chain resolution (local EIP-712 override), SDK factory
      flows.ts                      React-free reads, txs, funding/faucet pipelines, decrypt + ACL probe
      drafts.ts                     localStorage report preimages (URI + salt) scoped per chain/bounty/account
      errors.ts                     viem/SDK/wallet errors → plain-language hint + raw detail
      format.ts, types.ts           display helpers; ProgramRecord / ReportRecord / ReportDraft
    hooks/
      useWallet.ts                  injected + burner state, silent reconnect, event listeners, chain switch
      useCipherBounty.ts            snapshot polling, lazy SDK per signer, run/decrypt/probe, activity, feedback
    components/
      Header, NetworkBanner, WalletModal, Feedback, ActivityPanel, ConnectPrompt, MyBalanceCard,
      OwnerTab, WhitehatTab, TriagerTab, ObserverTab, ui.tsx (HandleChip, StepProgress, pills, gates, …)
  tests/unit.test.ts                18 Node test-runner checks for pure logic
```

### Requirement → implementation map

| Requirement | Where / how |
| --- | --- |
| Role tabs mirroring the 2:45 demo | `App.tsx` tab bar + a clickable "2:45 demo map" card; each tab's copy maps to the contract calls. |
| Connect injected wallet **and** pasted private-key burner (testnet-only, clearly marked) | `components/WalletModal.tsx`, `hooks/useWallet.ts`. Burner option has a "Testnet / local only" pill, a warning box ("Never paste a mainnet key…"), a password field with Show/Hide, and the key is kept only in React state. |
| Owner: create program with encrypted `[Critical, High, Medium, Low]` | `OwnerTab.tsx` form → `flows.createProgram`: one `sdk.encrypt` of four `euint64` values with `contractAddress = CipherBounty`, `userAddress = owner` → `createProgram(scopeHash, triager, c,h,m,l, proof)`. |
| Owner: fund escrow via `USDCMock.mint → approve → cUSDCMock.wrap → confidentialTransferAndCall` | `flows.fundProgram` + `fundingPlan`. Testnet: 5 reported steps (mint, approve, wrap, encrypt-for-cUSDCMock, transferAndCall with `abi.encode(programId)`). Local: encrypted mock mint → encrypt-for-cUSDCMock → transferAndCall. Live step UI (`StepProgress`) with per-step tx links; warns if the escrow handle did not change. |
| Owner: `setTriager`, `closeProgram` | `OwnerProgramCard` admin grid (+ `setPaused` bonus). Close requires two clicks and is blocked client-side while `pendingCount > 0` (the contract would revert `PendingReportsRemain`). |
| Whitehat: submit report commitment (hash input) | `WhitehatTab.tsx` → `flows.submitReport` → `commitment.ts`: `reportHash = keccak256(utf8(uri))`, random 32-byte salt, `commitment = keccak256(abi.encode(reportHash, salt))`; preimage saved to localStorage for optional reveal. |
| Whitehat: view own report status | "Your reports" cards (Pending/Settled, commitment, payout handle, timestamps); optional `revealReport` button when a local preimage exists. |
| Triager: submit encrypted severity for a pending report | `TriagerTab.tsx` → `flows.triageReport`: `euint8` encrypted with `contractAddress = CipherBounty`, severity 0–3 segmented control (default High). |
| Observer/read-only panel: program list, reports Pending/Settled with handles only, "what the chain sees" | `ObserverTab.tsx`. Never imports the decrypted-value cache or the amount formatter; an E2E assertion checks the panel text contains none of `2,000 / 5,000 / 8,000 / 5,900 / 1,500`. Explainer cards + per-handle "Probe decrypt" (ACL probe via the real SDK call). Raw `getProgram/getReport` JSON in a collapsible. |
| Researcher decrypt own payout via `sdk.decryption.decryptValues` with correct `contractAddress` | `flows.decryptHandles` / `decryptReportPayout`; payout uses `contractAddress = CipherBounty`, balance uses `contractAddress = cUSDCMock`. Observer-denied state rendered gracefully (`errors.describeError` → "Denied by the on-chain ACL…" + raw detail). |
| Amounts: 6 decimals, scale ×1e6 | `lib/amounts.ts` (`parseCusdc`, `formatCusdc`), unit-tested; defaults `[5000, 2000, 500, 100]`, fund `8000`, faucet `10000`. |
| Network guard: BSC testnet banner, wrong-network warning, faucet helper links, USDCMock mint button | `NetworkBanner.tsx` + `useWallet.switchNetwork` + `App.onFaucet`. Testnet banner shows `cUSDCMock`, `USDCMock`, `USDCMock.mint (BscScan)`, BNB faucet links and the one-click test-cUSDC pipeline; wrong-network strip appears for injected wallets on any other chain and switches/adds chain 97 (or 31337 locally). |
| Build & run on local Hardhat node; exact commands documented; env vars for testnet switch | `README.md` §2/§4, `.env.example`; verified end-to-end. |
| Minimal deps | Only added `viem@2.58.15` and `@zama-fhe/sdk@3.10.0` to the react-ts template. No wagmi, no ethers, no UI/CSS libraries, no state library. |

---

## 3. What is wired to real contracts vs local-only vs untested live

**Nothing is stubbed in the UI.** Every read, write, encryption and decryption goes through the real `CipherBounty` / token contracts and the real SDK.

| Capability | Local mode (verified) | BSC testnet mode |
| --- | --- | --- |
| `createProgram`, `setTriager`, `setPaused`, `closeProgram`, `submitReport`, `revealReport` | real contract via viem, verified in rehearsal + UI E2E | same code; **not yet run live** |
| `getProgram` / `getReport` / counts polling | real contract, verified | same code; testnet-mode preview checked banner + graceful read-error card with a dummy address; **live read not yet run** |
| Reward-table encryption (`euint64 ×4`, contract = CipherBounty) | real SDK + `cleartext()` relayer; decrypted in browser and headless Chrome | real SDK + `web()` relayer; relayer encryption proven live via probe (§4.5); **browser `web()` path not run live** |
| Triage severity encryption (`euint8`) | real SDK + `cleartext()`; verified | same; **not run live** |
| Funding | **local stand-in by necessity:** `MockConfidentialToken.mint(you, enc, proof)` then `confidentialTransferAndCall(bounty, enc, proof, data)` — the mock has no ERC-20 `approve` or `wrap` | **implemented, not run live:** `USDCMock.mint(you, amt)` → `USDCMock.approve(cUSDCMock, amt)` → `cUSDCMock.wrap(you, amt)` → encrypt for cUSDCMock → `confidentialTransferAndCall` |
| Faucet helper | encrypted mock mint of 10,000 cUSDC (verified) | `USDCMock.mint` → `approve` → `wrap` via verified-implementation ABI subset; **not run live** |
| User decryption (payout, reward table, balance) | real SDK + `cleartext()` + local ACL; allowed and denied cases verified in UI and scripts | real SDK user decryption with EIP-712 permit + shared relayer; **not run live** (would require a funded owner/researcher on chain 97) |
| Observer ACL probes | verified: researcher → payout allowed / escrow denied; observer → both denied | same code path; **not run live** |

Fully **out of scope / not present:** mainnet, report content storage, appeal/challenge flows, fake demo data or a demo-mode fallback (deliberately none — the local mode fills that role with real local contracts).

---

## 4. Verification evidence

Environment: macOS, Node v22.22.2, npm 10.9.7, Chrome (installed Google Chrome via Playwright 1.57.0 Python), local Hardhat node from the contract repo run from a **scratch copy** of the repo (`/…/T/opencode/cb-rehearsal`, with `node_modules` and `artifacts` symlinked) so the contract repo was not modified.

### 4.1 Static checks and build

| Command | Result |
| --- | --- |
| `npx tsc -b` (`npm run typecheck`) | clean, no errors |
| `npx oxlint src scripts tests` (`npm run lint`) | 0 warnings / 0 errors |
| `npm run test:unit` | **18 pass, 0 fail** (~0.33 s) |
| `npm run build` (`tsc -b && vite build`) | `✓ 976 modules transformed`, built in ~0.4–0.7 s |

Final production build (default env = testnet mode without an address → renders the Configuration screen until `.env` is set):

```
dist/index.html                                       0.72 kB │ gzip:   0.42 kB
dist/assets/encrypt.worker-C0n_4FIm.js            4,870.12 kB
dist/assets/index-vKenEd9r.css                       33.89 kB │ gzip:   7.37 kB
dist/assets/wasmBaseUrl-CE1vJ7l_.js                   0.33 kB │ gzip:   0.24 kB
dist/assets/ccip-DctPeFay.js                          4.30 kB │ gzip:   1.91 kB
dist/assets/kms_lib-DCdp59gS.js                      29.66 kB │ gzip:   6.10 kB
dist/assets/kms_lib-BxpL1TbL.js                      29.84 kB │ gzip:   6.16 kB
dist/assets/kms_lib_bg.wasm.base64-BcQMSC6I.js      314.12 kB │ gzip: 236.46 kB
dist/assets/kms_lib_bg.wasm.base64-CoCbCutU.js      325.12 kB │ gzip: 244.67 kB
dist/assets/tfhe-B1dCHrml.js                        425.62 kB │ gzip:  39.14 kB
dist/assets/tfhe-DXbpz-KF.js                        432.28 kB │ gzip:  40.01 kB
dist/assets/index-CuTqEnru.js                     1,164.62 kB │ gzip: 332.93 kB
dist/assets/tfhe_bg.wasm.base64-BJ8HGyoL.js       1,741.99 kB │ gzip: 1,307.29 kB
dist/assets/tfhe_bg.wasm.base64-D8cmATWt.js       1,747.80 kB │ gzip: 1,311.50 kB
✓ built in 435ms
```

`dist/` totals ~11 MB, almost all of it the SDK's FHE/WASM artefacts (needed only on testnet; local cleartext mode never fetches them). Build warnings (benign, see README §7): `node:url` externalized for browser in `@fhevm/sdk/_esm/wasm/wasmBaseUrl.js` (Node-only branch) and `MISSING_NAME_OPTION_FOR_IIFE_EXPORT` for a WASM helper chunk. `dist/` was removed after verification (it is env-specific and gitignored).

### 4.2 Unit-ish checks (`npm run test:unit`, 18 tests)

- **amounts:** `parseCusdc` scaling (`5000 → 5_000_000_000n`, `1500.5`, `0.000001`, `18446744073709.551615 → uint64 max`), 9 invalid inputs rejected with `AmountError` (zero, negative, >6 decimals, scientific notation, symbol, overflow), `formatCusdc` (`2,000`, `5,900`, `0.5`, `1,234.56789`, fraction limit), parse↔format round trips incl. `uint64` max, zero-handle detection, shorteners.
- **commitment:** `scopeHashOf` / `reportHashOf` equal `keccak256` of UTF-8 bytes (independently checked against keccak256 of the empty string constant), whitespace trim, empty-input errors; `commitmentOf` equals manual `keccak256(reportHash ‖ salt)`, salt changes the commitment, `commitmentOf(reportHash, salt)` matches `buildReportCommitment`; `randomSalt` is fresh 32-byte hex each call.
- **config:** local resolution (addresses checksummed, chain 31337, defaults), missing/invalid addresses and RPC URL produce errors, testnet defaults (97, canonical `cUSDCMock`/`USDCMock`, relayer URL, explorer links), overrides for RPC/relayer/tokens/gas limit, bad mode and bad gas limit errors, explorer URL helpers.
- **drafts:** scoped storage key format, save/list ordering, replace-same-report, remove, corrupt JSON ignored, works with an in-memory localStorage.
- **errors:** `NotEntitledError` (direct and wrapped in a cause chain) → `kind: 'denied'` with friendly title; 4001 user rejection → `rejected`; fetch/insufficient-funds → `network`; real ABI-encoded `NotTriager(1, 0xf39F…)` revert decoded to the plain-language hint + raw detail.
- **flows pure helpers:** `fundingData(1n)` = 32-byte ABI word, `fundingPlan` keys per mode/purpose, labels include formatted amount.
- **format:** zero timestamp → `—`, includes year, `sameAddress`, `prettyJson` bigint-as-string.

### 4.3 Local end-to-end rehearsal (`npm run rehearse:local`)

Runs the same `src/lib/chains.ts` + `src/lib/flows.ts` the UI uses, with Hardhat default accounts #0–#4 as burner signers, against a fresh `hardhat node --network hardhatMainnet` + `ignition deploy` on `localhost` (confirmed deterministic addresses `0xe7f1…0512` / `0x5FbD…0aa3`). Final run exit code 0:

```
=== 1) Owner creates "Acme Protocol" with encrypted rewards [5000, 2000, 500, 100] cUSDC ===
  createProgram tx 0x… (hash logged) | scopeHash 0xc140d980…28ef
  owner decrypts reward table: 5,000 / 2,000 / 500 / 100
  observer / triager / researcher probes of reward handles: denied by ACL
=== 2) Owner funds program 1 with 8,000 cUSDC (mint → encrypt → confidentialTransferAndCall) ===
  [done] Mint 8,000 cUSDC from the local mock token (encrypted mint) (0x…)
  [done] encrypt for cUSDCMock + confidentialTransferAndCall → escrow handle replaced (0x… → 0x…)
  owner probe of escrow handle: denied by ACL (escrow is contract-only)
=== 3) Researcher submits report commitment (content stays off-chain) ===
=== 4) Only the triager can triage: owner attempt is rejected ===
  reverted as expected: NotTriager(1, 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266)
=== 5) Triager submits encrypted severity HIGH (index 1) → settlement ===
=== 6) Researcher decrypts own payout (contractAddress = CipherBounty) and balance (contractAddress = cUSDC) ===
  payout  = 2,000 cUSDC (expected HIGH = 2,000)
  balance = 2,000 cUSDC
=== 7) Observer, owner and triager probes of the same payout handle are denied ===
=== 8) Escrow cap: program 2 funded with 1,500; Critical report (5,000 reward) pays 1,500 ===
  Critical payout on 1,500 escrow = 1,500 cUSDC (capped, no revert)
=== 9) Double-settle attempt on report 1 reverts ReportNotPending ===
=== 10) Low severity + optional revealReport on program 1 ===
  Low payout = 100 cUSDC; InvalidReveal(3) and AlreadyRevealed(3) reverted as expected
=== 11) Owner administration on program 3: setTriager, setPaused, closeProgram ===
  reverted as expected: NotProgramOwner(3, 0x3C44…93BC) ; ProgramIsPaused(3)
  triager rotated to outsider; pause blocks submitReport; unpaused again
=== 12) Close programs 1 & 2; owner decrypts the refunded cUSDC balance ===
  refunds: program 1 = 5,900 cUSDC; program 2 = 0 cUSDC (fully paid)
  owner balance after closing = 5,900 cUSDC
=== 13) Faucet helper (local mock mint) credits cUSDC without wrapping ===
  outsider faucet mint 250 cUSDC → decrypted balance 250 cUSDC
=== Summary ===
  programs: 3 | reports: 3 (all Settled)
  researcher payouts: 2,000 + 1,500 + 100 = 3,600 cUSDC; owner refund 5,900 cUSDC; funded 9,500 cUSDC
  observer could decrypt nothing; double-settle reverted; escrow cap held. OK
```

(Quoted excerpt trimmed; handles and tx hashes are omitted or elided because fresh runs produce different ciphertexts.) This exercises every `src/lib/flows.ts` function used by the UI plus base-unit scaling of real decrypted values (`2000e6`, `1500e6`, `100e6`, `5900e6`).

### 4.4 Headless-Chrome UI E2E (real clicks, burner mode, local node)

Playwright 1.57.0 driving installed Google Chrome (`channel="chrome"`, headless) against `vite preview` of a local-env build, fresh Hardhat node + Ignition deploy. No extension; burner keys for Hardhat accounts #0/#1/#2/#4 pasted through the modal. Console errors: **0**. Page errors: **0**. Result: **UI E2E PASSED** (exit 0). Log:

```
[e2e] loading app                         — brand, LOCAL · 31337 badge, local banner, 4 tabs
[e2e] owner: connect burner               — modal: browser wallet disabled ("No browser wallet detected"), burner key accepted
[e2e] owner: create program               — Program #1 via SDK encryption + createProgram
[e2e] owner: decrypt reward table         — tier values: ['5,000 CUSDC', '2,000 CUSDC', '500 CUSDC', '100 CUSDC']
[e2e] owner: probe escrow (expect denied) — "Denied by ACL — escrow is contract-only ✓"
[e2e] owner: fund program #1 with 8,000 cUSDC — 3 pipeline steps all done, escrow handle replaced
[e2e] researcher: submit report           — Report #1 Pending; payout not assigned
[e2e] triager: settle report #1 with HIGH — default High selected; empties pending queue
[e2e] researcher: decrypt payout and balance — 2,000 cUSDC payout handle + balance
[e2e] observer tab: no plaintext          — panel contains none of 2,000 / 5,000 / 8,000 / 5,900 / 1,500
                                              as researcher: payout probe "Allowed…", escrow probe "Denied by on-chain ACL"
[e2e] observer wallet: probe payout & escrow -> denied
[e2e] owner: close program #1 and decrypt refunded balance — 6,000 cUSDC (8,000 funded − 2,000 paid)
[e2e] wrong-network guard (fake injected provider on chain 1)
       wrong-network strip shown, create button disabled, red dot; "Switch to chain 31337" → strip gone, button enabled, green dot
```

This confirms in a real browser: SDK cleartext encryption/decryption, EIP-1193 provider handling (via a fake injected provider for the wrong-network test), the burner signer path, every tab's happy path, ACL denials in the UI, 6-decimal display, and the refund flow. The executed script lived in `.scratch/`; an adapted copy (only header docstring + output path changed) is shipped as `scripts/e2e_ui.py`. Screenshots of key states are in `docs/screenshots/`.

### 4.5 Live read-only testnet compatibility probe (no tx, no funds, throwaway key)

To de-risk the version gap before the operator's live run, a Node script using the same SDK core as `web()` (`@zama-fhe/sdk` 3.10.0 → `@fhevm/sdk` 0.13.9, `node()` transport, `bscTestnet` preset, `memoryStorage`, funded with **0 tBNB**) called `sdk.encrypt` for `[euint64 5,000,000,000n, euint8 1n]` with `contractAddress = 0xbD875…e78` (real cUSDCMock) and a random throwaway address:

```
[+1.0s] chain id 97 | throwaway address 0xb86d583c6236B4cFD05E768acf5A18e1c4BfE9B1 | balance 0 tBNB
[+1.1s] config built; requesting encryption on the live testnet relayer (no tx sent)…
[+15.7s] encryption OK
  encryptedValues [
    '0x3cf6e7cb2db423773f2f590ebe41e1cc25543118600000000000000000610500',
    '0xdd91c900fedce68ac015a6b8c11fdf5bbe99b358e50100000000000000610200' ]
  inputProof bytes 262
```

Both public RPCs answered `eth_chainId = 0x61` (97) and `https://relayer.testnet.zama.org` was reachable. The browser-specific `web()` worker transport was not exercised live (same relayer/client underneath); the process was stopped by the 200 s shell alarm after printing success (Node relayer kept the loop alive), hence exit 142 is an artefact of the probe wrapper, not a failure. No transaction was sent; no account was created.

### 4.6 Other checks

- **Testnet-mode preview** (dummy bounty address): header badge `BSC TESTNET · 97`, `TESTNET` banner, faucet links (`USDCMock`, `USDCMock.mint (BscScan)`, two tBNB faucets), disabled faucet button without a wallet, Observer tab showing the graceful "Chain read failed" card (`programCount returned no data`) instead of crashing. Screenshot taken during verification.
- **Mobile** 390×844: landing renders with 0 px horizontal overflow (two-column tab grid, stacked banner).
- **Dev server:** `vite --host 127.0.0.1` serves the app with the COOP/COEP headers; all `/src` modules and pre-bundled deps (`@zama-fhe_sdk`, `/viem`, `/web`, `/chains`) resolve with HTTP 200.

---

## 5. SDK / toolchain compatibility notes and pinning

### 5.1 Local cleartext EIP-712 domain mismatch (fixed in code)

`@zama-fhe/sdk@3.10.0` → `@fhevm/sdk@0.13.9` ships a `hardhat` chain preset with `gatewayChainId: 10901` and verifying
contracts `0x812b06e1CDCE800494b79fFE4f925A504a9A9810` (input verification) / `0x5ffdaAB0373E62E2ea2944776209aEf29E631A64` (decryption).
The local node started by the contract repo (`@fhevm/hardhat-plugin-v3@0.14.1` + `@fhevm/host-contracts-cleartext@0.14.1`)
deploys its cleartext verifiers at the preset's ACL/executor/verifier addresses but with a **different gateway domain**:

| Field | SDK 3.10.0 `hardhat` preset (stale) | Local node (`eip712Domain()`, 0.14.1) |
| --- | --- | --- |
| gateway chain id | `10901` | `100733346448153` |
| input-verification verifying contract | `0x812b06e1CDCE800494b79fFE4f925A504a9A9810` | `0x6189F6c0c3E40B4a3c72ec86262295D78d845297` (on `CleartextInputVerifier` `0x3677…825f`) |
| decryption verifying contract | `0x5ffdaAB0373E62E2ea2944776209aEf29E631A64` | `0xEaaA2FC6BC259dF015Aa7Dc8e59e0B67df622721` (on `CleartextKMSVerifier` `0x901F…b030`) |

Symptom without the fix: `sdk.encrypt` fails with `EncryptionFailedError → UnknownSignerError: Invalid address found: 0xB7882ddd23CB722436B58f9fA5E40E199801374D is not in the list of coprocessor signers` — the cleartext relayer signs the on-chain `inputProof` digest, but the SDK verifies signatures under the stale domain and recovers a different address.

Fix (`src/lib/chains.ts` · `resolveZamaChain`): in local mode the UI calls `eip712Domain()` on the node's `CleartextInputVerifier` and `CleartextKMSVerifier` and overrides `gatewayChainId`, `verifyingContractAddressInputVerification` and `verifyingContractAddressDecryption` on the spread `hardhat` preset. Verified: encryption, decryption, ACL denials and the full UI E2E all pass. If a future SDK/preset or contract-repo version changes these addresses, the UI adapts automatically because it reads them from the node.

### 5.2 Version alignment with the contract repo

| Package | Contract repo (`cipherbounty/package.json`) | UI (`cipherbounty-ui/package.json`) | Note |
| --- | --- | --- | --- |
| `@zama-fhe/sdk` (v3) | — | **3.10.0** (exact) | latest stable v3 (`latest` dist-tag; 3.11.0-beta.2 is beta, 4.0.0-alpha.* is next major) |
| `@fhevm/sdk` (crypto/relayer client) | `^0.14.9` (dev, used by tests/demo) | **0.13.9** (transitive, exact via SDK 3.10.0) | No v3 SDK release depends on 0.14.x (3.4–3.8 → 0.13.2; 3.9+ → 0.13.9). Live relayer encrypt probe with 0.13.9 succeeded for chain 97; the **testnet preset's addresses/domains match 0.14.9's `ZamaMultiChainConfig`**. Live decrypt + tx submission still to be confirmed by operator. |
| `@fhevm/solidity` | `^0.14.9` (contracts) | — | `CipherBounty` bytecode unaffected by UI. |
| `@fhevm/hardhat-plugin-v3` | `^0.14.1` | — | local node cleartext stack 0.14.1 → see §5.1 override. |
| `viem` | `2.55.19` | **2.58.15** (exact) | SDK 3.10.0 requires `viem >= 2.58.13`, so the contract repo's version cannot be reused in the UI. |
| `react` / `react-dom` | — | `^19.3.1` (resolved 19.3.x) | create-vite template default. |
| `vite` / `@vitejs/plugin-react` | — | `^8.4.5` / `^6.3.1` (resolved 8.4.6 / 6.4.0) | template default. |
| `typescript` | `^6.0.3` | `~7.1.2` | template default; `tsc -b` clean. |
| Node | engines `>=22.23.4` (tested 22.22.2) | engines `>=22.18` (tested 22.22.2) | Node ≥22.18 needed for native TS stripping in `test:unit` / `rehearse:local`. |

No npm `overrides` or peer hacks were needed; `npm install` reported 0 vulnerabilities. Optional peers of the SDK (`ethers`, `@tanstack/query-core`) are intentionally not installed (viem path only).

### 5.3 Platform/packaging notes

- `buildZamaSdk` uses `createConfig` from `@zama-fhe/sdk/viem`, `cleartext()` from `@zama-fhe/sdk` (local), `web()` from `@zama-fhe/sdk/web` (testnet). `web()`'s encrypt worker is emitted as `dist/assets/encrypt.worker-*.js`; if the worker cannot start (strict CSP / bundler), the SDK falls back to main-thread encryption automatically. README documents the `worker-src 'self' blob:` CSP requirement if a host adds one.
- `vite.config.ts` sets COOP/COEP on dev + preview for SharedArrayBuffer / multi-threaded FHE. A static host must repeat them (documented in README §4); everything still works single-threaded without them.
- Vite 8 added a per-project command lock; two `vite preview` instances in the same folder need `--bypass-lock` (only relevant to the verification workflow, not normal use).

---

## 6. Issues found and fixed during the build

1. **Local cleartext encryption `UnknownSignerError`** — stale SDK `hardhat` preset EIP-712 domain; fixed by reading the node's verifier domains at runtime (§5.1).
2. **viem 2.55.19 incompatible with the SDK** — SDK requires `viem >= 2.58.13`; pinned 2.58.15.
3. **viem `writeContract` typing on an abstracted `WalletClient`** — requires explicit `chain` and `account` in the request object. Added `chain` + `account: ctx.walletClient.account ?? ctx.account`; the local `Account` object is preserved so burner mode signs locally (passing only the address would have triggered `eth_sendTransaction`).
4. **`probeDecrypt` swallowing every error as "denied"** — would have shown *Denied by ACL* for RPC/chain errors. Now only `describeError(...).kind === 'denied'` maps to `{allowed:false}`; anything else rethrows and is shown as a probe error.
5. **Wrapped `NotEntitledError` classification** — `describeError` now walks the whole cause chain, so ACL denials wrapped by the SDK still render the friendly message (unit-tested).
6. **EIP-1193 provider typing for wallet events** — viem's `EIP1193Provider` types `on/removeListener` strictly; introduced a loose internal `EventfulProvider` shape for `accountsChanged` / `chainChanged` / `disconnect` without weakening the provider passed to viem/SDK.
7. **Mock token's first-transfer handle aliasing** — on the local mock, an account's first incoming transfer handle becomes its balance handle, so decrypting the researcher's payout also reveals their balance in `MyBalanceCard`. This is a property of `MockConfidentialToken` (the real `cUSDCMock` accumulates distinct handles); the UI looks values up by handle, so both behaviours work. The E2E assertion was adjusted to accept either state.
8. **Wrong-network copy** — local chain name originally included "(FHEVM cleartext)", producing double parentheses in "switch to … (chain 31337)"; simplified to `Hardhat Local` (the banner already explains the cleartext stack).
9. **Mobile banner** — stacked the banner tag above its text below 720 px; verified 0 px horizontal overflow at 390 px.

---

## 7. Leftover operator steps (not done in this phase)

1. **Deploy `CipherBounty` to BSC testnet** from the contract repo (`npx hardhat keystore set BSC_TESTNET_PRIVATE_KEY`, `npm run deploy:bscTestnet`; contract repo `REPORT.md` §7.2). Record the address and tx hashes.
2. **Fund role accounts with tBNB** (Owner, Triager, Researcher; observer needs none) and get test cUSDC through the UI's faucet button or the contract repo's `USDCMock.mint → approve → wrap` steps.
3. **Configure env for testnet** (`VITE_CHAIN_MODE=testnet`, `VITE_CIPHERBOUNTY_ADDRESS=<deployed>`, canonical `cUSDCMock` `0xbD875…e78`, `USDCMock` `0xF468…24DC`) and **rebuild** — env is compiled in at build time.
4. **Host `dist/`** over HTTPS with COOP/COEP headers (or accept single-threaded fallback) at a public URL for judges.
5. **Run the live smoke test from README §4.5** with three testnet accounts (plus a fourth observer), recording tx hashes and BscScan links: faucet button, create program, decrypt reward table (expect EIP-712 permit prompt), fund escrow (4 tx), submit report, triage High, decrypt payout `2,000`, observer probes denied, close program, decrypt refund `6,000`; then the escrow-cap beat (`1,500` funded, Critical → `1,500`).
6. **If a live call fails**, capture the decoded error from the feedback strip/activity log; the most likely integration points are `cUSDCMock.wrap`/`confidentialTransferAndCall` or a browser `web()` relayer issue. Fallbacks: set `VITE_RPC_URL` to a reliable CORS-enabled BSC testnet RPC, set `VITE_GAS_LIMIT` if gas estimation underestimates FHE txs, try another browser profile (fresh permit/IndexedDB), and report the revert name.
7. **Optional:** `npm run rehearse:local` and `python3 scripts/e2e_ui.py` after any change; update ABI with `npm run sync:abi`; add a CI workflow; code-verify on BscScan/Sourcify (contract-side task); record the demo video and X thread (outside this subagent's scope).

No open bugs are known in the local-verified paths. The UI has **not** been run against a real browser wallet extension (none exists in this environment) — the injected path was exercised only with a fake EIP-1193 provider for the wrong-network guard (connect → wrong-network banner → switch chain); actual MetaMask signing prompts remain for the operator.

---

## 8. Provenance, hygiene, and what was touched

- **Contract repo untouched:** all node runs and Ignition deploys happened in a scratch copy (`/…/T/opencode/cb-rehearsal/`) whose `node_modules` and `artifacts` were symlinks to the contract repo; its `wallets.env` was never read. Only reads of the contract repo occurred (`README.md`, `REPORT.md`, `contracts/*.sol`, `ignition/modules/*.ts`, `package.json`, `tasks/actions/demo.ts`, `test/helpers.ts`, artifacts) and `src/abi/*.ts` was generated from the compiled artifacts via `scripts/sync-abi.mjs`.
- **ABI provenance:** `CipherBounty.ts` (44 entries) and `MockConfidentialToken.ts` (19 entries) from Hardhat 3 artifacts of the contract repo (solc 0.8.27). `cusdcWrapperAbi` is the used subset of the verified `cUSDCMock` implementation `0xc2200ccdB8900A7678F0223528536332c2496795` ABI from Sourcify v2 (chain 97, exact match; fetched 2026-12-25). `usdcMockAbi` is a hand-written ERC-20 + open-mint subset for `USDCMock`.
- **No accounts, wallets, faucets or deployments:** the burner keys used are the public Hardhat development accounts on chain 31337; the live relayer probe used a freshly generated throwaway key with 0 balance and sent no transaction.
- **Cleanup:** `.scratch/` (probe scripts, executed E2E copy, logs, extra screenshots) and `dist/` removed; background Hardhat node and preview servers stopped; `docs/screenshots/` keeps three captures. `node_modules/` and `package-lock.json` remain for `npm run dev`.
- **Sizes:** `src/` ≈ 312 KB, `scripts/` ≈ 20 KB (+ 13 KB Python), `tests/` ≈ 16 KB, `docs/` ≈ 1.7 MB, `node_modules/` present (Vite 8 + React + viem + SDK + oxlint/TS). Dependency count: 55 added packages on top of the template install, 0 audit vulnerabilities.

### Command cheat-sheet

```bash
# terminal 1 (contract repo)               # terminal 2 (contract repo)
npx hardhat node --network hardhatMainnet npx hardhat ignition deploy --network localhost ignition/modules/CipherBounty.ts

# terminal 3 (cipherbounty-ui)
npm install && cp .env.example .env
npm run dev                                 # http://localhost:5173
npm run test:unit                           # 18 tests
npm run rehearse:local                      # fresh node required; replays the whole multi-role flow
npm run sync:abi                            # regenerate ABIs from ../cipherbounty/artifacts
npm run build                               # tsc -b && vite build (env baked in)
```
