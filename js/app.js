/* الأرجوان لاختبار تطبيقات غوغل (نسخة PWA مستقلة)
 * بيانات محلية فقط حالياً (localStorage). هيكل جاهز لربط خادم لاحقاً: كل
 * الوصول للبيانات يمر عبر Store، ويمكن استبداله بواجهة خادم بلا تغيير الواجهة.
 * بلا أي بيانات وهمية: القاعدة تبدأ فارغة، والأعضاء يسجلون ويضيفون تطبيقاتهم بأنفسهم.
 */
"use strict";

/* ---------- أدوات ---------- */
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const todayStr = (d = new Date()) => d.toISOString().slice(0, 10);
const fmtDate = s => { try { return new Date(s).toLocaleDateString("ar-IQ"); } catch { return s; } };
const fmtDT = s => { try { return new Date(s).toLocaleString("ar-IQ"); } catch { return s; } };

async function sha256(str) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
}

/* ---------- التخزين المحلي ---------- */
const LS = {
  read(key, fallback) {
    try { const v = localStorage.getItem("gpt_" + key); return v == null ? fallback : JSON.parse(v); }
    catch { return fallback; }
  },
  write(key, val) { try { localStorage.setItem("gpt_" + key, JSON.stringify(val)); } catch {} },
  del(key) { localStorage.removeItem("gpt_" + key); }
};

const Store = {
  users:    () => LS.read("users", []),
  saveUsers: u => LS.write("users", u),
  apps:     () => LS.read("apps", []),
  saveApps: a => LS.write("apps", a),
  checks:   () => LS.read("checks", []),
  saveChecks: c => LS.write("checks", c),
  skips:    () => LS.read("skips", []),
  saveSkips: s => LS.write("skips", s),
  invites:  () => LS.read("invites", []),
  saveInvites: v => LS.write("invites", v),
  messages: () => LS.read("messages", []),
  saveMessages: m => LS.write("messages", m),
  notifs:   () => LS.read("notifs", []),
  saveNotifs: n => LS.write("notifs", n),
  session:  () => LS.read("session", null),
  saveSession: s => s ? LS.write("session", s) : LS.del("session"),
  meta:     () => LS.read("meta", {}),
  saveMeta: m => LS.write("meta", m)
};

/* ---------- رابط مجموعة واتساب للمختبرين ---------- */
const WHATSAPP_GROUP_URL = "https://chat.whatsapp.com/GMc6xRAzrjEFX9XhAJW7k8?s=cl&p=a&iam=2";
function whatsappGroupUrl() { return (window.GPT_CONFIG || {}).whatsappGroup || WHATSAPP_GROUP_URL; }

/* ---------- أسباب عدم الاختبار ---------- */
const SKIP_REASONS = ["لم يُضف بريدي", "غير متاح في بلدي", "الرابط لا يعمل", "التطبيق لا يفتح", "أُعلن عن تحديث لكنه لم يُرفع بعد"];
const FIX_STEPS = {
  "لم يُضف بريدي": "نزّل قائمة المختبرين المحدّثة وارفعها في Play Console ← الاختبار المغلق ← المختبرون.",
  "غير متاح في بلدي": "أتح التطبيق في بلدانهم: Play Console ← الاختبار المغلق ← البلدان والمناطق.",
  "الرابط لا يعمل": "تحقق أن رابط الاختبار صحيح ونشط، وعدّله في بيانات التطبيق إذا تغيّر.",
  "التطبيق لا يفتح": "تأكد أن نسخة الاختبار منشورة ومتوافقة مع أجهزة المختبرين.",
  "أُعلن عن تحديث لكنه لم يُرفع بعد": "ارفع النسخة المعلنة فعلاً إلى مسار الاختبار المغلق."
};

/* ---------- تهيئة: إنشاء حسابي المالك والمشرفة من الإعدادات فقط ---------- */
async function provisionAdmins() {
  const meta = Store.meta();
  if (meta.adminsProvisioned) return;
  const cfg = window.GPT_CONFIG || {};
  const users = Store.users();
  let changed = false;
  for (const role of ["owner", "moderator"]) {
    const c = cfg[role];
    if (c && c.email && c.pin && !users.some(u => u.email.toLowerCase() === c.email.toLowerCase())) {
      users.push({
        id: uid(), name: c.name, email: c.email.toLowerCase(),
        country: "IQ", whatsapp: "", pinHash: await sha256(c.pin),
        role, shareContact: false, createdAt: new Date().toISOString()
      });
      changed = true;
    }
  }
  if (changed) Store.saveUsers(users);
  Store.saveMeta({ ...meta, adminsProvisioned: true });
}

/* ---------- المصادقة ---------- */
const Auth = {
  current() {
    const s = Store.session();
    if (!s) return null;
    return Store.users().find(u => u.id === s.userId) || null;
  },
  isAdmin(u) { return u && (u.role === "owner" || u.role === "moderator"); },
  isOwner(u) { return u && u.role === "owner"; },

  async register({ name, email, country, whatsapp, pin, shareContact }) {
    email = email.trim().toLowerCase();
    if (!/^[a-z0-9._%+-]+@gmail\.com$/.test(email)) throw new Error("البريد يجب أن يكون Gmail صحيحاً.");
    if (!/^\d{4,16}$/.test(pin)) throw new Error("الرمز السري من 4 إلى 16 رقماً.");
    if (Store.users().some(u => u.email === email)) throw new Error("هذا البريد مسجل من قبل — سجّل دخولك.");
    // القاعدة الصارمة: التسجيل العام ينشئ عضواً عادياً دائماً، مهما كان الاسم أو البريد.
    const user = {
      id: uid(), name: name.trim(), email, country, whatsapp: whatsapp.trim(),
      pinHash: await sha256(pin), role: "member", shareContact: !!shareContact,
      createdAt: new Date().toISOString(), lastSeenAt: new Date().toISOString()
    };
    const users = Store.users(); users.push(user); Store.saveUsers(users);
    Store.saveSession({ userId: user.id });
    return user;
  },

  async login(email, pin) {
    email = email.trim().toLowerCase();
    const fails = LS.read("loginFails", {});
    const f = fails[email] || { count: 0, until: 0 };
    if (Date.now() < f.until) throw new Error("الحساب مقفل مؤقتاً بعد محاولات خاطئة. حاول بعد 15 دقيقة.");
    const user = Store.users().find(u => u.email === email);
    if (!user || (await sha256(pin)) !== user.pinHash) {
      f.count += 1;
      if (f.count >= 8) { f.until = Date.now() + 15 * 60 * 1000; f.count = 0; }
      fails[email] = f; LS.write("loginFails", fails);
      throw new Error("البريد أو الرمز السري غير صحيح.");
    }
    delete fails[email]; LS.write("loginFails", fails);
    const users = Store.users();
    const u = users.find(x => x.id === user.id);
    if (u) { u.lastSeenAt = new Date().toISOString(); Store.saveUsers(users); }
    Store.saveSession({ userId: user.id });
    return user;
  },

  logout() { Store.saveSession(null); }
};

/* ---------- التنبيهات ---------- */
function notify(userId, text) {
  const n = Store.notifs();
  n.unshift({ id: uid(), userId, text, createdAt: new Date().toISOString(), read: false });
  Store.saveNotifs(n.slice(0, 200));
}
function unreadCount(userId) {
  return Store.notifs().filter(n => n.userId === userId && !n.read).length;
}

/* ---------- إحصائيات ---------- */
function stats() {
  const users = Store.users();
  const apps = Store.apps().filter(a => a.status === "approved");
  const checks = Store.checks();
  const today = todayStr();
  const myChecksToday = uid0 => checks.filter(c => c.testerId === uid0 && c.date === today && c.result === "checked").length;
  return {
    testers: users.length,
    apps: apps.length,
    checksToday: checks.filter(c => c.date === today && c.result === "checked").length,
    starsToday: checks.filter(c => c.date === today && c.result === "checked").length * 5,
    myChecksToday
  };
}
function appTestDays(appId) {
  const days = new Set(Store.checks().filter(c => c.appId === appId && c.result === "checked").map(c => c.date));
  return days.size;
}
function appCheckCount(appId) {
  return Store.checks().filter(c => c.appId === appId && c.result === "checked").length;
}
function hasCheckedToday(userId, appId) {
  return Store.checks().some(c => c.testerId === userId && c.appId === appId && c.date === todayStr() && c.result === "checked");
}

