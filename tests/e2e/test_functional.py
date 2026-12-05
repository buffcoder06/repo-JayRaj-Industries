"""End-to-end user flows, driven through the browser and verified in the database.

Every flow works on its own test chalans (unique 98xxxxxx numbers on a
component with no real pending chalans) and they are deleted after each test,
so the business rule "complete older pending orders first" never sees data
from another test.
"""
from datetime import date, timedelta

import pytest

import db
from conftest import TEST_COMPONENT_TEXT, TEST_COMPONENT_VALUE, TEST_PASSWORD, TEST_USER, parse_num


@pytest.fixture
def data(test_data):
    test_data.cleanup()
    yield test_data
    test_data.cleanup()


def swal(page, timeout=15000):
    """Wait for a SweetAlert dialog; return (title, text) and close it."""
    page.wait_for_selector(".swal2-popup", timeout=timeout)
    title = page.inner_text(".swal2-title").strip()
    text = page.inner_text(".swal2-html-container").strip() if page.locator(".swal2-html-container").is_visible() else ""
    return title, text


def close_swal(page):
    """Close a message dialog with its OK button."""
    page.click(".swal2-confirm")
    page.wait_for_selector(".swal2-popup", state="detached")


def find_chalan(page, chalan_no):
    page.click(".jr-segmented__btn[data-tab=all]")
    page.fill("#chalanGlobalSearch", chalan_no)
    page.wait_for_timeout(300)
    return page.locator("#tblchalanProcess tbody tr").filter(
        has=page.locator(".chalan-number-link", has_text=chalan_no)).first


def pick_dropdown(page, scope, option_text):
    """Choose an option in one of the app's custom dropdowns (jr-dropdown)."""
    page.locator(f"{scope} .jr-dropdown__trigger").click()
    page.locator(f"{scope} .jr-dropdown__item", has_text=option_text).first.click()


# ---------------------------------------------------------------- Sign-in

def test_sign_in_wrong_password_then_right_then_sign_out(open_page):
    page = open_page("desktop", "/Account/Login", signed_in=False)
    page.fill("#Username", TEST_USER)
    page.fill("#Password", "wrong-password")
    page.click("#loginSubmit")
    page.wait_for_load_state("networkidle")
    if "Too many sign-in attempts" in page.inner_text("body"):
        pytest.fail("The login rate limit (8 attempts / 5 min per IP) was hit by earlier runs. "
                    "That is the protection working — wait 5 minutes and run again.")
    assert "Incorrect username or password" in page.inner_text(".jr-login__alert")
    assert page.input_value("#Username") == TEST_USER          # username kept

    page.fill("#Password", TEST_PASSWORD)
    page.click("#loginSubmit")
    page.wait_for_load_state("networkidle")
    assert "/Account/Login" not in page.url
    assert page.inner_text(".app-sidebar__name").strip() == TEST_USER

    page.click("#btnLogout")
    page.wait_for_url("**/Account/Login**")
    assert "signed out" in page.inner_text(".jr-login__alert--info").lower()
    page.goto("/ChalanProcess/Index")
    assert "/Account/Login" in page.url                         # protected again


# ---------------------------------------------------------------- New incoming chalan

def test_new_chalan_validation_create_and_duplicate(open_page, data):
    page = open_page("desktop", "/ChalanProcess/Index")
    page.click("#btnHeaderNewChalan")
    page.click("#SaveChalanStatus")
    errors = page.locator("#idChalanNew .jr-field.is-invalid .jr-field__error").all_inner_texts()
    assert "Select a component." in errors and "Enter the chalan number." in errors

    page.fill("#idchalanNonew", "12345")
    page.click("#SaveChalanStatus")
    assert "Chalan number must be at least 7 digits." in page.inner_text("#idChalanNew")

    chalan_no = data.next_chalan_no()
    pick_dropdown(page, "#idChalanNew", TEST_COMPONENT_TEXT)
    page.fill("#idchalanNonew", chalan_no)
    page.fill("#idQuantitynew", "50")
    page.click("#SaveChalanStatus")
    title, _ = swal(page)
    assert title == "Saved!"
    close_swal(page)

    saved = data.chalan(chalan_no)
    assert saved is not None and saved["qtyIn"] == 50 and saved["pending"] == 50
    row = find_chalan(page, chalan_no)
    assert parse_num(row.locator(".c-in").inner_text()) == 50

    # The same chalan number again is refused by the database.
    page.click("#btnHeaderNewChalan")
    pick_dropdown(page, "#idChalanNew", TEST_COMPONENT_TEXT)
    page.fill("#idchalanNonew", chalan_no)
    page.fill("#idQuantitynew", "10")
    page.click("#SaveChalanStatus")
    title, text = swal(page)
    assert "Duplicate Chalan Number" in text
    assert db.scalar(f"SELECT COUNT(*) FROM dbo.t_JR_Chalan_Process WHERE f_InChalanNo = N'{chalan_no}'") == 1


