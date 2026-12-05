var activeDatewiseTab = 'inward';
var lastDatewiseRows = [];

$(document).ready(function () {
    setCurrentMonthDates('txtFromDate', 'txtToDate');
    runDatewiseReport();

    $('.jr-segmented[role="tablist"] .jr-segmented__btn').on('click', function () {
        $(this).addClass('is-active').siblings().removeClass('is-active');
        activeDatewiseTab = $(this).data('tab');
        runDatewiseReport();
    });

    // No "Run report" button: the report reloads as soon as a tab is picked
    // or a new date range is chosen. The picker fires 'change' for the start
    // and the end date, so wait a moment and run once.
    var dateChangeTimer = null;
    $('#txtFromDate, #txtToDate').on('change', function () {
        clearTimeout(dateChangeTimer);
        dateChangeTimer = setTimeout(runDatewiseReport, 60);
    });

    $('#btnDownloadPendingPdf').on('click', function () { downloadPendingPdf(); });
});

function runDatewiseReport() {
    loadActiveDatewiseTab();
    loadPeriodMetrics();
}

function loadActiveDatewiseTab() {
    var isPending = activeDatewiseTab === 'pending';
    // Pending is a stock position as on the selected END date (client
    // request); the start date is not used for it.
    $('#datewiseScopeNote').text(isPending ? 'Pending as on ' + pendingAsOfLabel() + ' (end date of the range; start date not used)' : '');
    // The Rejected column is only used on the Out material tab.
    $('#tblDatewiseResults').toggleClass('jr-datewise--two-qty', activeDatewiseTab === 'outward');
    $('#btnDownloadPendingPdf').prop('hidden', !isPending);
    // That bar only has content on the Pending tab (note + PDF button).
    $('#datewiseScopeNote').closest('.jr-toolbar').prop('hidden', !isPending);

    if (activeDatewiseTab === 'inward') loadInward();
    else if (activeDatewiseTab === 'outward') loadOutward();
    else loadPending();
}

function loadInward() {
    $('#datewiseQtyHeader1').text('In qty');
    $('#datewiseQtyHeader2').text('');
    $('#datewiseTotalsLabel').text('Total');
    var startDate = $('#txtFromDate').val();
    var endDate = $('#txtToDate').val();

    $.ajax({
        url: '/GetDatewiseData/GetTotalInComponentDetails',
        type: 'GET',
        dataType: 'json',
        data: { startDate: startDate, endDate: endDate },
        success: function (data) {
            var rows = (data || []).map(function (item) {
                return {
                    component: item.f_Component_Desc || '',
                    qty1: parseToNumber(getFirstValue(item, ['MaterialInQuantity', 'materialInQuantity', 'f_Actual_InMaterial_Quantity'], 0)),
                    qty2: null
                };
            });
            renderDatewiseRows(rows);
        },
        error: function () { renderDatewiseError(); }
    });
}

function loadOutward() {
    $('#datewiseQtyHeader1').text('Out qty');
    $('#datewiseQtyHeader2').text('Rejected');
    $('#datewiseTotalsLabel').text('Total');
    var startDate = $('#txtFromDate').val();
    var endDate = $('#txtToDate').val();

    $.ajax({
        url: '/GetDatewiseData/GetTotalComponentDetails',
        type: 'GET',
        dataType: 'json',
        data: { startDate: startDate, endDate: endDate },
        success: function (data) {
            var rows = (data || []).map(function (item) {
                return {
                    component: item.f_Component_Desc || '',
                    qty1: parseToNumber(getFirstValue(item, ['MaterialOutQuantity', 'materialOutQuantity', 'f_OutMaterial_Quantity'], 0)),
                    qty2: parseToNumber(getFirstValue(item, ['MaterialRejQuantity', 'materialRejQuantity', 'f_RejectMaterial_Quantity'], 0))
                };
            });
            renderDatewiseRows(rows);
        },
        error: function () { renderDatewiseError(); }
    });
}