/* ---------- الحضور (متصل الآن / آخر ظهور) ---------- */
const ONLINE_WINDOW_MS = 5 * 60 * 1000;
function isOnline(u) {
  if (!u || !u.lastSeenAt) return false;
  return Date.now() - new Date(u.lastSeenAt).getTime() <= ONLINE_WINDOW_MS;
}
function lastSeenText(u) {
  if (isOnline(u)) return "متصل الآن";
  if (!u || !u.lastSeenAt) return "لم يظهر بعد";
  const m = Math.floor((Date.now() - new Date(u.lastSeenAt).getTime()) / 60000);
  if (m < 1) return "آخر ظهور الآن";
  if (m < 60) return `آخر ظهور منذ ${m} دقيقة`;
  const h = Math.floor(m / 60);
  if (h < 24) return `آخر ظهور منذ ${h} ساعة`;
  return `آخر ظهور منذ ${Math.floor(h / 24)} يوم`;
}
function onlineUsers() { return Store.users().filter(isOnline); }
function touchPresence() {
  const me = Auth.current();
  if (!me) return;
  const now = Date.now();
  if (me.lastSeenAt && now - new Date(me.lastSeenAt).getTime() < 60 * 1000) return;
  const users = Store.users();
  const u = users.find(x => x.id === me.id);
  if (u) { u.lastSeenAt = new Date(now).toISOString(); Store.saveUsers(users); }
}

/* ---------- حماية من النسخ ---------- */
/* الحقول مستثناة دائماً: اللصق داخل الحقول مسموح (الضغط المطوّل وCtrl+V)،
   والحماية تمنع نسخ المحتوى فقط، لا إدخال البيانات. */
const inField = t => t && t.closest && t.closest("input,textarea,select,[contenteditable]");
document.addEventListener("contextmenu", e => {
  if (inField(e.target)) return;
  if (!e.target.closest("[data-allow-copy]")) e.preventDefault();
});
document.addEventListener("copy", e => {
  if (inField(e.target)) return;
  if (!e.target.closest("[data-allow-copy]") && !window.getSelection().toString().length) return;
  if (!e.target.closest("[data-allow-copy]")) e.preventDefault();
});
document.addEventListener("keydown", e => {
  if (inField(e.target)) return;
  if ((e.ctrlKey || e.metaKey) && ["c", "x", "a", "p", "s", "u"].includes(e.key.toLowerCase())) {
    if (!e.target.closest("[data-allow-copy]")) e.preventDefault();
  }
});

/* ---------- أدوات واجهة ---------- */
let toastTimer = null;
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 3500);
}
function openModal(html) {
  $("#modalRoot").innerHTML = `<div class="modal-back" id="modalBack"><div class="modal">${html}</div></div>`;
  $("#modalBack").addEventListener("click", e => { if (e.target.id === "modalBack") closeModal(); });
}
function closeModal() { $("#modalRoot").innerHTML = ""; }
function countryName(code) {
  const c = (window.GPT_COUNTRIES || []).find(x => x[0] === code);
  return c ? c[1] : code;
}
function countryOptions(selected) {
  return (window.GPT_COUNTRIES || []).map(([code, name, dial]) =>
    `<option value="${code}" ${code === selected ? "selected" : ""}>${esc(name)}${dial ? " (+".concat(dial, ")") : ""}</option>`).join("");
}
function avatarLetter(name) { return (name || "?").trim().charAt(0); }

/* ---------- التوجيه والعرض ---------- */
let route = "home";
let exchangeTab = "exchange";
let exchangeFilter = "all";
let roundState = null;

function go(r) { route = r; location.hash = "#/" + r; render(); window.scrollTo(0, 0); }
function render() {
  const me = Auth.current();
  if (me) touchPresence();
  const bell = $("#bellBadge");
  const cb = $("#chatBadge");
  const on = onlineUsers().length;
  cb.hidden = !me || on === 0; cb.textContent = on;
  $("#chatBtn").style.display = me ? "" : "none";
  if (me) {
    const n = unreadCount(me.id);
    bell.hidden = n === 0; bell.textContent = n;
    $("#adminNavBtn").hidden = !Auth.isAdmin(me);
    $("#drawerAccount").innerHTML = `<strong>${esc(me.name)}</strong><br><span class="muted">${esc(me.email)}</span><br><span class="chip">${me.role === "owner" ? "المالك" : me.role === "moderator" ? "المشرفة" : "عضو"}</span>`;
  } else {
    bell.hidden = true;
    $("#adminNavBtn").hidden = true;
    $("#drawerAccount").innerHTML = "";
  }
  const approved = Store.apps().filter(a => a.status === "approved");
  const remaining = me ? approved.filter(a => !hasCheckedToday(me.id, a.id)).length : 0;
  $("#reminderBar").hidden = !me || approved.length === 0 || remaining === 0 || route === "chat";

  const app = $("#app");
  if (!me) { app.innerHTML = viewAuth(); bindAuth(); return; }
  const views = {
    home: viewHome, exchange: viewExchange, myapps: viewMyApps, testers: viewTesters,
    discover: viewDiscover, chat: viewChat, stars: viewStars, notested: viewNotTested,
    guide: viewGuide, about: viewAbout, admin: viewAdmin
  };
  (views[route] || viewHome)(app, me);
}

/* ---------- المصادقة ---------- */
function viewAuth() {
  return `
  <div class="card center">
    <div class="logo" style="margin:0 auto 10px">أ</div>
    <h2>الأرجوان لاختبار تطبيقات غوغل</h2>
    <p class="muted">تبادل اختبار التطبيقات بين المطورين — 12 مختبراً لمدة 14 يوماً.<br>سجّل دخولك أو أنشئ حساباً جديداً.</p>
  </div>
  <div class="card">
    <div class="tabs">
      <button id="tabLogin" class="active">تسجيل الدخول</button>
      <button id="tabRegister">إنشاء حساب</button>
    </div>
    <form id="loginForm">
      <label>البريد الإلكتروني (Gmail)<input name="email" type="email" required dir="ltr" placeholder="example@gmail.com"></label>
      <label>الرمز السري (4–16 رقماً)<input name="pin" type="password" inputmode="numeric" required dir="ltr" placeholder="••••"></label>
      <button class="btn primary btn-block">دخول</button>
    </form>
    <form id="registerForm" hidden>
      <label>اسم المطوّر أو المختبر *<input name="name" required maxlength="100"></label>
      <label>البريد الإلكتروني (Gmail) *<input name="email" type="email" required dir="ltr" placeholder="example@gmail.com"></label>
      <label>الدولة *<select name="country">${countryOptions("IQ")}</select></label>
      <label>رقم واتساب <span class="hint">(اختياري — يظهر للمختبرين فقط بموافقتك)</span><input name="whatsapp" inputmode="tel" dir="ltr" placeholder="7XXXXXXXX"></label>
      <label>الرمز السري * <span class="hint">(4 إلى 16 رقماً — نفس الرمز لكل تطبيقاتك)</span><input name="pin" type="password" inputmode="numeric" required dir="ltr" placeholder="••••"></label>
      <label><input type="checkbox" name="share" style="width:auto"> أوافق على مشاركة بيانات التواصل لأغراض التبادل</label>
      <button class="btn primary btn-block">إنشاء الحساب</button>
      <p class="muted small">التسجيل العام ينشئ عضواً عادياً دائماً. حسابا المالك والمشرفة يُنشآن من إعدادات الخادم فقط.</p>
    </form>
  </div>`;
}
function bindAuth() {
  const tl = $("#tabLogin"), tr = $("#tabRegister");
  tl.onclick = () => { tl.classList.add("active"); tr.classList.remove("active"); $("#loginForm").hidden = false; $("#registerForm").hidden = true; };
  tr.onclick = () => { tr.classList.add("active"); tl.classList.remove("active"); $("#loginForm").hidden = true; $("#registerForm").hidden = false; };
  $("#loginForm").onsubmit = async e => {
    e.preventDefault();
    try { await Auth.login(new FormData(e.target).get("email"), new FormData(e.target).get("pin")); render(); toast("أهلاً بك"); }
    catch (err) { toast(err.message); }
  };
  $("#registerForm").onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    try {
      await Auth.register({ name: f.get("name"), email: f.get("email"), country: f.get("country"), whatsapp: f.get("whatsapp") || "", pin: f.get("pin"), shareContact: f.get("share") === "on" });
      render(); toast("تم إنشاء حسابك");
    } catch (err) { toast(err.message); }
  };
}

