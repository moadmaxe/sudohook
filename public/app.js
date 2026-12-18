/* SudoHook: the app frame. Who is logged in, the data, the address bar, the side menu, notifications. */
const S = {
  user: null, workspace: null, role: null, workspaces: [], plan: null, testMode: false, tester: false, unread: 0,
  channels: [], posts: [], tags: [], groups: [], snippets: [], comments: [], cards: [],
  filter: { channel: null, group: null, tag: null },
  cal: { view: null, anchor: Date.now() },
  ready: false,
};
const R = { parts: [], query: {} };
const AUTH_PAGES = ["login", "signup", "forgot", "reset", "invite", "welcome"];

const canManage = () => S.role === "owner" || S.role === "admin";
const needsApproval = () => S.role === "contributor";
const chById = (id) => S.channels.find((c) => c.id === id);
const tagById = (id) => S.tags.find((t) => t.id === id);
const isPhone = () => matchMedia("(max-width: 760px)").matches;

/* ---------- address bar ---------- */
function parseRoute() {
  R.parts = location.pathname.split("/").filter(Boolean);
  R.query = Object.fromEntries(new URLSearchParams(location.search));
}
function go(path, replace = false) {
  if (path !== location.pathname + location.search) history[replace ? "replaceState" : "pushState"](null, "", path);
  parseRoute();
  render();
  $("main")?.scrollTo?.(0, 0);
}
addEventListener("popstate", () => { parseRoute(); render(); });
document.addEventListener("click", (e) => {
  const a = e.target.closest("a[data-go]");
  if (a && !e.metaKey && !e.ctrlKey) { e.preventDefault(); go(a.getAttribute("href")); }
});

