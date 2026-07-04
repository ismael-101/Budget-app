import React, { useState, useEffect, useCallback, useRef } from "react";
import {
  Camera, Plus, X, Check, Loader2, Settings, ChevronRight, ChevronLeft,
  Trash2, Utensils, Bus, ShoppingBag, FileText, Film, HeartPulse, MoreHorizontal,
} from "lucide-react";

const CATEGORIES = [
  { id: "food", label: "طعام ومطاعم", color: "#0F6B5C", Icon: Utensils },
  { id: "transport", label: "مواصلات", color: "#2B6CB0", Icon: Bus },
  { id: "shopping", label: "تسوق", color: "#C1441E", Icon: ShoppingBag },
  { id: "bills", label: "فواتير", color: "#946200", Icon: FileText },
  { id: "entertainment", label: "ترفيه", color: "#7C3AED", Icon: Film },
  { id: "health", label: "صحة", color: "#B91C56", Icon: HeartPulse },
  { id: "other", label: "أخرى", color: "#57534E", Icon: MoreHorizontal },
];

const catById = (id) => CATEGORIES.find((c) => c.id === id) || CATEGORIES[CATEGORIES.length - 1];

function monthKey(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function fmtMoney(n, currency) {
  const num = Number(n) || 0;
  return `${num.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;
}
function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result.split(",")[1]);
    r.onerror = () => reject(new Error("read failed"));
    r.readAsDataURL(file);
  });
}

const EXTRACT_PROMPT = `أنت أداة تستخرج بيانات من صورة إيصال شراء (فاتورة). أجب فقط بكائن JSON صالح، بدون أي نص إضافي وبدون علامات markdown، بهذا الشكل بالضبط:
{"merchant": string أو null, "date": "YYYY-MM-DD" أو null, "total": number, "currency": string أو null, "category": واحدة من ["food","transport","shopping","bills","entertainment","health","other"], "items": [{"name": string, "price": number}]}
إذا تعذر تحديد قيمة استخدم null (للنصوص)، أو 0 (للمجموع)، أو [] (للعناصر). لا تكتب أي شرح خارج JSON.`;

export default function BudgetApp() {
  const [monthDate, setMonthDate] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const [budget, setBudget] = useState(0);
  const [expenses, setExpenses] = useState([]);
  const [currency, setCurrency] = useState("$");
  const [loaded, setLoaded] = useState(false);

  const [showAdd, setShowAdd] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showReceiptReview, setShowReceiptReview] = useState(false);
  const [receiptDraft, setReceiptDraft] = useState(null);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState(null);

  const fileInputRef = useRef(null);
  const key = monthKey(monthDate);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoaded(false);
      let b = 0;
      let e = [];
      try {
        const r = await window.storage.get(`budget:${key}`, false);
        if (r) b = Number(r.value) || 0;
      } catch (_) {}
      try {
        const r = await window.storage.get(`expenses:${key}`, false);
        if (r) e = JSON.parse(r.value);
      } catch (_) {}
      if (!cancelled) {
        setBudget(b);
        setExpenses(e);
        setLoaded(true);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [key]);

  useEffect(() => {
    async function loadCurrency() {
      try {
        const r = await window.storage.get("settings:currency", false);
        if (r) setCurrency(r.value);
      } catch (_) {}
    }
    loadCurrency();
  }, []);

  const saveExpenses = useCallback(
    async (list) => {
      setExpenses(list);
      try {
        await window.storage.set(`expenses:${key}`, JSON.stringify(list), false);
      } catch (_) {}
    },
    [key]
  );

  const saveBudget = useCallback(
    async (val) => {
      setBudget(val);
      try {
        await window.storage.set(`budget:${key}`, String(val), false);
      } catch (_) {}
    },
    [key]
  );

  const saveCurrency = useCallback(async (val) => {
    setCurrency(val);
    try {
      await window.storage.set("settings:currency", val, false);
    } catch (_) {}
  }, []);

  function addExpense(exp) {
    const list = [{ ...exp, id: String(Date.now()) + Math.random().toString(36).slice(2, 6) }, ...expenses];
    saveExpenses(list);
  }
  function deleteExpense(id) {
    saveExpenses(expenses.filter((e) => e.id !== id));
  }

  function shiftMonth(delta) {
    setMonthDate((d) => new Date(d.getFullYear(), d.getMonth() + delta, 1));
  }

  const totalSpent = expenses.reduce((s, e) => s + (Number(e.amount) || 0), 0);
  const remaining = budget - totalSpent;
  const pctUsed = budget > 0 ? Math.min(100, (totalSpent / budget) * 100) : 0;
  const overBudget = budget > 0 && totalSpent > budget;
  const ringColor = overBudget ? "var(--danger)" : pctUsed > 85 ? "var(--warn)" : "var(--accent)";

  const catTotals = CATEGORIES.map((c) => ({
    ...c,
    total: expenses.filter((e) => e.category === c.id).reduce((s, e) => s + (Number(e.amount) || 0), 0),
  })).filter((c) => c.total > 0).sort((a, b) => b.total - a.total);

  const monthLabel = monthDate.toLocaleDateString("ar", { month: "long", year: "numeric" });

  async function handleReceiptFile(file) {
    setScanError(null);
    setScanning(true);
    try {
      const base64 = await fileToBase64(file);
      const mediaType = file.type || "image/jpeg";
      const resp = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "claude-sonnet-4-6",
          max_tokens: 1000,
          system: EXTRACT_PROMPT,
          messages: [
            {
              role: "user",
              content: [
                { type: "image", source: { type: "base64", media_type: mediaType, data: base64 } },
                { type: "text", text: "استخرج بيانات هذا الإيصال." },
              ],
            },
          ],
        }),
      });
      const data = await resp.json();
      const textBlock = (data.content || []).find((b) => b.type === "text");
      if (!textBlock) throw new Error("no text");
      let clean = textBlock.text.trim();
      clean = clean.replace(/^```json/i, "").replace(/^```/, "").replace(/```$/, "").trim();
      const parsed = JSON.parse(clean);
      const validCat = CATEGORIES.some((c) => c.id === parsed.category) ? parsed.category : "other";
      setReceiptDraft({
        merchant: parsed.merchant || "",
        date: parsed.date && /^\d{4}-\d{2}-\d{2}$/.test(parsed.date) ? parsed.date : todayISO(),
        amount: Number(parsed.total) || 0,
        category: validCat,
        items: Array.isArray(parsed.items) ? parsed.items : [],
      });
      setShowReceiptReview(true);
    } catch (err) {
      setScanError("تعذّرت قراءة الإيصال. حاول بصورة أوضح أو أدخل العملية يدويًا.");
    } finally {
      setScanning(false);
    }
  }

  return (
    <div dir="rtl" className="app-root">
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Cairo:wght@600;700;800&family=IBM+Plex+Sans+Arabic:wght@400;500;600;700&display=swap');

        :root {
          --bg: #EDEAE3;
          --paper: #FFFFFF;
          --ink: #232220;
          --ink-soft: #6b6560;
          --accent: #0F6B5C;
          --warn: #946200;
          --danger: #C1441E;
          --line: #DAD5CC;
        }
        * { box-sizing: border-box; }
        .app-root {
          font-family: 'IBM Plex Sans Arabic', Tahoma, Arial, sans-serif;
          background: var(--bg);
          color: var(--ink);
          min-height: 100vh;
          max-width: 460px;
          margin: 0 auto;
          padding: 18px 16px 100px;
          position: relative;
        }
        .disp { font-family: 'Cairo', Tahoma, sans-serif; }
        .num { font-variant-numeric: tabular-nums; direction: ltr; unicode-bidi: plaintext; }

        .header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 16px; }
        .header h1 { font-size: 20px; font-weight: 800; margin: 0; }
        .icon-btn {
          background: var(--paper); border: 1px solid var(--line); border-radius: 10px;
          width: 38px; height: 38px; display: flex; align-items: center; justify-content: center;
          color: var(--ink); cursor: pointer;
        }
        .icon-btn:active { transform: scale(0.95); }

        .month-nav { display: flex; align-items: center; justify-content: center; gap: 10px; margin-bottom: 18px; }
        .month-nav span { font-weight: 700; font-size: 15px; min-width: 140px; text-align: center; }
        .month-nav button { background: none; border: none; color: var(--ink-soft); cursor: pointer; padding: 4px; }

        .receipt-card {
          background: var(--paper);
          border-radius: 4px 4px 0 0;
          padding: 22px 20px 26px;
          position: relative;
          box-shadow: 0 6px 18px rgba(35,34,32,0.08);
          margin-bottom: 22px;
        }
        .receipt-card::after {
          content: '';
          position: absolute; left: 0; right: 0; bottom: -13px; height: 14px;
          background:
            linear-gradient(-45deg, var(--bg) 8px, transparent 0),
            linear-gradient(45deg, var(--bg) 8px, transparent 0);
          background-size: 16px 16px;
          background-position: left bottom;
          background-repeat: repeat-x;
        }
        .receipt-title { font-size: 12px; letter-spacing: 1px; color: var(--ink-soft); margin-bottom: 4px; }
        .receipt-dashed { border-top: 1.5px dashed var(--line); margin: 14px 0; }

        .balance-row { display: flex; align-items: center; gap: 18px; }
        .ring-wrap { position: relative; width: 92px; height: 92px; flex-shrink: 0; }
        .ring-wrap svg { transform: rotate(-90deg); }
        .ring-center { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; font-size: 15px; font-weight: 800; }
        .balance-figures { flex: 1; }
        .balance-figures .label { font-size: 12px; color: var(--ink-soft); margin-bottom: 2px; }
        .balance-figures .amount { font-size: 24px; font-weight: 800; margin-bottom: 8px; }
        .balance-figures .sub { font-size: 12px; color: var(--ink-soft); }
        .over { color: var(--danger); }

        .barcode { display: flex; gap: 2px; align-items: flex-end; height: 22px; margin-top: 16px; opacity: 0.55; }
        .barcode div { background: var(--ink); width: 2px; }

        .actions-row { display: flex; gap: 10px; margin-bottom: 20px; }
        .action-btn {
          flex: 1; display: flex; align-items: center; justify-content: center; gap: 8px;
          padding: 13px; border-radius: 10px; border: none; font-weight: 700; font-size: 14px;
          cursor: pointer; font-family: inherit;
        }
        .action-btn.primary { background: var(--ink); color: var(--paper); }
        .action-btn.secondary { background: var(--paper); color: var(--ink); border: 1px solid var(--line); }
        .action-btn:active { transform: scale(0.97); }

        .section-title { font-size: 13px; font-weight: 700; color: var(--ink-soft); margin: 22px 0 10px; }

        .cat-row { display: flex; align-items: center; gap: 10px; padding: 9px 0; border-bottom: 1px dashed var(--line); }
        .cat-row:last-child { border-bottom: none; }
        .cat-dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
        .cat-name { flex: 1; font-size: 14px; }
        .cat-amount { font-size: 14px; font-weight: 700; }

        .tx-item { background: var(--paper); border-radius: 10px; padding: 12px 14px; margin-bottom: 8px; display: flex; align-items: center; gap: 12px; }
        .tx-icon { width: 36px; height: 36px; border-radius: 8px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; color: #fff; }
        .tx-mid { flex: 1; min-width: 0; }
        .tx-merchant { font-size: 14px; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .tx-meta { font-size: 12px; color: var(--ink-soft); }
        .tx-amount { font-size: 14px; font-weight: 800; white-space: nowrap; }
        .tx-del { background: none; border: none; color: var(--ink-soft); cursor: pointer; padding: 4px; flex-shrink: 0; }

        .empty-state { text-align: center; padding: 30px 10px; color: var(--ink-soft); font-size: 14px; line-height: 1.7; }

        .fab {
          position: fixed; bottom: 24px; left: 50%; transform: translateX(-50%);
          max-width: 460px; width: calc(100% - 32px);
          background: var(--paper); border-radius: 14px; padding: 4px;
          box-shadow: 0 10px 30px rgba(35,34,32,0.18);
          display: none;
        }

        .sheet-overlay {
          position: fixed; inset: 0; background: rgba(35,34,32,0.45);
          display: flex; align-items: flex-end; justify-content: center; z-index: 50;
        }
        .sheet {
          background: var(--bg); width: 100%; max-width: 460px; border-radius: 18px 18px 0 0;
          padding: 18px 18px 26px; max-height: 88vh; overflow-y: auto;
        }
        .sheet-header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 16px; }
        .sheet-header h2 { font-size: 17px; font-weight: 800; margin: 0; }

        .field { margin-bottom: 14px; }
        .field label { display: block; font-size: 12px; font-weight: 700; color: var(--ink-soft); margin-bottom: 6px; }
        .field input, .field select {
          width: 100%; padding: 11px 12px; border-radius: 9px; border: 1px solid var(--line);
          background: var(--paper); font-family: inherit; font-size: 14px; color: var(--ink);
        }
        .field input:focus, .field select:focus { outline: 2px solid var(--ink); outline-offset: 1px; }

        .chip-row { display: flex; flex-wrap: wrap; gap: 8px; }
        .chip {
          display: flex; align-items: center; gap: 6px; padding: 8px 12px; border-radius: 20px;
          border: 1.5px solid var(--line); background: var(--paper); font-size: 13px; cursor: pointer; font-family: inherit;
        }
        .chip.active { border-color: var(--ink); background: var(--ink); color: var(--paper); }

        .sheet-submit {
          width: 100%; padding: 14px; border-radius: 10px; border: none; background: var(--ink);
          color: var(--paper); font-weight: 700; font-size: 15px; margin-top: 6px; cursor: pointer; font-family: inherit;
        }
        .sheet-submit:disabled { opacity: 0.5; }

        .scan-error { background: #fdecea; color: var(--danger); font-size: 13px; padding: 10px 12px; border-radius: 8px; margin-bottom: 12px; }

        .loading-overlay {
          position: fixed; inset: 0; background: rgba(237,234,227,0.92); z-index: 60;
          display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px;
        }
        .spin { animation: spin 1s linear infinite; }
        @keyframes spin { to { transform: rotate(360deg); } }

        .items-preview { font-size: 12px; color: var(--ink-soft); margin-top: 4px; }
      `}</style>

      <div className="header">
        <h1 className="disp">ميزانية شهرية</h1>
        <button className="icon-btn" onClick={() => setShowSettings(true)} aria-label="الإعدادات">
          <Settings size={18} />
        </button>
      </div>

      <div className="month-nav">
        <button onClick={() => shiftMonth(1)} aria-label="الشهر التالي"><ChevronRight size={20} /></button>
        <span className="disp">{monthLabel}</span>
        <button onClick={() => shiftMonth(-1)} aria-label="الشهر السابق"><ChevronLeft size={20} /></button>
      </div>

      <div className="receipt-card">
        <div className="receipt-title">كشف حساب الشهر</div>
        <div className="balance-row">
          <div className="ring-wrap">
            <svg width="92" height="92" viewBox="0 0 92 92">
              <circle cx="46" cy="46" r="38" fill="none" stroke="var(--bg)" strokeWidth="9" />
              <circle
                cx="46" cy="46" r="38" fill="none" stroke={ringColor} strokeWidth="9"
                strokeDasharray={`${2 * Math.PI * 38}`}
                strokeDashoffset={`${2 * Math.PI * 38 * (1 - pctUsed / 100)}`}
                strokeLinecap="round"
              />
            </svg>
            <div className="ring-center num">{Math.round(pctUsed)}%</div>
          </div>
          <div className="balance-figures">
            <div className="label">{overBudget ? "تجاوزت الميزانية بمقدار" : "المتبقي من الميزانية"}</div>
            <div className={`amount num ${overBudget ? "over" : ""}`}>
              {fmtMoney(Math.abs(remaining), currency)}
            </div>
            <div className="sub num">
              أُنفق {fmtMoney(totalSpent, currency)} من {fmtMoney(budget, currency)}
            </div>
          </div>
        </div>
        <div className="receipt-dashed" />
        <div className="barcode">
          {Array.from({ length: 38 }).map((_, i) => (
            <div key={i} style={{ height: `${8 + ((i * 37) % 14)}px` }} />
          ))}
        </div>
      </div>

      <div className="actions-row">
        <button className="action-btn primary" onClick={() => setShowAdd(true)}>
          <Plus size={17} /> إضافة يدوي
        </button>
        <button
          className="action-btn secondary"
          onClick={() => fileInputRef.current && fileInputRef.current.click()}
        >
          <Camera size={17} /> مسح إيصال
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          style={{ display: "none" }}
          onChange={(e) => {
            const f = e.target.files && e.target.files[0];
            if (f) handleReceiptFile(f);
            e.target.value = "";
          }}
        />
      </div>

      {scanError && <div className="scan-error">{scanError}</div>}

      {catTotals.length > 0 && (
        <>
          <div className="section-title">التصنيفات</div>
          <div className="receipt-card" style={{ paddingBottom: 16 }}>
            {catTotals.map((c) => (
              <div className="cat-row" key={c.id}>
                <span className="cat-dot" style={{ background: c.color }} />
                <span className="cat-name">{c.label}</span>
                <span className="cat-amount num">{fmtMoney(c.total, currency)}</span>
              </div>
            ))}
          </div>
        </>
      )}

      <div className="section-title">العمليات</div>
      {expenses.length === 0 ? (
        <div className="empty-state">
          لا توجد عمليات بعد لهذا الشهر.
          <br />
          أضف عملية يدويًا أو امسح صورة إيصال لبدء التتبع.
        </div>
      ) : (
        expenses.map((e) => {
          const c = catById(e.category);
          return (
            <div className="tx-item" key={e.id}>
              <div className="tx-icon" style={{ background: c.color }}>
                <c.Icon size={17} />
              </div>
              <div className="tx-mid">
                <div className="tx-merchant">{e.merchant || c.label}</div>
                <div className="tx-meta num">{e.date} · {c.label}</div>
              </div>
              <div className="tx-amount num">{fmtMoney(e.amount, currency)}</div>
              <button className="tx-del" onClick={() => deleteExpense(e.id)} aria-label="حذف">
                <Trash2 size={16} />
              </button>
            </div>
          );
        })
      )}

      {showAdd && (
        <ExpenseSheet
          currency={currency}
          onClose={() => setShowAdd(false)}
          onSubmit={(exp) => {
            addExpense(exp);
            setShowAdd(false);
          }}
        />
      )}

      {showReceiptReview && receiptDraft && (
        <ExpenseSheet
          currency={currency}
          title="تأكيد بيانات الإيصال"
          initial={receiptDraft}
          submitLabel="إضافة العملية"
          extra={
            receiptDraft.items.length > 0 && (
              <div className="items-preview">
                {receiptDraft.items.slice(0, 6).map((it, i) => (
                  <div key={i}>{it.name} — {fmtMoney(it.price, currency)}</div>
                ))}
              </div>
            )
          }
          onClose={() => {
            setShowReceiptReview(false);
            setReceiptDraft(null);
          }}
          onSubmit={(exp) => {
            addExpense(exp);
            setShowReceiptReview(false);
            setReceiptDraft(null);
          }}
        />
      )}

      {showSettings && (
        <div className="sheet-overlay" onClick={() => setShowSettings(false)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-header">
              <h2>الإعدادات</h2>
              <button className="icon-btn" onClick={() => setShowSettings(false)}><X size={18} /></button>
            </div>
            <div className="field">
              <label>الميزانية الشهرية</label>
              <input
                type="number"
                inputMode="decimal"
                value={budget || ""}
                onChange={(e) => saveBudget(Number(e.target.value) || 0)}
                placeholder="0.00"
              />
            </div>
            <div className="field">
              <label>رمز العملة</label>
              <input
                type="text"
                value={currency}
                onChange={(e) => saveCurrency(e.target.value)}
                placeholder="$"
              />
            </div>
          </div>
        </div>
      )}

      {scanning && (
        <div className="loading-overlay">
          <Loader2 size={30} className="spin" />
          <div>جارٍ قراءة الإيصال…</div>
        </div>
      )}
    </div>
  );
}

function ExpenseSheet({ currency, onClose, onSubmit, title = "إضافة عملية", initial, submitLabel = "إضافة", extra }) {
  const [merchant, setMerchant] = useState(initial ? initial.merchant : "");
  const [amount, setAmount] = useState(initial ? initial.amount : "");
  const [date, setDate] = useState(initial ? initial.date : todayISO());
  const [category, setCategory] = useState(initial ? initial.category : "food");

  const valid = Number(amount) > 0 && date;

  return (
    <div className="sheet-overlay" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-header">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose}><X size={18} /></button>
        </div>

        <div className="field">
          <label>المبلغ ({currency})</label>
          <input
            type="number"
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="0.00"
          />
        </div>

        <div className="field">
          <label>المتجر / الوصف</label>
          <input type="text" value={merchant} onChange={(e) => setMerchant(e.target.value)} placeholder="مثال: سوبر ماركت" />
        </div>

        <div className="field">
          <label>التاريخ</label>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>

        <div className="field">
          <label>التصنيف</label>
          <div className="chip-row">
            {CATEGORIES.map((c) => (
              <button
                key={c.id}
                type="button"
                className={`chip ${category === c.id ? "active" : ""}`}
                onClick={() => setCategory(c.id)}
              >
                <c.Icon size={14} /> {c.label}
              </button>
            ))}
          </div>
        </div>

        {extra}

        <button
          className="sheet-submit"
          disabled={!valid}
          onClick={() =>
            onSubmit({ merchant: merchant.trim(), amount: Number(amount), date, category })
          }
        >
          {submitLabel}
        </button>
      </div>
    </div>
  );
}
