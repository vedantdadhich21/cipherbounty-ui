#!/usr/bin/env python3
"""Optional headless UI E2E: drives the real UI in Chrome against a LOCAL Hardhat node.

Not part of the npm dependencies (needs Python + `pip install playwright` + Google Chrome). It was used
as the build-time verification for REPORT.md; operators can re-run it after changes.

Prerequisites (fresh state):
  contract repo:  npx hardhat node --network hardhatMainnet
                  npx hardhat ignition deploy --network localhost ignition/modules/CipherBounty.ts
  this folder:    VITE_CHAIN_MODE=local VITE_CIPHERBOUNTY_ADDRESS=0xe7f1...0512 \
                  VITE_CUSDCMOCK_ADDRESS=0x5FbD...0aa3 npm run build
                  npx vite preview --host 127.0.0.1 --port 4173        # terminal A
                  python3 scripts/e2e_ui.py                            # terminal B

It uses the public Hardhat development keys (burner mode) on chain 31337 only: owner #0, triager #1,
researcher #2, observer #4. No browser extension, real wallet, testnet or faucet is touched.
"""
import os
import re
import sys
import time
from playwright.sync_api import sync_playwright, expect

BASE = os.environ.get("E2E_BASE", "http://127.0.0.1:4173/")
SHOTS = os.path.join(os.path.dirname(__file__), "..", "tmp", "e2e-shots")
os.makedirs(SHOTS, exist_ok=True)

KEYS = {
    "owner": "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
    "triager": "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
    "researcher": "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
    "observer": "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a",
}
TRIAGER_ADDR = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8"

OWNER = 0


def log(msg):
    print(f"[e2e] {msg}", flush=True)


def tab(page, name):
    page.get_by_role("tab", name=re.compile(name)).click()


def connect_burner(page, who):
    topbar = page.locator(".topbar")
    if page.locator(".wallet-chip").count() > 0:
        topbar.get_by_role("button", name="Disconnect").click()
        expect(topbar.get_by_role("button", name="Connect wallet")).to_be_visible()
    topbar.get_by_role("button", name="Connect wallet").click()
    expect(page.locator(".modal")).to_be_visible()
    page.locator("#burner-key").fill(KEYS[who])
    page.get_by_role("button", name="Use burner key").click()
    expect(page.locator(".wallet-chip")).to_contain_text("Burner", timeout=15000)
    expect(page.locator(".modal")).to_have_count(0)


def shot(page, name, full=True):
    path = os.path.join(SHOTS, name)
    page.screenshot(path=path, full_page=full)
    log(f"screenshot {name}")