/* ---------- data ---------- */
async function loadMe() {
  const me = await api("/api/me");
  Object.assign(S, { user: me.user, workspace: me.workspace, role: me.role, workspaces: me.workspaces, plan: me.plan, testMode: me.testMode, tester: me.tester, contact: me.contact, billing: me.billing, unread: me.unread });
  setZone(me.user.timezone);
  setLang(me.user.lang);
  applyTheme(me.user.prefs?.theme || "light");
  siteNote(me.site?.banner);
}
/** A message from SudoHook to everyone (set by the owner). Closing it hides that message only. */
function siteNote(b) {
  let el = $("sitenote");
  const key = b ? String(hue(b.text)) + b.text.length : "";
  if (!b || localStorage.getItem("sh_note_closed") === key) return el?.remove();
  if (!el) { el = document.createElement("div"); el.id = "sitenote"; $("main").prepend(el); }
  el.className = `sitenote ${b.kind === "warn" ? "warn" : ""}`;
  el.setAttribute("role", "status");
  el.innerHTML = `${icon(b.kind === "warn" ? I.alert : I.bell, "sm")}<span class="grow">${esc(b.text)}</span><button class="iconbtn" aria-label="${esc(T("Close"))}">${icon(I.x, "sm")}</button>`;
  el.querySelector("button").onclick = () => { localStorage.setItem("sh_note_closed", key); el.remove(); };
}
async function load() {
  await loadMe();
  const [ch, p, tg, gr, sn, cm] = await Promise.all([api("/api/channels"), api("/api/posts"), api("/api/tags"), api("/api/groups"), api("/api/snippets"), api("/api/comments")]);
  S.cards = (await api("/api/comment-cards")).cards;
  S.channels = ch.channels; S.posts = p.posts; S.tags = tg.tags; S.groups = gr.groups; S.snippets = sn.snippets; S.comments = cm.comments;
  if (S.filter.channel && !chById(S.filter.channel)) S.filter.channel = null;
  if (S.filter.group && !S.groups.find((g) => g.id === S.filter.group)) S.filter.group = null;
  if (S.filter.tag && !tagById(S.filter.tag)) S.filter.tag = null;
  S.ready = true;
  render();
}
function applyTheme(t) {
  localStorage.setItem("sh_theme", t);
  const dark = t === "dark" || (t === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
}

/** The channels shown right now: one picked on the left, a group, or all. */
function shownChannels() {
  if (S.filter.channel) return S.channels.filter((c) => c.id === S.filter.channel);
  if (S.filter.group) { const g = S.groups.find((x) => x.id === S.filter.group); return S.channels.filter((c) => g?.channels.includes(c.id)); }
  return S.channels;
}
/** Posts (not ideas) of the shown channels, with the tag filter. */
function shownPosts() {
  const ids = new Set(shownChannels().map((c) => c.id));
  return S.posts.filter((p) => p.channel_id && ids.has(p.channel_id) && (!S.filter.tag || p.tags.includes(S.filter.tag)));
}

/* ---------- drawing ---------- */
const NAV = [
  ["calendar", I.cal, "Calendar"], ["studio", I.studio, "Video styles"], ["ideas", I.idea, "Ideas"], ["winners", I.repost, "Winners"], ["results", I.chart, "Results"], ["comments", I.chat, "Comments"],
  ["ai", I.spark, "Connect your AI"],
];
function render() {
  $("boot").classList.add("hide");
  const page = R.parts[0] || "calendar";
  if (AUTH_PAGES.includes(page) || (!R.parts[0] && !S.ready)) {
    $("shell").classList.add("hide");
    $("authview").classList.remove("hide");
    return R.parts[0] ? renderAuth(page) : renderLanding();
  }
  if (!S.ready) return;
  // An AI app asked to connect and the person had to log in first: back to its "Allow" screen.
  const [waiting, since] = (sessionStorage.getItem("sh_ai") || "").split("|");
  if (page !== "oauth" && page !== "invite" && waiting?.startsWith("/oauth/authorize?") && Date.now() - since < 15 * 60_000) { sessionStorage.removeItem("sh_ai"); return go(waiting, true); }
  if (page === "oauth") { $("shell").classList.add("hide"); $("authview").classList.remove("hide"); return renderConsent(); }
  $("authview").classList.add("hide");
  $("shell").classList.remove("hide");
  renderSide();
  renderTabbar();
  const views = { calendar: renderCalendar, ideas: renderIdeas, winners: renderWinners, results: renderResults, comments: renderComments, studio: renderStudio, ai: renderAi, settings: renderSettings };
  (views[page] ?? renderCalendar)();
  document.title = `${T(page === "settings" ? "Settings" : NAV.find((n) => n[0] === page)?.[2] ?? "Calendar")} · SudoHook`;
}

function renderSide() {
  const page = R.parts[0] || "calendar";
  const ws = S.workspace;
  const unanswered = S.comments.filter((c) => !c.mine && !c.reply && !c.done).length;
  const ideas = S.posts.filter((p) => p.status === "idea").length;
  const count = { ideas, comments: unanswered, winners: winnersToRepost().length };
  const row = (c) => `<button class="chrow ${S.filter.channel === c.id ? "on" : ""}" data-pick-channel="${c.id}" title="${esc(c.name)} · ${esc(NET_NAME(c.provider))}">
      ${chAvatar(c, "sm")}<span class="grow ell">${esc(c.name)}</span>
      ${c.status === "needs_refresh" ? `<i class="dot red" title="${T("Requires refreshing")}"></i>` : c.locked ? `<span class="tiny warn" title="${T("Over your plan")}">${icon(I.alert, "xs")}</span>` : c.paused ? `<span class="tiny muted" title="${T("Queue paused")}">${icon(I.pause, "xs")}</span>` : c.scheduled ? `<span class="n">${c.scheduled}</span>` : ""}</button>`;
  $("side").innerHTML = `
    <a class="logo sidelogo" href="/calendar" data-go aria-label="SudoHook">${LOGO}<span>sudohook</span></a>
    <button class="wsbtn" id="wsbtn" aria-haspopup="menu">
      ${wsMark(ws)}
      <span class="grow ell"><b class="ell">${esc(ws.name)}</b><small>${esc(T(planName(S.plan.id)))}${ws.demo ? " · " + T("Demo") : ""}</small></span>${icon(I.down, "xs")}
    </button>
    <button class="new" data-new>${icon(I.plus)}${T("New post")}</button>
    <nav class="nav">${NAV.map(([k, ic, label]) => `<a href="/${k}" data-go class="navi ${page === k ? "on" : ""}">${icon(ic)}<span class="grow">${T(label)}</span>${count[k] ? `<span class="n">${count[k]}</span>` : ""}</a>`).join("")}</nav>
    <div class="side-h"><span>${T("Channels")}</span>${canManage() ? `<button class="iconbtn sm" data-connect title="${T("Connect channel")}" aria-label="${T("Connect channel")}">${icon(I.plus)}</button>` : ""}</div>
    <div class="chlist">
      ${S.channels.length ? `<button class="chrow ${!S.filter.channel && !S.filter.group ? "on" : ""}" data-pick-channel=""><span class="ava sm allava">${icon(I.globe)}</span><span class="grow">${T("All channels")}</span></button>` : ""}
      ${S.channels.map(row).join("")}
      ${!S.channels.length ? `<p class="side-empty">${T("No channels yet.")}${canManage() ? ` <button class="link" data-connect>${T("Connect one")}</button>` : ""}</p>` : ""}
    </div>
    ${S.groups.length ? `<div class="side-h"><span>${T("Channel groups")}</span></div><div class="chlist">${S.groups.map((g) => `<button class="chrow ${S.filter.group === g.id ? "on" : ""}" data-pick-group="${g.id}"><span class="ava sm allava">${icon(I.folder)}</span><span class="grow ell">${esc(g.name)}</span><span class="tiny muted">${g.channels.length}</span></button>`).join("")}</div>` : ""}
    <div class="sidefoot">
      ${planCard()}
      ${S.testMode ? `<div class="testcard"><b>${T("Test mode")}</b><span>${S.workspace.paused ? T("Posting is paused.") : T("Nothing is really posted yet.")}</span>${canManage() ? `<button class="btn b sm" data-pause-ws>${icon(S.workspace.paused ? I.play : I.pause, "xs")}${S.workspace.paused ? T("Resume everything") : T("Pause everything")}</button>` : ""}</div>` : ""}
      <a href="/settings" data-go class="navi ${page === "settings" ? "on" : ""}">${icon(I.gear)}<span class="grow">${T("Settings")}</span>${S.channels.some((c) => c.status === "needs_refresh") ? `<i class="dot red"></i>` : ""}</a>
      <button class="userbtn" id="userbtn">${personAvatar(S.user, "sm")}<span class="grow ell"><b class="ell">${esc(S.user.name)}</b><small class="ell">${esc(S.user.email)}</small></span>${icon(I.dots, "xs")}</button>
    </div>`;
}

/** The next plan up, for the owner only. Nothing to sell on Team. */
const nextPlan = () => S.role !== "owner" ? null : S.plan.id === "free" ? { name: "Essentials", price: 9 } : S.plan.id === "essentials" ? { name: "Team", price: 19 } : null;
const getPlan = (n) => T("Get {plan} · {price}", { plan: T(n.name), price: money(n.price) });

/** The channel shelf: one circle per channel the plan allows, filled by the connected ones. */
function planCard() {
  const next = nextPlan();
  if (!next) return "";
  const limit = S.plan.channels, free = Math.max(0, limit - S.channels.length), active = S.channels.filter((c) => !c.locked);
  const slot = canManage() ? `<button class="pslot" data-connect title="${T("Connect channel")}" aria-label="${T("Connect channel")}">${icon(I.plus, "xs")}</button>` : `<span class="pslot"></span>`;
  return `<div class="plancard">
    <div><b>${free === 0 ? T("All channel spots are full") : free === 1 ? T("1 channel spot free") : T("{n} channel spots free", { n: free })}</b><small>${T("{plan} plan", { plan: T(planName(S.plan.id)) })}</small></div>
    <div class="pslots">${active.slice(0, limit).map((c) => `<span title="${esc(c.name)}">${chAvatar(c, "sm")}</span>`).join("")}${slot.repeat(free)}</div>
    <a class="pgo" href="/settings/billing" data-go>${getPlan(next)}</a>
  </div>`;
}

function renderTabbar() {
  const page = R.parts[0] || "calendar";
  const moreOn = ["studio", "ideas", "comments", "ai", "settings"].includes(page);
  $("tabbar").innerHTML = [
    ["calendar", I.cal, "Calendar"], ["winners", I.repost, "Winners"], ["new", I.plus, "New"], ["results", I.chart, "Results"], ["more", I.menu, "More"],
  ].map(([k, ic, label]) => k === "new"
    ? `<button class="tab newtab" data-new aria-label="${T("New post")}">${icon(ic)}</button>`
    : k === "more" ? `<button class="tab ${moreOn ? "on" : ""}" id="moretab" aria-haspopup="menu">${icon(ic)}<span>${T(label)}</span>${S.comments.some((c) => !c.mine && !c.reply && !c.done) ? `<i class="dot red tabdot"></i>` : ""}</button>`
    : `<a href="/${k}" data-go class="tab ${page === k ? "on" : ""}">${icon(ic)}<span>${T(label)}</span>${k === "comments" && S.comments.some((c) => !c.mine && !c.reply && !c.done) ? `<i class="dot red tabdot"></i>` : ""}</a>`).join("");
}

/** The bar at the top of each page: title on the left, the page's buttons, then the bell. */
function topbar(title, tools = "", sub = "") {
  const phoneFilter = isPhone() && S.channels.length && ["results"].includes(R.parts[0])
    ? `<select class="select sm phonefilter" id="phonefilter" aria-label="${T("Channels")}"><option value="">${T("All channels")}</option>${S.channels.map((c) => `<option value="${c.id}" ${S.filter.channel === c.id ? "selected" : ""}>${esc(c.name)} · ${esc(NET_NAME(c.provider))}</option>`).join("")}</select>` : "";
  $("top").innerHTML = `<div class="tleft"><h1>${title}</h1>${sub ? `<p class="sub">${sub}</p>` : ""}</div>
    <div class="tools">${tools}${phoneFilter}${isPhone() && nextPlan() && (R.parts[0] || "calendar") === "calendar" ? `<a class="planpill" href="/settings/billing" data-go>${getPlan(nextPlan())}</a>` : ""}
      ${themeButton()}<button class="iconbtn bell" id="bell" aria-label="${T("Notifications")}">${icon(I.bell)}${S.unread ? `<span class="bubble">${S.unread > 9 ? "9+" : S.unread}</span>` : ""}</button></div>`;
}

/** The moon / sun button: switches light and dark at once and remembers it on the account. */
const SUN = "M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4";
const MOON = "M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z";
const isDark = () => document.documentElement.classList.contains("dark");
const themeButton = () => `<button class="iconbtn themebtn" data-theme-toggle aria-label="${isDark() ? T("Light mode") : T("Dark mode")}" title="${isDark() ? T("Light mode") : T("Dark mode")}">${icon(isDark() ? SUN : MOON)}</button>`;
function toggleTheme() {
  const t = isDark() ? "light" : "dark";
  applyTheme(t);
  all("[data-theme-toggle]").forEach((b) => b.outerHTML = themeButton());
  if (S.ready) { S.user.prefs = { ...S.user.prefs, theme: t }; api("/api/me", "PATCH", { prefs: { theme: t } }).catch(() => {}); }
}

const planName = (id) => ({ free: "Free", essentials: "Essentials", team: "Team" })[id] ?? id;

/* ---------- notifications ---------- */
function noteText(n) {
  const d = n.data || {};
  return {
    failed: T("A post to {channel} didn't go out: {reason}", d),
    pin_comment: T("Your comment is up on {channel}. Tap to open it and pin it.", d),
    cover_failed: T("Posted on {channel}, but the thumbnail was refused: {reason}", d),
    comment_failed: T("Posted on {channel}, but the first comment didn't go out: {reason}", d),
    needs_refresh: T("{channel} needs refreshing", d),
    approval: T("{who} sent a post for approval ({channel})", d),
    approved: T("Your post for {channel} was approved", d),
    rejected: T("Your post for {channel} went back to drafts", d),
    repost: T("A winner will be posted again on {channel}, {when}", d),
    draft_ready: T("A draft is ready: {title} (v{n})", d),
  }[n.kind] ?? n.kind;
}
const NOTE_ICON = { failed: I.alert, pin_comment: I.up, comment_failed: I.chat, cover_failed: I.alert, needs_refresh: I.refresh, approval: I.users, approved: I.check, rejected: I.edit, repost: I.repost, draft_ready: I.studio };
async function openNotifications(anchor) {
  closeMenus();
  const { notifications } = await api("/api/notifications").catch(() => ({ notifications: [] }));
  const m = document.createElement("div");
  m.className = "menu notes";
  m.innerHTML = `<div class="nhead"><b>${T("Notifications")}</b>${notifications.some((n) => !n.read_at) ? `<button class="link" data-readall>${T("Mark all as read")}</button>` : ""}</div>
    ${notifications.length ? notifications.map((n) => `<button class="note ${n.read_at ? "" : "unread"} k-${n.kind}" data-note="${n.id}" data-link="${esc(n.link)}" data-url="${esc(n.kind === "pin_comment" ? n.data?.url ?? "" : "")}">
      <span class="nic">${icon(NOTE_ICON[n.kind] ?? I.bell)}</span><span class="grow"><span>${esc(noteText(n))}</span><small>${esc(ago(n.created_at))}</small></span></button>`).join("")
      : `<p class="muted pad">${T("Nothing new. Failed posts and channels that need you show up here.")}</p>`}`;
  document.body.append(m);
  const r = anchor.getBoundingClientRect();
  m.style.left = Math.max(8, Math.min(innerWidth - m.offsetWidth - 8, r.right - m.offsetWidth)) + "px";
  m.style.top = r.bottom + 6 + "px";
  m.addEventListener("click", async (e) => {
    e.stopPropagation();
    if (e.target.closest("[data-readall]")) { await api("/api/notifications/read", "POST", {}); S.unread = 0; m.remove(); render(); return; }
    const b = e.target.closest("[data-note]");
    if (!b) return;
    // Opened before anything is awaited, or the browser blocks the new tab.
    const outside = /^https:\/\//.test(b.dataset.url);
    if (outside) window.open(b.dataset.url, "_blank", "noopener,noreferrer");
    await api("/api/notifications/read", "POST", { ids: [b.dataset.note] }).catch(() => {});
    S.unread = Math.max(0, S.unread - (b.classList.contains("unread") ? 1 : 0));
    m.remove();
    if (!outside) go(b.dataset.link || "/calendar");
  });
}

/* ---------- workspace and user menus ---------- */
function workspaceMenu(anchor) {
  popMenu(anchor, [
    { head: T("Workspaces") },
    ...S.workspaces.map((w) => ({ label: w.name + (w.demo ? ` (${T("demo")})` : ""), html: wsMark(w, "xs"), on: w.id === S.workspace.id, run: () => switchWorkspace(w.id) })),
    { sep: true },
    { label: T("New workspace"), icon: I.plus, run: newWorkspaceDialog },
    { label: T("Workspace settings"), icon: I.gear, run: () => go("/settings/general"), hide: !canManage() },
    { label: T("Team"), icon: I.users, run: () => go("/settings/team") },
  ]);
}
async function switchWorkspace(id) {
  S.filter = { channel: null, group: null, tag: null };
  await attempt(() => api("/api/workspaces/switch", "POST", { id }));
  go("/calendar");
}
function newWorkspaceDialog() {
  dialog({
    title: T("New workspace"),
    body: `<label class="lbl">${T("Name")}<input class="field" id="nwname" maxlength="60" placeholder="${T("e.g. the name of your brand or client")}"></label><p class="muted small">${T("Each workspace has its own channels, team, posts and plan.")}</p>`,
    buttons: [{ label: T("Cancel"), value: null }, { label: T("Create"), kind: "a", run: async (v) => {
      const name = v.querySelector("#nwname").value.trim();
      const r = await attempt(() => api("/api/workspaces", "POST", { name }), T("Workspace created"));
      if (r) go("/calendar");
      return r ? true : false;
    } }],
  });
}
function userMenu(anchor) {
  popMenu(anchor, [
    { label: T("Profile"), icon: I.users, run: () => go("/settings/profile") },
    { label: T("Preferences"), icon: I.gear, run: () => go("/settings/preferences") },
    { label: T("Notifications"), icon: I.bell, run: () => go("/settings/notifications") },
    { sep: true },
    { label: T("Log out"), icon: I.logout, run: logout },
  ]);
}
async function logout() {
  await api("/api/auth/logout", "POST", {}).catch(() => {});
  Object.assign(S, { user: null, ready: false, posts: [], channels: [] });
  go("/");
}

/* ---------- clicks everywhere ---------- */
document.addEventListener("click", (e) => {
  const t = e.target;
  if (t.closest("[data-theme-toggle]")) return toggleTheme();
  if (t.closest("[data-pause-ws]")) { const paused = !S.workspace.paused; return attempt(() => api("/api/workspace", "PATCH", { paused }), paused ? T("Everything is paused. Nothing goes out until you resume.") : T("Posting resumed.")); }
  if (t.closest("[data-new]")) return openComposer({ at: +t.closest("[data-new]").dataset.at || undefined });
  if (t.closest("[data-connect]")) return openConnect();
  if (t.closest("#bell")) { e.stopPropagation(); return openNotifications(t.closest("#bell")); }
  if (t.closest("#wsbtn")) { e.stopPropagation(); return workspaceMenu(t.closest("#wsbtn")); }
  if (t.closest("#moretab")) { e.stopPropagation(); return popMenu(t.closest("#moretab"), [
    { label: T("Video styles"), icon: I.studio, run: () => go("/studio") }, { label: T("Ideas"), icon: I.idea, run: () => go("/ideas") }, { label: T("Comments"), icon: I.chat, run: () => go("/comments"), hint: S.comments.filter((c) => !c.mine && !c.reply && !c.done).length || "" },
    { label: T("Connect your AI"), icon: I.spark, run: () => go("/ai") },
    { label: T("Settings"), icon: I.gear, run: () => go("/settings") }, nextPlan() && { label: getPlan(nextPlan()), icon: I.up, run: () => go("/settings/billing") }, { sep: true }, { label: T("Log out"), icon: I.logout, run: logout }]); }
  if (t.closest("#userbtn")) { e.stopPropagation(); return userMenu(t.closest("#userbtn")); }
  const pc = t.closest("[data-pick-channel]");
  if (pc) { S.filter.channel = pc.dataset.pickChannel || null; S.filter.group = null; if (!["calendar", "results"].includes(R.parts[0])) return go("/calendar"); return render(); }
  const pg = t.closest("[data-pick-group]");
  if (pg) { S.filter.group = S.filter.group === pg.dataset.pickGroup ? null : pg.dataset.pickGroup; S.filter.channel = null; if (!["calendar", "results"].includes(R.parts[0])) return go("/calendar"); return render(); }
});
document.addEventListener("change", (e) => {
  if (e.target.id === "phonefilter") { S.filter.channel = e.target.value || null; S.filter.group = null; render(); }
});
document.addEventListener("keydown", (e) => {
  if (e.key.toLowerCase() === "n" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.target.closest("input,textarea,select,[contenteditable]") && S.ready && !$("composer").classList.contains("open") && !document.querySelector(".dialog-veil")) {
    e.preventDefault();
    openComposer({});
  }
});
let resizeTimer;
addEventListener("resize", () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { if (S.ready && R.parts[0] !== "oauth" && !AUTH_PAGES.includes(R.parts[0])) render(); }, 200); });