/* ---------- الرئيسية ---------- */
function viewHome(app, me) {
  const s = stats();
  app.innerHTML = `
  <div class="card big-counter" onclick="go('testers')" style="cursor:pointer">
    <div class="num">${s.testers}</div>
    <div class="lbl">العدد الإجمالي للمختبرين</div>
    <p class="muted">آخر تحديث: الآن — اضغط لفتح قائمة المختبرين وتنزيل الإيميلات</p>
  </div>
  <div class="grid2">
    <div class="stat card"><div class="n">${s.apps}</div><div class="t">تطبيق في التبادل</div></div>
    <div class="stat card"><div class="n">${s.checksToday}</div><div class="t">فحص اليوم</div></div>
    <div class="stat card"><div class="n">${s.starsToday} ⭐</div><div class="t">نجوم اليوم</div></div>
    <div class="stat card"><div class="n">${s.myChecksToday(me.id)} / ${s.apps}</div><div class="t">فحصت اليوم</div></div>
  </div>
  <div class="card">
    <div class="row between"><h3>🟢 إضافة تطبيقي</h3><button class="btn primary" onclick="openAddApp()">إضافة</button></div>
    <p class="muted">أضف تطبيقك أو سجّل كمختبر.</p>
  </div>
  <div class="card">
    <div class="row between"><h3>🟣 تصفح شاشة التبادل</h3><button class="btn primary" onclick="go('exchange')">تصفح</button></div>
    <p class="muted">اختبر تطبيقات المطورين ووثّق فحصك اليومي.</p>
  </div>
  ${chatSectionHtml()}
  <div class="card"><h3>📲 مجموعة واتساب للمختبرين</h3><p class="muted">للتنسيق وتبادل الملاحظات حول الاختبار.</p><a class="btn ghost" href="${esc(whatsappGroupUrl())}" target="_blank" rel="noopener">فتح مجموعة واتساب للمختبرين</a></div>
  <div class="card">
    <h3>🔔 تنبيهاتك</h3>
    <div id="homeNotifs">${notifList(me.id, 5)}</div>
  </div>`;
}
function chatSectionHtml() {
  const users = Store.users();
  const online = users.filter(isOnline);
  const first = users.slice(0, 5);
  return `
  <div class="card" onclick="go('chat')" style="cursor:pointer">
    <div class="row between"><h3>💬 دردشة المطوّرين</h3><span class="chip">🟢 ${online.length} متصل الآن من ${users.length} عضو</span></div>
    <div class="row" style="margin-top:8px">${first.map(u => `<span class="member-chip"><span class="dot ${isOnline(u) ? "on" : ""}"></span>${esc(u.name)}</span>`).join("") || `<span class="muted">لا أعضاء بعد.</span>`}</div>
    <p class="muted small">اضغط لفتح الدردشة • أو اسحب لليسار</p>
  </div>`;
}
function notifList(userId, limit = 10) {
  const list = Store.notifs().filter(n => n.userId === userId).slice(0, limit);
  if (!list.length) return `<p class="muted">لا تنبيهات بعد.</p>`;
  return list.map(n => `<div class="msg"><div>${esc(n.text)}</div><div class="who">${fmtDT(n.createdAt)}</div></div>`).join("");
}

