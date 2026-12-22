(() => {
  "use strict";

  const CONFIG = {
    proPurchaseUrl: "https://booth.pm/",
    freeRowLimit: 30,
    freeInvoiceLimit: 5,
  };

  const state = {
    isPro: false,
    headers: [],
    rows: [],
    fileName: "sample.csv",
  };

  // --- Shared pure utilities (also exported for Node unit tests) ---
  function normalizeInvoiceInput(raw) {
    return String(raw || "")
      .replace(/[Ａ-Ｚａ-ｚ０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
      .replace(/[\s\-ー－]/g, "")
      .toUpperCase();
  }

  function calcCorporateCheckDigit(base12) {
    let oddSum = 0;
    let evenSum = 0;
    for (let i = 0; i < 12; i++) {
      const digit = Number(base12[11 - i]);
      const posFromRight = i + 1;
      if (posFromRight % 2 === 1) oddSum += digit;
      else evenSum += digit;
    }
    return 9 - ((oddSum + evenSum * 2) % 9);
  }

  function validateInvoiceNumber(raw) {
    const norm = normalizeInvoiceInput(raw);
    const digitsOnly = norm.startsWith("T") ? norm.slice(1) : norm;
    if (!/^\d{13}$/.test(digitsOnly)) {
      return {
        input: raw,
        normalized: norm,
        valid: false,
        reason: `桁数エラー（数字${digitsOnly.replace(/\D/g, "").length}桁。T+数字13桁が必要）`,
      };
    }
    const givenCheck = Number(digitsOnly[0]);
    const expectedCheck = calcCorporateCheckDigit(digitsOnly.slice(1));
    const ok = givenCheck === expectedCheck;
    return {
      input: raw,
      normalized: `T${digitsOnly}`,
      valid: ok,
      reason: ok
        ? "形式・チェックデジット整合"
        : `検査用数字不一致（先頭${givenCheck} / 計算値${expectedCheck}）`,
    };
  }

  function parseNumberSafe(val) {
    const cleaned = String(val || "")
      .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
      .replace(/[－ー]/g, "-")
      .replace(/[¥￥,，\s円]/g, "");
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : 0;
  }

  function normalizeDate(val) {
    const s = String(val || "")
      .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
      .trim()
      .replace(/[年月]/g, "/")
      .replace(/日/g, "")
      .replace(/\./g, "/")
      .replace(/-/g, "/");
    const m = s.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})/);
    if (!m) return s;
    return `${m[1]}/${m[2].padStart(2, "0")}/${m[3].padStart(2, "0")}`;
  }

  function parseCsvText(text) {
    const rows = [];
    let row = [];
    let cur = "";
    let inQuotes = false;
    const src = String(text || "").replace(/^\uFEFF/, "");
    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (inQuotes) {
        if (ch === '"' && src[i + 1] === '"') {
          cur += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          cur += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ",") {
        row.push(cur);
        cur = "";
      } else if (ch === "\n") {
        row.push(cur);
        if (row.some((c) => c.trim() !== "")) rows.push(row);
        row = [];
        cur = "";
      } else if (ch !== "\r") {
        cur += ch;
      }
    }
    row.push(cur);
    if (row.some((c) => c.trim() !== "")) rows.push(row);
    return rows;
  }

  function escapeCsvCell(val) {
    const s = String(val ?? "");
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  // Node.js unit-test export
  if (typeof module !== "undefined" && module.exports) {
    module.exports = { calcCorporateCheckDigit, validateInvoiceNumber, parseNumberSafe, normalizeDate, parseCsvText };
    return;
  }

  // --- Browser UI ---
  const el = {
    proDemoToggle: document.getElementById("proDemoToggle"),
    tabCsv: document.getElementById("tabCsv"),
    tabInvoice: document.getElementById("tabInvoice"),
    panelCsv: document.getElementById("panelCsv"),
    panelInvoice: document.getElementById("panelInvoice"),
    dropzone: document.getElementById("dropzone"),
    csvFileInput: document.getElementById("csvFileInput"),
    loadSampleBtn: document.getElementById("loadSampleBtn"),
    encodingSelect: document.getElementById("encodingSelect"),
    targetFormat: document.getElementById("targetFormat"),
    colDate: document.getElementById("colDate"),
    colAmount: document.getElementById("colAmount"),
    colFee: document.getElementById("colFee"),
    colDesc: document.getElementById("colDesc"),
    accountSales: document.getElementById("accountSales"),
    accountFee: document.getElementById("accountFee"),
    exportCsvBtn: document.getElementById("exportCsvBtn"),
    summaryStrip: document.getElementById("summaryStrip"),
    previewHead: document.getElementById("previewHead"),
    previewBody: document.getElementById("previewBody"),
    invoiceInput: document.getElementById("invoiceInput"),
    checkInvoiceBtn: document.getElementById("checkInvoiceBtn"),
    exportInvoiceBtn: document.getElementById("exportInvoiceBtn"),
    invoiceBody: document.getElementById("invoiceBody"),
    toast: document.getElementById("toast"),
  };

  let toastTimer = null;
  function showToast(msg) {
    el.toast.textContent = msg;
    el.toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.remove("show"), 2600);
  }

  function downloadText(content, filename, addBom = true) {
    const payload = addBom ? "\uFEFF" + content : content;
    const blob = new Blob([payload], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function populateSelects() {
    const selects = [el.colDate, el.colAmount, el.colFee, el.colDesc];
    selects.forEach((sel) => {
      sel.innerHTML = "";
      if (sel === el.colFee) {
        const noneOpt = document.createElement("option");
        noneOpt.value = "-1";
        noneOpt.textContent = "（なし）";
        sel.appendChild(noneOpt);
      }
      state.headers.forEach((h, idx) => {
        const opt = document.createElement("option");
        opt.value = String(idx);
        opt.textContent = h || `列${idx + 1}`;
        sel.appendChild(opt);
      });
    });

    const pick = (keywords, fallback) => {
      const i = state.headers.findIndex((h) => keywords.some((k) => h.includes(k)));
      return i >= 0 ? String(i) : String(fallback);
    };
    el.colDate.value = pick(["日", "date", "Date"], 0);
    el.colAmount.value = pick(["金額", "売上", "合計", "小計", "amount"], Math.min(1, state.headers.length - 1));
    const feeIdx = state.headers.findIndex((h) => ["手数料", "fee", "Fee"].some((k) => h.includes(k)));
    el.colFee.value = feeIdx >= 0 ? String(feeIdx) : "-1";
    el.colDesc.value = pick(["摘要", "商品", "内容", "メモ", "取引先"], Math.min(2, state.headers.length - 1));
  }

  function buildConvertedRecords() {
    const dIdx = Number(el.colDate.value);
    const aIdx = Number(el.colAmount.value);
    const fIdx = Number(el.colFee.value);
    const mIdx = Number(el.colDesc.value);
    const salesAcct = el.accountSales.value.trim() || "売上高";
    const feeAcct = el.accountFee.value.trim() || "支払手数料";

    const rawRecords = [];
    let totalSales = 0;
    let totalFees = 0;
    for (const r of state.rows) {
      const date = normalizeDate(r[dIdx]);
      const amount = parseNumberSafe(r[aIdx]);
      const fee = fIdx >= 0 ? parseNumberSafe(r[fIdx]) : 0;
      const desc = String(r[mIdx] || "").trim();
      if (!date && amount === 0 && !desc) continue;
      totalSales += amount;
      totalFees += fee;
      rawRecords.push({ date, side: "収入", account: salesAcct, amount, desc });
      if (fee > 0) {
        rawRecords.push({ date, side: "支出", account: feeAcct, amount: fee, desc: `${desc}（手数料）` });
      }
    }
    return { rawRecords, totalSales, totalFees, count: state.rows.length };
  }

  function renderCsvPreview() {
    const { rawRecords, totalSales, totalFees, count } = buildConvertedRecords();
    const limit = state.isPro ? rawRecords.length : Math.min(rawRecords.length, CONFIG.freeRowLimit);
    const visible = rawRecords.slice(0, limit);

    el.summaryStrip.innerHTML = `
      <div class="stat"><div class="stat-label">読込行数</div><div class="stat-value">${count} 件</div></div>
      <div class="stat"><div class="stat-label">売上合計</div><div class="stat-value">¥${totalSales.toLocaleString()}</div></div>
      <div class="stat"><div class="stat-label">手数料合計</div><div class="stat-value">¥${totalFees.toLocaleString()}</div></div>
      <div class="stat"><div class="stat-label">差引受取見込</div><div class="stat-value">¥${(totalSales - totalFees).toLocaleString()}</div></div>
    `;

    el.previewHead.innerHTML = `<tr><th>日付</th><th>区分</th><th>勘定科目</th><th>金額</th><th>摘要</th></tr>`;
    el.previewBody.innerHTML = visible
      .map(
        (r) => `<tr>
          <td>${r.date}</td>
          <td>${r.side}</td>
          <td>${r.account}</td>
          <td class="num">¥${r.amount.toLocaleString()}</td>
          <td>${r.desc}</td>
        </tr>`
      )
      .join("");
  }

  function exportConvertedCsv() {
    const { rawRecords } = buildConvertedRecords();
    if (!rawRecords.length) {
      showToast("先にCSVを読み込んでください");
      return;
    }
    const format = el.targetFormat.value;
    if (format !== "freee" && !state.isPro) {
      showToast("マネーフォワード／弥生形式はPro版（買い切り）で解放されます");
      return;
    }
    const exportRows = state.isPro ? rawRecords : rawRecords.slice(0, CONFIG.freeRowLimit);
    let csv = "";
    if (format === "freee") {
      csv = [
        ["収支区分", "発生日", "勘定科目", "金額", "備考"],
        ...exportRows.map((r) => [r.side, r.date, r.account, r.amount, r.desc]),
      ]
        .map((row) => row.map(escapeCsvCell).join(","))
        .join("\r\n");
    } else if (format === "mf") {
      csv = [
        ["取引日", "借方勘定科目", "借方金額(円)", "貸方勘定科目", "貸方金額(円)", "摘要"],
        ...exportRows.map((r) =>
          r.side === "収入"
            ? [r.date, "売掛金", r.amount, r.account, r.amount, r.desc]
            : [r.date, r.account, r.amount, "売掛金", r.amount, r.desc]
        ),
      ]
        .map((row) => row.map(escapeCsvCell).join(","))
        .join("\r\n");
    } else {
      // Yayoi-style simplified journal import draft
      csv = exportRows
        .map((r) =>
          r.side === "収入"
            ? ["2000", r.date, "売掛金", r.amount, r.account, r.amount, r.desc]
            : ["2000", r.date, r.account, r.amount, "売掛金", r.amount, r.desc]
        )
        .map((row) => row.map(escapeCsvCell).join(","))
        .join("\r\n");
    }
    downloadText(csv, `chobobridge_${format}_${exportRows.length}rows.csv`, true);
    showToast(`${exportRows.length}行をCSVで書き出しました`);
  }

  async function loadCsvFile(file) {
    const buf = await file.arrayBuffer();
    const enc = el.encodingSelect.value === "sjis" ? "shift_jis" : "utf-8";
    const text = new TextDecoder(enc).decode(buf);
    const parsed = parseCsvText(text);
    if (parsed.length < 2) {
      showToast("有効なCSV行が見つかりませんでした");
      return;
    }
    state.fileName = file.name;
    state.headers = parsed[0];
    state.rows = parsed.slice(1);
    populateSelects();
    renderCsvPreview();
    showToast(`${file.name}（${state.rows.length}行）を読み込みました`);
  }

  function loadSampleCsv() {
    state.headers = ["注文日時", "商品名", "売上金額", "サービス手数料"];
    state.rows = [
      ["2026-12-03", "デジタル素材集 Vol.1", "¥1,500", "106"],
      ["2026-12-08", "テンプレートパック", "¥980", "77"],
      ["2026-12-15", "KijiFrame Pro", "¥980", "77"],
      ["2026-12-20", "解説PDFセット", "¥2,400", "156"],
    ];
    populateSelects();
    renderCsvPreview();
    showToast("サンプル売上データを読み込みました");
  }

  let lastInvoiceResults = [];
  function runInvoiceCheck() {
    const lines = el.invoiceInput.value
      .split(/[\r\n,]+/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (!lines.length) {
      showToast("T番号を1行ずつ入力してください");
      return;
    }
    const limited = state.isPro ? lines : lines.slice(0, CONFIG.freeInvoiceLimit);
    lastInvoiceResults = limited.map(validateInvoiceNumber);
    el.invoiceBody.innerHTML = lastInvoiceResults
      .map(
        (r) => `<tr>
          <td class="mono">${r.input}</td>
          <td class="mono">${r.normalized}</td>
          <td><span class="${r.valid ? "status-ok" : "status-ng"}">${r.valid ? "OK" : "要確認"}</span></td>
          <td>${r.reason}</td>
        </tr>`
      )
      .join("");
    if (!state.isPro && lines.length > CONFIG.freeInvoiceLimit) {
      showToast(`無料版は先頭${CONFIG.freeInvoiceLimit}件まで検算します（Pro版は無制限）`);
    } else {
      showToast(`${limited.length}件を検算しました`);
    }
  }

  // Events
  el.tabCsv.addEventListener("click", () => {
    el.tabCsv.classList.add("active");
    el.tabInvoice.classList.remove("active");
    el.panelCsv.classList.remove("panel-hidden");
    el.panelInvoice.classList.add("panel-hidden");
  });
  el.tabInvoice.addEventListener("click", () => {
    el.tabInvoice.classList.add("active");
    el.tabCsv.classList.remove("active");
    el.panelInvoice.classList.remove("panel-hidden");
    el.panelCsv.classList.add("panel-hidden");
  });

  el.proDemoToggle.addEventListener("change", (e) => {
    state.isPro = e.target.checked;
    renderCsvPreview();
    showToast(state.isPro ? "Pro検証モードをONにしました" : "無料版モードに戻しました");
  });

  el.dropzone.addEventListener("click", () => el.csvFileInput.click());
  el.dropzone.addEventListener("dragover", (e) => {
    e.preventDefault();
    el.dropzone.classList.add("dragover");
  });
  el.dropzone.addEventListener("dragleave", () => el.dropzone.classList.remove("dragover"));
  el.dropzone.addEventListener("drop", (e) => {
    e.preventDefault();
    el.dropzone.classList.remove("dragover");
    const file = e.dataTransfer.files?.[0];
    if (file) loadCsvFile(file);
  });
  el.csvFileInput.addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (file) loadCsvFile(file);
  });
  el.loadSampleBtn.addEventListener("click", loadSampleCsv);
  [el.colDate, el.colAmount, el.colFee, el.colDesc, el.accountSales, el.accountFee].forEach((node) =>
    node.addEventListener("change", renderCsvPreview)
  );
  el.exportCsvBtn.addEventListener("click", exportConvertedCsv);

  el.checkInvoiceBtn.addEventListener("click", runInvoiceCheck);
  el.exportInvoiceBtn.addEventListener("click", () => {
    if (!lastInvoiceResults.length) runInvoiceCheck();
    if (!lastInvoiceResults.length) return;
    if (!state.isPro) {
      showToast("検算結果CSV出力はPro版（買い切り）に含まれます");
      return;
    }
    const csv = [
      ["入力値", "正規化後", "判定", "詳細"],
      ...lastInvoiceResults.map((r) => [r.input, r.normalized, r.valid ? "OK" : "要確認", r.reason]),
    ]
      .map((row) => row.map(escapeCsvCell).join(","))
      .join("\r\n");
    downloadText(csv, "chobobridge_invoice_check.csv", true);
  });

  // Init with sample data
  loadSampleCsv();
  el.invoiceInput.value = "T8700110005901\nT8326405515335\nT1234567890123";
  runInvoiceCheck();
})();