# ---------------------------------------------------------------- Record out / rejected / delete

def test_record_out_rejected_and_delete(open_page, data):
    chalan = data.create_chalan(100)
    page = open_page("desktop", "/ChalanProcess/Index")
    row = find_chalan(page, chalan["chalanNo"])
    row.locator(".jr-row-action").click()

    # More than pending is refused inline.
    page.fill("#dockedOutChalan", data.next_out_no())
    page.fill("#dockedQty", "150")
    page.click("#dockedSaveEntry")
    assert "Only 100 Nos are pending." in page.inner_text(".jr-modal-backdrop--docked .jr-modal")

    # Record 30 out.
    out_no = data.next_out_no()
    page.fill("#dockedOutChalan", out_no)
    page.fill("#dockedQty", "30")
    assert "70 Nos will remain pending" in page.inner_text("#dockedBalanceLabel")
    page.click("#dockedSaveEntry")
    page.wait_for_selector(".jr-modal-backdrop--docked", state="detached")
    title, text = swal(page)                                      # success confirmation
    assert title == "Saved!"
    msg = page.locator(".swal2-popup.jr-msg.jr-msg--success")    # a centred dialog with OK
    assert msg.is_visible() and page.inner_text(".swal2-confirm").strip() == "OK"
    page.wait_for_timeout(2500)
    assert msg.is_visible()                                       # stays until OK is pressed
    box, vp = msg.bounding_box(), page.viewport_size
    assert abs((box["x"] + box["width"] / 2) - vp["width"] / 2) < 40
    assert abs((box["y"] + box["height"] / 2) - vp["height"] / 2) < 120
    assert f"30 Nos recorded out on chalan {chalan['chalanNo']}." in text and "70 Nos still pending." in text
    close_swal(page)
    db_row = data.chalan(chalan["chalanNo"])
    assert (db_row["pending"], db_row["outQty"]) == (70, 30)
    row = find_chalan(page, chalan["chalanNo"])
    assert parse_num(row.locator(".c-pending").inner_text().split("\n")[-1]) == 70

    # Record 10 rejected.
    row.locator(".jr-row-action").click()
    page.fill("#dockedOutChalan", data.next_out_no())
    page.click(".jr-toggle__btn[data-move=REJ]")
    page.fill("#dockedQty", "10")
    page.click("#dockedSaveEntry")
    page.wait_for_selector(".jr-modal-backdrop--docked", state="detached")
    title, text = swal(page)
    assert title == "Saved!" and "10 Nos recorded as rejected" in text and "60 Nos still pending." in text
    close_swal(page)
    db_row = data.chalan(chalan["chalanNo"])
    assert (db_row["pending"], db_row["outQty"], db_row["rejQty"]) == (60, 30, 10)

    # Delete the rejected entry from the Out entries popup -> pending goes back to 70.
    row = find_chalan(page, chalan["chalanNo"])
    row.locator(".chalan-number-link").click()
    page.wait_for_selector("#tblDockedHistory .jr-row-btn--danger")
    assert page.locator("#tblDockedHistory tbody tr").count() == 2
    balances = [parse_num(t) for t in page.locator("#tblDockedHistory tbody tr td:nth-child(5)").all_inner_texts()]
    assert balances == [70, 60]                                   # running balance: 100-30, then -10
    rej_row = page.locator("#tblDockedHistory tbody tr").filter(has_text="10").last
    rej_row.locator(".jr-row-btn--danger").click()
    title, _ = swal(page)
    assert title == "Delete this entry?"
    assert page.locator(".jr-msg").count() == 0                   # a question, not a message
    page.click(".swal2-confirm")
    page.wait_for_timeout(1500)
    db_row = data.chalan(chalan["chalanNo"])
    assert (db_row["pending"], db_row["outQty"], db_row["rejQty"]) == (70, 30, 0)
    assert page.locator("#tblDockedHistory tbody tr").count() == 1


