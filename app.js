const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pad = n => String(n).padStart(2, "0");
const dkey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const LOCALES = { ar: "ar-u-nu-latn", fr: "fr", en: "en" };
const load = (k, fallback) => { try { return JSON.parse(localStorage.getItem(k)) ?? fallback; } catch { return fallback; } };
const save = () => localStorage.setItem("mine", JSON.stringify(S.mine));

const DEFAULT_CFG = { name: "Booking Platform", services: ["Consultation"], start: 9, end: 17, closed: [5], days_ahead: 14 };

const S = {
  cfg: null, tab: "book", svc: null, day: null, hour: null, taken: [], done: null,
  mine: load("mine", []), user: null, admin: [],
  lang: "en", langs: {}
};

// ---------- Fun: mascot, friendly headline, confetti ----------
const FUN = {
  ar: { h: "سنّك يناديك! 🦷", s: "احجز موعدك في 4 خطوات، ولا تقلق، سنكون لطفاء جدًا.", ok: "ابتسامتك محجوزة! 🎉" },
  fr: { h: "Votre dent vous appelle ! 🦷", s: "Réservez en 4 étapes. Promis, on sera doux.", ok: "Votre sourire est réservé ! 🎉" },
  en: { h: "Your tooth is calling! 🦷", s: "Book in 4 easy steps. We promise to be gentle.", ok: "Your smile is booked! 🎉" }
};
const fun = () => FUN[S.lang] || FUN.en;
function react(cls, ms = 700) {
  const m = $(".mascot"); if (!m) return;
  m.classList.remove(cls); void m.getBoundingClientRect(); m.classList.add(cls);
  setTimeout(() => m.classList.remove(cls), ms);
}
function syncHero() { // headline only on the booking screen (not on the success screen)
  const hero = $("#hero"); if (!hero) return;
  const show = S.tab === "book" && !S.done && !!S.cfg && !!document.querySelector("#tabs button");
  hero.hidden = !show;
  if (show) hero.innerHTML = `<b>${esc(fun().h)}</b><span>${esc(fun().s)}</span>`;
}
function party() {
  const card = $(".done");
  if (card && !card.querySelector(".fun")) card.insertAdjacentHTML("afterbegin", `<p class="fun">${esc(fun().ok)}</p>`);
  react("cheer");
  if (matchMedia("(prefers-reduced-motion:reduce)").matches) return;
  const colors = ["#ff9f45", "#0a7a78", "#ff8fa3", "#ffd166", "#7ee0d3"];
  for (let i = 0; i < 36; i++) {
    const c = document.createElement("i");
    c.className = "confetti";
    c.style.cssText = `left:${Math.random() * 100}vw;background:${colors[i % colors.length]};--d:${1.6 + Math.random() * 1.4}s;--x:${Math.random() * 120 - 60}px;--r:${Math.random() * 720}deg`;
    document.body.appendChild(c);
    setTimeout(() => c.remove(), 3200);
  }
}
document.addEventListener("click", e => { if (e.target.closest(".chip:not(:disabled)")) react("wink", 500); });

// ---------- Supabase ----------
const CONF = window.APP_CONFIG || {};
const configured = !!(CONF.SUPABASE_URL && CONF.SUPABASE_ANON_KEY && !CONF.SUPABASE_URL.includes("YOUR-PROJECT") && !CONF.SUPABASE_ANON_KEY.includes("YOUR-ANON"));
const sb = configured && window.supabase ? window.supabase.createClient(CONF.SUPABASE_URL, CONF.SUPABASE_ANON_KEY) : null;

// Postgres functions raise short codes (slot_taken, bad_phone...) which are mapped to translated messages.
async function rpc(fn, args) {
  if (!sb) throw new Error("not_configured");
  const { data, error } = await sb.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data;
}

const t = k => S.langs[S.lang]?.[k] ?? k;
const fmt = (opts, d) => new Intl.DateTimeFormat(LOCALES[S.lang], opts).format(d);
const fmtDay = k => { const [y, m, d] = k.split("-").map(Number); return fmt({ weekday: "long", day: "numeric", month: "long" }, new Date(y, m - 1, d)); };
const weekday = i => fmt({ weekday: "long" }, new Date(2024, 0, 7 + i));
const when = (day, hour) => `${fmtDay(day)} ${t("at")} ${pad(hour)}:00`;
const errText = e => S.langs[S.lang]?.["err_" + e.message] ?? t("err_network");

