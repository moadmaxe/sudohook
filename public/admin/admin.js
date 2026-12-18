/* The owner's control room (the ADMIN_HOST address). Only reachable through Cloudflare Access + the Worker's own check.
   It shows accounts, plans, counts, states and errors; never keys, passwords or what people write. */
var S = { ready: false, user: null }; // core.js reads it
const X = {
  page: "overview", data: {}, sheet: null, timer: null,
  q: { people: "", workspaces: "" }, f: { people: "all", workspaces: "all" },
  sort: { people: ["created_at", -1], workspaces: ["created_at", -1] },
};
const IX = {
  shield: "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z", pulse: "M22 12h-4l-3 9L9 3l-3 9H2",
  key: "M15.5 7.5l3 3L22 7l-3-3M11.4 11.6a5.5 5.5 0 1 1-7.8 7.8 5.5 5.5 0 0 1 7.8-7.8zM11.4 11.6L21 2",
  euro: "M18 7a7 7 0 1 0 0 10M4 10h10M4 14h10", lock: "M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4", bolt: "M13 2L3 14h9l-1 8 10-12h-9z",
  sun: "M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4",
  moon: "M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z", gift: "M20 12v10H4V12M2 7h20v5H2zM12 22V7M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7zM12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z",
  ban: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM4.9 4.9l14.2 14.2", ext: "M18 13v6H5V6h6M15 3h6v6M10 14L21 3",
};
const PAGES = [
  { id: "overview", label: "Overview", icon: I.home },
  { id: "people", label: "People", icon: I.users },
  { id: "workspaces", label: "Workspaces", icon: I.folder },
  { id: "networks", label: "Networks", icon: I.globe },
  { id: "posts", label: "Posts", icon: I.cal },
  { id: "studio", label: "Studio & AI", icon: I.studio },
  { id: "health", label: "Health", icon: IX.pulse },
  { id: "settings", label: "Settings", icon: I.gear },
  { id: "log", label: "Action log", icon: I.list },
];
const DOCK = ["overview", "people", "workspaces", "health"];
const PLAN = { free: "Free", essentials: "Essentials", team: "Team" };
const MSG = {
  confirm_email: "Type the person's email exactly to confirm.", not_yourself: "Not on your own account.",
  pays_with_stripe: "This workspace pays with Stripe.", bad_date: "Pick a later date.", bad_plan: "Unknown plan.",
  stripe_refused: "Stripe did not confirm the cancellation, so nothing was deleted. Try again in a minute.", not_found: "It no longer exists.",
};
const STATE = { scheduled: "Scheduled", published: "Published", failed: "Failed", draft: "Drafts", pending: "Waiting for approval", idea: "Ideas", sending: "Sending now" };
const VSTATE = { todo: "To make", working: "AI working", draft: "To check", changes: "Changes asked", approved: "Approved", scheduled: "Scheduled", removed: "Removed" };

/* ---------- the server ---------- */
async function call(path, method = "GET", body) {
  let res;
  try { res = await fetch("/api/" + path, { method, headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined, credentials: "same-origin", cache: "no-store", signal: AbortSignal.timeout(30_000) }); }
  catch { throw new Error("No answer from the server. Check the connection and try again."); }
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(MSG[d.error] || (res.status === 404 ? "Your access pass expired. Reload the page." : `Something went wrong (${res.status}).`));
  return d;
}
const post = (path, body = {}) => call(path, "POST", body);