// Pending material per component as on the selected end date, sorted A-Z.
// The Download PDF button prints exactly these rows.
function loadPending() {
    $('#datewiseQtyHeader1').text('Pending qty');
    $('#datewiseQtyHeader2').text('');
    $('#datewiseTotalsLabel').text('Total');

    $.ajax({
        url: '/GetDatewiseData/GetPendingAsOf',
        type: 'GET',
        dataType: 'json',
        data: { endDate: $('#txtToDate').val() || '' },
        success: function (data) {
            var rows = [];
            (data || []).forEach(function (item) {
                var component = (item.f_Component_Desc || '').toString().trim();
                if (!component) return;
                rows.push({
                    component: component,
                    qty1: parseToNumber(getFirstValue(item, ['PendingMaterialQuantity', 'PendingQuantity', 'pendingQuantity', 'f_Pending_Quantity'], 0)),
                    qty2: null
                });
            });
            rows.sort(function (a, b) { return a.component.localeCompare(b.component); });
            renderDatewiseRows(rows);
        },
        error: function () { renderDatewiseError(); }
    });
}

// The 3-card strip is shown on every tab, so it's fetched independently of
// the table: Incoming and Outgoing for the chosen dates, Pending as on today.
function loadPeriodMetrics() {
    var startDate = $('#txtFromDate').val();
    var endDate = $('#txtToDate').val();

    $.ajax({
        url: '/GetDatewiseData/GetTotalInComponentDetails',
        type: 'GET',
        dataType: 'json',
        data: { startDate: startDate, endDate: endDate },
        success: function (data) {
            var totalIn = (data || []).reduce(function (sum, item) {
                return sum + parseToNumber(getFirstValue(item, ['MaterialInQuantity', 'materialInQuantity', 'f_Actual_InMaterial_Quantity'], 0));
            }, 0);
            $('#statInPeriod').text(formatNumber(totalIn));
        },
        error: function () { $('#statInPeriod').text('—'); }
    });

    $.ajax({
        url: '/GetDatewiseData/GetTotalComponentDetails',
        type: 'GET',
        dataType: 'json',
        data: { startDate: startDate, endDate: endDate },
        success: function (data) {
            var totalOut = 0, totalRej = 0, componentCount = 0;
            (data || []).forEach(function (item) {
                var out = parseToNumber(getFirstValue(item, ['MaterialOutQuantity', 'materialOutQuantity', 'f_OutMaterial_Quantity'], 0));
                var rej = parseToNumber(getFirstValue(item, ['MaterialRejQuantity', 'materialRejQuantity', 'f_RejectMaterial_Quantity'], 0));
                totalOut += out;
                totalRej += rej;
                if (out > 0 || rej > 0) componentCount++;
            });
            $('#statOutPeriod').text(formatNumber(totalOut));
            updatePageMeta(componentCount);
        },
        error: function () { $('#statOutPeriod').text('—'); }
    });

    loadRealPending();
}

// "30 Nov 2026" for the selected end date, or "today" when no range is set.
function pendingAsOfLabel() {
    var to = $('#txtToDate').val();
    return to ? JRControls.formatDisplayDate(JRControls.parseIsoDate(to)) : 'today';
}

// Pending material card = pending as on the selected end date, the same
// figure as the Pending tab total (and, when the end date is today or later,
// the same as the Chalan Process card). Not "in − out for the range", which
// mixed months: out entries in a range are often against older chalans.
function loadRealPending() {
    $('#statPendingAsOf').text('As on ' + pendingAsOfLabel());
    $.ajax({
        url: '/GetDatewiseData/GetPendingAsOf',
        type: 'GET',
        dataType: 'json',
        data: { endDate: $('#txtToDate').val() || '' },
        success: function (data) {
            var totalPending = (data || []).reduce(function (sum, item) {
                return sum + parseToNumber(getFirstValue(item, ['PendingMaterialQuantity', 'PendingQuantity', 'pendingQuantity', 'f_Pending_Quantity'], 0));
            }, 0);
            $('#statNetPending').text(formatNumber(totalPending));
        },
        error: function () { $('#statNetPending').text('—'); }
    });
}