function toast(text) {
  const el = $("#toast");
  el.textContent = text;
  el.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.remove("show"), 3500);
}
const run = async fn => { try { await fn(); } catch (e) { console.error(e); toast(errText(e)); } };

function openDays() {
  const out = [], now = new Date();
  for (let i = 0; i <= S.cfg.days_ahead; i++) {
    const d = new Date();
    d.setDate(d.getDate() + i);
    if (S.cfg.closed.includes(d.getDay())) continue;
    // skip today when no hour is left to book
    if (i === 0 && now.getHours() >= S.cfg.end - 1) continue;
    out.push(d);
  }
  return out;
}
const hoursList = () => Array.from({ length: S.cfg.end - S.cfg.start }, (_, i) => S.cfg.start + i);
const loadSlots = async () => { S.taken = S.day ? (await rpc("taken_slots", { p_day: S.day })) || [] : []; };

// Keeps what the visitor typed when the page re-renders (day/service/hour changes).
async function keepInputs(fn) {
  const name = $("#nm")?.value, phone = $("#ph")?.value;
  await fn();
  if ($("#nm")) { $("#nm").value = name || ""; $("#ph").value = phone || ""; }
}

function render() {
  $("#brand").textContent = S.cfg.name;
  document.title = S.cfg.name;
  const tabs = [["book", "tab_book"], ["mine", "tab_mine"], ["admin", "tab_admin"]];
  $("#tabs").innerHTML = tabs.map(([k, key]) => `<button data-t="${k}" class="${S.tab === k ? "on" : ""}">${t(key)}</button>`).join("");
  $("#tabs").onclick = e => { const tab = e.target.dataset.t; if (tab) { S.tab = tab; S.done = null; refresh(); } };
  $("#app").onclick = null;
  ({ book: viewBook, mine: viewMine, admin: viewAdmin })[S.tab]();
  syncHero();
}

const refresh = () => run(async () => {
  if (S.tab === "book") await loadSlots();
  if (S.tab === "admin" && S.user) await loadAdmin();
  render();
});

function viewBook() {
  if (S.done) {
    const b = S.done;
    $("#app").innerHTML = `<section class="done"><h2>${t("confirmed")}</h2><p>${esc(b.service)} — ${when(b.day, b.hour)}</p>
      <p>${t("code")}: <b>${esc(b.code)}</b></p>
      <button class="btn" id="ics">${t("add_cal")}</button><button class="btn alt" id="again">${t("book_another")}</button></section>`;
    $("#ics").onclick = () => ics(b);
    $("#again").onclick = () => { S.done = null; refresh(); };
    party();
    return;
  }
  const now = new Date(), today = dkey(now);
  const chips = (items, active) => items.map(([v, label, off]) =>
    `<button class="chip" aria-pressed="${String(v) === String(active)}" data-v="${esc(v)}" ${off ? "disabled" : ""}>${esc(label)}</button>`).join("");
  $("#app").innerHTML = `<div class="grid"><div>
    <section><h2>${t("service")}</h2><div class="chips" id="svc">${chips(S.cfg.services.map(s => [s, s]), S.svc)}</div></section>
    <section><h2>${t("day")}</h2><div class="chips days" id="days">${chips(openDays().map(d => [dkey(d), fmt({ weekday: "long", day: "numeric", month: "long" }, d)]), S.day)}</div></section>
    <section><h2>${t("time")}</h2><div class="hours" id="hrs">${chips(hoursList().map(h => [h, pad(h) + ":00", S.taken.includes(h) || (S.day === today && h <= now.getHours())]), S.hour)}</div></section>
    </div><div class="side"><section><h2>${t("details")}</h2>
      <label for="nm">${t("name")}</label><input id="nm" autocomplete="name" maxlength="60">
      <label for="ph">${t("phone")}</label><input id="ph" type="tel" inputmode="tel" autocomplete="tel" dir="ltr">
      <p class="sum">${S.hour === null ? t("pick_time") : `${esc(S.svc)} — ${when(S.day, S.hour)}`}</p>
      <button class="btn" id="go" ${S.hour === null ? "disabled" : ""}>${t("confirm")}</button></section></div></div>`;
  $("#svc").onclick = e => { const v = e.target.dataset.v; if (v) { S.svc = v; keepInputs(render); } };
  $("#days").onclick = e => { const v = e.target.dataset.v; if (v) { S.day = v; S.hour = null; keepInputs(refresh); } };
  $("#hrs").onclick = e => { const v = e.target.dataset.v; if (v) { S.hour = +v; keepInputs(render); } };
  $("#go").onclick = () => run(async () => {
    const b = await rpc("create_booking", { p_service: S.svc, p_day: S.day, p_hour: S.hour, p_name: $("#nm").value, p_phone: $("#ph").value });
    S.mine.push(b);
    save();
    S.done = b;
    S.hour = null;
    render();
  });
}