/* ---------- small helpers ---------- */
const plural = (n, one, many) => `${num(n)} ${n === 1 ? one : many}`;
const euro = (n) => `€${Math.round(n).toLocaleString("en-GB")}`;
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
const day = (d) => new Date(d + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short" });
const date = (ms) => (ms ? fmt(ms, { day: "numeric", month: "short", year: "numeric" }) : "—");
const seen = (ms) => (ms ? ago(ms) : "Never");
const planPill = (p, extra = "") => `<span class="xplan ${esc(p)}">${p === "team" ? icon(IX.bolt) : ""}${PLAN[p] ?? esc(p)}${extra}</span>`;
const empty = (text, ic = I.check) => `<div class="empty">${icon(ic)}${esc(text)}</div>`;
const netIcon = (p) => badge(p);
const bytes = (b) => (b >= 1024 * MB ? `${+(b / 1024 / MB).toFixed(1)} GB` : sizeText(b || 0));
function browserOf(a = "") {
  const b = /Edg\//.test(a) ? "Edge" : /OPR|Opera/.test(a) ? "Opera" : /Firefox/.test(a) ? "Firefox" : /Chrome|CriOS/.test(a) ? "Chrome" : /Safari/.test(a) ? "Safari" : "A browser";
  const o = /iPhone/.test(a) ? "iPhone" : /iPad/.test(a) ? "iPad" : /Android/.test(a) ? "Android" : /Windows/.test(a) ? "Windows" : /Mac OS/.test(a) ? "Mac" : /Linux/.test(a) ? "Linux" : "";
  return o ? `${b} on ${o}` : b;
}
function hello() {
  const h = +fmt(Date.now(), { hour: "numeric", hour12: false });
  return h < 5 ? "Good night" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}
function head(title, sub, tools = "") {
  return `<header class="xphead"><div><h1>${esc(title)}</h1>${sub ? `<div class="xsub">${sub}</div>` : ""}</div><div class="xtools">${tools}
    <button class="btn b sm" data-act="refresh">${icon(I.refresh, "sm")}Refresh</button></div></header>`;
}

/** A bar chart of days: [{d: "YYYY-MM-DD", n}] */
function bars(series, { h = 170, mark = "today" } = {}) {
  const W = 640, foot = 24, top = 14, max = Math.max(1, ...series.map((s) => s.n));
  const step = max <= 4 ? 1 : max <= 10 ? 2 : Math.ceil(max / 4 / 5) * 5;
  const nice = Math.ceil(max / step) * step, bw = W / series.length, scale = (h - foot - top) / nice;
  const today = new Date().toISOString().slice(0, 10);
  let out = `<svg class="xchart" viewBox="0 0 ${W} ${h}" role="img" aria-label="Chart">`;
  for (let v = 0; v <= nice; v += step) {
    const y = h - foot - v * scale;
    out += `<line class="gl" x1="0" x2="${W}" y1="${y}" y2="${y}"/><text class="ax" x="0" y="${y - 4}">${v}</text>`;
  }
  series.forEach((s, i) => {
    const bh = Math.max(s.n ? 3 : 2, s.n * scale), x = i * bw + bw * 0.2, y = h - foot - bh;
    out += `<g><title>${day(s.d)}: ${s.n}</title><rect class="bar ${!s.n ? "zero" : s.d === today && mark ? "today" : ""}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${(bw * 0.6).toFixed(1)}" height="${bh.toFixed(1)}" rx="3"/></g>`;
  });
  const lab = (i, anchor) => `<text class="ax" x="${(i * bw + bw / 2).toFixed(1)}" y="${h - 6}" text-anchor="${anchor}">${day(series[i].d)}</text>`;
  if (series.length) out += lab(0, "start") + lab(Math.floor(series.length / 2), "middle") + lab(series.length - 1, "end");
  return out + "</svg>";
}

/* ---------- frame ---------- */
function drawRail() {
  const o = X.data.overview, h = X.data.health;
  const alerts = h ? (h.failed24 > 0) + (h.broken > 0) + (h.sending > 0) + (clockLate(h) ? 1 : 0) : 0;
  const cnt = { people: o?.users, health: alerts || null };
  $("rail").innerHTML = `<div class="brand"><span class="mark"><img src="/mark.svg" alt=""></span><div><b>SudoHook</b><small>Control room</small></div></div>
    ${PAGES.map((p) => `<a class="xnavi ${X.page === p.id ? "on" : ""}" href="/${p.id === "overview" ? "" : p.id}" data-nav>${icon(p.icon)}<span>${p.label}</span>${cnt[p.id] != null ? `<i class="xcnt ${p.id === "health" ? "alert" : ""}">${cnt[p.id]}</i>` : ""}</a>`).join("")}
    <div class="foot"><div class="who"><span class="lock">${icon(IX.shield, "sm")}</span><div><b>Owner only</b>${esc(X.me?.email ?? "")}</div></div>
    <div class="seg sm" role="group" aria-label="Theme"><button data-theme="light" class="${dark() ? "" : "on"}">${icon(IX.sun, "xs")}</button><button data-theme="dark" class="${dark() ? "on" : ""}">${icon(IX.moon, "xs")}</button></div></div>`;
}
function drawDock() {
  const more = !DOCK.includes(X.page);
  $("dock").innerHTML = DOCK.map((id) => { const p = PAGES.find((x) => x.id === id); return `<button data-go="${id}" class="${X.page === id ? "on" : ""}">${icon(p.icon)}${p.label}</button>`; }).join("")
    + `<button data-act="more" class="${more ? "on" : ""}">${icon(I.menu)}${more ? PAGES.find((p) => p.id === X.page).label.split(" ")[0] : "More"}</button>`;
}
const dark = () => document.documentElement.classList.contains("dark");
function setTheme(t) { localStorage.setItem("sh_admin_theme", t); document.documentElement.classList.toggle("dark", t === "dark"); drawRail(); }

/* ---------- pages ---------- */
const LOAD = {
  overview: () => Promise.all([call("overview"), call("networks"), call("health")]).then(([o, n, h]) => ({ overview: o, networks: n, health: h })),
  people: () => call("people").then((d) => ({ people: d.people })),
  workspaces: () => call("workspaces").then((d) => ({ workspaces: d.workspaces })),
  networks: () => call("networks").then((d) => ({ networks: d })),
  posts: () => call("posts").then((d) => ({ posts: d })),
  studio: () => call("studio").then((d) => ({ studio: d })),
  health: () => call("health").then((d) => ({ health: d })),
  settings: () => Promise.all([call("settings"), call("health"), call("networks")]).then(([s, h, n]) => ({ settings: s, health: h, networks: n })),
  log: () => call("log").then((d) => ({ log: d.log })),
};
const DRAW = { overview: pOverview, people: pPeople, workspaces: pWorkspaces, networks: pNetworks, posts: pPosts, studio: pStudio, health: pHealth, settings: pSettings, log: pLog };

async function drawPage(quiet = false) {
  const page = X.page;
  if (!quiet && !X.data[page === "overview" ? "overview" : page]) $("page").innerHTML = `${head(PAGES.find((p) => p.id === page).label)}<div class="box">${empty("Loading…", I.clock)}</div>`;
  try { Object.assign(X.data, await LOAD[page]()); }
  catch (e) { if (!quiet) { $("page").innerHTML = `${head(PAGES.find((p) => p.id === page).label)}<div class="xnote warn">${icon(I.alert)}${esc(e.message)}</div>`; } return; }
  if (X.page !== page) return;
  const keep = document.activeElement?.id, pos = document.activeElement?.selectionStart;
  $("page").innerHTML = DRAW[page]();
  if (keep && $(keep)) { $(keep).focus(); try { $(keep).setSelectionRange(pos, pos); } catch {} }
  drawRail();
}

const clockLate = (h) => h && (!h.clock || Date.now() - h.clock > 3 * 60_000);

function pOverview() {
  const o = X.data.overview, h = X.data.health, nets = X.data.networks.networks;
  const sign30 = o.signups.reduce((a, s) => a + s.n, 0), best = o.signups.reduce((a, s) => (s.n > a.n ? s : a), { n: 0 });
  const totalWs = Object.values(o.plans).reduce((a, p) => a + p.all, 0);
  const colors = { free: "var(--line2)", essentials: "var(--accent)", team: "var(--ink)" };
  const tools = `${o.billing.open ? (o.billing.test ? `<span class="xbadge amber">${icon(IX.euro, "xs")}Stripe test mode</span>` : `<span class="xbadge green">${icon(IX.euro, "xs")}Stripe live</span>`) : `<span class="xbadge">${icon(IX.euro, "xs")}Payments off</span>`}
    <span class="xbadge ${clockLate(h) ? "red" : "green"}"><i class="xdot ${clockLate(h) ? "" : "live"}"></i>${h.clock ? `Clock ran ${ago(h.clock)}` : "Clock not seen yet"}</span>`;
  const topNets = nets.filter((n) => n.channels).sort((a, b) => b.channels - a.channels).slice(0, 6);
  const maxCh = Math.max(1, ...topNets.map((n) => n.channels));
  const quick = [
    ["Failed posts, 24 h", h.failed24, h.failed24 ? "bad" : "ok", "posts"],
    ["Channels to reconnect", h.broken, h.broken ? "warn" : "ok", "networks"],
    ["Emails waiting", h.outbox, h.outbox > 5 ? "warn" : "ok", "health"],
    ["Late scheduled posts", h.sending, h.sending ? "warn" : "ok", "health"],
  ];
  return `${head(`${hello()}`, `Everything about SudoHook, ${fmt(Date.now(), { weekday: "long", day: "numeric", month: "long" })}.`, tools)}
  ${o.banner ? `<div class="xnote peach" style="margin-bottom:16px">${icon(I.bell)}<span>Banner shown to every client: <b>${esc(o.banner.text)}</b> <a class="link" href="/settings" data-nav>Change</a></span></div>` : ""}
  <div class="grid g4">
    <div class="box kpi"><div class="xlbl">${icon(I.users)}People</div><div class="big num">${num(o.users)}</div>
      <div class="foot"><span><b class="up">+${o.new7}</b> this week</span><span><b>+${o.new30}</b> in 30 days</span></div></div>
    <div class="box kpi"><div class="xlbl">${icon(IX.bolt)}Active</div><div class="big num">${num(o.active7)}<small>7 days</small></div>
      <div class="foot"><span><b>${num(o.active30)}</b> in 30 days</span><span><b>${pct(o.active7, o.users)}%</b> of everyone</span></div></div>
    <div class="box kpi xhero"><div class="xlbl">${icon(IX.euro)}Monthly revenue</div><div class="big num">${euro(o.mrr)}<small>/ month</small></div>
      <div class="foot"><span><b>${o.paying}</b> paying</span><span><b>${o.gifted}</b> gifted</span>${o.billing.test ? "<span>test money</span>" : ""}</div></div>
    <div class="box kpi"><div class="xlbl">${icon(I.send)}Published</div><div class="big num">${num(o.posts.published7)}<small>7 days</small></div>
      <div class="foot"><span><b>${num(o.posts.scheduled)}</b> scheduled</span><span><b class="${o.posts.failed7 ? "down" : ""}">${o.posts.failed7}</b> failed</span></div></div>
  </div>
  <div class="grid g21 mt">
    <div class="box"><h3>${icon(I.chart, "sm")}New sign-ups, last 30 days<a class="more" href="/people" data-nav>See everyone</a></h3>${bars(o.signups)}
      <div class="chartnote"><span><b>${sign30}</b>in 30 days</span><span><b>${best.n}</b>best day${best.n ? ` (${day(best.d)})` : ""}</span><span><b>${o.signups.at(-1).n}</b>today</span></div></div>
    <div class="box"><h3>${icon(I.star, "sm")}Plans<a class="more" href="/workspaces" data-nav>Workspaces</a></h3>
      <div class="xstack">${["free", "essentials", "team"].map((p) => (o.plans[p].all ? `<i style="flex:${o.plans[p].all};background:${colors[p]}"></i>` : "")).join("")}</div>
      <div class="legend">${["free", "essentials", "team"].map((p) => `<div><span class="sw" style="background:${colors[p]}"></span>${PLAN[p]}<span class="muted small">${o.plans[p].paying ? `${o.plans[p].paying} paying` : ""}</span><span class="v num">${o.plans[p].all}</span></div>`).join("")}</div>
      <p class="small muted" style="margin-top:12px">${o.planEvents.collected ? `Last 30 days: <b class="up">${o.planEvents.up} upgrades</b> · <b class="${o.planEvents.churn ? "down" : ""}">${o.planEvents.churn} back to Free</b>` : "Upgrades and cancellations: collected from now on, nothing yet."}</p>
      <h4 style="margin:18px 0 10px">Getting started</h4>
      <div class="funnel">
        <div class="xst"><span>Signed up</span><span class="xtr"><i style="width:100%"></i></span><span class="xpc num">${num(o.users)}</span></div>
        <div class="xst"><span>Connected a channel</span><span class="xtr"><i style="width:${pct(o.activation.withChannel, o.users)}%"></i></span><span class="xpc">${pct(o.activation.withChannel, o.users)}%</span></div>
        <div class="xst"><span>Published a post</span><span class="xtr"><i style="width:${pct(o.activation.withPost, o.users)}%"></i></span><span class="xpc">${pct(o.activation.withPost, o.users)}%</span></div>
      </div></div>
  </div>
  <div class="grid g3 mt">
    <div class="box"><h3>${icon(I.globe, "sm")}Channels by network<a class="more" href="/networks" data-nav>All networks</a></h3>
      ${topNets.length ? `<div class="mininets">${topNets.map((n) => `<div class="row">${netIcon(n.id)}<span style="width:92px" class="small strong">${esc(NET_NAME(n.id))}</span><span class="xmeter"><i style="width:${pct(n.channels, maxCh)}%"></i></span><b class="num" style="width:34px;text-align:right">${n.channels}</b></div>`).join("")}</div>` : empty("No channel connected yet.", I.globe)}
      <p class="small muted" style="margin-top:12px">${plural(o.channels, "channel", "channels")} in total${o.needFix ? ` · <b class="down">${o.needFix} to reconnect</b>` : ""}</p></div>
    <div class="box"><h3>${icon(IX.pulse, "sm")}Health<a class="more" href="/health" data-nav>Details</a></h3>
      <div class="xchecks">${quick.map(([l, v, k, go]) => `<a class="xcheck" href="/${go}" data-nav><span class="mark2 ${k === "ok" ? "ok" : k === "bad" ? "red" : "no"}">${icon(k === "ok" ? I.check : I.alert)}</span><span class="grow">${l}</span><b class="num">${v}</b></a>`).join("")}</div></div>
    <div class="box"><h3>${icon(I.studio, "sm")}Studio and AI<a class="more" href="/studio" data-nav>Details</a></h3>
      <div class="stats" style="grid-template-columns:1fr 1fr"><div><b class="num">${o.orders}</b><small>open video orders</small></div><div><b class="num">${o.grants}</b><small>AI apps connected</small></div>
      <div><b class="num">${bytes(o.storage)}</b><small>files stored</small></div><div><b class="num">${o.networksOff.length}</b><small>networks switched off</small></div></div></div>
  </div>`;
}

/* people */
function peopleRows() {
  const now = Date.now(), q = X.q.people.trim().toLowerCase(), f = X.f.people;
  let list = X.data.people.filter((p) => (!q || `${p.name} ${p.email}`.toLowerCase().includes(q))
    && (f === "all" || (f === "paying" && p.paying) || (f === "active" && p.last_seen && now - p.last_seen < 7 * 864e5)
      || (f === "idle" && !p.channels) || (f === "suspended" && p.suspended)));
  const [k, dir] = X.sort.people;
  return list.sort((a, b) => ((a[k] ?? -1) > (b[k] ?? -1) ? dir : (a[k] ?? -1) < (b[k] ?? -1) ? -dir : 0));
}
const sortHead = (table, k, label, cls = "") => { const [sk, dir] = X.sort[table]; return `<th class="${cls}"><button data-sort="${table}:${k}" class="${sk === k ? "on" : ""}">${label}${sk === k ? icon(dir < 0 ? I.down : I.up, "xs") : ""}</button></th>`; };
function methods(p) {
  return `<span class="methods">${p.methods.map((m) => (m === "password" ? `<span class="mkey" title="Password">${icon(I.lock ?? IX.lock)}</span>` : GLYPH[m] ? `<span title="${esc(NET_NAME(m))}">${badge(m)}</span>` : `<span class="xbadge">${esc(m)}</span>`)).join("") || `<span class="muted small">—</span>`}</span>`;
}
function pPeople() {
  const list = peopleRows(), all = X.data.people;
  const counts = { all: all.length, paying: all.filter((p) => p.paying).length, active: all.filter((p) => p.last_seen && Date.now() - p.last_seen < 7 * 864e5).length, idle: all.filter((p) => !p.channels).length, suspended: all.filter((p) => p.suspended).length };
  const F = [["all", "Everyone"], ["paying", "Paying"], ["active", "Active this week"], ["idle", "No channel yet"], ["suspended", "Suspended"]];
  return `${head("People", `${plural(all.length, "account", "accounts")} on SudoHook. Click someone to see everything about them.`)}
  <div class="toolbar"><label class="searchbox">${icon(I.search)}<input id="pq" type="search" placeholder="Search a name or an email" value="${esc(X.q.people)}" autocomplete="off"></label>
    <div class="seg">${F.map(([id, l]) => `<button data-filter="people:${id}" class="${X.f.people === id ? "on" : ""}">${l} <span class="muted">&nbsp;${counts[id]}</span></button>`).join("")}</div></div>
  <div class="box tablebox">${list.length ? `<table class="tbl"><thead><tr><th>Person</th><th>Sign-in</th><th>Plan</th>${sortHead("people", "channels", "Channels", "r")}${sortHead("people", "published", "Published", "r")}${sortHead("people", "last_seen", "Last seen")}${sortHead("people", "created_at", "Joined")}</tr></thead><tbody>
    ${list.slice(0, 400).map((p) => `<tr data-open="people:${p.id}">
      <td class="cell-main"><div class="who">${personAvatar(p)}<div style="min-width:0"><b>${esc(p.name || "No name")}${p.suspended ? ` <span class="xbadge red">Suspended</span>` : ""}</b><small>${esc(p.email)}</small></div></div></td>
      <td class="hide-phone">${methods(p)}</td><td class="cell-side">${planPill(p.plan)}${p.paying ? ` <span class="xbadge green">${icon(IX.euro, "xs")}</span>` : ""}</td>
      <td class="r hide-phone num">${p.channels}</td><td class="r hide-phone num">${p.published}</td>
      <td class="cell-side right">${seen(p.last_seen)}</td><td class="hide-phone muted">${date(p.created_at)}</td></tr>`).join("")}
  </tbody></table>${list.length > 400 ? `<p class="small muted pad">Showing the first 400. Search to find someone.</p>` : ""}` : empty(X.q.people ? "Nobody matches this search." : "Nobody here.", I.users)}</div>`;
}

/* workspaces */
function wsRows() {
  const q = X.q.workspaces.trim().toLowerCase(), f = X.f.workspaces;
  const list = X.data.workspaces.filter((w) => (!q || `${w.name} ${w.owner_email} ${w.owner_name}`.toLowerCase().includes(q))
    && (f === "all" || (f === "paying" && w.paying) || (f === "gifted" && w.plan !== "free" && !w.paying) || (f === "paused" && w.paused) || (f === "failing" && w.failed) || (f === "demo" && w.demo)));
  const [k, dir] = X.sort.workspaces;
  return list.sort((a, b) => ((a[k] ?? -1) > (b[k] ?? -1) ? dir : (a[k] ?? -1) < (b[k] ?? -1) ? -dir : 0));
}
function pWorkspaces() {
  const all = X.data.workspaces, list = wsRows();
  const F = [["all", "All"], ["paying", "Paying"], ["gifted", "Gifted"], ["failing", "With failures"], ["paused", "Paused"], ["demo", "Demo"]];
  const cnt = { all: all.length, paying: all.filter((w) => w.paying).length, gifted: all.filter((w) => w.plan !== "free" && !w.paying).length, failing: all.filter((w) => w.failed).length, paused: all.filter((w) => w.paused).length, demo: all.filter((w) => w.demo).length };
  return `${head("Workspaces", `${plural(all.length, "workspace", "workspaces")}. Change or gift a plan, pause publishing, see who is inside.`)}
  <div class="toolbar"><label class="searchbox">${icon(I.search)}<input id="wq" type="search" placeholder="Search a workspace or its owner" value="${esc(X.q.workspaces)}" autocomplete="off"></label>
    <div class="seg">${F.map(([id, l]) => `<button data-filter="workspaces:${id}" class="${X.f.workspaces === id ? "on" : ""}">${l} <span class="muted">&nbsp;${cnt[id]}</span></button>`).join("")}</div></div>
  <div class="box tablebox">${list.length ? `<table class="tbl"><thead><tr><th>Workspace</th><th>Plan</th>${sortHead("workspaces", "members", "People", "r")}${sortHead("workspaces", "channels", "Channels", "r")}<th>Posts</th>${sortHead("workspaces", "storage", "Storage")}${sortHead("workspaces", "created_at", "Created")}</tr></thead><tbody>
    ${list.slice(0, 400).map((w) => `<tr data-open="workspaces:${w.id}">
      <td class="cell-main"><div class="who">${wsMark(w)}<div style="min-width:0"><b>${esc(w.name)}${w.paused ? ` <span class="xbadge amber">Paused</span>` : ""}${w.demo ? ` <span class="xbadge">Demo</span>` : ""}</b><small>${esc(w.owner_email ?? "No owner")}</small></div></div></td>
      <td class="cell-side">${planPill(w.plan)}${w.plan !== "free" && !w.paying ? ` <span class="xbadge peach" title="Gifted">${icon(IX.gift, "xs")}</span>` : ""}</td>
      <td class="r hide-phone num">${w.members}</td><td class="r hide-phone num">${w.channels}</td>
      <td class="hide-phone small"><span class="num">${w.scheduled}</span> <span class="muted">next</span> · <span class="num">${w.published}</span> <span class="muted">out</span>${w.failed ? ` · <b class="down num">${w.failed}</b> <span class="muted">failed</span>` : ""}</td>
      <td class="hide-phone" style="min-width:110px"><div class="xmeter ${w.storage > w.storageMax * 0.9 ? "hot" : ""}"><i style="width:${Math.min(100, pct(w.storage, w.storageMax))}%"></i></div><small class="muted">${bytes(w.storage)}</small></td>
      <td class="cell-side right">${date(w.created_at)}</td></tr>`).join("")}
  </tbody></table>` : empty(X.q.workspaces ? "No workspace matches." : "Nothing here.", I.folder)}</div>`;
}

/* networks */
function netCard(n) {
  return `<div class="box xnetcard ${n.off ? "off" : ""}"><div class="xtop">${badge(n.id)}<div><b>${esc(NET_NAME(n.id))}</b>
      <small class="${n.off ? "warn" : n.ready ? "ok" : "muted"}">${n.off ? "Switched off" : n.ready ? "On for clients" : "Keys not set up"}</small></div>
      <label class="switch" title="${n.off ? "Switch on" : "Switch off"}"><input type="checkbox" data-net="${n.id}" ${n.off ? "" : "checked"}><i></i></label></div>
    <div class="nums"><div><b class="num">${n.channels}</b><small>channels</small></div><div><b class="num">${n.published30}</b><small>posts</small></div>
      <div><b class="num ${n.failed30 ? "down" : ""}">${n.failed30}</b><small>failed</small></div></div>
    ${n.broken ? `<div class="xnote warn">${icon(I.alert, "sm")}${plural(n.broken, "channel needs", "channels need")} reconnecting</div>` : ""}</div>`;
}
function brokenList(rows) {
  return rows.length ? `<div class="xlines">${rows.map((c) => `<a class="xline click" href="/workspaces/${c.ws_id}" data-nav>${chAvatar(c)}<div class="t"><b>${esc(c.name)} <span class="muted small">${esc(c.handle || "")}</span></b><small class="wrap">${esc(c.ws)} · ${esc(c.error || (c.status === "needs_refresh" ? "Needs to be reconnected" : c.status))}</small></div></a>`).join("")}</div>` : empty("Every channel is connected.");
}
function pNetworks() {
  const { networks, broken } = X.data.networks;
  const sorted = [...networks].sort((a, b) => b.channels - a.channels || (b.ready - a.ready));
  return `${head("Networks", "Channels per network, with posts and failures of the last 30 days. A switched-off network refuses new connections and its scheduled posts wait.")}
  <div class="nets">${sorted.map(netCard).join("")}</div>
  <div class="box mt"><h3>${icon(I.alert, "sm")}Channels to reconnect</h3>${brokenList(broken)}</div>`;
}

/* posts */
function pPosts() {
  const d = X.data.posts, st = Object.fromEntries(d.states.map((s) => [s.status, s.n]));
  const pub = d.published.reduce((a, s) => a + s.n, 0), next = d.upcoming.reduce((a, s) => a + s.n, 0);
  return `${head("Posts", "States, dates and errors. What people write stays private and is never shown here.")}
  <div class="xtiles">${["scheduled", "published", "failed", "pending", "draft", "idea"].map((k) => `<div class="box xtile ${k === "failed" && st[k] ? "bad" : "ok"}"><div class="h"><i class="xdot"></i>${STATE[k]}</div><div class="v num">${num(st[k] ?? 0)}</div></div>`).join("")}</div>
  ${d.late ? `<div class="xnote warn mt">${icon(I.alert)}${plural(d.late, "scheduled post is", "scheduled posts are")} more than 10 minutes late (channel paused, over the plan, or a network switched off).</div>` : ""}
  <div class="grid g2 mt">
    <div class="box"><h3>${icon(I.send, "sm")}Published, last 30 days</h3>${bars(d.published)}<div class="chartnote"><span><b>${num(pub)}</b>posts</span></div></div>
    <div class="box"><h3>${icon(I.cal, "sm")}Scheduled, next 14 days</h3>${bars(d.upcoming, { mark: "" })}<div class="chartnote"><span><b>${num(next)}</b>posts coming</span></div></div>
  </div>
  <div class="box mt"><h3>${icon(I.alert, "sm")}Failed posts<span class="more muted">${d.failed.length ? "latest first" : ""}</span></h3>
    ${d.failed.length ? `<div class="xlines">${d.failed.map((p) => `<a class="xline click" href="/workspaces/${p.ws_id}" data-nav>${chAvatar({ provider: p.provider, name: p.channel || "?", avatar: p.avatar })}<div class="t"><b>${esc(p.channel || "Deleted channel")} <span class="muted small">· ${esc(p.ws || "")}</span></b><small class="wrap">${esc(p.error || "No reason given")}</small></div><span class="end">${ago(p.updated_at)}<br>${plural(p.attempts, "try", "tries")}</span></a>`).join("")}</div>` : empty("No failed post. Everything went out.")}</div>`;
}

/* studio and AI */
function pStudio() {
  const d = X.data.studio, vs = Object.fromEntries(d.videos.map((v) => [v.state, v.n])), os = Object.fromEntries(d.orders.map((o) => [o.status, o]));
  const vtotal = d.videos.reduce((a, v) => a + v.n, 0);
  const vcol = { todo: "var(--line2)", working: "var(--blue)", draft: "var(--accent)", changes: "var(--amber)", approved: "var(--green)", scheduled: "var(--ink)", removed: "var(--deco)" };
  return `${head("Studio and AI", "Video orders, what the AIs are making, and which AI apps people connected.")}
  <div class="grid g4">
    <div class="box kpi"><div class="xlbl">${icon(I.studio)}Open orders</div><div class="big num">${os.open?.n ?? 0}</div><div class="foot"><span><b>${os.open?.videos ?? 0}</b> videos asked</span><span><b>${os.cancelled?.n ?? 0}</b> stopped</span></div></div>
    <div class="box kpi"><div class="xlbl">${icon(I.play)}Videos</div><div class="big num">${vtotal}</div><div class="foot"><span><b>${vs.draft ?? 0}</b> to check</span><span><b>${vs.working ?? 0}</b> being made</span></div></div>
    <div class="box kpi"><div class="xlbl">${icon(I.spark)}AI apps</div><div class="big num">${d.grants.length}</div><div class="foot"><span><b>${d.kinds.reduce((a, k) => a + (k.week || 0), 0)}</b> used this week</span></div></div>
    <div class="box kpi"><div class="xlbl">${icon(I.mic)}Voice</div><div class="big num">${d.voice}</div><div class="foot"><span>workspaces with their own ElevenLabs key (never shown)</span></div></div>
  </div>
  <div class="grid g2 mt">
    <div class="box"><h3>${icon(I.play, "sm")}Videos by step</h3>
      ${vtotal ? `<div class="xstack">${Object.keys(VSTATE).map((k) => (vs[k] ? `<i style="flex:${vs[k]};background:${vcol[k]}"></i>` : "")).join("")}</div>
      <div class="legend">${Object.keys(VSTATE).filter((k) => vs[k]).map((k) => `<div><span class="sw" style="background:${vcol[k]}"></span>${VSTATE[k]}<span class="v num">${vs[k]}</span></div>`).join("")}</div>` : empty("No video ordered yet.", I.studio)}</div>
    <div class="box"><h3>${icon(I.star, "sm")}Busiest workspaces</h3>
      ${d.top.length ? `<div class="xlines">${d.top.map((w) => `<a class="xline click" href="/workspaces/${w.id}" data-nav>${wsMark(w)}<div class="t"><b>${esc(w.name)}</b><small>${plural(w.orders, "order", "orders")}</small></div>${planPill(w.plan)}<span class="end"><b class="num">${w.videos}</b> videos</span></a>`).join("")}</div>` : empty("No order yet.", I.studio)}</div>
  </div>
  <div class="box mt"><h3>${icon(I.spark, "sm")}Connected AI apps</h3>
    ${d.kinds.length ? `<div class="pills" style="margin-bottom:12px">${d.kinds.map((k) => `<span class="xbadge peach">${esc(k.kind)} · ${k.n}</span>`).join("")}</div>` : ""}
    ${d.grants.length ? `<div class="xlines">${d.grants.map((g) => `<div class="xline"><span class="mkey" style="width:32px;height:32px">${icon(I.spark, "sm")}</span><div class="t"><b>${esc(g.name)} <span class="muted small">${esc(g.kind)}${g.write ? "" : " · read only"}</span></b><small>${esc(g.email ?? "")} · ${esc(g.ws ?? "")}</small></div><span class="end">${g.last_used_at ? `used ${ago(g.last_used_at)}` : "never used"}</span></div>`).join("")}</div>` : empty("No AI app connected yet.", I.spark)}</div>`;
}

/* health */
function pHealth() {
  const h = X.data.health, c = h.config;
  const tile = (label, v, sub, k) => `<div class="box xtile ${k}"><div class="h"><i class="xdot"></i>${label}</div><div class="v num">${v}</div><div class="s">${sub}</div></div>`;
  const ck = (ok, label, sub, warn = false) => `<div class="xcheck"><span class="mark2 ${ok ? "ok" : warn ? "red" : "no"}">${icon(ok ? I.check : I.alert)}</span><div class="grow"><b>${label}</b><div class="small muted">${sub}</div></div></div>`;
  return `${head("Health", "Is SudoHook running well right now? Refreshes every minute while open.")}
  <div class="xtiles">
    ${tile("Every-minute clock", h.clock ? ago(h.clock) : "Never", "publishes posts and runs plan changes", clockLate(h) ? "bad" : "ok")}
    ${tile("Failed posts, 24 h", h.failed24, "see Posts for the reasons", h.failed24 ? "bad" : "ok")}
    ${tile("Stuck while sending", h.sending, "posts being sent right now", h.sending > 3 ? "warn" : "ok")}
    ${tile("Channels to reconnect", h.broken, "their posts cannot go out", h.broken ? "warn" : "ok")}
    ${tile("Emails waiting", h.outbox, h.outboxOldest ? `oldest ${ago(h.outboxOldest)}` : "all sent", h.outbox > 5 ? "warn" : "ok")}
    ${tile("Wrong passwords, 24 h", h.attempts, "blocked after 8 tries", h.attempts > 50 ? "warn" : "ok")}
    ${tile("Files stored", bytes(h.storage), plural(h.files, "file", "files"), "ok")}
  </div>
  <div class="grid g2 mt">
    <div class="box"><h3>${icon(I.gear, "sm")}Setup</h3><div class="xchecks">
      ${ck(c.stripe !== "off", "Payments", c.stripe === "live" ? "Stripe, real money" : c.stripe === "test" ? "Stripe in test mode: nobody is charged yet" : "Stripe keys not set")}
      ${ck(c.email, "Emails", c.email ? "Resend sends codes and notifications" : "No email key: emails wait in the outbox")}
      ${ck(c.tokenKey, "Channel keys encrypted", c.tokenKey ? "Network keys are locked with your secret" : "Encryption secret missing", !c.tokenKey)}
      ${ck(c.backblaze, "Big file storage", c.backblaze ? "Backblaze (EU)" : "Files kept in Cloudflare KV")}
      ${ck(true, "Sign-up", c.signupClosed ? "Only invited emails can sign up" : "Open to everyone")}
    </div></div>
    <div class="box"><h3>${icon(IX.shield, "sm")}Who can open this room</h3><div class="xchecks">
      ${X.me?.local ? ck(true, "Test mode on this computer", "Online, Cloudflare Access and the checks below protect it") : ck(c.access, "Cloudflare Access", c.access ? "Only your email gets a login code" : "Not set: the room stays closed", !c.access)}
      ${ck(true, "Checked again by SudoHook", "Every request: Cloudflare's signed pass, your email, the right address")}
      ${ck(true, "Only on this address", "On the main site the control room does not exist")}
      ${ck(true, "Every action is logged", "See the action log")}
    </div></div>
  </div>`;
}

/* settings */
function pSettings() {
  const s = X.data.settings, b = s.banner, kind = X.bannerKind ?? b?.kind ?? "info", text = X.bannerText ?? b?.text ?? "";
  const nets = X.data.networks.networks;
  return `${head("Settings", "What every client sees, and which networks are open.")}
  <div class="grid g2">
    <div class="box"><h3>${icon(I.bell, "sm")}Banner for every client</h3><div class="banneredit">
      <div class="seg"><button data-kind="info" class="${kind === "info" ? "on" : ""}">${icon(I.bell, "xs")}&nbsp;News</button><button data-kind="warn" class="${kind === "warn" ? "on" : ""}">${icon(I.alert, "xs")}&nbsp;Warning</button></div>
      <textarea id="btext" maxlength="280" placeholder="For example: Instagram is slow today, your posts may go out a few minutes late.">${esc(text)}</textarea>
      <div class="small muted">Shown at the top of SudoHook for everyone, until you remove it. Each person can close it.</div>
      <div class="preview"><div id="bprev">${text.trim() ? `<div class="sitenote ${kind === "warn" ? "warn" : ""}">${icon(kind === "warn" ? I.alert : I.bell, "sm")}<span class="grow">${esc(text)}</span>${icon(I.x, "sm")}</div>` : ""}</div><div class="fake"><i style="width:30%"></i><i style="width:18%"></i></div></div>
      <div class="row"><button class="btn a" data-act="banner">${b ? "Update the banner" : "Show the banner"}</button>${b ? `<button class="btn b" data-act="unbanner">Remove</button>` : ""}</div>
    </div></div>
    <div class="box"><h3>${icon(I.globe, "sm")}Networks</h3><div class="xlines">
      ${nets.map((n) => `<div class="xline">${badge(n.id)}<div class="t"><b>${esc(NET_NAME(n.id))}</b><small>${n.off ? "Switched off" : n.ready ? `${plural(n.channels, "channel", "channels")}` : "Keys not set up"}</small></div><label class="switch"><input type="checkbox" data-net="${n.id}" ${n.off ? "" : "checked"}><i></i></label></div>`).join("")}
    </div></div>
  </div>`;
}

/* log */
const LOGI = { plan: [I.star, ""], suspend: [IX.ban, "red"], restore: [I.check, "green"], signout: [I.logout, ""], delete_user: [I.trash, "red"], pause_ws: [I.pause, ""], resume_ws: [I.play, "green"], banner: [I.bell, ""], network: [I.globe, ""] };
const LOGT = { plan: "Plan changed", suspend: "Account suspended", restore: "Account restored", signout: "Signed out everywhere", delete_user: "Account deleted", pause_ws: "Publishing paused", resume_ws: "Publishing resumed", banner: "Banner", network: "Network" };
const logEv = (e) => { const [ic, k] = LOGI[e.action] ?? [I.edit, ""]; return `<div class="ev"><span class="i ${k}">${icon(ic, "sm")}</span><div><b>${LOGT[e.action] ?? esc(e.action)}</b><small>${esc(e.detail || e.target || "")}</small></div><time>${fmt(e.at, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</time></div>`; };
function pLog() {
  return `${head("Action log", "Everything done from this room, newest first. It cannot be edited.")}
  <div class="box">${X.data.log.length ? `<div class="timeline">${X.data.log.map(logEv).join("")}</div>` : empty("Nothing done yet.", I.list)}</div>`;
}

/* ---------- detail sheet ---------- */
async function openSheet(kind, id) {
  const sh = $("sheet");
  X.sheet = { kind, id };
  sh.innerHTML = `<div class="panel" role="dialog" aria-modal="true"><div class="shead"><div class="grow"><h2>Loading…</h2></div><button class="iconbtn" data-act="close" aria-label="Close">${icon(I.x)}</button></div><div class="sbody">${empty("Loading…", I.clock)}</div></div>`;
  requestAnimationFrame(() => sh.classList.add("open"));
  sh.setAttribute("aria-hidden", "false");
  try {
    const d = await call(`${kind}/${encodeURIComponent(id)}`);
    if (X.sheet?.id !== id) return;
    sh.querySelector(".panel").innerHTML = kind === "people" ? personSheet(d) : wsSheet(d);
  } catch (e) { sh.querySelector(".sbody").innerHTML = `<div class="xnote warn">${icon(I.alert)}${esc(e.message)}</div>`; }
}
function closeSheet(silent) {
  const sh = $("sheet");
  sh.classList.remove("open");
  sh.setAttribute("aria-hidden", "true");
  X.sheet = null;
  if (!silent) { const base = `/${X.page === "overview" ? "" : X.page}`; if (location.pathname !== base) history.pushState({}, "", base); }
}
function personSheet(d) {
  const p = d.person;
  X.sheetData = d;
  return `<div class="shead">${personAvatar(p, "lg")}<div class="grow" style="min-width:0"><h2>${esc(p.name || "No name")}</h2><small>${esc(p.email)}</small></div><button class="iconbtn" data-act="close" aria-label="Close">${icon(I.x)}</button></div>
  <div class="sbody">
    <div class="pills">${p.suspended ? `<span class="xbadge red">${icon(IX.ban, "xs")}Suspended</span>` : `<span class="xbadge green">Active account</span>`}${p.owner ? `<span class="xbadge peach">${icon(IX.shield, "xs")}You</span>` : ""}
      <span class="xbadge ${p.email_ok ? "green" : ""}">${p.email_ok ? "Email confirmed" : "Email not confirmed"}</span><span class="xbadge">${p.lang === "fr" ? "Français" : "English"} · ${esc(p.timezone)}</span>${d.failedLogins ? `<span class="xbadge amber">${d.failedLogins} wrong passwords today</span>` : ""}</div>
    <div class="stats"><div><b class="num">${d.workspaces.length}</b><small>workspaces</small></div><div><b class="num">${d.channels.length}</b><small>channels</small></div><div><b class="num">${d.sessions.length}</b><small>open sessions</small></div><div><b class="date">${date(p.created_at)}</b><small>joined</small></div></div>
    <div class="sec"><h4>Signs in with</h4><div class="pills">${p.has_password ? `<span class="xbadge">${icon(IX.lock, "xs")}Password</span>` : ""}${d.identities.map((i) => `<span class="xbadge">${GLYPH[i.provider] ? badge(i.provider) : ""}${esc(NET_NAME(i.provider))}</span>`).join("")}${!p.has_password && !d.identities.length ? `<span class="muted small">Email code only</span>` : ""}</div></div>
    <div class="sec"><h4>Workspaces</h4><div class="xlines">${d.workspaces.map((w) => `<a class="xline click" href="/workspaces/${w.id}" data-nav>${wsMark(w)}<div class="t"><b>${esc(w.name)}</b><small>${esc(w.role)} · ${plural(w.members, "person", "people")} · ${plural(w.channels, "channel", "channels")}</small></div>${planPill(w.plan)}</a>`).join("") || empty("No workspace.", I.folder)}</div></div>
    <div class="sec"><h4>Channels</h4><div class="xlines">${d.channels.map((c) => `<div class="xline">${chAvatar(c)}<div class="t"><b>${esc(c.name)} <span class="muted small">${esc(c.handle || "")}</span></b><small>${esc(c.ws)}${c.status !== "ok" ? ` · <span class="bad">${esc(c.error || "needs reconnecting")}</span>` : ""}${c.paused ? " · paused" : ""}${c.locked ? " · over the plan" : ""}</small></div></div>`).join("") || empty("No channel connected.", I.globe)}</div></div>
    ${d.grants.length ? `<div class="sec"><h4>AI apps</h4><div class="xlines">${d.grants.map((g) => `<div class="xline"><span class="mkey" style="width:32px;height:32px">${icon(I.spark, "sm")}</span><div class="t"><b>${esc(g.name)}</b><small>${esc(g.kind)} · ${esc(g.ws ?? "")}</small></div><span class="end">${g.last_used_at ? ago(g.last_used_at) : "never used"}</span></div>`).join("")}</div></div>` : ""}
    <div class="sec"><h4>Open sessions</h4><div class="xlines">${d.sessions.map((s) => `<div class="xline"><span class="mkey" style="width:32px;height:32px">${icon(I.globe, "sm")}</span><div class="t"><b>${esc(browserOf(s.agent))}</b><small>since ${date(s.started)}</small></div><span class="end">seen ${ago(s.seen)}</span></div>`).join("") || empty("Signed out everywhere.", I.logout)}</div></div>
    ${d.log.length ? `<div class="sec"><h4>Your actions on this account</h4><div class="timeline">${d.log.map(logEv).join("")}</div></div>` : ""}
  </div>
  <div class="sfoot">
    <button class="btn b sm" data-act="signout" ${d.sessions.length ? "" : "disabled"}>${icon(I.logout, "sm")}Sign out everywhere</button>
    ${p.owner ? "" : `<button class="btn b sm" data-act="${p.suspended ? "restore" : "suspend"}">${icon(p.suspended ? I.check : IX.ban, "sm")}${p.suspended ? "Restore" : "Suspend"}</button>
    <button class="btn danger sm" data-act="deluser">${icon(I.trash, "sm")}Delete</button>`}
  </div>`;
}
function wsSheet(d) {
  const w = d.workspace, vt = d.videos.reduce((a, v) => a + v.n, 0);
  X.sheetData = d;
  X.pick = { plan: w.plan, days: 0 };
  return `<div class="shead">${wsMark(w)}<div class="grow" style="min-width:0"><h2>${esc(w.name)}</h2><small>${esc(w.owner_name || "")} · ${esc(w.owner_email ?? "")}</small></div><button class="iconbtn" data-act="close" aria-label="Close">${icon(I.x)}</button></div>
  <div class="sbody">
    <div class="pills">${planPill(w.plan)}${w.paying ? `<span class="xbadge green">${icon(IX.euro, "xs")}Pays with Stripe</span>` : w.plan !== "free" ? `<span class="xbadge peach">${icon(IX.gift, "xs")}Gifted</span>` : ""}${w.next_plan ? `<span class="xbadge amber">Becomes ${PLAN[w.next_plan]} on ${date(w.period_end)}</span>` : ""}${w.paused ? `<span class="xbadge amber">Publishing paused</span>` : ""}${w.demo ? `<span class="xbadge">Demo</span>` : ""}
      ${w.stripe ? `<a class="xbadge blue" href="${esc(w.stripe)}" target="_blank" rel="noopener">${icon(IX.ext, "xs")}Open in Stripe</a>` : ""}</div>
    <div class="stats"><div><b class="num">${w.members}<small> / ${w.limits.members}</small></b><small>people</small></div><div><b class="num">${w.channels}<small> / ${w.limits.channels}</small></b><small>channels</small></div><div><b class="num">${w.published}</b><small>published</small></div><div><b class="num ${w.failed ? "down" : ""}">${w.failed}</b><small>failed</small></div></div>
    <div class="sec"><h4>Storage</h4><div class="xmeter ${w.storage > w.storageMax * 0.9 ? "hot" : ""}"><i style="width:${Math.min(100, pct(w.storage, w.storageMax))}%"></i></div><div class="small muted" style="margin-top:6px">${bytes(w.storage)} of ${bytes(w.storageMax)}</div></div>
    <div class="sec"><h4>${icon(IX.gift, "xs")}Change or gift the plan</h4><div class="planbox">
      <div class="seg" id="planseg">${["free", "essentials", "team"].map((p) => `<button data-plan="${p}" class="${w.plan === p ? "on" : ""}">${PLAN[p]}</button>`).join("")}</div>
      <div class="chips" id="dayschips">${[[0, "Forever"], [30, "1 month"], [90, "3 months"], [365, "1 year"]].map(([n, l]) => `<button class="chip sm ${n === 0 ? "on" : ""}" data-days="${n}">${l}</button>`).join("")}</div>
      ${w.paying ? `<div class="xnote warn">${icon(I.alert, "sm")}This workspace pays with Stripe. Changing the plan here does not change what Stripe charges: cancel or change it in Stripe too.</div>` : ""}
      <button class="btn a" data-act="setplan">Apply</button></div></div>
    <div class="sec"><h4>People</h4><div class="xlines">${d.members.map((m) => `<a class="xline click" href="/people/${m.id}" data-nav>${personAvatar(m)}<div class="t"><b>${esc(m.name || m.email)}</b><small>${esc(m.email)}</small></div><span class="xbadge">${esc(m.role)}${m.locked ? " · over the plan" : ""}</span></a>`).join("")}</div></div>
    <div class="sec"><h4>Channels</h4><div class="xlines">${d.channels.map((c) => `<div class="xline">${chAvatar(c)}<div class="t"><b>${esc(c.name)} <span class="muted small">${esc(c.handle || "")}</span></b><small>${plural(c.published, "post", "posts")} published${c.status !== "ok" ? ` · <span class="bad">${esc(c.error || "needs reconnecting")}</span>` : ""}${c.paused ? " · paused" : ""}${c.locked ? " · over the plan" : ""}</small></div></div>`).join("") || empty("No channel yet.", I.globe)}</div></div>
    <div class="sec"><h4>Studio</h4><div class="small muted">${w.orders ? `${plural(w.orders, "order", "orders")} · ${vt} videos (${d.videos.map((v) => `${v.n} ${(VSTATE[v.state] ?? v.state).toLowerCase()}`).join(", ")})` : "No video ordered."} · ${d.voice ? "own ElevenLabs key connected" : "no voice key"}</div></div>
    ${d.planEvents.length ? `<div class="sec"><h4>Plan history</h4><div class="timeline">${d.planEvents.map((e) => `<div class="ev"><span class="i">${icon(I.star, "sm")}</span><div><b>${PLAN[e.plan_from]} → ${PLAN[e.plan_to]}</b><small>${{ stripe: "Stripe", period_end: "end of the paid month", admin: "you, from here", test: "test mode" }[e.source] ?? esc(e.source)}</small></div><time>${date(e.at)}</time></div>`).join("")}</div></div>` : ""}
    ${d.log.length ? `<div class="sec"><h4>Your actions on this workspace</h4><div class="timeline">${d.log.map(logEv).join("")}</div></div>` : ""}
  </div>
  <div class="sfoot"><label class="switchrow row" style="gap:10px"><span class="switch"><input type="checkbox" id="wspause" ${w.paused ? "checked" : ""}><i></i></span><span class="small strong">Pause all its publishing</span></label>
    <a class="btn b sm" style="margin-left:auto" href="/people/${w.owner_id}" data-nav>${icon(I.users, "sm")}Owner</a></div>`;
}

/* ---------- actions ---------- */
async function act(fn, ok) {
  try { await fn(); if (ok) say(ok, "ok"); return true; } catch (e) { say(e.message, "bad"); return false; }
}
async function reloadAll() {
  if (X.sheet) await openSheet(X.sheet.kind, X.sheet.id);
  await drawPage(true);
}
async function onAct(name, el) {
  const d = X.sheetData;
  if (name === "refresh") { el.disabled = true; await drawPage(true); el.disabled = false; return say("Up to date", "ok"); }
  if (name === "close") return closeSheet();
  if (name === "more") return popMenu(el, [...PAGES.filter((p) => !DOCK.includes(p.id)).map((p) => ({ label: p.label, icon: p.icon, on: X.page === p.id, run: () => nav(`/${p.id}`) })), { sep: true }, { label: dark() ? "Light theme" : "Dark theme", icon: dark() ? IX.sun : IX.moon, run: () => setTheme(dark() ? "light" : "dark") }]);
  if (name === "signout") return (await confirmBox("Sign out everywhere?", `${d.person.email} will need to log in again on every device.`, "Sign out", false)) && act(() => post(`people/${d.person.id}/signout`), "Signed out everywhere") && reloadAll();
  if (name === "suspend") {
    if (!(await confirmBox("Suspend this account?", `${d.person.email} is signed out at once and cannot log in or use connected AI apps until you restore the account. Their workspaces keep publishing; pause them separately if needed.`, "Suspend"))) return;
    return (await act(() => post(`people/${d.person.id}/suspend`, { on: true }), "Account suspended")) && reloadAll();
  }
  if (name === "restore") return (await act(() => post(`people/${d.person.id}/suspend`, { on: false }), "Account restored")) && reloadAll();
  if (name === "deluser") {
    const owned = d.workspaces.filter((w) => w.role === "owner");
    const ok = await dialog({
      title: "Delete this account for good?",
      body: `<p class="muted">This deletes <b>${esc(d.person.email)}</b> and ${owned.length ? `the ${plural(owned.length, "workspace", "workspaces")} they own (${owned.map((w) => esc(w.name)).join(", ")}), with every channel, post and file inside` : "their account"}. A Stripe subscription is cancelled. It cannot be undone.</p>
        <label class="small strong" style="display:block;margin:14px 0 6px">Type their email to confirm</label><input class="field" id="delconfirm" autocomplete="off" spellcheck="false" placeholder="${esc(d.person.email)}">`,
      buttons: [{ label: "Cancel", value: false }, { label: "Delete for good", kind: "danger-solid", run: async (v) => act(() => post(`people/${d.person.id}/delete`, { confirm: v.querySelector("#delconfirm").value })) }],
    });
    if (ok) { say("Account deleted", "ok"); closeSheet(); X.data.people = null; await drawPage(true); }
    return;
  }
  if (name === "setplan") {
    const w = d.workspace, { plan, days } = X.pick;
    if (plan === w.plan && !days) return say("That is already its plan.");
    let force = false;
    if (w.paying) { if (!(await confirmBox("It pays with Stripe", "Stripe keeps charging what it charges today. Change it here anyway?", "Change anyway", false))) return; force = true; }
    const until = days && plan !== "free" ? Date.now() + days * 864e5 : 0;
    return (await act(() => post(`workspaces/${w.id}/plan`, { plan, until, force }), until ? `${PLAN[plan]} gifted until ${date(until)}` : `Now on ${PLAN[plan]}`)) && reloadAll();
  }
  if (name === "banner" || name === "unbanner") {
    const text = name === "banner" ? $("btext").value.trim() : "";
    if (name === "banner" && !text) return say("Write the message first.", "bad");
    if (name === "unbanner" && !(await confirmBox("Remove the banner?", "Clients stop seeing it at their next page load.", "Remove", false))) return;
    if (await act(() => post("settings/banner", { text, kind: X.bannerKind ?? X.data.settings.banner?.kind ?? "info" }), text ? "Banner shown to every client" : "Banner removed")) { X.bannerText = X.bannerKind = undefined; await drawPage(true); }
  }
}

/* ---------- events ---------- */
function nav(to) { if (location.pathname !== to) history.pushState({}, "", to); route(); }
async function route() {
  const [page = "overview", id] = location.pathname.split("/").filter(Boolean);
  const known = PAGES.some((p) => p.id === page);
  const was = X.page;
  X.page = known ? page : "overview";
  drawRail(); drawDock();
  if (was !== X.page || !$("page").innerHTML || !X.sheet) { if (was !== X.page) $("stage").scrollTop = 0; await drawPage(); }
  if (id && (page === "people" || page === "workspaces")) openSheet(page, id); else if (X.sheet) closeSheet(true);
}
window.addEventListener("popstate", route);
document.addEventListener("click", async (e) => {
  const a = e.target.closest("a[data-nav]");
  if (a && !e.metaKey && !e.ctrlKey) { e.preventDefault(); return nav(a.getAttribute("href")); }
  const go = e.target.closest("[data-go]");
  if (go) return nav(`/${go.dataset.go === "overview" ? "" : go.dataset.go}`);
  const row = e.target.closest("[data-open]");
  if (row) { const [k, id] = row.dataset.open.split(":"); return nav(`/${k}/${id}`); }
  const th = e.target.closest("[data-theme]");
  if (th) return setTheme(th.dataset.theme);
  const f = e.target.closest("[data-filter]");
  if (f) { const [t, v] = f.dataset.filter.split(":"); X.f[t] = v; return ($("page").innerHTML = DRAW[X.page]()); }
  const so = e.target.closest("[data-sort]");
  if (so) { const [t, k] = so.dataset.sort.split(":"); const [ok, od] = X.sort[t]; X.sort[t] = [k, ok === k ? -od : -1]; return ($("page").innerHTML = DRAW[X.page]()); }
  const pl = e.target.closest("[data-plan]");
  if (pl) { X.pick.plan = pl.dataset.plan; all("#planseg button").forEach((b) => b.classList.toggle("on", b === pl)); all("#dayschips .chip").forEach((c) => (c.disabled = pl.dataset.plan === "free")); return; }
  const dy = e.target.closest("[data-days]");
  if (dy) { X.pick.days = +dy.dataset.days; all("#dayschips .chip").forEach((c) => c.classList.toggle("on", c === dy)); return; }
  const kd = e.target.closest("[data-kind]");
  if (kd) { X.bannerKind = kd.dataset.kind; X.bannerText = $("btext").value; return ($("page").innerHTML = pSettings()); }
  const ac = e.target.closest("[data-act]");
  if (ac) return onAct(ac.dataset.act, ac);
  if (e.target === $("sheet")) return closeSheet();
});
document.addEventListener("input", (e) => {
  if (e.target.id === "pq") { X.q.people = e.target.value; $("page").innerHTML = pPeople(); $("pq").focus(); $("pq").setSelectionRange(9999, 9999); }
  if (e.target.id === "wq") { X.q.workspaces = e.target.value; $("page").innerHTML = pWorkspaces(); $("wq").focus(); $("wq").setSelectionRange(9999, 9999); }
  if (e.target.id === "btext") {
    const t = e.target.value, k = X.bannerKind ?? X.data.settings.banner?.kind ?? "info";
    $("bprev").innerHTML = t.trim() ? `<div class="sitenote ${k === "warn" ? "warn" : ""}">${icon(k === "warn" ? I.alert : I.bell, "sm")}<span class="grow">${esc(t)}</span>${icon(I.x, "sm")}</div>` : "";
  }
});
document.addEventListener("change", async (e) => {
  const n = e.target.closest("[data-net]");
  if (n) {
    const id = n.dataset.net, off = !n.checked;
    if (off && !(await confirmBox(`Switch ${NET_NAME(id)} off?`, "Clients cannot connect new channels on it, and its scheduled posts wait (they are not lost) until you switch it back on.", "Switch off"))) { n.checked = true; return; }
    if (await act(() => post("settings/network", { id, off }), `${NET_NAME(id)} ${off ? "switched off" : "switched on"}`)) await drawPage(true); else n.checked = !off;
  }
  if (e.target.id === "wspause") {
    const w = X.sheetData.workspace, on = e.target.checked;
    if (on && !(await confirmBox("Pause its publishing?", `Nothing from ${w.name} goes out until you resume. Posts stay scheduled.`, "Pause", false))) { e.target.checked = false; return; }
    if (await act(() => post(`workspaces/${w.id}/pause`, { on }), on ? "Publishing paused" : "Publishing resumed")) await reloadAll(); else e.target.checked = !on;
  }
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && X.sheet && !document.querySelector(".dialog-veil")) closeSheet(); });

/* ---------- start ---------- */
(async function start() {
  try { X.me = await call("me"); }
  catch { document.body.innerHTML = ""; return; }
  $("boot").classList.add("hide");
  $("room").classList.remove("hide");
  await route();
  // Live while open: the numbers refresh every minute (not while a detail panel is open or someone types).
  X.timer = setInterval(() => { if (!document.hidden && !X.sheet && !["INPUT", "TEXTAREA"].includes(document.activeElement?.tagName)) drawPage(true); }, 60_000);
})();