/* ---------- إضافة تطبيق ---------- */
function openAddApp() {
  openModal(`
  <h2>إضافة تطبيق للاختبار</h2>
  <form id="addAppForm">
    <label>اسم التطبيق *<input name="appName" required maxlength="120"></label>
    <label>طريقة انضمام المختبرين *
      <select name="joinMethod" id="joinMethodSel">
        <option value="group">مجموعة Google</option>
        <option value="link">رابط الانضمام على الإنترنت</option>
        <option value="email">إيميل اختبار</option>
      </select>
    </label>
    <label>رابط المجموعة <span class="hint">(اختياري)</span><input name="groupLink" dir="ltr" placeholder="https://groups.google.com/g/..."></label>
    <label>رابط التحميل من Google <span class="hint">(اختياري — يكفي واحد من: رابط التحميل أو إيميل الاختبار)</span><input name="downloadLink" dir="ltr" placeholder="https://play.google.com/apps/testing/..."></label>
    <label>إيميل الاختبار <span class="hint">(اختياري)</span><input name="testEmail" type="email" dir="ltr" placeholder="tester@gmail.com"></label>
    <p class="muted small">عبّأنا بياناتك من «حسابي»، راجعها فقط. رابط المجموعة اختياري بالكامل.</p>
    <div class="row">
      <button class="btn primary" style="flex:1">إضافة التطبيق إلى القائمة ✓</button>
      <button type="button" class="btn ghost" onclick="closeModal()">إلغاء</button>
    </div>
  </form>`);
  $("#addAppForm").onsubmit = e => {
    e.preventDefault();
    const f = new FormData(e.target);
    const me = Auth.current();
    const joinMethod = f.get("joinMethod");
    const groupLink = (f.get("groupLink") || "").trim();
    const downloadLink = (f.get("downloadLink") || "").trim();
    const testEmail = (f.get("testEmail") || "").trim();
    if (joinMethod === "link" && !/^https:\/\//.test(downloadLink)) return toast("أضف رابط تحميل صحيحاً يبدأ بـ https://");
    if (joinMethod === "email" && !/^[a-z0-9._%+-]+@gmail\.com$/.test(testEmail)) return toast("أضف إيميل اختبار Gmail صحيحاً.");
    if (!downloadLink && !testEmail) return toast("أضف رابط التحميل من Google أو إيميل اختبار صحيحاً على الأقل.");
    const apps = Store.apps();
    const meta = Store.meta();
    const autoApprove = !Auth.isAdmin(me) && !(Store.users().some(u => Auth.isAdmin(u)));
    apps.push({
      id: uid(), ownerId: me.id, ownerName: me.name, country: me.country,
      appName: f.get("appName").trim(), joinMethod, groupLink, downloadLink, testEmail,
      addedAt: new Date().toISOString(), status: autoApprove ? "approved" : "pending"
    });
    Store.saveApps(apps);
    closeModal();
    toast(autoApprove ? "أُضيف تطبيقك" : "أُضيف تطبيقك — بانتظار اعتماد الإدارة");
    render();
  };
}

/* ---------- شاشة التبادل ---------- */
function viewExchange(app, me) {
  const apps = Store.apps().filter(a => a.status === "approved");
  const total = apps.length;
  const checked = apps.filter(a => hasCheckedToday(me.id, a.id)).length;
  const warn = Store.skips().filter(s => s.date === todayStr() && s.appOwnerId === me.id);
  const tabs = [
    ["exchange", `التبادل (${total})`],
    ["tested", `من اختبر تطبيقي (${Store.checks().filter(c => c.date === todayStr() && apps.some(a => a.id === c.appId && a.ownerId === me.id)).length})`],
    ["completed", "مكتمل"]
  ];
  let body = "";
  if (exchangeTab === "exchange") body = exchangeTabHtml(apps, me, checked);
  else if (exchangeTab === "tested") body = testedTabHtml(apps, me);
  else body = completedTabHtml(apps, me);

  app.innerHTML = `
  ${warn.length ? `<div class="notice">⚠️ ${warn.length} مختبرين لم يستطيعوا اختبار تطبيقك اليوم — <button class="linkbtn" onclick="openWhyNotTested()">اضغط لمعرفة السبب وطريقة الإصلاح</button></div>` : ""}
  <div class="card">
    <div class="row between"><strong>اختبرت ${checked} من ${total}</strong><span>🔥 ${streak(me.id)} أيام &nbsp; ⭐ ${stats().starsToday} اليوم</span></div>
    <div class="progress" style="margin-top:8px"><div style="width:${total ? Math.round(checked / total * 100) : 0}%"></div></div>
    <div class="row" style="margin-top:12px">
      <button class="btn primary" onclick="startRound()">ابدأ الجولة: غير المثبتة (${apps.filter(a => !hasCheckedToday(me.id, a.id)).length})</button>
      <button class="btn ghost" onclick="openSummary()">نشر الملخص</button>
    </div>
  </div>
  <div class="tabs">${tabs.map(([k, l]) => `<button class="${exchangeTab === k ? "active" : ""}" onclick="setExchangeTab('${k}')">${l}</button>`).join("")}</div>
  <div id="exchangeBody">${body}</div>`;
}
function streak(userId) {
  const days = new Set(Store.checks().filter(c => c.testerId === userId && c.result === "checked").map(c => c.date));
  let n = 0; const d = new Date();
  while (days.has(todayStr(d))) { n++; d.setDate(d.getDate() - 1); }
  return n;
}
function setExchangeTab(t) { exchangeTab = t; render(); }
function setExchangeFilter(f) { exchangeFilter = f; render(); }
function exchangeTabHtml(apps, me, checked) {
  const filters = [["all", `الكل ${apps.length}`], ["untested", `لم تُختبر ${apps.filter(a => !hasCheckedToday(me.id, a.id)).length}`], ["mine", `تطبيقاتي ${apps.filter(a => a.ownerId === me.id).length}`], ["others", `الآخرين ${apps.filter(a => a.ownerId !== me.id).length}`], ["notinstalled", `غير مثبتة ${apps.filter(a => !hasCheckedToday(me.id, a.id)).length}`]];
  let list = apps;
  if (exchangeFilter === "untested" || exchangeFilter === "notinstalled") list = apps.filter(a => !hasCheckedToday(me.id, a.id));
  if (exchangeFilter === "mine") list = apps.filter(a => a.ownerId === me.id);
  if (exchangeFilter === "others") list = apps.filter(a => a.ownerId !== me.id);
  return `
  <div class="tabs">${filters.map(([k, l]) => `<button class="${exchangeFilter === k ? "active" : ""}" onclick="setExchangeFilter('${k}')">${l}</button>`).join("")}</div>
  <input id="exchangeSearch" placeholder="ابحث باسم التطبيق أو المختبر..." oninput="renderExchangeSearch(this.value)">
  ${list.length ? list.map(a => appCard(a, me)).join("") : `<div class="card center muted">لا تطبيقات هنا بعد.</div>`}`;
}
function appCard(a, me) {
  const done = hasCheckedToday(me.id, a.id);
  const days = appTestDays(a.id);
  const join = a.joinMethod === "group" ? (a.groupLink ? `<a class="btn small ghost" href="${esc(a.groupLink)}" target="_blank" rel="noopener">الانضمام عبر المجموعة</a>` : "") :
    a.joinMethod === "link" ? (a.downloadLink ? `<a class="btn small ghost" href="${esc(a.downloadLink)}" target="_blank" rel="noopener">الانضمام على الإنترنت</a>` : "") :
    (a.testEmail ? `<span class="chip" data-allow-copy>${esc(a.testEmail)}</span>` : "");
  return `
  <div class="appcard ${done ? "done" : ""}">
    <div class="row between">
      <div><div class="title">${esc(a.appName)}</div>
      <div class="meta">${esc(a.ownerName)} • ${esc(countryName(a.country))} • أضيف: ${fmtDate(a.addedAt)}</div></div>
      <div class="logo" style="width:40px;height:40px;font-size:18px">${esc(avatarLetter(a.appName))}</div>
    </div>
    <p class="meta">طريقة انضمام المختبرين إلى الاختبار</p>
    <div class="row">${join}
      ${done ? `<span class="chip">تم الفحص اليوم ✓</span>` : `<button class="btn primary small" onclick="checkApp('${a.id}')">اختبر التطبيق ▶</button>`}
    </div>
    <p class="meta">${appCheckCount(a.id)} فحص • ${days} يوم اختبار من 14</p>
    <div class="progress"><div style="width:${Math.min(100, days / 14 * 100)}%"></div></div>
  </div>`;
}
function testedTabHtml(apps, me) {
  const mine = apps.filter(a => a.ownerId === me.id);
  const today = todayStr();
  const testers = Store.checks().filter(c => c.date === today && mine.some(a => a.id === c.appId));
  const unique = [...new Map(testers.map(c => [c.testerId, c])).values()];
  const replied = unique.filter(c => Store.messages().some(m => m.room === "dm:" + c.testerId && m.senderId === me.id && m.createdAt > c.createdAt)).length;
  return `
  <div class="card"><strong>اختبروا تطبيقاتك اليوم:</strong> مختبر ${unique.length} • بانتظار ردك ${unique.length - replied} • رددت لهم ${replied}</div>
  ${unique.length ? unique.map(c => {
    const u = Store.users().find(x => x.id === c.testerId);
    const appName = (mine.find(a => a.id === c.appId) || {}).appName || "";
    return `<div class="appcard"><div class="title">${esc(u ? u.name : "مختبر")}</div>
    <div class="meta">اختبر: ${esc(appName)} • منذ ${fmtDT(c.createdAt)}</div>
    <div class="row"><span class="chip">تم الرد ✓</span><button class="btn small ghost" onclick="go('discover')">عرض تطبيقاته</button></div></div>`;
  }).join("") : `<div class="card center muted">لم يختبر أحد تطبيقاتك اليوم بعد.</div>`}`;
}
function completedTabHtml(apps, me) {
  const done = apps.filter(a => appTestDays(a.id) >= 14);
  return done.length ? done.map(a => `
  <div class="appcard done"><div class="title">${esc(a.appName)} <span class="chip">مكتمل ✓</span></div>
  <div class="meta">${esc(a.ownerName)} • ${esc(countryName(a.country))}</div>
  <p class="meta">${appCheckCount(a.id)} فحص، ${appTestDays(a.id)} يوم اختبار • أضيف ${fmtDate(a.addedAt)}</p>
  ${a.downloadLink ? `<a class="btn small ghost" href="${esc(a.downloadLink)}" target="_blank" rel="noopener">استكشف على Google Play</a>` : ""}</div>`).join("")
  : `<div class="card center muted">لا تطبيقات مكتملة بعد — التطبيق يكتمل بعد 14 يوم اختبار.</div>`;
}
function renderExchangeSearch(q) {
  q = q.trim();
  $$("#exchangeBody .appcard").forEach(card => {
    card.style.display = !q || card.textContent.includes(q) ? "" : "none";
  });
}

/* ---------- الفحص والجولات ---------- */
function checkApp(appId) {
  const me = Auth.current();
  const apps = Store.apps();
  const a = apps.find(x => x.id === appId);
  if (!a) return;
  if (a.ownerId === me.id) return toast("لا يمكنك فحص تطبيقك بنفسك.");
  if (hasCheckedToday(me.id, appId)) return toast("فحصت هذا التطبيق اليوم من قبل.");
  const checks = Store.checks();
  checks.push({ id: uid(), testerId: me.id, appId, date: todayStr(), result: "checked", createdAt: new Date().toISOString() });
  Store.saveChecks(checks);
  const days = appTestDays(appId);
  notify(a.ownerId, `تم اختبار تطبيقك «${a.appName}» — اختبره ${me.name} • بقي ${Math.max(0, 14 - days)} يوم من 14.`);
  toast("تم تسجيل فحصك ✓");
  render();
}
function startRound() {
  const me = Auth.current();
  const pending = Store.apps().filter(a => a.status === "approved" && !hasCheckedToday(me.id, a.id));
  if (!pending.length) { openSummary(); return; }
  roundState = { list: pending, index: 0, skipped: 0 };
  showRoundStep();
}
function showRoundStep() {
  const r = roundState;
  if (r.index >= r.list.length) {
    const skipped = r.skipped;
    roundState = null;
    closeModal();
    toast(`انتهت الجولة. تخطّيت ${skipped}، وسببه مذكور في ملخصك.`);
    openSummary();
    render();
    return;
  }
  const a = r.list[r.index];
  openModal(`
  <h2>الجولة: التطبيقات غير المثبتة</h2>
  <p class="muted">التطبيق ${r.index + 1} من ${r.list.length}</p>
  <div class="appcard"><div class="title">${esc(a.appName)}</div><div class="meta">${esc(a.ownerName)} • ${esc(countryName(a.country))}</div></div>
  <p>هذا التطبيق غير مثبت على جهازك.</p>
  <p><strong>الخطوة 1:</strong> انضم إلى الاختبار وثبّت التطبيق</p>
  ${a.downloadLink ? `<a class="btn primary btn-block" href="${esc(a.downloadLink)}" target="_blank" rel="noopener">فتح رابط الاختبار</a>` : `<p class="muted">لا يوجد رابط تحميل — تواصل مع صاحب التطبيق.</p>`}
  <div class="row" style="margin-top:12px">
    <button class="btn primary" style="flex:1" onclick="roundDone('${a.id}')">ثبّتُه، أكمل ✓</button>
    <button class="btn ghost" onclick="roundSkip('${a.id}')">تخطَّ واختر السبب ▶</button>
  </div>
  <p class="center"><button class="linkbtn" onclick="closeModal(); roundState=null;">إنهاء الجولة</button></p>`);
}
function roundDone(appId) { checkApp(appId); if (roundState) { roundState.index++; showRoundStep(); } }
function roundSkip(appId) {
  const a = Store.apps().find(x => x.id === appId);
  openModal(`
  <h2>لماذا تعذّر تثبيت «${esc(a.appName)}»؟</h2>
  <p class="muted">يُكتب السبب بجانبه في ملخص اليوم، ويمكنك تغييره هناك.</p>
  ${SKIP_REASONS.map(r => `<button class="btn ghost btn-block" style="margin-bottom:8px" onclick="recordSkip('${appId}', '${esc(r)}')">${esc(r)}</button>`).join("")}
  <button class="btn ghost btn-block" onclick="showRoundStep()">رجوع</button>`);
}
function recordSkip(appId, reason) {
  const me = Auth.current();
  const a = Store.apps().find(x => x.id === appId);
  const skips = Store.skips();
  skips.push({ id: uid(), testerId: me.id, appId, appOwnerId: a.ownerId, date: todayStr(), reason, createdAt: new Date().toISOString() });
  Store.saveSkips(skips);
  if (roundState) { roundState.skipped++; roundState.index++; showRoundStep(); }
  else { closeModal(); render(); }
}

/* ---------- ملخص اليوم ---------- */
function openSummary() {
  const me = Auth.current();
  const apps = Store.apps().filter(a => a.status === "approved");
  const untested = apps.filter(a => !hasCheckedToday(me.id, a.id));
  const skips = Store.skips().filter(s => s.testerId === me.id && s.date === todayStr());
  const skipOf = id => (skips.find(s => s.appId === id) || {}).reason || "لم يُضف بريدي أو غير متاح في بلدي";
  openModal(`
  <h2>ملخص اختباري اليوم</h2>
  <label class="row"><input type="checkbox" id="showMyEmail" style="width:auto" checked> إظهار بريدي — <span data-allow-copy>${esc(me.email)}</span></label>
  <p>لم تختبرها (${untested.length})، وسببها يُكتب في الملخص</p>
  <p class="muted small">السبب الافتراضي: لم يُضف بريدي أو غير متاح في بلدي. غيّره إن كان غير ذلك.</p>
  ${untested.map(a => `
    <div class="msg"><strong>${esc(a.appName)}</strong>
      <select data-skip-app="${a.id}" style="margin-top:6px">
        ${SKIP_REASONS.map(r => `<option ${skipOf(a.id) === r ? "selected" : ""}>${r}</option>`).join("")}
      </select>
    </div>`).join("") || "<p class='muted'>فحصت كل التطبيقات اليوم 🎉</p>"}
  <div class="row">
    <button class="btn primary" style="flex:1" onclick="sendSummaryWhatsApp()">إرسال إلى واتساب (+5 ⭐)</button>
    <button class="btn ghost" onclick="copySummary()">نسخ</button>
  </div>
  <p class="center" style="margin-top:10px"><button class="linkbtn" onclick="closeModal()">إغلاق</button></p>`);
}
function buildSummaryText() {
  const me = Auth.current();
  const apps = Store.apps().filter(a => a.status === "approved");
  const checked = apps.filter(a => hasCheckedToday(me.id, a.id));
  const untested = apps.filter(a => !hasCheckedToday(me.id, a.id));
  const skips = Store.skips().filter(s => s.testerId === me.id && s.date === todayStr());
  const lines = [`ملخص اختباري اليوم — ${me.name}`, `اختبرت ${checked.length} من ${apps.length} تطبيقاً.`];
  untested.forEach(a => {
    const sel = document.querySelector(`[data-skip-app="${a.id}"]`);
    const reason = sel ? sel.value : ((skips.find(s => s.appId === a.id) || {}).reason || "لم يُضف بريدي أو غير متاح في بلدي");
    lines.push(`• ${a.appName}: ${reason}`);
  });
  return lines.join("\n");
}
function sendSummaryWhatsApp() {
  const cfg = window.GPT_CONFIG || {};
  const text = encodeURIComponent(buildSummaryText());
  const url = cfg.whatsappGroup ? cfg.whatsappGroup : `https://wa.me/?text=${text}`;
  window.open(url, "_blank");
  toast("يفتح واتساب والرسالة مكتوبة — اختر مجموعة التبادل ثم اضغط إرسال.");
}
function copySummary() {
  navigator.clipboard.writeText(buildSummaryText()).then(() => toast("تم نسخ الملخص")).catch(() => toast("تعذر النسخ — انسخ يدوياً."));
}

/* ---------- لماذا لم يُختبر تطبيقي ---------- */
function openWhyNotTested() {
  const me = Auth.current();
  const myApps = Store.apps().filter(a => a.ownerId === me.id && a.status === "approved");
  const skips = Store.skips().filter(s => s.date === todayStr() && myApps.some(a => a.id === s.appId));
  const byReason = {};
  skips.forEach(s => { (byReason[s.reason] = byReason[s.reason] || []).push(s); });
  openModal(`
  <h2>لماذا لم يُختبر تطبيقك؟</h2>
  <p class="muted">مختبرون اختبروا تطبيقك ولم يستطيعوا اختبار تطبيقك اليوم، وهذا ما أبلغوا به. أصلحه ليُحتسب لك فحصهم.</p>
  <button class="btn primary btn-block" onclick="closeModal(); go('testers')">تنزيل قائمة المختبرين المحدّثة</button>
  ${myApps.map(a => {
    const rows = skips.filter(s => s.appId === a.id);
    if (!rows.length) return "";
    const grouped = {};
    rows.forEach(s => { (grouped[s.reason] = grouped[s.reason] || []).push(s); });
    return `<h3 style="margin-top:14px">${esc(a.appName)}</h3>` + Object.entries(grouped).map(([reason, rs]) => {
      const names = rs.map(s => { const u = Store.users().find(x => x.id === s.testerId); return u ? `${u.name} (${countryName(u.country)})` : "مختبر"; }).join("، ");
      return `<div class="msg"><strong>${esc(reason)} (${rs.length})</strong><div class="meta">${esc(names)}</div><div class="small">الإصلاح: ${esc(FIX_STEPS[reason] || "")}</div></div>`;
    }).join("");
  }).join("") || "<p class='muted'>لا بلاغات اليوم.</p>"}
  <p class="center"><button class="linkbtn" onclick="closeModal()">إغلاق</button></p>`);
}

/* ---------- تطبيقاتي ---------- */
function viewMyApps(app, me) {
  const mine = Store.apps().filter(a => a.ownerId === me.id);
  app.innerHTML = `
  <div class="card"><div class="row between"><h2>تطبيقاتي</h2><button class="btn primary" onclick="openAddApp()">+ إضافة تطبيق</button></div></div>
  ${mine.length ? mine.map(a => `
  <div class="appcard">
    <div class="row between"><div class="title">${esc(a.appName)}</div><span class="chip ${a.status === "approved" ? "" : "warn"}">${a.status === "approved" ? "معتمد" : "بانتظار الاعتماد"}</span></div>
    <p class="meta">أضيف ${fmtDate(a.addedAt)} • ${appCheckCount(a.id)} فحص • ${appTestDays(a.id)} يوم اختبار من 14</p>
    <div class="progress"><div style="width:${Math.min(100, appTestDays(a.id) / 14 * 100)}%"></div></div>
    <label style="margin-top:10px">نسخة جديدة؟ اكتب رقمها
      <div class="row"><input id="ver-${a.id}" placeholder="مثال: 1.3" style="flex:1"><button class="btn primary small" onclick="publishVersion('${a.id}')">نشر نسخة</button></div>
    </label>
    <p class="muted small">عند نشر نسخة جديدة يُشعر كل من ثبّت تطبيقك، وتُفحص النسخة الجديدة تلقائياً في فحصهم اليومي.</p>
    <button class="linkbtn" onclick="deleteMyApp('${a.id}')">حذف التطبيق من التبادل</button>
  </div>`).join("") : `<div class="card center muted">لم تضف أي تطبيق بعد.</div>`}`;
}
function publishVersion(appId) {
  const me = Auth.current();
  const a = Store.apps().find(x => x.id === appId);
  const v = ($("#ver-" + appId) || {}).value || "";
  if (!v.trim()) return toast("اكتب رقم النسخة أولاً.");
  const installers = [...new Set(Store.checks().filter(c => c.appId === appId).map(c => c.testerId))];
  installers.forEach(uid0 => { if (uid0 !== me.id) notify(uid0, `نسخة جديدة ${v} من «${a.appName}» — حدّث تطبيقك، وستُفحص النسخة الجديدة تلقائياً.`); });
  toast(`نُشرت النسخة ${v} وأُشعر ${installers.length} مثبّتاً.`);
  render();
}
function deleteMyApp(appId) {
  if (!confirm("حذف التطبيق من التبادل نهائياً؟")) return;
  Store.saveApps(Store.apps().filter(a => a.id !== appId));
  toast("حُذف التطبيق");
  render();
}

/* ---------- قائمة المختبرين ---------- */
function viewTesters(app, me) {
  const users = Store.users();
  const meta = Store.meta();
  app.innerHTML = `
  <div class="card">
    <h2>قائمة المختبرين</h2>
    <p><strong>${users.length}</strong> مختبراً في القائمة • آخر تنزيل: ${meta.lastDownload ? fmtDT(meta.lastDownload) : "لم يُنزَّل بعد"} • القائمة محدّثة</p>
    <button class="btn primary btn-block" onclick="downloadEmails()">تنزيل أو نسخ قائمة إيميلات المختبرين</button>
  </div>
  <div class="card">
    <h3>شرح بالصور لإضافة القائمة لتطبيقك داخل Google Play</h3>
    <ol class="steps">
      <li><strong>اضغط «إنشاء قائمة»:</strong> في Play Console افتح الاختبار المغلق ← المختبرون، ثم اضغط رابط «إنشاء قائمة بريد إلكتروني» أسفل قوائمك.</li>
      <li><strong>اكتب اسم القائمة:</strong> مثلاً «ايميلات تطبيق تبادل المختبرين»، ثم اضغط «تحميل ملف CSV».</li>
      <li><strong>ارفع الملف:</strong> اختر الملف الذي نزّلته من التطبيق، ثم اضغط «إضافة عناوين البريد الإلكتروني»، ثم احفظ القائمة.</li>
      <li><strong>فعّل القائمتين واحفظ:</strong> ستظهر قائمتاك — الجديدة والقديمة — تأكد من علامة ✓ بجانب الاثنتين، ثم احفظ التغييرات في الصفحة.</li>
    </ol>
  </div>
  <div class="card">
    <h3>المختبرون (${users.length})</h3>
    ${users.map(u => `<div class="msg"><strong>${esc(u.name)}</strong> <span class="chip">${u.role === "owner" ? "المالك" : u.role === "moderator" ? "المشرفة" : "عضو"}</span><div class="meta">${esc(countryName(u.country))} • انضم ${fmtDate(u.createdAt)}</div></div>`).join("") || "<p class='muted'>لا مختبرين بعد.</p>"}
  </div>`;
}
function testerEmails() {
  const me = Auth.current();
  return Store.users().filter(u => u.id !== me.id).map(u => u.email);
}
function downloadEmails() {
  const me = Auth.current();
  const emails = testerEmails();
  if (!emails.length) return toast("لا إيميلات بعد — القائمة فارغة.");
  openModal(`
  <h2>قائمة المختبرين جاهزة</h2>
  <p>${emails.length} إيميلاً، بدون بريدك.</p>
  <div class="row"><button class="btn primary" style="flex:1" onclick="copyEmails()">نسخ الإيميلات</button>
  <button class="btn ghost" onclick="downloadCSV()">تنزيل ملف CSV</button></div>
  <p class="muted small">النسخ: مفصولة بفاصلة، جاهزة للصق. ملف CSV: يُحفظ في مجلد التنزيلات للرفع أو المشاركة.</p>
  <p class="center"><button class="linkbtn" onclick="closeModal()">إغلاق</button></p>`);
}
function copyEmails() {
  navigator.clipboard.writeText(testerEmails().join(",")).then(() => toast("تم نسخ الإيميلات")).catch(() => toast("تعذر النسخ."));
}
function downloadCSV() {
  const me = Auth.current();
  const rows = [["email"], ...testerEmails().map(e => [e])];
  const csv = rows.map(r => r.join(",")).join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }));
  a.download = "google_play_testers.csv";
  a.click();
  const meta = Store.meta(); meta.lastDownload = new Date().toISOString(); Store.saveMeta(meta);
  toast("تم تنزيل ملف CSV");
}

