// Injected into the app page during recording. Draws the cursor, captions, key badges, highlights,
// menus and full-screen cards. Nothing here takes pointer events.
(() => {
  if (window.__rec) return;
  const css = `
  #rec-root{position:fixed;inset:0;pointer-events:none;z-index:2147483647;font-family:Inter,"Segoe UI",system-ui,sans-serif}
  #rec-cursor{position:absolute;left:0;top:0;width:22px;height:22px;transform:translate(-3px,-2px);filter:drop-shadow(0 2px 3px rgba(0,0,0,.35))}
  #rec-ring{position:absolute;border-radius:50%;border:3px solid #6366f1;background:rgba(99,102,241,.18);opacity:0}
  #rec-cap{position:absolute;left:50%;bottom:28px;transform:translateX(-50%);max-width:74%;padding:11px 22px;border-radius:12px;
    background:rgba(17,19,28,.86);color:#fff;font-size:19px;line-height:1.38;font-weight:500;text-align:center;letter-spacing:.1px;
    box-shadow:0 8px 28px rgba(0,0,0,.28);opacity:0}
  #rec-keys{position:absolute;right:34px;bottom:34px;display:flex;gap:8px;align-items:center;opacity:0}
  #rec-keys kbd{min-width:38px;height:38px;padding:0 11px;display:inline-flex;align-items:center;justify-content:center;border-radius:10px;
    background:#fff;color:#1e1b4b;font:600 17px Inter,"Segoe UI",sans-serif;border:1px solid #c7c9d9;box-shadow:0 3px 0 #b4b7cc,0 8px 20px rgba(0,0,0,.25)}
  #rec-keys span{color:#fff;font-weight:700;font-size:18px;text-shadow:0 1px 3px rgba(0,0,0,.6)}
  #rec-spot{position:absolute;border-radius:10px;border:3px solid #6366f1;box-shadow:0 0 0 4px rgba(99,102,241,.25),0 0 24px rgba(99,102,241,.45);opacity:0}
  #rec-label{position:absolute;padding:5px 11px;border-radius:8px;background:#4f46e5;color:#fff;font-size:15px;font-weight:600;white-space:nowrap;opacity:0;box-shadow:0 6px 16px rgba(0,0,0,.25)}
  #rec-menu{position:absolute;min-width:160px;padding:5px;border-radius:9px;background:#fff;border:1px solid #d4d6e2;box-shadow:0 12px 30px rgba(0,0,0,.22);display:none;color:#1f2430;font-size:14px}
  #rec-menu div{padding:7px 12px;border-radius:6px}
  #rec-menu div.on{background:#4f46e5;color:#fff}
  #rec-card{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;opacity:0;
    background:radial-gradient(1200px 700px at 20% 10%,#4338ca 0%,#312e81 45%,#141233 100%);color:#fff;text-align:center}
  #rec-card .logo{width:80px;height:80px;margin-bottom:26px}
  #rec-card .step{font-size:18px;font-weight:600;letter-spacing:3px;text-transform:uppercase;color:#c7d2fe;margin-bottom:12px}
  #rec-card h1{font-size:50px;margin:0 0 14px;font-weight:700;letter-spacing:-.5px}
  #rec-card p{font-size:21px;margin:0;color:#e0e7ff;max-width:900px;line-height:1.5}
  #rec-card ul{list-style:none;padding:0;margin:26px 0 0;display:grid;grid-template-columns:auto auto;gap:12px 60px;text-align:left;font-size:19px;color:#e0e7ff}
  #rec-card ul li b{color:#fff;display:inline-block;min-width:34px}
  #rec-card .keys{display:grid;grid-template-columns:repeat(3,auto);gap:12px 40px;margin-top:26px;text-align:left;font-size:17px;color:#e0e7ff}
  #rec-card .keys kbd{display:inline-block;min-width:30px;padding:4px 10px;margin-right:12px;border-radius:7px;background:#fff;color:#1e1b4b;font:600 17px Inter,"Segoe UI",sans-serif;text-align:center;box-shadow:0 2px 0 #a5b4fc}
  #rec-card .foot{position:absolute;bottom:40px;font-size:16px;color:#a5b4fc}
  `;
  const root = document.createElement("div");
  root.id = "rec-root";
  root.innerHTML = `<style>${css}</style><div id="rec-spot"></div><div id="rec-label"></div><div id="rec-menu"></div>
    <div id="rec-ring"></div><div id="rec-card"></div><div id="rec-cap"></div><div id="rec-keys"></div>
    <svg id="rec-cursor" viewBox="0 0 26 26"><path d="M3 2 L3 21 L8.2 16.4 L11.6 24 L15 22.5 L11.7 15 L19 15 Z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
  const $ = (id) => root.querySelector(id);
  const logo = `<svg class="logo" viewBox="0 0 64 64"><rect width="64" height="64" rx="15" fill="#6366f1"/><path d="M18 26v-8h8M38 18h8v8M46 38v8h-8M26 46h-8v-8" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/><rect x="26" y="26" width="12" height="12" rx="2.5" fill="#fff"/></svg>`;

  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    if (r.bottom < 0 || r.right < 0 || r.top > innerHeight || r.left > innerWidth) return false;
    const s = getComputedStyle(el);
    return s.visibility !== "hidden" && s.display !== "none" && s.opacity !== "0";
  };
  const txt = (el) => (el.innerText || el.value || "").replace(/\s+/g, " ").trim();
  const same = (el, t) => txt(el).toLowerCase() === t.toLowerCase() || (el.textContent || "").replace(/\s+/g, " ").trim().toLowerCase() === t.toLowerCase();
  function find(q) {
    if (typeof q === "string") q = { text: q };
    let scope = document;
    if (q.within) {
      const w = find(q.within);
      if (!w) return null;
      scope = w.el;
    }
    let cands = [];
    if (q.sel) cands = [...scope.querySelectorAll(q.sel)];
    else if (q.field) {
      const f = [...scope.querySelectorAll("label.field")].find((l) => (l.querySelector("span")?.innerText || "").trim() === q.field);
      if (f) cands = [f.querySelector("input,select,textarea")].filter(Boolean);
    } else {
      cands = [...scope.querySelectorAll("button,a,input,select,textarea,[role=button],label,li,td,th,h1,h2,h3,b,span,div,small,.card")];
      if (q.label) cands = cands.filter((e) => e.getAttribute("aria-label") === q.label || e.getAttribute("title") === q.label);
      else if (q.ph) cands = cands.filter((e) => e.getAttribute("placeholder") === q.ph);
      else if (q.text) {
        const exact = cands.filter((e) => same(e, q.text));
        cands = exact.length ? exact : cands.filter((e) => txt(e).startsWith(q.text) && txt(e).length < q.text.length + 40);
        // prefer the innermost clickable element
        const clickable = cands.filter((e) => e.matches("button,a,input,select,textarea,[role=button],label"));
        if (clickable.length) cands = clickable;
        cands = cands.filter((e) => !cands.some((o) => o !== e && e.contains(o)));
      }
    }
    cands = cands.filter((e) => !root.contains(e) && (q.offscreen ? e.getClientRects().length > 0 : visible(e)));
    const el = cands[q.nth || 0];
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { el, x: r.left + r.width / 2, y: r.top + r.height / 2, left: r.left, top: r.top, width: r.width, height: r.height };
  }

  window.__rec = {
    ensure() {
      if (!document.body.contains(root)) document.body.appendChild(root);
      return true;
    },
    find(q) {
      const f = find(q);
      if (!f) return null;
      const { el, ...rest } = f;
      return rest;
    },
    cursor(x, y, show = true) {
      const c = $("#rec-cursor");
      c.style.left = x + "px";
      c.style.top = y + "px";
      c.style.display = show ? "" : "none";
    },
    ring(x, y, p) {
      const r = $("#rec-ring");
      const size = 14 + p * 40;
      Object.assign(r.style, { left: x - size / 2 + "px", top: y - size / 2 + "px", width: size + "px", height: size + "px", opacity: p >= 1 ? 0 : String(0.9 * (1 - p)) });
    },
    caption(t) {
      const c = $("#rec-cap");
      c.textContent = t || "";
      c.style.opacity = t ? "1" : "0";
    },
    keys(list, op = 1) {
      const k = $("#rec-keys");
      k.innerHTML = (list || []).map((x, i) => (i ? "<span>+</span>" : "") + `<kbd>${x}</kbd>`).join("");
      k.style.opacity = list ? String(op) : "0";
    },
    spot(rect, op = 1, label = "", pad = 6) {
      const s = $("#rec-spot"), l = $("#rec-label");
      if (!rect) { s.style.opacity = "0"; l.style.opacity = "0"; return; }
      Object.assign(s.style, { left: rect.left - pad + "px", top: rect.top - pad + "px", width: rect.width + pad * 2 + "px", height: rect.height + pad * 2 + "px", opacity: String(op) });
      if (label) {
        l.textContent = label;
        const below = rect.top + rect.height + pad + 44 < innerHeight;
        Object.assign(l.style, { left: Math.max(8, Math.min(innerWidth - 260, rect.left - pad)) + "px", top: (below ? rect.top + rect.height + pad + 8 : rect.top - pad - 38) + "px", opacity: String(op) });
      } else l.style.opacity = "0";
    },
    menu(rect, options, on) {
      const m = $("#rec-menu");
      if (!rect) { m.style.display = "none"; return; }
      m.innerHTML = options.map((o, i) => `<div class="${i === on ? "on" : ""}">${o}</div>`).join("");
      Object.assign(m.style, { display: "block", left: rect.left + "px", top: rect.top + rect.height + 4 + "px", minWidth: rect.width + "px" });
    },
    card(kind, data, op) {
      const c = $("#rec-card");
      if (kind) {
        const step = data.step ? `<div class="step">${data.step}</div>` : "";
        const sub = data.sub ? `<p>${data.sub}</p>` : "";
        const list = data.list ? `<ul>${data.list.map((x, i) => `<li><b>${i + 1}.</b> ${x}</li>`).join("")}</ul>` : "";
        const keys = data.keys ? `<div class="keys">${data.keys.map(([k, d]) => `<div><kbd>${k}</kbd>${d}</div>`).join("")}</div>` : "";
        const foot = data.foot ? `<div class="foot">${data.foot}</div>` : "";
        c.innerHTML = (data.logo ? logo : "") + step + `<h1>${data.title}</h1>` + sub + list + keys + foot;
      }
      c.style.opacity = String(op);
    },
    setValue(q, value) {
      const f = find(q);
      if (!f) return false;
      const el = f.el;
      const proto = el.tagName === "SELECT" ? HTMLSelectElement.prototype : el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
      // one event each: a second "change" on a select can undo what the first one triggered
      if (el.tagName !== "SELECT") el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    },
    options(q) {
      const f = find(q);
      return f && f.el.tagName === "SELECT" ? [...f.el.options].map((o) => [o.value, o.text]) : null;
    },
    scrollInto(q) {
      const f = find({ ...(typeof q === "string" ? { text: q } : q), offscreen: true });
      if (f) f.el.scrollIntoView({ block: "center" });
      return !!f;
    },
  };
})();