function viewMine() {
  const today = dkey(new Date());
  const list = S.mine.filter(b => b.day >= today).sort((a, b) => (`${a.day}${pad(a.hour)}` < `${b.day}${pad(b.hour)}` ? -1 : 1));
  $("#app").innerHTML = `<section>${list.length ? list.map(b => `<div class="row"><div>${esc(b.service)}<small>${when(b.day, b.hour)} · ${esc(b.code)}</small></div>
    <div class="acts"><button data-ics="${esc(b.code)}">${t("cal")}</button><button class="del" data-del="${esc(b.code)}">${t("cancel")}</button></div></div>`).join("")
    : `<p class="empty">${t("none_mine")}</p>`}</section>`;
  $("#app").onclick = e => {
    const del = e.target.dataset.del, cal = e.target.dataset.ics;
    if (cal) ics(S.mine.find(b => b.code === cal));
    if (del && confirm(t("cancel_q"))) run(async () => {
      try { await rpc("cancel_booking", { p_code: del }); }
      catch (err) { if (err.message !== "not_found") throw err; }
      S.mine = S.mine.filter(b => b.code !== del);
      save();
      toast(t("cancelled"));
      render();
    });
  };
}

async function loadAdmin() {
  // Being signed in is not enough: the account must be listed in the `admins` table.
  if (!(await rpc("is_admin"))) {
    await sb.auth.signOut();
    S.user = null;
    throw new Error("unauthorized");
  }
  const { data, error } = await sb.from("bookings").select("id,code,service,day,hour,name,phone")
    .gte("day", dkey(new Date())).order("day").order("hour");
  if (error) throw new Error(error.message);
  S.admin = data;
}

