"""社区试玩浏览器冒烟：从加载态经快照到内容页；只访问回环地址。
准备：npm ci && npm run build:preview；另需 Python Playwright 与 Chromium。
运行：python scripts/check-preview-boot.py；CHROMIUM_PATH 可指向已有浏览器。
"""
import os
import subprocess
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


def check(browser, origin, width, height):
    ctx = browser.new_context(viewport={"width": width, "height": height}, service_workers="block")
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    ctx.route("**/*", lambda route: route.continue_() if
              route.request.url.startswith(origin + "/") else route.abort())
    try:
        # 步骤 1：真实访客的首页；HTTP 200 不能替代已渲染界面。
        page.goto(origin)
        expect(page.get_by_role("link", name="依门社区", exact=True)).to_be_visible()
        # 步骤 2：本机预览提供的模拟成员登录入口，确认切换身份后可读帖子。
        page.goto(origin + "/trial-signin")
        page.get_by_role("button", name="模拟同学 A（已受邀）").click()
        post = page.locator("h3 a[href*='/forum/']").first
        if not post.count():
            post = page.locator("article:not(.ym-co-highlight-post) a[href*='/forum/']").first
        expect(post).to_be_visible()
        home = page.url
        post_title = post.inner_text()
        post.click()
        expect(page.get_by_role("heading", name=post_title, level=1)).to_be_visible()
        expect(page).to_have_title(post_title + " · 依门社区")
        page.reload()
        expect(page.get_by_role("heading", name=post_title, level=1)).to_be_visible()
        expect(page).to_have_title(post_title + " · 依门社区")
        page.goto(home)
        expect(page).to_have_title("依门社区")
        # 步骤 3：用键盘进入弹窗、确认 Tab 键仍在弹窗、Esc 后焦点回归。
        opener = page.get_by_role("button", name="我的动态", exact=True)
        opener.focus()
        page.keyboard.press("Enter")
        dialog = page.get_by_role("dialog")
        expect(dialog).to_be_visible()
        expect(dialog.get_by_role("button", name="关闭", exact=True)).to_be_focused()
        page.keyboard.press("Tab")
        assert dialog.evaluate("(el) => el.contains(document.activeElement)")
        page.keyboard.press("Escape")
        expect(dialog).to_have_count(0)
        expect(opener).to_be_focused()
        # 步骤 4：手动翻页后停止自动轮播；减少动效下重新加载时保持暂停。
        page.get_by_role("button", name="下一条重点帖子").click()
        expect(page.get_by_role("button", name="播放重点帖子")).to_be_visible()
        track = page.locator(".ym-co-highlights-track")
        expect(track).to_have_attribute("aria-live", "polite")
        page.get_by_role("button", name="播放重点帖子").click()
        expect(track).to_have_attribute("aria-live", "off")
        page.emulate_media(reduced_motion="reduce")
        page.reload()
        expect(page.get_by_role("button", name="播放重点帖子")).to_be_visible()
        assert not errors, errors
        print(f"{width}x{height}: PASS", flush=True)
    finally:
        ctx.close()


def main():
    cwd = Path(__file__).resolve().parents[1]
    proc = subprocess.Popen(["node", "dev/preview.mjs"], cwd=cwd, stdout=subprocess.PIPE, text=True,
                            env={**os.environ, "YIMEN_PREVIEW_ACCOUNTS": "1", "YIMEN_PREVIEW_PORT": "0"})
    try:
        origin = proc.stdout.readline().strip().split()[-1].rstrip("/")
        assert urlsplit(origin).hostname == "127.0.0.1"
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
            for width, height in [(390, 844), (1440, 900)]:
                check(browser, origin, width, height)
            browser.close()
    finally:
        proc.terminate()
        proc.wait(timeout=10)


if __name__ == "__main__":
    main()