/* ---------- start ---------- */
async function boot() {
  parseRoute();
  setLang(localStorage.getItem("sh_lang") || ((navigator.language || "en").slice(0, 2) === "fr" ? "fr" : "en"));
  const page = R.parts[0];
  try {
    await load();
    if (AUTH_PAGES.includes(page) && page !== "invite") return go("/calendar", true);
    if (!page) return go("/calendar", true);
    render();
    if (page !== "oauth") offerChannel();
  } catch (e) {
    if (e.code === "login" || e.status === 401) {
      if (page === "oauth") sessionStorage.setItem("sh_ai", `${location.pathname}${location.search}|${Date.now()}`);
      if (page && !AUTH_PAGES.includes(page)) history.replaceState(null, "", "/login?next=" + encodeURIComponent(location.pathname + location.search));
      parseRoute();
      render();
    } else {
      $("boot").innerHTML = `<p class="muted">${esc(e.message)}</p>`;
    }
  }
  // While a post is on its way out, look every few seconds, so "Published" appears without reloading.
  setInterval(() => S.posts?.some(onItsWay) && refreshPosts(), 4000);
  document.addEventListener("visibilitychange", () => refreshPosts()); // back on the tab: show what happened meanwhile
  // Every minute: new notifications, posts that went out.
  setInterval(async () => {
    if (!S.ready || document.hidden || $("composer").classList.contains("open")) return;
    const before = S.unread;
    try { await loadMe(); if (S.unread !== before) { const p = await api("/api/posts"); S.posts = p.posts; render(); } } catch {}
  }, 60_000);
}
/** Due now or being sent. Older than 3 hours means stuck (a paused channel), not on its way. */
const onItsWay = (p) => p.status === "sending" || (p.status === "scheduled" && p.publish_at <= Date.now() + 5000 && p.publish_at > Date.now() - 3 * 3600_000);
let refreshing = false;
async function refreshPosts() {
  if (refreshing || !S.ready || document.hidden || $("composer").classList.contains("open")) return;
  refreshing = true;
  try {
    const { posts } = await api("/api/posts");
    const mark = (list) => JSON.stringify(list.map((p) => [p.id, p.status, p.external_url, p.publish_at]));
    if (mark(posts) !== mark(S.posts)) { S.posts = posts; render(); }
  } catch {} finally { refreshing = false; }
}
addEventListener("DOMContentLoaded", boot);