def test_older_pending_chalan_blocks_newer_one(open_page, data):
    data.create_chalan(10, date.today() - timedelta(days=3))
    newer = data.create_chalan(20, date.today())
    page = open_page("desktop", "/ChalanProcess/Index")
    find_chalan(page, newer["chalanNo"]).locator(".jr-row-action").click()
    page.fill("#dockedOutChalan", data.next_out_no())
    page.fill("#dockedQty", "5")
    page.click("#dockedSaveEntry")
    _, text = swal(page)
    assert "complete older pending orders" in text.lower()
    assert data.chalan(newer["chalanNo"])["pending"] == 20      # nothing saved


# ---------------------------------------------------------------- Out Material Entry (bulk)

def test_bulk_out_allocates_oldest_first_and_saves(open_page, data):
    older = data.create_chalan(40, date.today() - timedelta(days=2))
    newer = data.create_chalan(60, date.today())
    page = open_page("desktop", "/BulkOutMaterialEntry")
    pick_dropdown(page, "section.jr-card:first-of-type", TEST_COMPONENT_TEXT)
    page.wait_for_load_state("networkidle")
    page.wait_for_timeout(400)

    rows = page.locator("#tblchalanProcess tbody tr")
    assert rows.count() == 2
    assert rows.nth(0).locator("td").nth(2).inner_text().strip() == older["chalanNo"]   # oldest first

    page.locator("#idTotAmount").press_sequentially("5a0")                              # letters stripped
    assert page.input_value("#idTotAmount") == "50"
    amounts = page.locator(".amount-input").evaluate_all("els => els.map(e => e.value)")
    assert amounts == ["40", "10"]

    page.click("#idSubmit")                                                              # no delivery chalan yet
    _, text = swal(page)
    assert "out chalan" in text.lower()
    close_swal(page)

    page.fill("#txtOutChalan", data.next_out_no())
    page.click("#idSubmit")
    title, _ = swal(page)
    assert title == "Saved!"
    assert data.chalan(older["chalanNo"])["pending"] == 0
    assert data.chalan(newer["chalanNo"])["pending"] == 50


# ---------------------------------------------------------------- Reports

def test_datewise_pending_pdf_downloads(open_page):
    page = open_page("desktop", "/GetDatewiseData/Index")
    assert not page.is_visible("#btnDownloadPendingPdf")          # only on the Pending tab
    page.click(".jr-segmented__btn[data-tab=pending]")
    page.wait_for_load_state("networkidle")
    with page.expect_download(timeout=60000) as dl:
        page.click("#btnDownloadPendingPdf")
    with open(dl.value.path(), "rb") as f:
        pdf = f.read()
    assert pdf[:5] == b"%PDF-"
    # Same as the original app: the date printed is the range's "To" date
    # (last day of the month by default), not today's date.
    to_date = date.fromisoformat(page.input_value("#txtToDate"))
    as_on = f"{to_date.day:02d}-{to_date.strftime('%b')}-{to_date.year}"
    assert f"Date: {as_on}".encode() in pdf, f"Date: {as_on} not printed on the PDF"
    assert b"Spectral" in pdf, "company name not in the invoice font (Spectral)"
    assert dl.value.suggested_filename == f"Pending_Material_As_On_{as_on}.pdf"


def _test_component_pending(page):
    page.click(".jr-segmented__btn[data-tab=pending]")
    page.wait_for_load_state("networkidle")
    page.wait_for_timeout(400)
    row = page.locator("#tblDatewiseResults tbody tr").filter(has_text=TEST_COMPONENT_TEXT)
    return parse_num(row.locator("td").nth(2).inner_text()) if row.count() else 0