function updatePageMeta(componentCount) {
    var fromDisplay = JRControls.formatDisplayDate(JRControls.parseIsoDate($('#txtFromDate').val()));
    var toDisplay = JRControls.formatDisplayDate(JRControls.parseIsoDate($('#txtToDate').val()));
    var parts = [];
    if (fromDisplay && toDisplay) parts.push(fromDisplay + ' — ' + toDisplay);
    parts.push(componentCount + ' component' + (componentCount === 1 ? '' : 's') + ' with activity');
    $('#datewisePageMeta').text(parts.join(' · '));
}

function renderDatewiseRows(rows) {
    lastDatewiseRows = rows;
    var tbody = $('#tblDatewiseResults tbody');
    tbody.empty();

    if (!rows.length) {
        tbody.html('<tr><td colspan="4" class="jr-table-empty">No data for this range.</td></tr>');
        $('#datewiseTotalsRow').prop('hidden', true);
        return;
    }

    var total1 = 0, total2 = 0;

    rows.forEach(function (row, index) {
        total1 += row.qty1;
        if (row.qty2 !== null) total2 += row.qty2;
        var $tr = $('<tr></tr>');
        $tr.append('<td class="jr-tabular">' + (index + 1) + '</td>');
        $tr.append($('<td class="jr-truncate"></td>').text(row.component));
        $tr.append('<td class="c-qty jr-text-right jr-tabular">' + formatNumber(row.qty1) + '</td>');
        // Rejected: always rendered, hidden by CSS except on the Out material
        // tab. It is the last column, so hiding it can't shift other columns.
        $tr.append('<td class="c-qty c-qty2 jr-text-right jr-tabular">' + (row.qty2 !== null ? formatNumber(row.qty2) : '') + '</td>');
        tbody.append($tr);
    });

    $('#datewiseTotal1').text(formatNumber(total1));
    $('#datewiseTotal2').text(rows[0].qty2 !== null ? formatNumber(total2) : '');
    $('#datewiseTotalsRow').prop('hidden', false);
}

function renderDatewiseError() {
    $('#tblDatewiseResults tbody').html('<tr><td colspan="4" class="jr-table-empty">Unable to load data.</td></tr>');
    $('#datewiseTotalsRow').prop('hidden', true);
    if (window.Swal) {
        Swal.fire({ icon: 'error', title: 'Error', text: 'Failed to fetch datewise data.', confirmButtonColor: 'red' });
    }
}

function normalizeKeyName(key) {
    return String(key || '')
        .toLowerCase()
        .replace(/[\s_]/g, '')
        .replace(/^f/, '');
}