/* ---------- اكتشاف تطبيقات الاختبار المغلق والدعوات ---------- */
function viewDiscover(app, me) {
  const apps = Store.apps().filter(a => a.status === "approved" && a.ownerId !== me.id);
  const invites = Store.invites().filter(v => v.fromId === me.id);
  app.innerHTML = `
  <div class="card">
    <h2>البحث عن التطبيقات في الاختبار المغلق</h2>
    <p class="muted">ابحث عن تطبيقات في اختبار مغلق حالياً ووجّه دعوة لأصحابها للانضمام إلى التبادل.</p>
    <input id="discoverSearch" placeholder="ابحث بالاسم أو البلد..." oninput="renderDiscover(this.value)">
  </div>
  <div id="discoverList">${discoverListHtml(apps, "")}</div>
  <div class="card">
    <h3>دعواتي (${invites.length})</h3>
    ${invites.map(v => `<div class="msg"><strong>${esc(v.target)}</strong> — <span class="chip ${v.status === "accepted" ? "" : v.status === "rejected" ? "bad" : "warn"}">${{ sent: "أُرسلت", accepted: "قُبلت", rejected: "مرفوضة", pending: "بانتظار الرد" }[v.status]}</span><div class="who">${fmtDT(v.createdAt)}</div></div>`).join("") || "<p class='muted'>لا دعوات بعد.</p>"}
  </div>`;
}
function discoverListHtml(apps, q) {
  const list = apps.filter(a => !q || a.appName.includes(q) || countryName(a.country).includes(q) || a.ownerName.includes(q));
  if (!list.length) return `<div class="card center muted">لا نتائج — جرّب كلمة أخرى، أو أضف تطبيقك أولاً ليظهر للآخرين.</div>`;
  return list.map(a => `
  <div class="appcard"><div class="title">${esc(a.appName)}</div>
  <div class="meta">${esc(a.ownerName)} • ${esc(countryName(a.country))} • ${appTestDays(a.id)} يوم اختبار من 14</div>
  <div class="row"><button class="btn primary small" onclick="sendInvite('${a.id}')">توجيه دعوة للانضمام</button>
  ${a.downloadLink ? `<a class="btn small ghost" href="${esc(a.downloadLink)}" target="_blank" rel="noopener">رابط الاختبار</a>` : ""}</div></div>`).join("");
}
function renderDiscover(q) {
  const me = Auth.current();
  const apps = Store.apps().filter(a => a.status === "approved" && a.ownerId !== me.id);
  $("#discoverList").innerHTML = discoverListHtml(apps, (q || "").trim());
}
function sendInvite(appId) {
  const me = Auth.current();
  const a = Store.apps().find(x => x.id === appId);
  const invites = Store.invites();
  if (invites.some(v => v.fromId === me.id && v.appId === appId && v.status === "pending")) return toast("الدعوة أُرسلت من قبل وبانتظار الرد.");
  invites.push({ id: uid(), fromId: me.id, appId, target: `${a.appName} — ${a.ownerName}`, status: "pending", createdAt: new Date().toISOString() });
  Store.saveInvites(invites);
  notify(a.ownerId, `دعوة من ${me.name}: انضم إلى تبادل اختبارات غوغل بلاي — تطبيقك «${a.appName}» مدعو للتبادل.`);
  toast("أُرسلت الدعوة");
  render();
}