def main():
    console_errors = []
    page_errors = []
    with sync_playwright() as p:
        browser = p.chromium.launch(channel="chrome", headless=True, args=["--no-sandbox"])
        ctx = browser.new_context(viewport={"width": 1440, "height": 1000}, device_scale_factor=1)
        page = ctx.new_page()
        page.set_default_timeout(20000)
        page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: page_errors.append(str(e)))

        log("loading app")
        page.goto(BASE, wait_until="domcontentloaded")
        expect(page.locator(".brand-name")).to_contain_text("CipherBounty")
        expect(page.locator(".network-badge")).to_contain_text("LOCAL · 31337")
        expect(page.locator(".banner-local")).to_contain_text("LOCAL REHEARSAL")
        expect(page.get_by_role("tab")).to_have_count(4)
        shot(page, "01-landing.png")
        # For clean full-page captures only: un-stick the header so it is not painted mid-page.
        page.add_style_tag(content=".topbar { position: static !important; }")

        # --- wallet modal ---------------------------------------------------------------
        log("owner: connect burner")
        page.locator(".topbar").get_by_role("button", name="Connect wallet").click()
        expect(page.locator(".modal")).to_be_visible()
        expect(page.get_by_role("button", name="No browser wallet detected")).to_be_disabled()
        shot(page, "02-wallet-modal.png")
        page.locator("#burner-key").fill(KEYS["owner"])
        page.get_by_role("button", name="Use burner key").click()
        expect(page.locator(".wallet-chip")).to_contain_text("Burner", timeout=15000)
        expect(page.locator(".wallet-chip")).to_contain_text("0xf39F…2266")
        expect(page.locator(".balance-card")).to_be_visible()

        # --- owner: create program -------------------------------------------------------
        log("owner: create program")
        page.get_by_placeholder(re.compile("the wallet that submits encrypted severity")).fill(TRIAGER_ADDR)
        expect(page.locator(".tier-input-grid input")).to_have_count(4)
        page.get_by_role("button", name="Encrypt rewards & create program").click()
        expect(page.get_by_role("heading", name="Program #1", exact=True)).to_be_visible(timeout=60000)
        expect(page.locator(".feedback-ok")).to_contain_text("Program #1 created")
        log("program #1 created")

        log("owner: decrypt reward table")
        page.get_by_role("button", name="Decrypt reward table").click()
        expect(page.locator(".tier-value")).to_have_count(4, timeout=60000)
        tier_texts = [t.strip() for t in page.locator(".tier-value").all_inner_texts()]
        log(f"tier values: {tier_texts}")
        for i, expected in enumerate(["5,000", "2,000", "500", "100"]):
            expect(page.locator(".tier-value").nth(i)).to_contain_text(expected)

        log("owner: probe escrow (expect denied)")
        page.get_by_role("button", name="Probe decrypt escrow").click()
        expect(page.locator(".probe-denied").first).to_contain_text("Denied by ACL", timeout=30000)
        shot(page, "03-owner-program-created.png")

        log("owner: fund program #1 with 8,000 cUSDC")
        page.get_by_role("button", name="Fund program #1", exact=True).click()
        expect(page.locator(".feedback-ok")).to_contain_text("escrow handle was replaced", timeout=90000)
        expect(page.locator(".step-item.step-done")).to_have_count(3)
        log("funding pipeline complete (3 steps)")
        shot(page, "doc-owner.png")

        # --- researcher: submit report ---------------------------------------------------
        log("researcher: submit report")
        connect_burner(page, "researcher")
        expect(page.locator(".wallet-chip")).to_contain_text("0x3C44…93BC")
        tab(page, "Whitehat")
        expect(page.locator("select.input")).to_have_value("1", timeout=15000)
        page.get_by_placeholder(re.compile("short description of the vulnerability")).fill(
            "ipfs://cipherbounty/report-high.md"
        )
        page.get_by_role("button", name="Submit report commitment").click()
        expect(page.get_by_role("heading", name="Report #1", exact=True)).to_be_visible(timeout=60000)
        expect(page.locator(".feedback-ok")).to_contain_text("committed as Pending")
        expect(page.locator(".report-card .pill-pending")).to_have_count(1)
        log("report #1 committed (Pending)")
        shot(page, "04-whitehat-pending.png")

        # --- triager: settle with HIGH ---------------------------------------------------
        log("triager: settle report #1 with HIGH")
        connect_burner(page, "triager")
        expect(page.locator(".wallet-chip")).to_contain_text("0x7099…79C8")
        tab(page, "Triager")
        expect(page.get_by_role("heading", name="Report #1", exact=True)).to_be_visible(timeout=15000)
        high_radio = page.get_by_role("radio", name=re.compile("High"))
        expect(high_radio).to_have_attribute("aria-checked", "true")
        shot(page, "05-triager-pending.png")
        page.get_by_role("button", name="Encrypt High severity & settle").click()
        expect(page.locator(".empty-title", has_text="Nothing waiting for triage")).to_be_visible(timeout=90000)
        expect(page.locator(".feedback-ok")).to_contain_text("Report #1 settled")
        log("report #1 settled")

        # --- researcher: decrypt payout + balance ---------------------------------------
        log("researcher: decrypt payout and balance")
        connect_burner(page, "researcher")
        tab(page, "Whitehat")
        expect(page.locator(".report-card .pill-open", has_text="Settled")).to_be_visible(timeout=15000)
        page.get_by_role("button", name="Decrypt my payout").click()
        expect(page.locator(".payout-value")).to_contain_text("2,000", timeout=60000)
        expect(page.locator(".payout-value")).to_contain_text("cUSDC")
        # On the local mock the first incoming transfer's handle becomes the balance handle, so the
        # payout decrypt may already have revealed the balance. Refresh/decrypt only if still locked.
        balance_value = page.locator(".balance-card .balance-value")
        if "2,000" not in balance_value.inner_text():
            page.locator(".balance-card button").click()
        expect(balance_value).to_contain_text("2,000", timeout=60000)
        log("researcher sees 2,000 cUSDC payout and balance")
        shot(page, "06-whitehat-settled.png")

        # --- observer tab: no plaintext, probes -----------------------------------------
        log("observer tab: no plaintext, probes as researcher")
        tab(page, "Observer")
        expect(page.locator(".explainer-card")).to_be_visible()
        expect(page.locator(".observer-card")).to_have_count(2, timeout=15000)
        panel_text = page.locator(".tab-panel").inner_text()
        for forbidden in ["2,000", "5,000", "8,000", "5,900", "1,500"]:
            assert forbidden not in panel_text, f"observer panel leaked plaintext: {forbidden!r}"
        # researcher probing own payout -> allowed, plaintext still hidden
        page.locator(".observer-report .acl-probe button").first.click()
        expect(page.locator(".observer-report .probe-allowed")).to_contain_text("Allowed for this wallet", timeout=30000)
        assert "2,000" not in page.locator(".tab-panel").inner_text()
        # researcher probing escrow -> denied
        page.locator(".observer-handle-escrow .acl-probe button").first.click()
        expect(page.locator(".observer-handle-escrow .probe-denied")).to_contain_text("Denied by on-chain ACL", timeout=30000)
        shot(page, "07-observer-as-researcher.png")

        log("observer wallet: probe payout & escrow -> denied")
        connect_burner(page, "observer")
        expect(page.locator(".wallet-chip")).to_contain_text("0x15d3…A65".replace("…A65", "…6A65"))
        expect(page.locator(".observer-bar")).to_contain_text("0x15d3…6A65")
        page.locator(".observer-report .acl-probe button").first.click()
        expect(page.locator(".observer-report .probe-denied")).to_contain_text("Denied by on-chain ACL", timeout=30000)
        page.locator(".observer-handle-escrow .acl-probe button").first.click()
        expect(page.locator(".observer-handle-escrow .probe-denied")).to_contain_text("Denied by on-chain ACL", timeout=30000)
        for forbidden in ["2,000", "5,000", "8,000", "5,900", "1,500"]:
            assert forbidden not in page.locator(".tab-panel").inner_text()
        shot(page, "08-observer-as-observer.png")

        # --- owner: close program, decrypt refund ---------------------------------------
        log("owner: close program #1 and decrypt refunded balance")
        connect_burner(page, "owner")
        tab(page, "Owner")
        expect(page.get_by_role("heading", name="Program #1", exact=True)).to_be_visible(timeout=15000)
        page.get_by_role("button", name="Close program…").click()
        page.get_by_role("button", name="Confirm close").click()
        expect(page.locator(".feedback-ok")).to_contain_text("Program #1 closed", timeout=60000)
        expect(page.locator(".program-card .pill-closed")).to_be_visible()
        # after close the balance handle changes; wait until the card asks to decrypt again
        expect(page.locator(".balance-card .encrypted-placeholder")).to_be_visible(timeout=20000)
        page.get_by_role("button", name="Decrypt my balance").click()
        expect(page.locator(".balance-value")).to_contain_text("6,000", timeout=60000)
        log("owner decrypted refund 6,000 cUSDC (8,000 funded - 2,000 paid)")
        shot(page, "09-owner-closed-refund.png")

        # --- activity ---------------------------------------------------------------
        expect(page.locator(".activity-item").first).to_be_visible()
        activity_text = page.locator(".activity-card").inner_text()
        assert "Create program" in activity_text and "Close program #1" in activity_text
        shot(page, "10-owner-activity.png", full=True)
        ctx.close()

        # --- wrong-network guard with a fake injected provider ---------------------------
        log("wrong-network guard (fake injected provider)")
        ctx2 = browser.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=1)
        ctx2.add_init_script(
            """
            (() => {
              let chain = '0x1';
              const listeners = {};
              const provider = {
                isMetaMask: true,
                request: async ({ method, params }) => {
                  if (method === 'eth_accounts' || method === 'eth_requestAccounts') return ['0x90F79bf6EB2c4f870365E785982E1f101E93b906'];
                  if (method === 'eth_chainId') return chain;
                  if (method === 'wallet_switchEthereumChain') { chain = params[0].chainId; return null; }
                  if (method === 'wallet_addEthereumChain') { return null; }
                  throw new Error('unsupported method ' + method);
                },
                on: (ev, fn) => { (listeners[ev] = listeners[ev] || []).push(fn); },
                removeListener: (ev, fn) => { listeners[ev] = (listeners[ev] || []).filter((f) => f !== fn); },
              };
              Object.defineProperty(window, 'ethereum', { value: provider, configurable: true });
            })();
            """
        )
        page2 = ctx2.new_page()
        page2.set_default_timeout(20000)
        page2.goto(BASE, wait_until="domcontentloaded")
        expect(page2.locator(".wallet-chip")).to_contain_text("Injected", timeout=15000)
        expect(page2.locator(".wrong-network")).to_be_visible()
        expect(page2.locator(".wrong-network")).to_contain_text("chain 1")
        create_btn = page2.get_by_role("button", name="Encrypt rewards & create program")
        expect(create_btn).to_be_disabled()
        expect(page2.locator(".wallet-chip .dot-bad")).to_be_visible()
        shot(page2, "11-wrong-network.png", full=False)
        page2.locator(".wrong-network button").click()
        expect(page2.locator(".wrong-network")).to_have_count(0, timeout=15000)
        expect(create_btn).to_be_enabled()
        expect(page2.locator(".wallet-chip .dot-ok")).to_be_visible()
        log("wrong-network warning shown, switch button fixed the chain")
        ctx2.close()
        browser.close()

    log(f"console errors ({len(console_errors)}):")
    for item in console_errors:
        print("   console.error:", item[:400])
    log(f"page errors ({len(page_errors)}):")
    for item in page_errors:
        print("   pageerror:", item[:600])
    if page_errors:
        sys.exit(2)
    log("UI E2E PASSED")


if __name__ == "__main__":
    main()