def test_pending_is_as_on_the_end_date(open_page, data):
    """100 Nos received last month, 40 sent out today: as on last month's end
    100 were pending, as on this month's end 60 (start date never matters)."""
    page = open_page("desktop", "/GetDatewiseData/Index")
    last_month_start = (date.today().replace(day=1) - timedelta(days=1)).replace(day=1)

    def pick(shortcut):
        page.locator(".jr-page-title .jr-daterange__trigger").click()
        page.locator(f".jr-daterange__chip[data-shortcut={shortcut}]").click()
        page.wait_for_load_state("networkidle")
        page.wait_for_timeout(400)

    pick("last-month"); base_last = _test_component_pending(page)
    pick("this-month"); base_this = _test_component_pending(page)

    chalan = data.create_chalan(100, last_month_start + timedelta(days=4))
    cp = open_page("desktop", "/ChalanProcess/Index")
    find_chalan(cp, chalan["chalanNo"]).locator(".jr-row-action").click()
    cp.fill("#dockedOutChalan", data.next_out_no())
    cp.fill("#dockedQty", "40")
    cp.click("#dockedSaveEntry")
    swal(cp); close_swal(cp)
    assert data.chalan(chalan["chalanNo"])["pending"] == 60

    page.reload(); page.wait_for_load_state("networkidle")
    pick("last-month")
    assert _test_component_pending(page) - base_last == 100
    pick("this-month")
    assert _test_component_pending(page) - base_this == 60


def test_scrap_invoice_line_has_no_automatic_date(open_page):
    page = open_page("desktop", "/Invoice/Index")
    pick_dropdown(page, ".jr-field:has(#invoiceProfileSelect)", "SCRAP INVOICE")
    for party in page.locator("#scrapPartySelect option").evaluate_all("els => els.map(e => e.textContent.trim())"):
        pick_dropdown(page, ".jr-field:has(#scrapPartySelect)", party)
        page.fill("#scrapDescription", "15 November scrap")
        page.fill("#scrapQty", "100")
        page.fill("#scrapRatePerKg", "30")
        page.click("#btnLoadInvoiceData")
        swal(page); close_swal(page)
        desc = page.locator("#invoiceItemsTable tbody tr.invoice-item-row").first.locator("td").nth(1).inner_text().strip()
        assert desc == "15 November scrap", f"{party}: {desc!r}"      # no "(date)" added


def test_bill_date_is_remembered(open_page):
    page = open_page("desktop", "/Invoice/Index")
    first = page.input_value("#invDate")
    assert first                                                    # a date is always filled in
    # Pick the 30th of last month in the date picker (as a user would).
    last_month_end = date.today().replace(day=1) - timedelta(days=1)
    target = last_month_end.replace(day=min(30, last_month_end.day))
    page.locator(".jr-field:has(#invDate) .jr-daterange__trigger").click()
    page.evaluate("""(iso) => { const el = document.getElementById('invDate'); el.value = iso;
        el.dispatchEvent(new Event('change', { bubbles: true })); }""", target.isoformat())
    page.keyboard.press("Escape")
    page.reload()
    page.wait_for_load_state("networkidle")
    assert page.input_value("#invDate") == target.isoformat()      # still the picked date, not today
    label = page.inner_text(".jr-field:has(#invDate) .jr-daterange__label")
    assert str(target.day) in label and target.strftime("%b") in label
    assert f"{target.day:02d}" in page.inner_text("#pInvDate")         # printed on the bill too


def test_invoice_loads_and_pdf_downloads(open_page):
    page = open_page("desktop", "/Invoice/Index")
    page.click("#btnLoadInvoiceData")
    page.wait_for_selector(".swal2-popup")          # "Loaded" (or a no-data message)
    page.click(".swal2-confirm")
    if page.locator("#invoiceItemsTable tbody tr.invoice-item-row").count() == 0:
        pytest.skip("no invoice lines for the current month")
    with page.expect_download(timeout=90000) as dl:
        page.locator("#btnDownloadInvoicePdf").evaluate("el => el.click()")
    with open(dl.value.path(), "rb") as f:
        assert f.read(5) == b"%PDF-"