/* ---------- الدردشة السريعة ---------- */
function viewChat(app, me) {
  const msgs = Store.messages().filter(m => m.room === "general");
  const users = Store.users();
  const online = users.filter(isOnline);
  app.innerHTML = `
  <div class="chat-head">
    <button class="btn ghost small" onclick="go('home')">‹ الرئيسية</button>
    <div class="chat-title"><strong>دردشة المطوّرين</strong><span class="muted small">🟢 ${online.length} متصل الآن من ${users.length} عضو</span></div>
    <button class="btn ghost small" id="chatInfoBtn">الأعضاء ⓘ</button>
  </div>
  <div class="chat-msgs" id="chatBox">
    ${msgs.length ? msgs.map(m => `
    <div class="bubble ${m.senderId === me.id ? "me" : "other"}"><div class="who">${esc(m.senderName)} • ${fmtDT(m.createdAt)}</div>
    <div>${esc(m.text)}</div>
    ${m.fileName ? `<div class="file">📎 <a href="${m.fileData}" download="${esc(m.fileName)}" data-allow-copy>${esc(m.fileName)}</a></div>` : ""}
    </div>`).join("") : "<p class='muted'>لا رسائل بعد — كن أول من يراسل.</p>"}
  </div>
  <div class="chat-composer">
    <form id="chatForm" class="chat-composer-inner">
      <input name="text" placeholder="اكتب رسالتك..." autocomplete="off">
      <label class="btn ghost small" style="margin:0;cursor:pointer" title="إرفاق ملف حتى 2 ميغا">📎<input type="file" id="chatFile" hidden></label>
      <button class="btn primary">إرسال ➤</button>
    </form>
  </div>`;
  $("#chatForm").onsubmit = e => {
    e.preventDefault();
    const text = new FormData(e.target).get("text").trim();
    const file = $("#chatFile").files[0];
    if (!text && !file) return;
    const pushMsg = (fileName, fileData) => {
      const msgs = Store.messages();
      msgs.push({ id: uid(), room: "general", senderId: me.id, senderName: me.name, text, fileName: fileName || "", fileData: fileData || "", createdAt: new Date().toISOString() });
      Store.saveMessages(msgs.slice(-500));
      render();
    };
    if (file) {
      if (file.size > 2 * 1024 * 1024) return toast("الملف أكبر من 2 ميغا.");
      const r = new FileReader();
      r.onload = () => pushMsg(file.name, r.result);
      r.readAsDataURL(file);
    } else pushMsg();
  };
  $("#chatInfoBtn").onclick = () => openModal(`
  <h2>أعضاء الدردشة (${users.length})</h2>
  <p class="muted">محادثة نصية بين كل المسجلين لتبادل الإيميلات وملفات CSV ورفع الملفات — بلا مكالمات وبلا رسائل صوتية. يمكنك إرفاق ملف (حتى 2 ميغا).</p>
  ${users.map(u => `<div class="msg"><span class="dot ${isOnline(u) ? "on" : ""}"></span> <strong>${esc(u.name)}</strong> <span class="chip">${u.role === "owner" ? "المالك" : u.role === "moderator" ? "المشرفة" : "عضو"}</span><div class="meta">${lastSeenText(u)} • ${esc(countryName(u.country))}</div></div>`).join("") || "<p class='muted'>لا أعضاء بعد.</p>"}
  <a class="btn ghost" href="${esc(whatsappGroupUrl())}" target="_blank" rel="noopener">📲 مجموعة واتساب للمختبرين</a>`);
  window.scrollTo(0, document.body.scrollHeight);
}

