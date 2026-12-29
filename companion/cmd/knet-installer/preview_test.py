import hashlib
import pathlib
import subprocess
import sys

from playwright.sync_api import expect, sync_playwright


def enter_review(page, url, scenario):
    page.goto(url)
    page.locator("#scenario").select_option(scenario)
    page.locator("#connect").click()
    if scenario == "model":
        expect(page.locator("#status")).to_contain_text("机型不受支持")
        expect(page.locator("#backup")).to_be_hidden()
        return
    page.locator("#backup").click()
    if scenario == "backup":
        expect(page.locator("#status")).to_contain_text("备份校验失败")
        expect(page.locator("#install")).to_be_hidden()


def review(page, mismatched=False):
    for id_, name in [("base", "zteplus.xz"), ("console", "knet-console-demo.kpkg")]:
        page.locator(f"#{id_}").set_input_files(
            dict(name=name, mimeType="application/octet-stream", buffer=b"demo")
        )
        data = b"wrong" if mismatched and id_ == "console" else b"demo"
        page.locator(f"#{id_}Hash").fill(hashlib.sha256(data).hexdigest())
    page.locator("#review").click()
    expect(page.locator("#consoleResult")).to_contain_text("不匹配" if mismatched else "匹配")


with subprocess.Popen([sys.argv[1]], stdout=subprocess.PIPE, text=True, encoding="utf-8") as server:
    try:
        url = server.stdout.readline().split()[-1]
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            page = browser.new_page()
            for scenario in ("model", "backup", "ok", "install"):
                enter_review(page, url, scenario)
                if scenario in ("model", "backup"):
                    continue
                review(page, mismatched=True)
                page.locator("#confirm").check()
                expect(page.locator("#install")).to_be_disabled()
                review(page)
                expect(page.locator("#install")).to_be_disabled()
                page.locator("#confirm").check()
                page.locator("#install").click()
                expect(page.locator("#status")).to_contain_text(
                    "基座状态未知" if scenario == "install" else "模拟基座启动完成"
                )
            page.close()
            for width, height in [(1440, 900), (390, 844)]:
                for theme in ("light", "dark"):
                    page = browser.new_page(
                        viewport=dict(width=width, height=height), color_scheme=theme
                    )
                    enter_review(page, url, "ok")
                    review(page)
                    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
                    output = pathlib.Path(__file__).with_name(f"{width}-{theme}.png")
                    page.screenshot(path=output, full_page=True)
                    page.close()
            browser.close()
    finally:
        server.terminate()
print("PASS: normal, unsupported model, failed backup, digest mismatch, confirmation, install interruption, four responsive screenshots")
