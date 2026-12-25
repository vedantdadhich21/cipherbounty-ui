#!/usr/bin/env python3
"""Record the live CipherBounty demo video (BSC testnet, GitHub Pages build).

Drives the deployed UI in headless Chrome with the burner wallets from
../cipherbounty/wallets.env (read at runtime, never printed) and records a
Playwright video to docs/video-tmp/ (moved to docs/demo-live.webm on success).

Beats: landing (testnet badge) -> Owner decrypts the encrypted reward table ->
Researcher decrypts their 2,000 cUSDC payout -> Observer sees handles only and
ACL probes are denied -> BscScan contract page.
"""
import os
import secrets
import sys
import time

from playwright.sync_api import sync_playwright, expect

BASE = os.environ.get("DEMO_BASE", "https://vedantdadhich21.github.io/cipherbounty-ui/")
BOUNTY = "0xcD68922D229C2222ef872233FED7675F1cf593B3"
ROOT = os.path.join(os.path.dirname(__file__), "..")
WALLETS = os.path.join(ROOT, "..", "cipherbounty", "wallets.env")
VIDEO_DIR = os.path.join(ROOT, "docs", "video-tmp")
OUT = os.path.join(ROOT, "docs", "demo-live.webm")
os.makedirs(VIDEO_DIR, exist_ok=True)


def load_keys():
    env = {}
    with open(WALLETS) as f:
        for line in f:
            if "=" in line:
                k, v = line.strip().split("=", 1)
                env[k] = v
    return {
        "owner": env["OWNER_PRIVATE_KEY"],
        "researcher": env["RESEARCHER_PRIVATE_KEY"],
        "observer": "0x" + secrets.token_hex(32),
    }


KEYS = load_keys()


def log(msg):
    print(f"[demo] {msg}", flush=True)


def connect_burner(page, key):
    topbar = page.locator(".topbar")
    if page.locator(".wallet-chip").count() > 0:
        topbar.get_by_role("button", name="Disconnect").click()
        expect(topbar.get_by_role("button", name="Connect wallet")).to_be_visible()
    topbar.get_by_role("button", name="Connect wallet").click()
    expect(page.locator(".modal")).to_be_visible()
    page.locator("#burner-key").fill(key)
    page.get_by_role("button", name="Use burner key").click()
    expect(page.locator(".wallet-chip")).to_contain_text("Burner", timeout=30000)
    expect(page.locator(".modal")).to_have_count(0)


def main():
    with sync_playwright() as p:
        browser = p.chromium.launch(channel="chrome", headless=True, args=["--no-sandbox"])
        ctx = browser.new_context(
            viewport={"width": 1440, "height": 1000},
            device_scale_factor=1,
            record_video_dir=VIDEO_DIR,
            record_video_size={"width": 1440, "height": 1000},
        )
        page = ctx.new_page()
        page.set_default_timeout(30000)

        log("landing on live testnet app")
        page.goto(BASE, wait_until="domcontentloaded")
        expect(page.locator(".brand-name")).to_contain_text("CipherBounty")
        expect(page.locator(".network-badge")).to_contain_text("97")
        page.wait_for_timeout(3000)

        log("observer first: handles only, no wallet needed")
        page.get_by_role("tab", name="Observer").click()
        expect(page.locator(".observer-card")).to_have_count(4, timeout=60000)
        page.wait_for_timeout(4000)
        page.evaluate("window.scrollBy(0, 500)")
        page.wait_for_timeout(4000)

        log("owner: decrypt the encrypted reward table")
        connect_burner(page, KEYS["owner"])
        page.get_by_role("tab", name="Owner").click()
        expect(page.get_by_role("heading", name="Program #1", exact=True)).to_be_visible(timeout=60000)
        page.get_by_role("button", name="Decrypt reward table").first.click()
        expect(page.locator(".tier-value")).to_have_count(4, timeout=240000)
        tiers = [t.strip() for t in page.locator(".tier-value").all_inner_texts()]
        log(f"reward table decrypted by owner: {tiers}")
        page.wait_for_timeout(5000)

        log("researcher: decrypt payout #1 (HIGH = 2,000 cUSDC)")
        connect_burner(page, KEYS["researcher"])
        page.get_by_role("tab", name="Whitehat").click()
        expect(page.locator(".report-card .pill-open", has_text="Settled").first).to_be_visible(timeout=60000)
        page.get_by_role("button", name="Decrypt my payout").first.click()
        # Report cards are newest-first; the first card is Report #2 (escrow-capped 1,500 payout).
        expect(page.locator(".payout-value").first).to_contain_text("cUSDC", timeout=240000)
        log(f"decrypted payout shown: {page.locator('.payout-value').first.inner_text()!r}")
        page.wait_for_timeout(5000)

        log("observer probes as researcher: payout probe allowed for researcher, plaintext stays hidden")
        page.get_by_role("tab", name="Observer").click()
        expect(page.locator(".observer-card")).to_have_count(4, timeout=60000)
        page.locator(".observer-report .acl-probe button").first.click()
        expect(page.locator(".observer-report .probe-allowed")).to_contain_text(
            "Allowed for this wallet", timeout=180000
        )
        page.wait_for_timeout(4000)

        log("fresh observer wallet: payout probe also denied")
        connect_burner(page, KEYS["observer"])
        page.get_by_role("tab", name="Observer").click()
        expect(page.locator(".observer-card")).to_have_count(4, timeout=60000)
        page.locator(".observer-report .acl-probe button").first.click()
        expect(page.locator(".observer-report .probe-denied")).to_contain_text(
            "Denied by on-chain ACL", timeout=180000
        )
        page.wait_for_timeout(4000)

        log("closing beat: contract on BscScan")
        try:
            page.goto(f"https://testnet.bscscan.com/address/{BOUNTY}", wait_until="domcontentloaded", timeout=60000)
            page.wait_for_timeout(6000)
        except Exception as e:
            log(f"bscscan navigation skipped ({type(e).__name__})")

        video = page.video
        ctx.close()
        browser.close()
        video_path = video.path() if video else None
        log(f"recorded raw video: {video_path}")
        if video_path and os.path.exists(video_path):
            os.replace(video_path, OUT)
            print(f"DEMO_VIDEO={OUT} size={os.path.getsize(OUT)}", flush=True)
        else:
            print("DEMO_VIDEO_MISSING", flush=True)
            sys.exit(1)


if __name__ == "__main__":
    main()