/* ---------- نجوم التبادل ---------- */
function viewStars(app, me) {
  const users = Store.users();
  const rows = users.map(u => {
    const checks = Store.checks().filter(c => c.testerId === u.id && c.result === "checked");
    const days = new Set(checks.map(c => c.date)).size;
    return { u, checks: checks.length, days, stars: checks.length * 5 };
  }).sort((a, b) => b.stars - a.stars);
  app.innerHTML = `
  <div class="card"><h2>نجوم التبادل</h2><p class="muted">أوسمة اليوم والأسبوع، النقاط، ونشاط المختبرين.</p></div>
  ${rows.map((r, i) => `<div class="appcard"><div class="row between"><strong>${i + 1}. ${esc(r.u.name)}</strong><span>⭐ ${r.stars}</span></div>
  <div class="meta">${r.checks} فحص • ${r.days} يوم اختبار • ${esc(countryName(r.u.country))}</div></div>`).join("") || "<p class='muted'>لا نشاط بعد.</p>"}`;
}

/* ---------- تطبيقات لم يختبر أصحابها ---------- */
function viewNotTested(app, me) {
  const apps = Store.apps().filter(a => a.status === "approved");
  const today = todayStr();
  const idle = apps.filter(a => !Store.checks().some(c => c.appId === a.id && c.date === today));
  app.innerHTML = `
  <div class="card"><h2>تطبيقات لم يختبر أصحابها</h2><p class="muted">تابع أصحاب التطبيقات الذين لا يشاركون في الفحص اليوم — الالتزام متبادل.</p></div>
  ${idle.length ? idle.map(a => `
  <div class="appcard"><div class="title">${esc(a.appName)}</div><div class="meta">${esc(a.ownerName)} • ${esc(countryName(a.country))}</div>
  <p class="meta">صاحب التطبيق لم يفحص أي تطبيق اليوم.</p>
  <button class="btn small primary" onclick="demandReturn('${a.ownerId}', '${esc(a.appName)}')">المطالبة برد الاختبار</button></div>`).join("")
  : `<div class="card center muted">كل أصحاب التطبيقات فحصوا اليوم 🎉</div>`}`;
}
function demandReturn(ownerId, appName) {
  const me = Auth.current();
  notify(ownerId, `مطالبة برد اختبار من ${me.name}: اختُبر تطبيقك «${appName}» — ردّ الاختبار لتطبيقات من اختبرك.`);
  toast("أُرسلت المطالبة برد الاختبار");
}

/* ---------- الدليل ---------- */
function viewGuide(app) {
  app.innerHTML = `
  <div class="card"><h2>كيف يعمل التبادل</h2>
  <ol class="steps">
    <li><strong>أضف تطبيقك:</strong> من «إضافة تطبيقي» اكتب اسم التطبيق وطريقة الانضمام (رابط المجموعة اختياري، ويكفي رابط التحميل من Google أو إيميل الاختبار).</li>
    <li><strong>اختبر تطبيقات الآخرين:</strong> من شاشة التبادل افتح التطبيقات وثبّتها واختبرها — كل تطبيق تختبره يجلب مختبراً لتطبيقك.</li>
    <li><strong>الفحص اليومي:</strong> افحص كل يوم لاستمرار شرط الـ 14 يوماً. الجولة تذكّرك بالتطبيقات غير المثبتة.</li>
    <li><strong>الملخص:</strong> في نهاية اليوم انشر ملخصك إلى واتساب مع سبب كل تطبيق لم تختبره.</li>
    <li><strong>رد الاختبار:</strong> من اختُبر تطبيقه يُطالب برد الاختبار — الالتزام متبادل.</li>
  </ol></div>
  <div class="card"><h2>كيف تنشئ رابط المجموعة ورابط التحميل من Google</h2>
  <ol class="steps">
    <li>في Play Console افتح تطبيقك ← الاختبار ← الاختبار المغلق.</li>
    <li>في «المختبرون» أنشئ قائمة بريد إلكتروني أو استخدم مجموعة Google، وانسخ رابط المجموعة.</li>
    <li>انسخ رابط الانضمام للاختبار من صفحة المسار (رابط «الانضمام على الإنترنت»).</li>
    <li>الصق الروابط في نموذج «إضافة تطبيق» هنا.</li>
  </ol></div>
  <div class="card"><h2>كيف تحدّث تطبيقك</h2>
  <ol class="steps">
    <li>ارفع النسخة الجديدة إلى مسار الاختبار المغلق في Play Console.</li>
    <li>في «تطبيقاتي» اكتب رقم النسخة الجديدة واضغط «نشر نسخة».</li>
    <li>يُشعر كل من ثبّت تطبيقك، وتُفحص النسخة الجديدة تلقائياً في فحصهم اليومي.</li>
    <li>من يحتاج تحديثاً يُنبَّه، أو يحدّثه التطبيق تلقائياً عند توفر التحديث التلقائي.</li>
  </ol></div>
  <div class="card"><h2>حدود نسخة PWA</h2>
  <p class="muted">الفحص التلقائي لبيانات الاستخدام يعمل في نسخة الأندرويد الأصلية فقط (بإذن الوصول إلى بيانات الاستخدام). نسخة PWA هذه تعتمد على الفحص اليدوي والتذكير اليومي، ولا تستطيع الوصول لبيانات استخدام التطبيقات الأخرى من المتصفح.</p></div>`;
}
function viewAbout(app) {
  app.innerHTML = `
  <div class="card"><h2>حول التطبيق</h2>
  <p>الأرجوان لاختبار تطبيقات غوغل الخاص بالأرجوان — منصة تبادل اختبار التطبيقات بين المطورين لتحقيق شرط Google Play: 12 مختبراً لمدة 14 يوماً قبل الإصدار العلني.</p>
  <p class="muted">النسخة: PWA 1.0 — البيانات محلية على جهازك. الإصدار: الأرجوان سوفت وير.</p>
  <p class="muted">المشرفة: مهندسة حسناء — شركة الأرجوان للبرمجيات. توجه من يحتاج مساعدة في تطبيقه، ولا تشارك في حوارات جانبية إلا ما يتعلق بالتطبيق والاختبارات.</p></div>`;
}

