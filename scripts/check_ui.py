"""Optional browser smoke test. Use the local mock server and a temporary Chrome profile."""

from playwright.sync_api import sync_playwright

with sync_playwright() as p:
    browser = p.chromium.launch(channel="chrome", headless=True)
    page = browser.new_page(viewport={"width": 1360, "height": 960}, locale="vi-VN")
    page.set_default_timeout(20000)
    errors = []
    page.on("pageerror", lambda e: errors.append(e))
    page.on("response", lambda r: errors.append(r.status) if r.status >= 400 else None)
    page.goto("http://localhost:8000/studio")

    def click(label):
        page.get_by_role("button", name=label).first.click()

    click("Chạy thử dự án mẫu")
    click("Chọn góc A")
    page.locator('[data-line="1"]').fill(
        "Đến năm 336, người Kitô hữu ở Rome đã mừng Chúa Giêsu giáng sinh vào ngày 25 tháng 12."
    )
    click("Lưu bản v2")
    click("Duyệt v2")
    page.wait_for_selector(".scene")
    assert page.locator(".scene").count() == 5
    click("Viết lời thoại")
    click("Thử prompt hiện tại")
    page.wait_for_selector(".compare pre")
    click("Đóng")
    page.locator(".scene").nth(1).locator("button").click()
    page.wait_for_selector("dialog .source")
    click("Đóng")
    page.set_viewport_size({"width": 390, "height": 844})
    assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
    assert not errors, errors
    print("UI OK", page.url)
    browser.close()