function viewAdmin() {
  if (!S.user) {
    $("#app").innerHTML = `<section><h2>${t("admin_login")}</h2>
      <label for="em">${t("email")}</label><input id="em" type="email" autocomplete="username" dir="ltr">
      <label for="pw">${t("password")}</label><input id="pw" type="password" autocomplete="current-password">
      <button class="btn" id="in">${t("login")}</button></section>`;
    $("#in").onclick = () => run(async () => {
      if (!sb) throw new Error("not_configured");
      const { data, error } = await sb.auth.signInWithPassword({ email: $("#em").value.trim(), password: $("#pw").value });
      if (error) throw new Error("bad_login");
      S.user = data.user;
      refresh();
    });
    return;
  }
  const c = S.cfg, today = dkey(new Date());
  $("#app").innerHTML = `<div class="grid"><section><h2>${t("upcoming")} (${S.admin.length}) — ${t("today")}: ${S.admin.filter(b => b.day === today).length}</h2>
    ${S.admin.length ? S.admin.map(b => `<div class="row"><div>${esc(b.name)} — ${esc(b.service)}<small>${when(b.day, b.hour)} · <a href="tel:${esc(b.phone)}" dir="ltr">${esc(b.phone)}</a></small></div>
      <div class="acts"><button class="del" data-id="${b.id}">${t("cancel")}</button></div></div>`).join("") : `<p class="empty">${t("none_admin")}</p>`}</section>
    <section><h2>${t("settings")}</h2>
      <label for="cn">${t("biz")}</label><input id="cn" value="${esc(c.name)}">
      <label for="cs">${t("services")}</label><input id="cs" value="${esc(c.services.join(", "))}">
      <div class="two"><div><label for="c1">${t("start")}</label><input id="c1" type="number" min="0" max="23" value="${c.start}"></div>
      <div><label for="c2">${t("end")}</label><input id="c2" type="number" min="1" max="24" value="${c.end}"></div></div>
      <label for="c3">${t("days_ahead")}</label><input id="c3" type="number" min="1" max="90" value="${c.days_ahead}">
      <label>${t("closed_days")}</label><div class="chips" id="cl">${[0, 1, 2, 3, 4, 5, 6].map(i => `<button class="chip" aria-pressed="${c.closed.includes(i)}" data-d="${i}">${weekday(i)}</button>`).join("")}</div>
      <button class="btn" id="sv">${t("save")}</button><button class="btn alt" id="out">${t("logout")}</button></section></div>`;
  $("#cl").onclick = e => { if (e.target.dataset.d) e.target.setAttribute("aria-pressed", e.target.getAttribute("aria-pressed") !== "true"); };
  $("#app").onclick = e => {
    const id = e.target.dataset.id;
    if (id && confirm(t("cancel_q"))) run(async () => {
      const { error } = await sb.from("bookings").delete().eq("id", id);
      if (error) throw new Error(error.message);
      toast(t("cancelled"));
      refresh();
    });
  };
  $("#out").onclick = () => run(async () => { await sb.auth.signOut(); S.user = null; render(); });
  $("#sv").onclick = () => run(async () => {
    const closed = [...document.querySelectorAll("#cl [aria-pressed=true]")].map(b => +b.dataset.d);
    S.cfg = { ...DEFAULT_CFG, ...(await rpc("admin_save_config", { p_cfg: {
      name: $("#cn").value.trim() || c.name,
      services: $("#cs").value.split(",").map(x => x.trim()).filter(Boolean),
      start: +$("#c1").value, end: +$("#c2").value, closed, days_ahead: +$("#c3").value } })) };
    toast(t("saved"));
    S.day = null;
    S.svc = null;
    init();
  });
}

function ics(b) {
  const p = b.day.replace(/-/g, "");
  const [y, m, d] = b.day.split("-").map(Number);
  const end = new Date(y, m - 1, d, b.hour + 1); // handles 23:00 → next day 00:00
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", `UID:${b.code}@booking`,
    `DTSTAMP:${new Date().toISOString().replace(/[-:]|\.\d+/g, "")}`,
    `DTSTART:${p}T${pad(b.hour)}0000`, `DTEND:${dkey(end).replace(/-/g, "")}T${pad(end.getHours())}0000`,
    `SUMMARY:${b.service}`, "END:VEVENT", "END:VCALENDAR"];
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([lines.join("\r\n")], { type: "text/calendar" }));
  a.download = "appointment.ics";
  a.click();
}

function setLang(lang) {
  S.lang = lang;
  localStorage.setItem("lang", lang);
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
  $("#lang").value = lang;
  if (S.cfg) render();
}

async function init() {
  await run(async () => {
    if (!Object.keys(S.langs).length) {
      for (const l of Object.keys(LOCALES)) S.langs[l] = await (await fetch(`locales/${l}.json`)).json();
      $("#lang").innerHTML = Object.keys(LOCALES).map(l => `<option value="${l}">${esc(S.langs[l]._name)}</option>`).join("");
      $("#lang").onchange = e => setLang(e.target.value);
    }
    const saved = localStorage.getItem("lang") || navigator.language.slice(0, 2);
    const lang = saved in LOCALES ? saved : "en";
    if (!sb) { // Supabase not set up yet: show a clear message instead of a broken page
      const first = !S.cfg;
      if (first) setLang(lang);
      S.cfg = DEFAULT_CFG;
      $("#brand").textContent = DEFAULT_CFG.name;
      $("#tabs").innerHTML = "";
      $("#app").innerHTML = `<section class="done"><p>${t("err_not_configured")}</p></section>`;
      syncHero();
      return;
    }
    S.cfg = { ...DEFAULT_CFG, ...(await rpc("get_config")) };
    if (!S.user) S.user = (await sb.auth.getSession()).data.session?.user ?? null;
    setLang(lang);
    S.svc = S.svc && S.cfg.services.includes(S.svc) ? S.svc : S.cfg.services[0];
    const days = openDays();
    S.day = S.day || (days.length ? dkey(days[0]) : null);
    await loadSlots();
    render();
  });
}

init();
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