/* ---------- لوحة الإدارة (مغلقة: المالك والمشرفة فقط) ---------- */
function viewAdmin(app, me) {
  if (!Auth.isAdmin(me)) { app.innerHTML = `<div class="card center"><h2>للمشرفة فقط</h2><p class="muted">هذه اللوحة مغلقة.</p></div>`; return; }
  const users = Store.users();
  const apps = Store.apps();
  const pending = apps.filter(a => a.status === "pending");
  app.innerHTML = `
  <div class="card admin-only"><h2>🛡️ لوحة الإدارة</h2>
  <p class="muted">مغلقة بالكامل: المالك «محمد» والمشرفة «حسناء» فقط. التطبيق واللوحة شيء واحد — نفس البيانات وتزامن تلقائي.</p>
  <div class="grid2">
    <div class="stat"><div class="n">${users.length}</div><div class="t">عضو</div></div>
    <div class="stat"><div class="n">${apps.length}</div><div class="t">تطبيق</div></div>
    <div class="stat"><div class="n">${pending.length}</div><div class="t">بانتظار الاعتماد</div></div>
    <div class="stat"><div class="n">${Store.checks().filter(c => c.date === todayStr()).length}</div><div class="t">فحص اليوم</div></div>
  </div></div>
  <div class="card"><h3>تطبيقات بانتظار الاعتماد (${pending.length})</h3>
  ${pending.map(a => `<div class="msg"><strong>${esc(a.appName)}</strong> — ${esc(a.ownerName)}<div class="row"><button class="btn small primary" onclick="adminApprove('${a.id}')">اعتماد</button><button class="btn small danger" onclick="adminDeleteApp('${a.id}')">حذف</button></div></div>`).join("") || "<p class='muted'>لا طلبات معلقة.</p>"}</div>
  <div class="card"><h3>كل الأعضاء</h3>
  ${users.map(u => `<div class="msg"><strong>${esc(u.name)}</strong> <span class="chip">${u.role === "owner" ? "المالك" : u.role === "moderator" ? "المشرفة" : "عضو"}</span><div class="meta">${esc(countryName(u.country))} • انضم ${fmtDate(u.createdAt)}</div>
  ${Auth.isOwner(me) && u.role !== "owner" ? `<button class="btn small danger" onclick="adminSuspend('${u.id}')">إيقاف الحساب</button>` : ""}</div>`).join("")}</div>
  <div class="card"><h3>كل التطبيقات</h3>
  ${apps.map(a => `<div class="msg"><strong>${esc(a.appName)}</strong> — ${esc(a.ownerName)} • ${a.status === "approved" ? "معتمد" : "معلق"} • ${appTestDays(a.id)}/14 يوماً
  <div class="row"><button class="btn small ghost" onclick="adminDeleteApp('${a.id}')">حذف</button></div></div>`).join("") || "<p class='muted'>لا تطبيقات.</p>"}</div>
  <div class="card"><h3>رسائل إرشادية</h3>
  <p class="muted">أرسل إرشاداً إلى الدردشة العامة بصفتك المشرفة — بأسلوب طبيعي، وبلا حوارات جانبية.</p>
  <div class="row">
    <select id="guideTpl" style="flex:1">
      <option value="أهلاً بكم في التبادل! أضيفوا تطبيقاتكم من «إضافة تطبيقي» وافحصوا تطبيقات اليوم من شاشة التبادل.">ترحيب</option>
      <option value="تذكير: فحص اليوم ضروري لاستمرار شرط الـ 14 يوماً. من لم يفحص بعد، يفحص الآن من شاشة التبادل.">تذكير بالفحص</option>
      <option value="آسفة تأخرت شويه، عندي شغل بالبيت. من يحتاج مساعدة بتطبيقه يكتب هنا وأرد عليه.">اعتذار عن التأخر</option>
      <option value="كيف تنشئ رابط المجموعة: من Play Console ← الاختبار المغلق ← المختبرون، أنشئ مجموعة وانسخ رابطها، والصقه في نموذج إضافة التطبيق.">شرح رابط المجموعة</option>
    </select>
    <button class="btn primary" onclick="sendGuidance()">إرسال</button>
  </div></div>
  <div class="card"><h3>مراقبة الدردشة</h3>
  ${Store.messages().filter(m => m.room === "general").slice(-10).map(m => `<div class="msg"><strong>${esc(m.senderName)}</strong>: ${esc(m.text)} <button class="linkbtn" onclick="adminDeleteMsg('${m.id}')">حذف</button></div>`).join("") || "<p class='muted'>لا رسائل.</p>"}</div>`;
}
function adminApprove(appId) {
  const apps = Store.apps();
  const a = apps.find(x => x.id === appId);
  a.status = "approved"; Store.saveApps(apps);
  notify(a.ownerId, `اعتُمد تطبيقك «${a.appName}» في التبادل.`);
  toast("اعتُمد التطبيق"); render();
}
function adminDeleteApp(appId) {
  if (!confirm("حذف هذا التطبيق نهائياً؟")) return;
  Store.saveApps(Store.apps().filter(a => a.id !== appId));
  toast("حُذف التطبيق"); render();
}
function adminSuspend(userId) {
  if (!confirm("إيقاف هذا الحساب نهائياً؟")) return;
  const me = Auth.current();
  const u = Store.users().find(x => x.id === userId);
  if (u.role === "owner") return toast("لا يمكن إيقاف حساب المالك.");
  Store.saveUsers(Store.users().filter(x => x.id !== userId));
  toast("أُوقف الحساب"); render();
}
function adminDeleteMsg(msgId) {
  Store.saveMessages(Store.messages().filter(m => m.id !== msgId));
  toast("حُذفت الرسالة"); render();
}
function sendGuidance() {
  const me = Auth.current();
  const text = $("#guideTpl").value;
  const msgs = Store.messages();
  msgs.push({ id: uid(), room: "general", senderId: me.id, senderName: me.name + " (المشرفة)", text, fileName: "", fileData: "", createdAt: new Date().toISOString() });
  Store.saveMessages(msgs.slice(-500));
  toast("أُرسل الإرشاد");
  render();
}

/* ---------- التنبيهات ---------- */
function openNotifs() {
  const me = Auth.current();
  if (!me) return;
  const list = Store.notifs().filter(n => n.userId === me.id);
  openModal(`<h2>التنبيهات</h2>${list.length ? list.map(n => `<div class="msg">${esc(n.text)}<div class="who">${fmtDT(n.createdAt)}</div></div>`).join("") : "<p class='muted'>لا تنبيهات.</p>"}<p class='center'><button class='linkbtn' onclick='markNotifsRead(); closeModal();'>تحديد الكل كمقروء وإغلاق</button></p>`);
}
function markNotifsRead() {
  const me = Auth.current();
  Store.saveNotifs(Store.notifs().map(n => n.userId === me.id ? { ...n, read: true } : n));
  render();
}

/* ---------- نشر الإحصائيات ---------- */
function publishStats() {
  const s = stats();
  const me = Auth.current();
  const text = `إحصائياتي في الأرجوان لاختبار تطبيقات غوغل — ${me.name}\nالمختبرون: ${s.testers} • التطبيقات: ${s.apps} • فحصت اليوم: ${s.myChecksToday(me.id)} • نجوم اليوم: ${s.starsToday} ⭐`;
  navigator.clipboard.writeText(text).then(() => toast("نُشرت الإحصائيات — نُسخت للمشاركة")).catch(() => toast(text));
}

/* ---------- التنقّل بالسحب: الرئيسية ← الدردشة ← الرئيسية ---------- */
let swipeStartX = null, swipeStartY = null, swipeStartTarget = null;
function bindSwipe() {
  document.addEventListener("touchstart", e => {
    if (e.touches.length !== 1) return;
    const t = e.touches[0];
    swipeStartX = t.clientX; swipeStartY = t.clientY; swipeStartTarget = e.target;
  }, { passive: true });
  document.addEventListener("touchend", e => {
    if (swipeStartX == null) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - swipeStartX, dy = t.clientY - swipeStartY;
    const target = swipeStartTarget;
    swipeStartX = swipeStartY = swipeStartTarget = null;
    if (Math.abs(dx) < 72 || Math.abs(dy) > 60) return;
    if (target && target.closest && target.closest("input, textarea, select, [contenteditable], .modal, .modal-back, #drawer, .drawer, #drawerOverlay, dialog")) return;
    if (route === "home" && dx < 0) go("chat");
    else if (route === "chat" && dx > 0) go("home");
  }, { passive: true });
}

/* ---------- التهيئة ---------- */
function bindChrome() {
  $("#menuBtn").onclick = () => { $("#drawer").classList.add("open"); $("#drawerOverlay").hidden = false; };
  $("#drawerOverlay").onclick = closeDrawer;
  $$("#drawer [data-nav]").forEach(b => b.onclick = () => { closeDrawer(); go(b.dataset.nav); });
  $("#logoutBtn").onclick = () => { Auth.logout(); closeDrawer(); render(); };
  $("#bellBtn").onclick = openNotifs;
  $("#chatBtn").onclick = () => go("chat");
  $("#refreshBtn").onclick = () => render();
  $("#checkNowBtn").onclick = () => startRound();
  $("#themeSelect").onchange = e => { document.documentElement.dataset.theme = e.target.value; LS.write("theme", e.target.value); };
  $("#cardSizeSelect").onchange = e => { document.body.style.setProperty("--radius", e.target.value === "small" ? "8px" : "14px"); LS.write("cardSize", e.target.value); };
  const theme = LS.read("theme", "light");
  document.documentElement.dataset.theme = theme; $("#themeSelect").value = theme;
  if (LS.read("cardSize", "big") === "small") document.body.style.setProperty("--radius", "8px");
}
function closeDrawer() { $("#drawer").classList.remove("open"); $("#drawerOverlay").hidden = true; }

window.addEventListener("hashchange", () => {
  const r = location.hash.replace("#/", "") || "home";
  if (r !== route) { route = r; render(); }
});

// دوال مستخدمة من HTML المضمّن
window.go = go; window.openAddApp = openAddApp; window.closeModal = closeModal;
window.setExchangeTab = setExchangeTab; window.setExchangeFilter = setExchangeFilter;
window.renderExchangeSearch = renderExchangeSearch; window.checkApp = checkApp;
window.startRound = startRound; window.roundDone = roundDone; window.roundSkip = roundSkip;
window.recordSkip = recordSkip; window.showRoundStep = showRoundStep;
window.openSummary = openSummary; window.sendSummaryWhatsApp = sendSummaryWhatsApp;
window.copySummary = copySummary; window.openWhyNotTested = openWhyNotTested;
window.publishVersion = publishVersion; window.deleteMyApp = deleteMyApp;
window.downloadEmails = downloadEmails; window.copyEmails = copyEmails; window.downloadCSV = downloadCSV;
window.renderDiscover = renderDiscover; window.sendInvite = sendInvite;
window.demandReturn = demandReturn; window.publishStats = publishStats;
window.adminApprove = adminApprove; window.adminDeleteApp = adminDeleteApp;
window.adminSuspend = adminSuspend; window.adminDeleteMsg = adminDeleteMsg;
window.sendGuidance = sendGuidance; window.markNotifsRead = markNotifsRead;

(async function init() {
  await provisionAdmins();
  bindChrome();
  bindSwipe();
  const r = location.hash.replace("#/", "") || "home";
  route = r;
  render();
})();