// Pending Material Report — the original app's PDF (logo, title, underlined
// subtitle, date, grid, signature), plus a total row. Only the Pending tab
// offers a download.
async function downloadPendingPdf() {
    if (!window.jspdf || !window.jspdf.jsPDF) {
        console.error('jsPDF library is not available.');
        return;
    }

    var total = 0;
    var tableRows = lastDatewiseRows.map(function (row, index) {
        total += row.qty1;
        return [String(index + 1), row.component, formatNumber(row.qty1)];
    });

    if (activeDatewiseTab !== 'pending' || tableRows.length === 0) {
        if (window.Swal) {
            Swal.fire({ icon: 'warning', title: 'No Data', text: 'No pending material data to download.' });
        }
        return;
    }

    var jsPDF = window.jspdf.jsPDF;
    var doc = new jsPDF('p', 'mm', 'a4');
    var pageWidth = doc.internal.pageSize.getWidth();
    var pageHeight = doc.internal.pageSize.getHeight();

    var logoImageData = null;
    try {
        logoImageData = await loadImageAsDataUrl('/images/jr_logo.png');
    } catch (e) {
        console.warn('Unable to load logo image for pending PDF.', e);
    }

    if (logoImageData) {
        doc.addImage(logoImageData, 'PNG', 10, 6, 20, 20);
    }

    // Company name in the invoice's font (Spectral Bold, same red, slight
    // letter spacing) so the heading looks the same on every document.
    // Falls back to Times if the font file can't be loaded.
    var companyName = 'JAYRAJ INDUSTRIES';
    var brandFont = await loadBrandFont(doc);
    doc.setFont(brandFont ? 'Spectral' : 'times', 'bold');
    doc.setFontSize(brandFont ? 16 : 14);
    doc.setTextColor(193, 18, 31);
    var nameSpacing = brandFont ? 0.12 : 0;   // mm, ~0.02em like the invoice
    var nameWidth = doc.getTextWidth(companyName) + nameSpacing * (companyName.length - 1);
    doc.text(companyName, (pageWidth - nameWidth) / 2, 14, { charSpace: nameSpacing });
    doc.setTextColor(0, 0, 0);
    doc.setFont('times', 'bold');
    doc.setFontSize(12);
    doc.text('Pending Material Report', 105, 21, { align: 'center' });
    doc.setFont('times', 'normal');
    doc.setFontSize(10);
    var subtitle = 'Following materials pending in Jayraj Industries';
    var subtitleY = 28;
    var subtitleX = pageWidth / 2;
    var subtitleWidth = doc.getTextWidth(subtitle);
    doc.text(subtitle, subtitleX, subtitleY, { align: 'center' });
    doc.setLineWidth(0.25);
    doc.line(subtitleX - (subtitleWidth / 2), subtitleY + 1.2, subtitleX + (subtitleWidth / 2), subtitleY + 1.2);

    doc.setFont('times', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(0, 0, 0);
    // Same as the original app: the PDF date is the "To" date of the date
    // range on the page (end of the month by default), not today's date.
    var toDateRaw = $('#txtToDate').val() || '';
    doc.text('Date: ' + (toDateRaw ? formatPdfDate(toDateRaw) : '-'), pageWidth - 14, 14, { align: 'right' });

    doc.autoTable({
        startY: 38,
        head: [['Sr.No', 'Material code & Description', 'Pending Material']],
        body: tableRows,
        foot: [['', 'Total', formatNumber(total)]],
        showFoot: 'lastPage',
        theme: 'grid',
        styles: { font: 'times', fontSize: 10, cellPadding: 2.5, halign: 'center', valign: 'middle' },
        headStyles: { fillColor: [255, 255, 255], textColor: [0, 0, 0], lineColor: [0, 0, 0], lineWidth: 0.2 },
        bodyStyles: { textColor: [0, 0, 0], lineColor: [0, 0, 0], lineWidth: 0.2 },
        footStyles: { fillColor: [245, 245, 245], textColor: [0, 0, 0], fontStyle: 'bold', lineColor: [0, 0, 0], lineWidth: 0.2 },
        columnStyles: {
            0: { halign: 'center', cellWidth: 18 },
            1: { halign: 'left', cellWidth: 120 },
            2: { halign: 'center', cellWidth: 40 }
        },
        didParseCell: function (data) {
            if (data.section === 'foot' && data.column.index === 1) data.cell.styles.halign = 'right';
        }
    });

    var finalY = doc.lastAutoTable && doc.lastAutoTable.finalY ? doc.lastAutoTable.finalY : 32;
    // The signature block needs ~40mm: start a new page rather than overlap the table.
    if (finalY + 40 > pageHeight) {
        doc.addPage();
        finalY = 20;
    }
    var signHeaderY = finalY + 12;
    var signImageY = signHeaderY + 4;
    var signNameY = signImageY + 22;
    var signRoleY = signNameY + 5;
    var rightMarginX = pageWidth - 14;
    var signImageWidth = 42;
    var signImageHeight = 16;
    var signImageX = rightMarginX - signImageWidth;
    var signTextX = signImageX + 1;
    var signImageData = null;

    try {
        signImageData = await loadImageAsDataUrl('/images/abhi_dada-sign-original.png');
    } catch (e) {
        console.warn('Unable to load signature image for pending PDF.', e);
        if (window.Swal) {
            await Swal.fire({
                icon: 'warning',
                title: 'Signature Not Loaded',
                text: 'Signature image could not be loaded. PDF will be generated without it.',
                confirmButtonColor: '#f0a500'
            });
        }
    }

    doc.setFont('times', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(193, 18, 31);
    doc.text('For JAYRAJ INDUSTRIES', signTextX, signHeaderY, { align: 'left' });
    doc.setTextColor(0, 0, 0);

    if (signImageData) {
        doc.addImage(signImageData, 'PNG', signImageX, signImageY, signImageWidth, signImageHeight);
    }

    doc.setFontSize(9);
    doc.text('( Abhishek R. Desale )', signTextX, signNameY, { align: 'left' });
    doc.setFont('times', 'normal');
    doc.text('Authorised Signatory', signTextX, signRoleY, { align: 'left' });

    doc.save('Pending_Material_As_On_' + (toDateRaw ? formatPdfDate(toDateRaw) : 'Today') + '.pdf');
}

function formatPdfDate(dateText) {
    if (!dateText) return '';
    var dt = new Date(dateText + 'T00:00:00');
    if (isNaN(dt.getTime())) return dateText;
    var day = ('0' + dt.getDate()).slice(-2);
    var month = dt.toLocaleString('en-IN', { month: 'short' });
    var year = dt.getFullYear();
    return day + '-' + month + '-' + year;
}

// Embed Spectral Bold (the invoice heading font, wwwroot/fonts, SIL OFL) in
// the PDF. Returns true when it is ready to use.
var brandFontBase64 = null;
async function loadBrandFont(doc) {
    try {
        if (!brandFontBase64) {
            var response = await fetch('/fonts/Spectral-Bold.ttf');
            if (!response.ok) throw new Error('HTTP ' + response.status);
            var bytes = new Uint8Array(await response.arrayBuffer());
            var binary = '';
            for (var i = 0; i < bytes.length; i += 0x8000) {
                binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
            }
            brandFontBase64 = btoa(binary);
        }
        doc.addFileToVFS('Spectral-Bold.ttf', brandFontBase64);
        doc.addFont('Spectral-Bold.ttf', 'Spectral', 'bold');
        return true;
    } catch (e) {
        console.warn('Unable to load the brand font for the pending PDF; using Times.', e);
        return false;
    }
}

function loadImageAsDataUrl(src) {
    return new Promise(function (resolve, reject) {
        var img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = function () {
            try {
                var canvas = document.createElement('canvas');
                canvas.width = img.naturalWidth || img.width;
                canvas.height = img.naturalHeight || img.height;
                var ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0);
                resolve(canvas.toDataURL('image/png'));
            } catch (err) {
                reject(err);
            }
        };
        img.onerror = function (err) { reject(err); };
        img.src = src;
    });
}

function getFirstValue(item, keys, defaultValue) {
    if (!item) return defaultValue;

    for (var i = 0; i < keys.length; i++) {
        var directKey = keys[i];
        if (item[directKey] !== undefined && item[directKey] !== null && item[directKey] !== '') {
            return item[directKey];
        }
    }

    var expected = keys.map(function (k) { return normalizeKeyName(k); });
    for (var prop in item) {
        if (!Object.prototype.hasOwnProperty.call(item, prop)) continue;
        var normalizedProp = normalizeKeyName(prop);
        if (expected.indexOf(normalizedProp) !== -1) {
            var value = item[prop];
            if (value !== undefined && value !== null && value !== '') {
                return value;
            }
        }
    }

    return defaultValue;
}

function formatNumber(value) {
    var n = parseToNumber(value);
    return n.toLocaleString('en-IN');   // 1,04,330 — same as the other screens
}

function parseToNumber(value) {
    var raw = value;
    if (typeof raw === 'string') {
        raw = raw.replace(/,/g, '').trim();
    }
    var n = Number(raw);
    if (!isFinite(n)) n = 0;
    return n;
}

function setCurrentMonthDates(fromDateId, toDateId) {
    var today = new Date();
    var firstDay = new Date(today.getFullYear(), today.getMonth(), 1);
    var lastDay = new Date(today.getFullYear(), today.getMonth() + 1, 0);

    var formatDate = function (date) {
        var day = ('0' + date.getDate()).slice(-2);
        var month = ('0' + (date.getMonth() + 1)).slice(-2);
        return date.getFullYear() + '-' + month + '-' + day;
    };

    document.getElementById(fromDateId).value = formatDate(firstDay);
    document.getElementById(fromDateId).dispatchEvent(new Event('change'));
    document.getElementById(toDateId).value = formatDate(lastDay);
    document.getElementById(toDateId).dispatchEvent(new Event('change'));
}