# ---------------------------------------------------------------- Multiple tabs

def test_sign_out_in_one_tab_signs_out_the_other(open_page, base_url):
    tab_a = open_page("desktop", "/ChalanProcess/Index")
    tab_b = tab_a.context.new_page()
    tab_b.goto(base_url + "/GetDatewiseData/Index")
    tab_b.wait_for_load_state("networkidle")
    tab_a.click("#btnLogout")
    tab_b.wait_for_url("**/Account/Login**", timeout=10000)
    assert "signed out" in tab_b.inner_text(".jr-login__alert--info").lower()


# ---------------------------------------------------------------- Double-click protection

def _entry_count(chalan_no):
    return db.scalar(
        "SELECT COUNT(*) FROM dbo.t_JR_Chalan_Process_Dtls d JOIN dbo.t_JR_Chalan_Process h "
        "ON h.f_Chalan_Proccess_HdrSeq = d.f_Chalan_Proccess_HdrSeq "
        f"WHERE h.f_InChalanNo = N'{chalan_no}' AND h.f_active = 1 AND d.f_active = 1")


def test_double_click_record_out_saves_once(open_page, data):
    chalan = data.create_chalan(100)
    page = open_page("desktop", "/ChalanProcess/Index")
    find_chalan(page, chalan["chalanNo"]).locator(".jr-row-action").click()
    page.fill("#dockedOutChalan", data.next_out_no())
    page.fill("#dockedQty", "40")
    page.dblclick("#dockedSaveEntry")
    page.wait_for_selector(".jr-modal-backdrop--docked", state="detached")
    title, _ = swal(page)
    assert title == "Saved!"
    page.wait_for_timeout(1000)
    assert _entry_count(chalan["chalanNo"]) == 1
    db_row = data.chalan(chalan["chalanNo"])
    assert (db_row["pending"], db_row["outQty"]) == (60, 40)


def test_double_click_bulk_submit_saves_once(open_page, data):
    chalan = data.create_chalan(50)
    page = open_page("desktop", "/BulkOutMaterialEntry")
    pick_dropdown(page, "section.jr-card:first-of-type", TEST_COMPONENT_TEXT)
    page.wait_for_load_state("networkidle")
    page.wait_for_timeout(400)
    page.locator("#idTotAmount").press_sequentially("20")
    page.fill("#txtOutChalan", data.next_out_no())
    page.dblclick("#idSubmit")
    title, _ = swal(page)
    assert title == "Saved!"
    page.wait_for_timeout(1000)
    assert _entry_count(chalan["chalanNo"]) == 1
    db_row = data.chalan(chalan["chalanNo"])
    assert (db_row["pending"], db_row["outQty"]) == (30, 20)


def test_record_out_last_quantity_says_chalan_closed(open_page, data):
    chalan = data.create_chalan(25)
    page = open_page("desktop", "/ChalanProcess/Index")
    find_chalan(page, chalan["chalanNo"]).locator(".jr-row-action").click()
    page.fill("#dockedOutChalan", data.next_out_no())
    page.fill("#dockedQty", "25")
    page.click("#dockedSaveEntry")
    title, text = swal(page)
    assert title == "Saved!" and "Nothing pending" in text
    assert data.chalan(chalan["chalanNo"])["pending"] == 0


def test_save_and_add_another_confirms_and_reopens(open_page, data):
    chalan = data.create_chalan(50)
    page = open_page("pixel7", "/ChalanProcess/Index")
    find_chalan(page, chalan["chalanNo"]).locator(".jr-row-action").click()
    page.fill("#dockedOutChalan", data.next_out_no())
    page.fill("#dockedQty", "20")
    page.click("#dockedSaveAnother")
    title, text = swal(page)
    assert title == "Saved!" and "30 Nos still pending." in text
    close_swal(page)                                                         # press OK
    page.wait_for_selector("#dockedSaveEntry", state="visible")              # form opens again
    assert "30 Nos will remain pending" in page.inner_text("#dockedBalanceLabel")
