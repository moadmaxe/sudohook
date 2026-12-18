/* Settings, with Buffer's structure: Account, Organization, Features (and Test mode on the laptop). */
const SNAV = [
  ["Account", [["profile", "Profile"], ["preferences", "Preferences"], ["notifications", "Notifications"], ["privacy", "Your data"]]],
  ["Organization", [["general", "General"], ["channels", "Channels"], ["team", "Team"], ["billing", "Plans & billing"]]],
  ["Features", [["autocomment", "Auto comment"], ["tags", "Tags"], ["groups", "Channel groups"], ["replies", "Saved replies"], ["snippets", "Snippets"]]],
];
const ZONES = (() => { try { return Intl.supportedValuesOf("timeZone"); } catch { return ["Europe/Paris", "Europe/London", "America/New_York", "America/Los_Angeles", "Asia/Tokyo"]; } })();
const zoneSelect = (id, value) => `<select class="select" id="${id}">${ZONES.map((z) => `<option ${z === value ? "selected" : ""}>${esc(z)}</option>`).join("")}</select>`;
const sw = (on, attrs, label) => `<button class="switch" role="switch" aria-checked="${!!on}" ${attrs} aria-label="${esc(label)}"></button>`;
const DAYS_SHORT = () => Array.from({ length: 7 }, (_, i) => fmt(zoned(2024, 1, 1 + i, 12), { weekday: "narrow" }));
const DAYS_LONG = () => Array.from({ length: 7 }, (_, i) => fmt(zoned(2024, 1, 1 + i, 12), { weekday: "long" }));
const COLORS = ["#e0795a", "#d8a03a", "#5fae7b", "#3f9c9c", "#6a9bd8", "#8a7ad8", "#b98ad8", "#d86a9b"];
let providers = null;

function renderSettings() {
  let page = R.parts[1] || (canManage() ? "channels" : "profile");
  const valid = SNAV.flatMap((g) => g[1].map((x) => x[0])).concat(S.testMode ? ["test"] : []);
  if (!valid.includes(page)) page = "profile";
  const groups = [...SNAV, ...(S.testMode ? [["Test mode", [["test", "Demo & emails"]]]] : [])];
  const label = groups.flatMap((g) => g[1]).find((x) => x[0] === page)?.[1];
  topbar(`${T("Settings")}`, "", "");
  const nav = `<nav class="snav">${groups.map(([g, items]) => `<div class="sgroup"><h4>${T(g)}</h4>${items.map(([k, l]) => `<a href="/settings/${k}" data-go class="${k === page ? "on" : ""}">${T(l)}${k === "channels" && S.channels.some((c) => c.status === "needs_refresh") ? `<i class="dot red"></i>` : ""}</a>`).join("")}</div>`).join("")}</nav>`;
  const pages = { profile: pProfile, preferences: pPrefs, notifications: pNotes, privacy: pPrivacy, general: pGeneral, channels: R.parts[2] ? pChannel : pChannels, team: pTeam, billing: pBilling, autocomment: pAuto, tags: pTags, groups: pGroups, replies: () => pTexts("reply"), snippets: () => pTexts("snippet"), test: pTest };
  $("view").innerHTML = `<div class="settings">${nav}<div class="spage" id="spage"><h2>${T(label)}</h2></div></div>`;
  pages[page]();
  if (isPhone()) $("view").querySelector(".snav a.on")?.scrollIntoView({ block: "nearest", inline: "center" });
}
const spage = (html) => { $("spage").innerHTML = html; };
const card = (title, body, sub = "") => `<section class="scard">${title ? `<div class="schead"><h3>${title}</h3>${sub ? `<p class="muted small">${sub}</p>` : ""}</div>` : ""}${body}</section>`;
const field = (label, input, hint = "") => `<label class="lbl">${label}${input}${hint ? `<small class="muted">${hint}</small>` : ""}</label>`;
const noRight = () => `<p class="muted">${T("Only owners and admins can change this.")}</p>`;

/* ---------- Account ---------- */
function pProfile() {
  const u = S.user;
  spage(`<h2>${T("Profile")}</h2>
    ${card(T("Your details"), `<div class="avrow">${personAvatar(u, "xl")}<div><button class="btn b sm" id="avup">${icon(I.upload, "xs")}${T("Change picture")}</button>${u.avatar ? ` <button class="link small" id="avrm">${T("Remove")}</button>` : ""}<input type="file" id="avfile" class="hide" accept="image/jpeg,image/png,image/webp"></div></div>
      ${field(T("Name"), `<input class="field" id="pname" maxlength="60" value="${esc(u.name)}">`)}
      <div class="row end"><button class="btn a" id="savename">${T("Save")}</button></div>`)}
    ${card(T("Email"), `${field(T("Email address"), `<input class="field" id="pemail" type="email" value="${esc(u.email)}">`)}${u.has_password ? `${field(T("Your password, to confirm"), `<input class="field" id="pemailpw" type="password" autocomplete="current-password">`)}<div class="row end"><button class="btn b" id="saveemail">${T("Change email")}</button></div>` : `<p class="muted small">${T("Set a password below to be able to change your email.")}</p>`}`)}
    ${card(T("Password"), `${u.has_password ? field(T("Current password"), `<input class="field" id="pw0" type="password" autocomplete="current-password">`) : `<p class="muted small">${T("You sign in through a network. A password lets you log in with your email too.")}</p>`}${field(T("New password"), `<input class="field" id="pw1" type="password" autocomplete="new-password">`, T("At least 8 characters. Other devices will be logged out."))}<div class="row end"><button class="btn b" id="savepw">${u.has_password ? T("Change password") : T("Set a password")}</button></div>`)}`);
  $("avup").onclick = () => $("avfile").click();
  $("avfile").onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try { const m = await upload(f); await attempt(() => api("/api/me", "PATCH", { avatar: m.id }), T("Picture saved.")); } catch (er) { say(er.message, "bad"); }
  };
  if ($("avrm")) $("avrm").onclick = () => attempt(() => api("/api/me", "PATCH", { avatar: "" }), T("Picture removed."));
  $("savename").onclick = () => attempt(() => api("/api/me", "PATCH", { name: $("pname").value }), T("Saved."));
  if ($("saveemail")) $("saveemail").onclick = () => attempt(() => api("/api/me", "PATCH", { email: $("pemail").value, password: $("pemailpw").value }), T("Email changed."));
  $("savepw").onclick = async () => { if (await attempt(() => api("/api/me/password", "POST", { current: $("pw0")?.value ?? "", next: $("pw1").value }), T("Password changed."), false)) { if (!u.has_password) { await load(); return; } $("pw0").value = $("pw1").value = ""; } };
}

function pPrefs() {
  const u = S.user, p = u.prefs || {};
  const opt = (v, cur, label) => `<option value="${v}" ${v === cur ? "selected" : ""}>${label}</option>`;
  spage(`<h2>${T("Preferences")}</h2>${card("", `
    ${field(T("Language"), `<select class="select" id="plang">${opt("en", u.lang, "English")}${opt("fr", u.lang, "Français")}</select>`)}
    ${field(T("Time zone"), zoneSelect("ptz", u.timezone), T("The calendar and every time in the app are shown in this zone. Each channel posts in its own zone (Channels → settings)."))}
    ${field(T("Clock"), `<select class="select" id="pclock">${opt("24", p.clock || "24", T("24 hours (18:30)"))}${opt("12", p.clock || "24", T("12 hours (6:30 pm)"))}</select>`)}
    ${field(T("Look"), `<select class="select" id="ptheme">${opt("light", p.theme || "light", T("Light"))}${opt("dark", p.theme || "light", T("Dark"))}${opt("auto", p.theme || "light", T("Same as my device"))}</select>`)}
    ${field(T("Calendar opens on"), `<select class="select" id="pview">${opt("week", p.view || "week", T("Week"))}${opt("hours", p.view || "week", T("Hours"))}${opt("month", p.view || "week", T("Month"))}${opt("list", p.view || "week", T("List"))}</select>`)}
    <div class="row end"><button class="btn a" id="saveprefs">${T("Save")}</button></div>`)}`);
  $("saveprefs").onclick = async () => {
    const lang = $("plang").value;
    localStorage.setItem("sh_lang", lang);
    await attempt(() => api("/api/me", "PATCH", { lang, timezone: $("ptz").value, prefs: { clock: $("pclock").value, theme: $("ptheme").value, view: $("pview").value } }), () => T("Saved."));
  };
}

const NOTE_ROWS = [["failed", "A post didn't go out"], ["needs_refresh", "A channel needs refreshing"], ["approval", "A post waits for my approval"], ["approved", "My post was approved"], ["rejected", "My post was sent back"]];
function pNotes() {
  const n = S.user.prefs?.notify || {};
  const on = (k, w) => n[k]?.[w] !== false;
  spage(`<h2>${T("Notifications")}</h2>${card("", `<table class="ntable"><thead><tr><th></th><th>${T("In the app")}</th><th>${T("Email")}</th></tr></thead><tbody>
    ${NOTE_ROWS.map(([k, l]) => `<tr><td>${T(l)}</td><td>${sw(on(k, "app"), `data-nk="${k}" data-nw="app"`, T("In the app"))}</td><td>${sw(on(k, "email"), `data-nk="${k}" data-nw="email"`, T("Email"))}</td></tr>`).join("")}</tbody></table>
    ${S.testMode ? `<p class="muted small">${T("Test mode: emails are not sent. Read them in Settings → Demo & emails.")}</p>` : ""}`)}`);
  all("[data-nk]").forEach((b) => b.onclick = async () => {
    const notify = {};
    for (const [k] of NOTE_ROWS) notify[k] = { app: on(k, "app"), email: on(k, "email") };
    notify[b.dataset.nk][b.dataset.nw] = b.getAttribute("aria-checked") !== "true";
    await attempt(() => api("/api/me", "PATCH", { prefs: { notify } }), T("Saved."));
  });
}

function pPrivacy() {
  spage(`<h2>${T("Your data")}</h2>
    ${card(T("Export my data"), `<p class="muted">${T("One file with your profile, your workspaces, channels, posting times, posts, tags and snippets. Network logins are never included.")}</p><div class="row"><a class="btn b" href="/api/me/export" download>${icon(I.download, "xs")}${T("Download my data")}</a></div>`)}
    ${card(T("Delete my account"), `<p class="muted">${T("Your account is deleted for good, with every workspace you own (their channels, posts and files), also for the people in them. Workspaces of other people only lose you.")}</p><div class="row"><button class="btn danger" id="delacc">${T("Delete my account")}</button></div>`)}`);
  $("delacc").onclick = () => dialog({
    title: T("Delete my account"),
    body: `<p class="muted">${T("This can't be undone.")}</p>${S.user.has_password ? field(T("Your password"), `<input class="field" id="dpw" type="password" autocomplete="current-password">`) : ""}${field(T("Type {word} to confirm", { word: T("DELETE") }), `<input class="field" id="dword" autocomplete="off">`)}`,
    buttons: [{ label: T("Cancel"), value: null }, { label: T("Delete everything"), kind: "danger-solid", run: async (v) => {
      try { await api("/api/me/delete", "POST", { password: v.querySelector("#dpw")?.value ?? "", confirm: v.querySelector("#dword").value }); } catch (e) { say(e.message, "bad"); return false; }
      S.ready = false; say(T("Your account is deleted."), "ok"); go("/signup"); return true;
    } }],
  });
}

/* ---------- Organization ---------- */
/** Any picture, cut to a centred 128 px square, small enough to keep with the workspace. */
async function squarePicture(file) {
  const img = await createImageBitmap(file);
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d"), side = Math.min(img.width, img.height);
  g.fillStyle = "#fff"; g.fillRect(0, 0, 128, 128);
  g.imageSmoothingQuality = "high";
  g.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 128, 128);
  return c.toDataURL("image/jpeg", 0.85);
}
function pGeneral() {
  const ws = S.workspace;
  const m = canManage();
  spage(`<h2>${T("General")}</h2>
    ${card(T("Workspace"), `<div class="wspic">${wsMark(ws, "lg")}${m ? `<button class="btn b sm" id="picpick">${ws.picture ? T("Change picture") : T("Upload a picture")}</button>${ws.picture ? `<button class="btn b sm" id="picdel">${T("Remove")}</button>` : ""}<input type="file" id="picfile" accept="image/*" hidden>` : ""}</div>
      ${field(T("Name"), `<input class="field" id="wsname" maxlength="60" value="${esc(ws.name)}" ${m ? "" : "disabled"}>`)}
      ${field(T("Default time zone"), zoneSelect("wstz", ws.timezone), T("New channels start in this zone."))}
      ${m ? `<div class="row end"><button class="btn a" id="savews">${T("Save")}</button></div>` : ""}`)}
    ${card(T("Pause all posting"), `<div class="row">${sw(ws.paused, `id="wspause" ${m ? "" : "disabled"}`, T("Pause all posting"))}<span>${ws.paused ? T("Paused: nothing goes out on any channel.") : T("Posts go out on time.")}</span></div><p class="muted small">${T("Useful during a crisis or a holiday. Each channel can also be paused alone.")}</p>`)}
    ${card(T("Your workspaces"), `<div class="rows">${S.workspaces.map((w) => `<div class="srow">${wsMark(w)}<span class="grow"><b>${esc(w.name)}</b><small class="muted"> · ${T(roleName(w.role))}${w.demo ? " · " + T("demo") : ""}</small></span>${w.id === ws.id ? `<span class="status s-published">${T("Open")}</span>` : `<button class="btn b sm" data-switchws="${w.id}">${T("Open")}</button>`}</div>`).join("")}</div><div class="row"><button class="btn b sm" id="newws">${icon(I.plus, "xs")}${T("New workspace")}</button></div>`)}
    ${card(T("Danger zone"), S.role === "owner"
      ? `<p class="muted">${T("Deleting the workspace removes its channels, posts, files and team for everyone.")}</p><div class="row"><button class="btn danger" id="delws">${T("Delete this workspace")}</button></div>`
      : `<p class="muted">${T("Leave this workspace. You lose access to its channels and posts.")}</p><div class="row"><button class="btn danger" id="leavews">${T("Leave workspace")}</button></div>`)}`);
  if ($("picpick")) {
    $("picpick").onclick = () => $("picfile").click();
    $("picfile").onchange = async () => {
      const file = $("picfile").files[0];
      if (!file) return;
      let picture;
      try { picture = await squarePicture(file); } catch { return say(T("This file isn't a picture we can read."), "bad"); }
      attempt(() => api("/api/workspace", "PATCH", { picture }), T("Saved."));
    };
  }
  if ($("picdel")) $("picdel").onclick = () => attempt(() => api("/api/workspace", "PATCH", { picture: null }), T("Saved."));
  if (m) $("savews").onclick = () => attempt(() => api("/api/workspace", "PATCH", { name: $("wsname").value, timezone: $("wstz").value }), T("Saved."));
  if (!m) $("wstz").disabled = true;
  $("wspause").onclick = () => attempt(() => api("/api/workspace", "PATCH", { paused: !S.workspace.paused }), () => S.workspace.paused ? T("Posting resumed.") : T("All posting paused."));
  $("newws").onclick = newWorkspaceDialog;
  all("[data-switchws]").forEach((b) => b.onclick = () => switchWorkspace(b.dataset.switchws));
  if ($("delws")) $("delws").onclick = () => dialog({
    title: T("Delete this workspace"), body: `<p class="muted">${T("Type the workspace's name to confirm:")} <b>${esc(ws.name)}</b></p><input class="field" id="delname" autocomplete="off">`,
    buttons: [{ label: T("Cancel"), value: null }, { label: T("Delete workspace"), kind: "danger-solid", run: async (v) => {
      try { await api("/api/workspace", "DELETE", { confirm: v.querySelector("#delname").value }); } catch (e) { say(e.message, "bad"); return false; }
      S.filter = { channel: null, group: null, tag: null }; await load(); go("/calendar"); say(T("Workspace deleted."), "ok"); return true;
    } }],
  });
  if ($("leavews")) $("leavews").onclick = async () => { if (await confirmBox(T("Leave workspace"), T("You lose access to its channels and posts."), T("Leave"))) { await attempt(() => api("/api/workspace/leave", "POST", {}), T("You left the workspace.")); go("/calendar"); } };
}
/** What each role may do and may not do, as the server checks it (team.ts, channels.ts, billing.ts, posts.ts). */
const ROLE_INFO = {
  owner: ["Everything, including the plan, payments and deleting the workspace.", ""],
  admin: ["Everything an editor does, plus connecting channels, inviting editors, workspace settings and approving posts.", "Can't change the plan or payments, delete the workspace, or remove the owner or another admin."],
  editor: ["Writes, schedules and publishes posts on the channels you give them, and replies to comments.", "Can't connect channels, invite people, change settings or see payments."],
  contributor: ["Writes posts and ideas. Nothing goes out until you or an admin approves it.", "Can only change their own posts before they are approved. No settings, team or payments."],
};
const roleName = (r) => ({ owner: "Owner", admin: "Admin", editor: "Editor", contributor: "Editor (needs approval)" })[r] ?? r;

/** The channels page, like Buffer's: health, refresh, members, gear, menu, connect button, plan limit. */
function pChannels() {
  const msg = R.query;
  if (msg.added || msg.error) {
    if (msg.error) say({ denied: T("You cancelled on the network's page. Nothing was connected."), state: T("That connection link expired. Try again."), network: T("The network refused the connection. Try again.") }[msg.error] ?? T("Something went wrong. Try again."), "bad");
    else if (+msg.skipped) say(T("Your plan's channel limit is reached: {n} account(s) were not added.", { n: msg.skipped }), "bad");
    else say(+msg.added ? T("{n} channel(s) connected. Good posting times for each day were added.", { n: msg.added }) : T("Channel refreshed. It can post again."), "ok");
    history.replaceState(null, "", "/settings/channels");
    R.query = {};
  }
  const p = S.plan;
  const full = p.usedChannels >= p.channels;
  const rows = S.channels.map((c) => `<div class="chline ${c.status === "needs_refresh" ? "needs" : ""}">
      ${chAvatar(c, "lg")}
      <div class="grow chmain"><b class="ell">${esc(c.name)}</b><small class="muted ell">${esc(NET_NAME(c.provider))}${c.handle ? " · " + esc(atHandle(c)) : ""}${c.demo ? " · " + T("demo") : ""}</small></div>
      <div class="chhealth">${c.status === "needs_refresh" ? `<span class="health bad">${icon(I.alert, "xs")}${T("Requires refreshing")}</span>${canManage() ? `<button class="btn sm a" data-refresh-ch="${c.id}">${T("Refresh")}</button>` : ""}` : c.locked ? `<span class="health warn">${icon(I.alert, "xs")}${T("Over your plan")}</span>${canManage() ? `<button class="btn sm a" data-activate="${c.id}">${T("Use this one")}</button>` : ""}` : c.paused ? `<span class="health warn">${icon(I.pause, "xs")}${T("Queue paused")}</span>` : `<span class="health ok"><i class="dot green"></i>${T("Connected")}</span>`}</div>
      <span class="chmeta hide-phone" title="${T("Time zone")}">${icon(I.globe, "xs")}${esc(c.timezone.split("/").pop().replace(/_/g, " "))}</span>
      <span class="chmeta" title="${T("People who can post here")}">${icon(I.users, "xs")}${c.members}</span>
      <a class="iconbtn" href="/settings/channels/${c.id}" data-go title="${T("Channel settings")}" aria-label="${T("Channel settings")}">${icon(I.gear)}</a>
      <button class="iconbtn" data-chmenu="${c.id}" aria-label="${T("More")}">${icon(I.dots)}</button></div>`).join("");
  spage(`<div class="pagehead"><div><h2>${T("Channels")}</h2><p class="muted">${T("The accounts this workspace posts to. Connected through each network's own login.")}</p></div>${canManage() ? `<button class="btn a" data-connect>${icon(I.plus, "xs")}${T("Connect channel")}</button>` : ""}</div>
    <div class="planbar"><div class="grow"><b>${T("{used} of {max} channels", { used: p.usedChannels, max: p.channels })}</b><span class="muted small"> · ${T("{plan} plan", { plan: T(planName(p.id)) })}</span><div class="meter"><i style="width:${Math.min(100, (p.usedChannels / p.channels) * 100)}%" class="${full ? "full" : ""}"></i></div></div><a class="btn b sm" href="/settings/billing" data-go>${full ? T("Get more channels") : T("See plans")}</a></div>
    ${S.channels.length ? `<div class="chtable">${rows}</div>` : `<div class="blank">${icon(I.globe)}<b>${T("No channels yet")}</b><p>${S.tester ? T("Connect your first account. The practice network lets you try everything without a real account.") : T("Connect your first account to start planning posts.")}</p>${canManage() ? `<button class="btn a" data-connect>${T("Connect channel")}</button>` : noRight()}</div>`}`);
  all("[data-chmenu]").forEach((b) => b.onclick = (e) => { e.stopPropagation(); channelMenu(b, chById(b.dataset.chmenu)); });
  all("[data-activate]").forEach((b) => b.onclick = () => activateChannel(chById(b.dataset.activate)));
}

function channelMenu(anchor, c) {
  const practice = c.provider === "practice" && !c.demo;
  popMenu(anchor, [
    { label: T("Posting times"), icon: I.clock, run: () => go(`/settings/channels/${c.id}`) },
    { label: T("See the queue"), icon: I.list, run: () => { S.filter = { channel: c.id, group: null, tag: null }; go("/calendar/list"); } },
    { label: c.paused ? T("Resume queue") : T("Pause queue"), icon: c.paused ? I.play : I.pause, run: () => attempt(() => api(`/api/channels/${c.id}`, "PATCH", { paused: !c.paused }), c.paused ? T("Queue resumed.") : T("Queue paused.")), hide: needsApproval() },
    { label: T("Refresh connection"), icon: I.refresh, run: () => refreshChannel(c.id), hide: !canManage() },
    ...(S.testMode ? [
      { head: T("Test mode") },
      { label: T("Make the login expire"), hint: T("SudoHook renews it by itself"), icon: I.clock, run: () => testChannel(c, "expire"), hide: !practice },
      { label: T("Remove SudoHook's access"), hint: T("Needs a refresh"), icon: I.x, run: () => testChannel(c, "revoke") },
      { label: T("Make the next post fail"), icon: I.alert, run: () => testChannel(c, "fail_next"), hide: !practice },
    ] : []),
    { sep: true },
    { label: T("Disconnect"), icon: I.trash, danger: true, run: () => disconnect(c), hide: !canManage() },
  ]);
}
async function testChannel(c, action) {
  const msg = { expire: T("Login expired on the practice network. The next post renews it by itself."), revoke: T("Access removed. The channel will ask to be refreshed at its next post."), fail_next: T("The next post on this channel will be refused.") }[action];
  await attempt(() => api(`/api/channels/${c.id}/test`, "POST", { action }), msg);
}
async function disconnect(c) {
  const n = S.posts.filter((p) => p.channel_id === c.id && p.status !== "published").length;
  if (!(await confirmBox(T("Disconnect {channel}?", { channel: c.name }), T("Its {n} unpublished post(s) are deleted from SudoHook. Nothing is deleted on {network}.", { n, network: NET_NAME(c.provider) }), T("Disconnect")))) return;
  await attempt(() => api(`/api/channels/${c.id}`, "DELETE"), T("Channel disconnected."));
  if (R.parts[2]) go("/settings/channels");
}
async function refreshChannel(id) {
  try {
    const r = await api(`/api/channels/${id}/refresh`, "POST", {});
    if (r.url) { location.href = r.url; return; }
    if (r.login) return connectWindow(r.login, { handle: r.handle });
    await load();
    say(T("Channel refreshed. It can post again."), "ok");
  } catch (e) { say(e.message, "bad"); }
}

/** The channel's address as its network writes it: only some use an "@". */
const atHandle = (c) => (c.provider === "discord" ? "webhook" : /^[@-]/.test(c.handle) ? c.handle : "@" + c.handle);

/** "Connect channel": pick a network, then its own login page. */
async function openConnect() {
  if (!canManage()) return say(T("Only owners and admins can connect channels."), "bad");
  providers ??= (await api("/api/providers").catch(() => ({ providers: [] }))).providers;
  const full = S.plan.usedChannels >= S.plan.channels;
  const SETUP = { free: "Coming first: free, no review needed", dev_app: "Needs SudoHook's developer app", meta_review: "Needs Meta's app review", google_review: "Needs Google's verification", tiktok_audit: "Needs TikTok's audit", paid: "Paid API, later" };
  const order = ["practice", "instagram", "facebook", "tiktok", "youtube", "linkedin", "threads", "pinterest", "bluesky", "mastodon", "x", "discord", "telegram"];
  // What can be used comes first; the grey "coming soon" ones follow.
  const list = order.map((id) => providers.find((p) => p.id === id)).filter(Boolean).sort((a, b) => b.ready - a.ready);
  const label = (p) => {
    if (!p.ready && p.needs) return T("Not set up on this server yet");
    if (!p.ready) return S.tester ? T(SETUP[p.setup] ?? "Coming soon") : T("Coming soon");
    if (p.id === "practice") return T("Ready: try everything safely");
    // Until Google's review is passed, YouTube may keep uploads private: say it rather than promise.
    if (p.id === "youtube" && !S.tester) return T("Videos may stay private until Google approves");
    return T("Ready: posts for real");
  };
  await dialog({
    title: T("Connect a channel"), wide: true,
    body: `${full ? `<div class="banner warn">${icon(I.alert)}<span class="grow">${T("Your plan allows {n} channels. Remove one or pick a bigger plan.", { n: S.plan.channels })}</span><a class="btn sm a" href="/settings/billing" data-go data-close>${T("See plans")}</a></div>` : ""}
      <p class="muted">${T("You log in on the network's own page. SudoHook never sees your password, and you can remove its access at any time.")}</p>
      ${list.some((p) => p.needs) ? `<p class="muted small">${T("Grey networks need their own developer app on this server first. Click one to see what to add.")}</p>` : ""}
      <div class="netgrid">${list.map((p) => `<button class="netcard ${p.ready ? "" : "off"}" ${p.needs ? `data-setup="${p.id}"` : `data-provider="${p.id}"`} ${p.needs ? "" : full || (!p.ready && !S.tester) ? "disabled" : ""}>
        <span class="netlogo">${badge(p.id, "big")}</span><b>${esc(T(p.name))}</b><small>${label(p)}</small></button>`).join("")}</div>`,
  });
}
/** A network this server has no developer app for yet: what the person hosting SudoHook must add, and the guide. */
const GUIDE = "https://github.com/moadmaxe/sudohook/blob/main/docs/networks.md";
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-setup]");
  if (!b) return;
  e.stopPropagation();
  const p = (providers ?? []).find((x) => x.id === b.dataset.setup);
  if (!p) return;
  b.closest(".veil")?.querySelector("[data-close]")?.click();
  dialog({
    title: T("Set up {name} on this server", { name: T(p.name) }),
    body: `<p class="muted">${T("{name} only lets apps post after they register. Whoever runs this SudoHook server creates a free developer app on {name}, then adds these settings and restarts:", { name: esc(T(p.name)) })}</p>
      <ul class="needs">${p.needs.map((n) => `<li><code>${esc(n)}</code></li>`).join("")}</ul>
      <p class="muted small">${T("Address to paste as the redirect URL:")} <code>${esc(location.origin)}/connect/callback</code></p>`,
    buttons: [{ label: T("Close"), value: false }, { label: T("Open the step-by-step guide"), kind: "a", value: true }],
  }).then((go) => { if (go) window.open(`${GUIDE}#${p.id}`, "_blank", "noopener"); });
}, true);
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-provider]:not([disabled])");
  if (!b) return;
  e.stopPropagation();
  const id = b.dataset.provider;
  b.closest(".veil")?.querySelector("[data-close]")?.click();
  if (CONNECT[id]) return connectWindow(id, { ready: !b.classList.contains("off") });
  // The practice network (test mode) goes straight to its own login page.
  try { location.href = (await api("/api/channels/connect", "POST", { provider: id })).url; }
  catch (er) { say(er.message, "bad"); }
}, true);

/** The connect window: the same for every network (both logos, what you need with direct links, help, Continue).
 *  `need`: [what, link label, address]. `help`: extra steps shown under "Need help?". */
const CONNECT = {
  bluesky: { name: "Bluesky", need: [["A Bluesky account.", "Create a Bluesky account", "https://bsky.app/"], ["An app password (not your main password).", "Make an app password in Bluesky", "https://bsky.app/settings/app-passwords"]],
    help: ["Open Bluesky and go to Settings.", "Privacy and security, then App passwords.", "Add one named SudoHook and copy the code it shows (xxxx-xxxx-xxxx-xxxx).", "Paste it above. You can delete it in Bluesky at any time."] },
  mastodon: { name: "Mastodon", need: [["An account on any Mastodon server.", "Find a server and sign up", "https://joinmastodon.org/servers"]],
    help: ["Your server is the part after the second @ in your address: @you@mastodon.social.", "Type it above and press Continue.", "Log in on your server's page and allow SudoHook."] },
  instagram: { name: "Instagram", need: [["An Instagram account.", "Create an Instagram account", "https://www.instagram.com/accounts/emailsignup/"], ["A Business or Creator account. Switching is free.", "How to switch to a professional account", "https://help.instagram.com/502981923235522"]],
    help: ["Personal accounts can't be connected: switch to Business or Creator first."] },
  facebook: { name: "Facebook", need: [["A Facebook Page you manage (not a personal profile).", "Create a Page", "https://www.facebook.com/pages/create"]],
    help: ["On Facebook's page, tick every Page you want to post to."] },
  threads: { name: "Threads", need: [["A Threads profile.", "Open Threads and create your profile", "https://www.threads.net/login"]], help: [] },
  youtube: { name: "YouTube", need: [["A YouTube channel.", "Create a YouTube channel", "https://www.youtube.com/create_channel"]],
    help: ["On Google's page, pick the channel you want to post to."] },
  tiktok: { name: "TikTok", need: [["A TikTok account.", "Create a TikTok account", "https://www.tiktok.com/signup"]], help: [] },
  linkedin: { name: "LinkedIn", need: [["A LinkedIn profile.", "Create a LinkedIn profile", "https://www.linkedin.com/signup"]],
    help: ["LinkedIn asks you to connect again every 60 days."] },
  pinterest: { name: "Pinterest", need: [["A Pinterest account.", "Create a Pinterest account", "https://www.pinterest.com/"], ["At least one board.", "How to create a board", "https://help.pinterest.com/en/article/create-a-board"]],
    help: ["Each board becomes a channel."] },
  x: { name: "X", need: [["An X account.", "Create an X account", "https://x.com/i/flow/signup"]], help: [] },
  discord: { name: "Discord", need: [["A Discord server where you can manage a channel.", "How to make a webhook", "https://support.discord.com/hc/en-us/articles/228383668"]],
    explain: "A webhook is a private address that lets SudoHook write in one Discord channel, and nothing else. It is stored encrypted and you can delete it in Discord at any time.",
    help: ["In Discord, open your server's settings, then Integrations.", "Webhooks, then New Webhook. Pick the channel and give it the name people will see.", "Press Copy Webhook URL and paste it above.", "Posts from SudoHook never ping @everyone."],
    fields: [{ to: "password", label: "Webhook address", ph: "https://discord.com/api/webhooks/…", secret: true }] },
  telegram: { name: "Telegram", need: [["A Telegram channel or group that you manage.", "How to create a channel", "https://telegram.org/faq_channels"], ["Your own bot, free, made in one minute.", "Open BotFather", "https://t.me/BotFather"]],
    explain: "Your own bot posts in your channel. SudoHook keeps the bot's token encrypted and you can cancel it in BotFather at any time.",
    help: ["In Telegram, open BotFather and send /newbot, then follow the two questions.", "Copy the token it gives you.", "Open your channel, then Administrators, then add your bot with the right to post messages.", "Type the channel's name and paste the token above."],
    fields: [{ to: "identifier", label: "Channel name", ph: "@mychannel", hint: "A private channel has a number starting with -100 instead." }, { to: "password", label: "Bot token", ph: "123456789:AA…", secret: true }] },
};

function connectWindow(provider, { handle = "", ready = true } = {}) {
  const net = CONNECT[provider];
  const password = provider === "bluesky", server = provider === "mastodon", own = net.fields;
  const out = (label, url) => `<a class="link" href="${url}" target="_blank" rel="noopener">${T(label)} ${icon(I.link, "xs")}</a>`;
  const need = `<div class="cxhelp"><b>${T("What you need")}</b><ul>${net.need.map(([what, label, url]) => `<li>${T(what)}<br>${out(label, url)}</li>`).join("")}</ul></div>`;
  const usual = password || server || own ? [] : ["Get your account ready with the links above.", "Press Continue: the network opens its own page.", "Log in there and allow SudoHook. You come back here with the channel connected.", "Wrong account? Log out on the network first, then press Continue again."];
  // What a reconnect already knows about the channel.
  const known = { identifier: provider === "telegram" ? handle : "" };
  const eye = `<button type="button" class="cxeye" data-cx="eye" aria-label="${T("Show the password")}">${icon(I.eye, "sm")}</button>`;
  const fields = own ? own.map((f) => `
      <label class="cxlabel" for="cx-${f.to}">${T(f.label)}</label>
      <div class="cxinput"><input id="cx-${f.to}" data-to="${f.to}" type="${f.secret ? "password" : "text"}" placeholder="${esc(f.ph)}" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="250" value="${esc(known[f.to] ?? "")}">${f.secret ? eye : ""}</div>
      ${f.hint ? `<small class="cxhint">${T(f.hint)}</small>` : ""}`).join("") : password ? `
      <label class="cxlabel" for="apw-id">${T("Handle")}</label>
      <div class="cxinput"><span class="cxat">@</span><input id="apw-id" placeholder="yourname.bsky.social" autocomplete="username" autocapitalize="off" spellcheck="false" maxlength="253" value="${esc(handle)}"></div>
      <small class="cxhint">${T("For example: yourname.bsky.social (or the email of your Bluesky account)")}</small>
      <label class="cxlabel" for="apw-pw">${T("Bluesky app password")}</label>
      <div class="cxinput"><input id="apw-pw" type="password" placeholder="xxxx-xxxx-xxxx-xxxx" autocomplete="off" spellcheck="false" maxlength="40">
        ${eye}</div>
      <details class="cxserver"><summary>${T("My account is on another server")}</summary>
        <div class="cxinput"><input id="apw-sv" placeholder="https://bsky.social" maxlength="200" autocapitalize="off" spellcheck="false"></div></details>` : server ? `
      <label class="cxlabel" for="mst-sv">${T("Your Mastodon server")}</label>
      <div class="cxinput"><input id="mst-sv" placeholder="mastodon.social" autocapitalize="off" spellcheck="false" maxlength="200" value="${esc(handle.includes("@") ? handle.split("@").pop() : "")}"></div>
      <small class="cxhint">${T("You can also paste your full address, like @you@mastodon.social")}</small>` : "";
  const veil = document.createElement("div");
  veil.className = "veil open cxveil";
  veil.innerHTML = `<div class="cxwin" role="dialog" aria-modal="true" aria-labelledby="cxt">
    <div class="cxhead"><span class="cxlogos" aria-hidden="true">${LOGO}<span class="cxswap">${icon(I.shuffle, "sm")}</span>${badge(provider, "big")}</span>
      <button class="iconbtn cxclose" data-cx="close" aria-label="${T("Close")}">${icon(I.x)}</button></div>
    <form class="cxbody" id="cxf" novalidate>
      <h2 id="cxt">${T("Connect to {network}", { network: net.name })}</h2>
      <p class="cxexplain">${net.explain ? T(net.explain) : password ? T("An app password lets SudoHook post for you without your real password. SudoHook uses it once to log in and does not keep it.") : T("You log in on the network's own page. SudoHook never sees your password, and you can remove its access at any time.")}</p>
      ${ready ? "" : `<div class="banner warn">${icon(I.alert)}<span class="grow">${T("SudoHook can't post to {network} yet: it is waiting for {network}'s approval. You can already get your account ready.", { network: net.name })}</span></div>`}
      ${need}${fields}
      <div class="cxhelp hide" id="cxhelp"><b>${T("Step by step")}</b><ol>${[...usual, ...net.help].map((s) => `<li>${T(s)}</li>`).join("")}</ol></div>
      <p class="cxerr" role="alert"></p>
      <button type="submit" hidden></button>
    </form>
    <div class="cxfoot"><button type="button" class="pill ghost sm" data-cx="help">${icon(I.alert, "xs")}${T("Need help?")}</button><span class="grow"></span>
      <button type="button" class="pill a" data-cx="go" ${ready ? "" : "disabled"}>${T("Continue")}</button></div></div>`;
  const q = (sel) => veil.querySelector(sel);
  const close = () => { veil.remove(); document.removeEventListener("keydown", esc_); };
  const esc_ = (e) => e.key === "Escape" && close();
  const submit = async () => {
    const go_ = q('[data-cx="go"]'), err = q(".cxerr");
    if (go_.disabled) return;
    err.textContent = ""; go_.disabled = true; go_.textContent = T("Connecting…");
    try {
      if (!password && !own) {
        const r = await api("/api/channels/connect", "POST", { provider, instance: server ? q("#mst-sv").value : "" });
        if (r.instance) throw new Error(T("Type your Mastodon server, for example mastodon.social (it must be a Mastodon server)."));
        location.href = r.url;
        return;
      }
      const typed = own ? Object.fromEntries([...veil.querySelectorAll("[data-to]")].map((i) => [i.dataset.to, i.value])) : { identifier: q("#apw-id").value, password: q("#apw-pw").value, service: q("#apw-sv").value };
      const r = await api("/api/channels/connect-password", "POST", { provider, ...typed });
      close();
      await load();
      if (+r.skipped) say(T("Your plan's channel limit is reached: {n} account(s) were not added.", { n: r.skipped }), "bad");
      else say(+r.added ? T("{n} channel(s) connected. Good posting times for each day were added.", { n: r.added }) : T("Channel refreshed. It can post again."), "ok");
      go("/settings/channels");
    } catch (e) { err.textContent = e.message; go_.disabled = false; go_.textContent = T("Continue"); }
  };
  veil.addEventListener("click", (e) => {
    if (e.target === veil) return close();
    const b = e.target.closest("[data-cx]");
    if (!b) return;
    const k = b.dataset.cx;
    if (k === "close") close();
    else if (k === "go") submit();
    else if (k === "help") { q("#cxhelp").classList.toggle("hide"); q("#cxhelp").scrollIntoView({ block: "nearest" }); }
    else if (k === "eye") { const i = b.previousElementSibling; i.type = i.type === "password" ? "text" : "password"; b.setAttribute("aria-label", i.type === "password" ? T("Show the password") : T("Hide the password")); }
  });
  q("#cxf").onsubmit = (e) => { e.preventDefault(); submit(); };
  document.addEventListener("keydown", esc_);
  document.body.append(veil);
  q(own ? (handle ? 'input[type="password"]' : "[data-to]") : password ? (handle ? "#apw-pw" : "#apw-id") : server ? "#mst-sv" : '[data-cx="go"]').focus();
}

/** One channel's own settings: posting times, queue, time zone, connection. */
async function pChannel() {
  const c = chById(R.parts[2]);
  if (!c) return spage(`<div class="blank"><p>${T("This channel is gone.")}</p><a class="btn b" href="/settings/channels" data-go>${T("Back to channels")}</a></div>`);
  const ds = DAYS_SHORT(), dl = DAYS_LONG();
  const perWeek = c.times.reduce((n, t) => n + [...Array(7).keys()].filter((d) => t.days & (1 << d)).length, 0);
  const dayBtns = (t) => ds.map((d, i) => `<button class="daybtn ${t.days & (1 << i) ? "on" : ""}" data-tday="${t.id}" data-bit="${i}" title="${esc(dl[i])}" aria-pressed="${!!(t.days & (1 << i))}" ${needsApproval() ? "disabled" : ""}>${esc(d)}</button>`).join("");
  const times = c.times.map((t) => `<div class="timerow"><input type="time" class="field sm" value="${t.time}" data-ttime="${t.id}" aria-label="${T("Time")}" ${needsApproval() ? "disabled" : ""}><div class="days">${dayBtns(t)}</div><button class="iconbtn sm" data-tdel="${t.id}" aria-label="${T("Delete")}" ${needsApproval() ? "disabled" : ""}>${icon(I.trash)}</button></div>`).join("");
  const weekHtml = c.times.length ? `<div class="weekview">${dl.map((name, i) => `<div><b>${esc(name)}</b>${c.times.filter((t) => t.days & (1 << i)).map((t) => `<span>${t.time}</span>`).join("") || `<em class="muted">–</em>`}</div>`).join("")}</div>` : "";
  const exp = c.token_expires_at ? (c.token_expires_at > Date.now() ? T("The login renews by itself (next at {when}).", { when: when(c.token_expires_at) }) : T("The login renews by itself at the next post.")) : "";
  const practice = c.provider === "practice" && !c.demo;
  spage(`<a class="back" href="/settings/channels" data-go>${icon(I.left, "xs")}${T("Channels")}</a>
    <div class="pagehead"><div class="row">${chAvatar(c, "xl")}<div><h2>${esc(c.name)}</h2><p class="muted">${esc(NET_NAME(c.provider))}${c.handle ? " · " + esc(atHandle(c)) : ""}</p></div></div>
      <div class="row">${c.status === "needs_refresh" ? `<span class="health bad">${icon(I.alert, "xs")}${T("Requires refreshing")}</span>` : `<span class="health ok"><i class="dot green"></i>${T("Connected")}</span>`}</div></div>
    ${card(T("Posting schedule"), `
      <p class="muted small">${T("Posts you add to the queue take the next free time below. Times are in this channel's time zone ({zone}).", { zone: esc(c.timezone) })}</p>
      ${weekHtml}
      ${needsApproval() ? "" : `<div class="bestrow"><button class="btn b sm" id="besttimes">${icon(I.clock, "xs")}${T("Use the best times")}</button><span class="muted small">${T("Good hours for {network}, day by day, from 2026 studies.", { network: NET_NAME(c.provider) })}</span></div>`}
      ${c.times.length ? `<div class="times">${times}</div><p class="muted small">${T("{n} posting times a week.", { n: perWeek })}</p>` : `<p class="warn">${T("No posting times yet: the queue can't place posts.")}</p>`}
      ${needsApproval() ? "" : `<div class="addtime"><input type="time" class="field sm" id="newtime" value="12:00" aria-label="${T("Time")}"><select class="select sm" id="newdays"><option value="127">${T("Every day")}</option><option value="31">${T("Weekdays")}</option><option value="96">${T("Weekends")}</option>${dl.map((d, i) => `<option value="${1 << i}">${esc(d)}</option>`).join("")}</select><button class="btn a sm" id="addtime">${icon(I.plus, "xs")}${T("Add posting time")}</button><span class="grow"></span>${c.times.length ? `<button class="link small" id="cleartimes">${T("Remove all")}</button>` : ""}</div>`}`)}
    ${card(T("Queue"), `<div class="row">${sw(!c.paused, `id="qpause" ${needsApproval() ? "disabled" : ""}`, T("Queue running"))}<span>${c.paused ? T("Paused: nothing goes out on this channel.") : T("Running: posts go out on time.")}</span><span class="grow"></span><button class="btn b sm" id="qshuffle">${icon(I.shuffle, "xs")}${T("Shuffle queue")}</button><button class="btn b sm" id="qsee">${icon(I.list, "xs")}${T("See the queue")}</button></div>`)}
    ${card(T("Time zone"), `${zoneSelect("chtz", c.timezone)}${canManage() ? `<div class="row end"><button class="btn b sm" id="savetz">${T("Save time zone")}</button></div>` : ""}`)}
    ${card(T("Connection"), `<p class="muted">${c.demo ? T("Demo channel: posting is only simulated.") : exp}</p>
      <div class="row">${canManage() ? `<button class="btn b sm" data-refresh-ch="${c.id}">${icon(I.refresh, "xs")}${T("Refresh connection")}</button>` : ""}${c.status === "ok" && practice ? `<a class="btn b sm" href="/practice/feed/${esc(c.account_id)}" target="_blank" rel="noopener">${icon(I.eye, "xs")}${T("Open the account on the practice network")}</a>` : ""}</div>
      ${S.testMode ? `<div class="testbox"><b>${T("Test mode")}</b><div class="row">${practice ? `<button class="btn b sm" data-test="expire">${T("Make the login expire")}</button>` : ""}<button class="btn b sm" data-test="revoke">${T("Remove SudoHook's access")}</button>${practice ? `<button class="btn b sm" data-test="fail_next">${T("Make the next post fail")}</button>` : ""}</div><p class="muted small">${T("Tip: on the practice network, a post containing #fail is always refused.")}</p></div>` : ""}`)}
    ${canManage() ? card(T("Disconnect"), `<p class="muted">${T("Removes the channel and its unpublished posts from SudoHook. Nothing is deleted on the network.")}</p><div class="row"><button class="btn danger" id="disc">${T("Disconnect channel")}</button></div>`) : ""}`);
  if (!canManage()) $("chtz").disabled = true;
  const put = (t) => attempt(() => api(`/api/channels/${c.id}/times/${t.id}`, "PUT", { days: t.days, time: t.time }), T("Posting time saved."));
  all("[data-tday]").forEach((b) => b.onclick = () => {
    const t = { ...c.times.find((x) => x.id === b.dataset.tday) };
    t.days ^= 1 << +b.dataset.bit;
    if (!t.days) return say(T("Keep at least one day, or delete the time."), "bad");
    put(t);
  });
  all("[data-ttime]").forEach((inp) => inp.onchange = () => { const t = { ...c.times.find((x) => x.id === inp.dataset.ttime), time: inp.value }; if (t.time) put(t); });
  all("[data-tdel]").forEach((b) => b.onclick = () => attempt(() => api(`/api/channels/${c.id}/times/${b.dataset.tdel}`, "DELETE"), T("Posting time deleted.")));
  if ($("addtime")) $("addtime").onclick = () => attempt(() => api(`/api/channels/${c.id}/times`, "POST", { time: $("newtime").value, days: +$("newdays").value }), T("Posting time added."));
  if ($("besttimes")) $("besttimes").onclick = async () => { if (!c.times.length || await confirmBox(T("Use the best times?"), T("They replace the posting times of this channel. Posts in the queue move to the new times."), T("Replace"))) attempt(() => api(`/api/channels/${c.id}/times/best`, "POST", {}), T("Best times set.")); };
  if ($("cleartimes")) $("cleartimes").onclick = async () => { if (await confirmBox(T("Remove all posting times?"), T("Posts already in the queue keep their time. New ones can't be queued until you add a time."), T("Remove all"))) attempt(() => api(`/api/channels/${c.id}/times`, "DELETE"), T("Posting times removed.")); };
  $("qpause").onclick = () => attempt(() => api(`/api/channels/${c.id}`, "PATCH", { paused: !c.paused }), c.paused ? T("Queue resumed.") : T("Queue paused."));
  $("qshuffle").onclick = () => attempt(() => api(`/api/channels/${c.id}/shuffle`, "POST", {}), T("Queue shuffled."));
  $("qsee").onclick = () => { S.filter = { channel: c.id, group: null, tag: null }; go("/calendar/list"); };
  if ($("savetz")) $("savetz").onclick = () => attempt(() => api(`/api/channels/${c.id}`, "PATCH", { timezone: $("chtz").value }), T("Time zone saved. Queued posts moved to the new times."));
  all("[data-test]").forEach((b) => b.onclick = () => testChannel(c, b.dataset.test));
  if ($("disc")) $("disc").onclick = () => disconnect(c);
}

async function pTeam() {
  spage(`<h2>${T("Team")}</h2><p class="muted">${T("Loading…")}</p>`);
  let data;
  try { data = await api("/api/team"); } catch (e) { return spage(`<p class="warn">${esc(e.message)}</p>`); }
  const m = canManage();
  const seats = `${T("{used} of {max} people", { used: data.members.length + data.invites.length, max: S.plan.members })}`;
  const access = (x) => x.role === "owner" || x.role === "admin" || !x.channels ? T("All channels") : T("{n} channel(s)", { n: x.channels.length });
  const rows = data.members.map((x) => `<div class="srow member">${personAvatar(x, "sm")}<span class="grow ell"><b>${esc(x.name)}${x.id === S.user.id ? ` <small class="muted">(${T("you")})</small>` : ""}${x.locked ? ` <span class="status s-pending">${T("View only, over your plan")}</span>` : ""}</b><small class="muted ell">${esc(x.email)}</small></span>
    ${m && x.role !== "owner" && x.id !== S.user.id ? `<select class="select sm" data-role="${x.id}">${["admin", "editor", "contributor"].map((r) => `<option value="${r}" ${x.role === r ? "selected" : ""} ${r === "admin" && S.role !== "owner" ? "disabled" : ""}>${T(roleName(r))}</option>`).join("")}</select>` : `<span class="rolechip">${T(roleName(x.role))}</span>`}
    ${m && !["owner", "admin"].includes(x.role) ? `<button class="btn b sm" data-access="${x.id}">${esc(access(x))}</button>` : `<span class="muted small hide-phone accesslbl">${esc(access(x))}</span>`}
    ${m && x.role !== "owner" && x.id !== S.user.id ? `<button class="iconbtn sm" data-rmuser="${x.id}" aria-label="${T("Remove")}">${icon(I.trash)}</button>` : `<span class="iconspace"></span>`}</div>`).join("");
  const invites = data.invites.map((i) => `<div class="srow"><span class="ava sm allava">${icon(I.send)}</span><span class="grow ell"><b>${esc(i.email)}</b><small class="muted"> · ${T(roleName(i.role))} · ${T("invited, expires {when}", { when: dayLabel(i.expires_at) })}</small></span><button class="btn b sm" data-reinvite="${esc(i.email)}" data-r="${i.role}">${T("New link")}</button><button class="iconbtn sm" data-rminvite="${i.id}" aria-label="${T("Cancel invitation")}">${icon(I.x)}</button></div>`).join("");
  spage(`<div class="pagehead"><div><h2>${T("Team")}</h2><p class="muted">${seats} · ${T("{plan} plan", { plan: T(planName(S.plan.id)) })}</p></div>${m ? `<button class="btn a" id="invite">${icon(I.plus, "xs")}${T("Invite someone")}</button>` : ""}</div>
    ${card(T("People"), `<div class="rows">${rows}</div>`)}
    ${m && data.invites.length ? card(T("Invitations waiting"), `<div class="rows">${invites}</div>`) : ""}
    ${card(T("What each role can do"), `<dl class="roles">${["owner", "admin", "editor", "contributor"].map((r) => `<dt>${T(roleName(r))}</dt><dd>${T(ROLE_INFO[r][0])}${ROLE_INFO[r][1] ? `<br><span class="cant">${T(ROLE_INFO[r][1])}</span>` : ""}</dd>`).join("")}</dl>
      <p class="muted small roleself">${icon(I.lock, "xs")}${T("Everyone signs in with their own account. Nobody in the team can see or change your password, your email or your personal settings.")}</p>`)}`);
  if (m) $("invite").onclick = () => inviteDialog();
  all("[data-role]").forEach((s) => s.onchange = () => attempt(() => api(`/api/team/${s.dataset.role}`, "PATCH", { role: s.value }), T("Role changed.")).then(() => pTeam()));
  all("[data-rmuser]").forEach((b) => b.onclick = async () => { const x = data.members.find((y) => y.id === b.dataset.rmuser); if (await confirmBox(T("Remove {name}?", { name: x.name }), T("They lose access to this workspace. Their posts stay."), T("Remove"))) { await attempt(() => api(`/api/team/${x.id}`, "DELETE"), T("Removed.")); pTeam(); } });
  all("[data-rminvite]").forEach((b) => b.onclick = async () => { await attempt(() => api(`/api/team/invites/${b.dataset.rminvite}`, "DELETE"), T("Invitation cancelled.")); pTeam(); });
  all("[data-reinvite]").forEach((b) => b.onclick = () => inviteDialog(b.dataset.reinvite, b.dataset.r));
  all("[data-access]").forEach((b) => b.onclick = () => accessDialog(data.members.find((x) => x.id === b.dataset.access)));
}
function inviteDialog(email = "", role = "editor") {
  dialog({
    title: T("Invite someone"),
    body: `${field(T("Email address"), `<input class="field" id="invemail" type="email" value="${esc(email)}" placeholder="name@company.com">`)}
      <p class="flabel">${T("What can they do?")}</p>
      <div class="choices rolechoices" role="radiogroup" aria-label="${T("Role")}">${["editor", "contributor", "admin"].map((r) => { const off = r === "admin" && S.role !== "owner"; return `<label class="choice ${off ? "off" : ""}"><input type="radio" name="invrole" value="${r}" ${r === role ? "checked" : ""} ${off ? "disabled" : ""}><span><b>${T(roleName(r))}</b><small>${T(ROLE_INFO[r][0])}</small><small class="cant">${off ? T("Only the owner can add admins.") : T(ROLE_INFO[r][1])}</small></span></label>`; }).join("")}</div>
      <p class="muted small">${T("They sign in with their own account, never yours. They get an email with a link valid for 7 days.")}</p>`,
    buttons: [{ label: T("Cancel"), value: null }, { label: T("Send invitation"), kind: "a", run: async (v) => {
      try {
        const r = await api("/api/team/invites", "POST", { email: v.querySelector("#invemail").value, role: v.querySelector("[name=invrole]:checked")?.value ?? "editor" });
        v.querySelector(".dbody").innerHTML = `<p>${T("Invitation ready.")}</p><p class="muted small">${T("An email is on its way. You can also send this link yourself:")}</p><div class="copyrow"><input class="field" readonly value="${esc(r.link)}" id="invlink"><button class="btn b sm" id="copyinv">${T("Copy")}</button></div>`;
        v.querySelector("#copyinv").onclick = () => { navigator.clipboard?.writeText(r.link); say(T("Link copied."), "ok"); };
        v.querySelector(".dfoot").innerHTML = `<button class="btn a" data-close>${T("Done")}</button>`;
        pTeam();
        return false;
      } catch (e) { say(e.message, "bad"); return false; }
    } }],
  });
}
function accessDialog(x) {
  const all_ = !x.channels;
  dialog({
    title: T("Channels {name} can use", { name: x.name }),
    body: `<label class="checkrow"><input type="checkbox" id="accall" ${all_ ? "checked" : ""}> <b>${T("All channels, also future ones")}</b></label>
      <div id="acclist" class="${all_ ? "dim" : ""}">${S.channels.map((c) => `<label class="checkrow">${chAvatar(c, "xs")}<input type="checkbox" value="${c.id}" ${all_ || x.channels.includes(c.id) ? "checked" : ""}> ${esc(c.name)} <small class="muted">${esc(NET_NAME(c.provider))}</small></label>`).join("")}</div>`,
    onOpen: (v) => { v.querySelector("#accall").onchange = (e) => v.querySelector("#acclist").classList.toggle("dim", e.target.checked); },
    buttons: [{ label: T("Cancel"), value: null }, { label: T("Save"), kind: "a", run: async (v) => {
      const everything = v.querySelector("#accall").checked;
      const list = all("#acclist input:checked", v).map((i) => i.value);
      return (await attempt(() => api(`/api/team/${x.id}`, "PATCH", { channels: everything ? null : list }), T("Saved."))) ? (pTeam(), true) : false;
    } }],
  });
}

const PLAN_RANK = { free: 0, essentials: 1, team: 2 };
const PLAN_PRICE = { free: 0, essentials: 9, team: 19 };
const euros = (cents) => new Intl.NumberFormat(LOCALE(), { style: "currency", currency: "EUR" }).format(cents / 100);
const planDay = (ms) => fmt(ms, { day: "numeric", month: "long" });

function pBilling() {
  const PLANS = [
    ["free", "Free", ["3 channels", "2 people", "10 scheduled posts per channel", "Queue, calendar, ideas", "Your AI reads and drafts"]],
    ["essentials", "Essentials", ["10 channels", "3 people", "Unlimited scheduled posts", "Results and reports", "Your AI schedules and publishes"]],
    ["team", "Team", ["25 channels", "25 people", "Approvals and roles", "Everything in Essentials"]],
  ];
  const pay = S.billing ?? {}, owner = S.role === "owner", mine = S.plan.id;
  const next = S.workspace.next_plan, until = S.workspace.period_end;
  const action = (id) => {
    if (id === mine) return next ? `<span class="status s-pending">${T("Until {date}", { date: planDay(until) })}</span>${owner ? `<button class="btn a sm" data-change="${id}">${T("Keep {plan}", { plan: T(planName(id)) })}</button>` : ""}` : `<span class="status s-published">${T("Your plan")}</span>`;
    if (id === next) return `<span class="status s-scheduled">${T("Starts {date}", { date: planDay(until) })}</span>`;
    if (!owner) return "";
    const up = PLAN_RANK[id] > PLAN_RANK[mine];
    if (pay.open && pay.subscribed) return up ? `<button class="btn a sm" data-change="${id}">${T("Upgrade")}</button>` : `<button class="btn b sm" data-change="${id}">${id === "free" ? T("Cancel subscription") : T("Downgrade")}</button>`;
    if (pay.open) return up ? `<button class="btn a sm" data-buy="${id}">${T("Upgrade")}</button>` : "";
    if (S.testMode) return `<button class="btn b sm" data-plan="${id}">${T("Use this plan (test mode)")}</button>`;
    return up ? `<button class="btn a sm" data-soon>${T("Upgrade")}</button>` : "";
  };
  spage(`<h2>${T("Plans & billing")}</h2>
    <p class="muted">${pay.open ? T("One flat price per month, no fee per channel. Cancel any time.") : T("Payments are not open yet. Everyone uses SudoHook on the Free plan for now.")}${S.testMode && !pay.open ? " " + T("In test mode you can switch plans to try the limits.") : ""}${owner ? "" : " " + T("Only the owner changes the plan.")}</p>
    ${pay.test ? `<div class="banner warn">${icon(I.alert)}<span class="grow">${T("Test payments: no real money is taken.")}</span></div>` : ""}
    ${next ? `<div class="banner">${icon(I.clock)}<span class="grow">${next === "free" ? T("Cancelled. You keep {plan} until {date}, then your plan is Free and nothing more is charged.", { plan: T(planName(mine)), date: planDay(until) }) : T("You keep {plan} until {date}, then it becomes {next} at {price} a month.", { plan: T(planName(mine)), date: planDay(until), next: T(planName(next)), price: money(PLAN_PRICE[next]) })}</span></div>` : ""}
    <div class="plans">${PLANS.map(([id, name, feats]) => `<div class="plan ${mine === id ? "current" : ""}">
      <h3>${T(name)}</h3><div class="price">${money(PLAN_PRICE[id])}<small> / ${T("month")}</small></div>
      <ul>${feats.map((f) => `<li>${icon(I.check, "xs")}${T(f)}</li>`).join("")}</ul>
      <div class="planact">${action(id)}</div></div>`).join("")}</div>
    ${pay.open && owner && pay.customer ? `<div class="row"><button class="btn b" id="portal">${T("Card and invoices")}</button></div>` : ""}
    ${card(T("Usage"), `<div class="usage"><span>${T("Channels")}</span><b>${S.plan.usedChannels} / ${S.plan.channels}</b><span>${T("People")}</span><b>${S.plan.usedMembers} / ${S.plan.members}</b><span>${T("Scheduled posts per channel")}</span><b>${S.plan.scheduled >= 2000 ? T("Unlimited") : S.plan.scheduled}</b></div>`)}`);
  all("[data-plan]").forEach((b) => b.onclick = () => attempt(() => api("/api/workspace/plan", "POST", { plan: b.dataset.plan }), T("Plan changed (test mode).")));
  all("[data-soon]").forEach((b) => b.onclick = () => dialog({ title: T("Payments open soon"), body: `<p class="muted">${T("Paying isn't switched on yet, so nothing is charged. Your account stays on its current plan until then.")}</p>`, buttons: [{ label: T("Close"), value: false }] }));
  // First paid plan: Stripe's page shows the price and asks for the card, so nothing is charged from here.
  all("[data-buy]").forEach((b) => b.onclick = async () => {
    b.disabled = true;
    try { location.href = (await api("/api/billing/checkout", "POST", { plan: b.dataset.buy })).url; }
    catch (e) { b.disabled = false; say(e.message, "bad"); }
  });
  all("[data-change]").forEach((b) => b.onclick = async () => {
    b.disabled = true;
    try { await changePlan(await api("/api/billing/preview", "POST", { plan: b.dataset.change })); }
    catch (e) { say(e.message, "bad"); }
    b.disabled = false;
  });
  if ($("portal")) $("portal").onclick = async () => { try { location.href = (await api("/api/billing/portal", "POST", {})).url; } catch (e) { say(e.message, "bad"); } };
  if (location.search.includes("paid=1")) {
    history.replaceState(null, "", "/settings/billing");
    say(T("Thank you! Your plan is updated in a few seconds."), "ok");
    setTimeout(async () => { await load(); render(); }, 4000);
  }
}

/** The window before any change: what it costs, from when, and what stops. Nothing happens until its button. */
async function changePlan(p) {
  const name = T(planName(p.plan)), now = T(planName(S.plan.id)), date = planDay(p.date), price = euros(p.price);
  const line = (label, value, big) => `<div class="sumline ${big ? "big" : ""}"><span>${label}</span><b>${value}</b></div>`;
  const loses = [
    p.channels.length ? T("These channels stop posting: {names}. You can choose others in Channels.", { names: p.channels.join(", ") }) : "",
    p.people.length ? T("These people can only look: {names}.", { names: p.people.join(", ") }) : "",
    p.plan === "free" ? T("New posts: {n} scheduled per channel at most.", { n: p.scheduled }) : "",
  ].filter(Boolean);
  const notes = loses.length ? `<ul class="sumlist">${loses.map((x) => `<li>${icon(I.alert, "xs")}<span>${esc(x)}</span></li>`).join("")}</ul>` : "";
  const kept = `<p class="muted small">${T("Nothing is deleted. You can change your mind until {date}.", { date })}</p>`;
  const view = {
    upgrade: {
      title: T("Upgrade to {plan}", { plan: name }), go: T("Pay {amount}", { amount: euros(p.dueNow) }), kind: "a", done: T("Plan changed."),
      body: `<div class="sum">${line(T("Charged today, for the rest of this month"), euros(p.dueNow), true)}${line(T("Then every month from {date}", { date }), price)}</div>
        <label class="agree"><input type="checkbox" id="agree"><span>${T("I agree to be charged {amount} now on my saved card.", { amount: euros(p.dueNow) })}</span></label>`,
    },
    downgrade: {
      title: T("Downgrade to {plan}?", { plan: name }), go: T("Downgrade on {date}", { date }), kind: "b", done: T("Done. Your plan changes on {date}.", { date }),
      body: `<div class="sum">${line(T("Until {date}", { date }), T("{plan}, nothing changes", { plan: now }))}${line(T("From {date}", { date }), `${name} · ${price} / ${T("month")}`, true)}</div>${notes}${kept}`,
    },
    cancel: {
      title: T("Cancel your subscription?"), go: T("Cancel subscription"), kind: "danger", done: T("Cancelled. You keep your plan until {date}.", { date }),
      body: `<div class="sum">${line(T("Until {date}", { date }), T("{plan}, nothing changes", { plan: now }))}${line(T("From {date}", { date }), `${name} · ${T("nothing more is charged")}`, true)}</div>${notes}${kept}`,
    },
    resume: {
      title: T("Keep {plan}?", { plan: name }), go: T("Keep {plan}", { plan: name }), kind: "a", done: T("Done. You keep {plan}.", { plan: name }),
      body: `<div class="sum">${line(T("Charged today"), euros(0))}${line(T("Then every month from {date}", { date }), price, true)}</div>`,
    },
  }[p.kind];
  if (!view) return;
  const ok = await dialog({
    title: view.title, body: view.body,
    buttons: [{ label: p.kind === "upgrade" || p.kind === "resume" ? T("Cancel") : T("Keep my plan"), value: false }, {
      label: view.go, kind: view.kind, run: async (veil) => {
        if (p.kind === "upgrade" && !veil.querySelector("#agree").checked) { say(T("Tick the box to agree to the charge."), "bad"); return false; }
        try { await api("/api/billing/change", "POST", { plan: p.plan, prorationDate: p.prorationDate }); return true; }
        catch (e) { say(e.message, "bad"); return false; }
      },
    }],
  });
  if (ok) { await load(); render(); say(view.done, "ok"); }
}

/** A channel left out by a smaller plan takes the place of another one. */
async function activateChannel(c) {
  const active = S.channels.filter((x) => !x.locked);
  const picked = await dialog({
    title: T("Use {channel}", { channel: c.name }),
    body: `<p class="muted">${T("Your plan is full. Which channel waits instead?")}</p><div class="picklist">${active.map((x, i) => `<label class="agree"><input type="radio" name="instead" value="${x.id}" ${i ? "" : "checked"}>${chAvatar(x, "sm")}<span class="ell">${esc(x.name)} · ${esc(NET_NAME(x.provider))}</span></label>`).join("")}</div>`,
    buttons: [{ label: T("Cancel"), value: null }, { label: T("Switch"), kind: "a", run: async (veil) => veil.querySelector("[name=instead]:checked")?.value }],
  });
  if (picked) await attempt(() => api(`/api/channels/${c.id}/activate`, "POST", { instead: picked }), T("Done. {channel} is active.", { channel: c.name }));
}

/* ---------- Features ---------- */
/* Comment cards: each with its author and channels. A tag's card wins on tagged posts; the others take turns. */
const REPLY = ["bluesky", "mastodon", "x", "threads"], PIN = ["youtube", "instagram", "facebook", "linkedin"];
const canWrite = () => ["owner", "admin", "editor"].includes(S.role);
const canChange = (k) => canWrite() && (canManage() || k.author_id === S.user.id);
const commentable = () => S.channels.filter((c) => SH_RULES.CAN_COMMENT.includes(c.provider));

let autoChannel = null;

function pAuto() {
  const can = commentable();
  if (!can.length) return spage(`<div class="pagehead"><div><h2>${T("Auto comment")}</h2></div></div><div class="blank">${icon(I.chat)}<p>${T("Connect a channel first.")}</p></div>`);
  const ch = can.find((c) => c.id === autoChannel) ?? can[0];
  autoChannel = ch.id;
  const list = S.cards.filter((k) => k.channels.includes(ch.id)).sort((x, y) => y.pins.includes(ch.id) - x.pins.includes(ch.id) || x.created_at - y.created_at);
  const others = S.cards.filter((k) => !k.channels.includes(ch.id));
  const pinned = list.some((k) => !k.paused && !k.tag_id && k.pins.includes(ch.id));
  const row = (k) => {
    const tag = k.tag_id && tagById(k.tag_id), pin = k.pins.includes(ch.id);
    return `<article class="kcard ${k.paused ? "off" : ""} ${pin ? "pinned" : ""}">
      <div class="say">${esc(k.text)}</div>
      <div class="meta">${personAvatar({ name: k.author_name ?? "?", avatar: k.author_avatar }, "xs")}<span>${esc(k.author_name ?? T("Someone who left"))}</span>
        <span class="ktag">${tag ? `<i class="swatch" style="background:${tag.color}"></i>${esc(tag.name)}` : pin ? `${icon(I.pin, "xs")}${T("Default")}` : pinned ? T("Pick it by hand") : T("Takes turns")}</span></div>
      ${canWrite() ? `<div class="acts">${tag ? "" : `<button class="btn sm ${pin ? "a" : "b"}" data-kpin="${k.id}" data-on="${pin ? 1 : ""}">${icon(I.pin, "xs")}${pin ? T("Unpin") : T("Pin")}</button>`}<span class="grow"></span>
        ${canChange(k) ? `${sw(!k.paused, `data-kon="${k.id}"`, T("Use this card"))}<button class="iconbtn sm" data-kedit="${k.id}" title="${T("Edit")}" aria-label="${T("Edit")}">${icon(I.edit, "xs")}</button><button class="iconbtn sm" data-koff="${k.id}" title="${T("Remove from this list")}" aria-label="${T("Remove from this list")}">${icon(I.x, "xs")}</button>` : ""}</div>` : ""}
    </article>`;
  };
  spage(`<div class="pagehead"><div><h2>${T("Auto comment")}</h2><p class="muted">${T("A list of comments for each channel. The pinned one goes under every post; with no pin they take turns. A tag's comment wins on posts with that tag.")}</p></div></div>
    <div class="ktabs" role="tablist">${can.map((c) => `<button role="tab" aria-selected="${c.id === ch.id}" class="ktab ${c.id === ch.id ? "on" : ""}" data-ktab="${c.id}">${chAvatar(c, "sm")}<span class="ell">${esc(c.name)}</span><i>${S.cards.filter((k) => k.channels.includes(c.id)).length}</i></button>`).join("")}</div>
    ${list.length ? `<div class="klist">${list.map(row).join("")}</div>` : `<div class="blank">${icon(I.chat)}<p>${T("No comments for this channel yet.")}</p></div>`}
    ${canWrite() ? `<div class="row kadd"><button class="btn a" id="knew">${icon(I.plus, "xs")}${T("New comment")}</button>${others.length ? `<button class="btn b" id="kcopy">${T("Copy from another channel")}</button>` : ""}</div>` : ""}
    ${PIN.includes(ch.provider) && canWrite() ? `<section class="scard"><div class="srow">${sw(ch.pin_remind, 'id="acpin"', T("Remind me to pin it on the network"))}<span class="grow"><b>${T("Remind me to pin it on the network")}</b><small class="muted">${T("These networks don't let apps pin. You get a notification that opens the comment.")}</small></span></div></section>` : ""}`);
  const byId = (id) => S.cards.find((k) => k.id === id);
  const toList = (id, change, done) => attempt(() => api(`/api/comment-cards/${id}/channel`, "POST", { channelId: ch.id, ...change }), done);
  all("[data-ktab]").forEach((b) => b.onclick = () => { autoChannel = b.dataset.ktab; render(); });
  if ($("knew")) $("knew").onclick = () => cardDialog(null, [ch.id]);
  if ($("kcopy")) $("kcopy").onclick = () => dialog({
    title: T("Copy from another channel"),
    body: `<div class="klist">${others.map((k) => `<button type="button" class="kcard pickable" data-add="${k.id}"><div class="say">${esc(k.text)}</div></button>`).join("")}</div>`,
    buttons: [{ label: T("Close"), value: null }],
    onOpen: (v) => v.querySelectorAll("[data-add]").forEach((b) => b.onclick = () => { v.querySelector("[data-close]").click(); toList(b.dataset.add, { listed: true }, T("Added to this list.")); }),
  });
  all("[data-kpin]").forEach((b) => b.onclick = () => toList(b.dataset.kpin, { pinned: !b.dataset.on }));
  all("[data-koff]").forEach((b) => b.onclick = async () => { const k = byId(b.dataset.koff); if (k.channels.length > 1 || await confirmBox(T("Delete?"), T("This can't be undone."), T("Delete"))) toList(k.id, { listed: false }, T("Removed.")); });
  all("[data-kedit]").forEach((b) => b.onclick = () => cardDialog(byId(b.dataset.kedit)));
  all("[data-kon]").forEach((b) => b.onclick = () => { const k = byId(b.dataset.kon); attempt(() => api(`/api/comment-cards/${k.id}`, "PUT", { text: k.text, channels: k.channels, tagId: k.tag_id, paused: !k.paused })); });
  if ($("acpin")) $("acpin").onclick = () => attempt(() => api(`/api/channels/${ch.id}`, "PATCH", { pinRemind: $("acpin").getAttribute("aria-checked") !== "true" }));
}

function cardDialog(k, start) {
  const can = commentable(), on = new Set(k ? k.channels : start ?? can.map((c) => c.id));
  const max = () => Math.min(2000, ...can.filter((c) => on.has(c.id)).map((c) => SH_RULES.COMMENT_MAX[c.provider]));
  dialog({
    title: k ? T("Edit comment") : T("New comment"), wide: true,
    body: `<div class="auto"><div class="bubble-in"><textarea id="ktext" rows="3" placeholder="${T("e.g. Follow for part 2 👀 Full story: your link")}">${esc(k?.text ?? "")}</textarea><small id="kcount"></small></div>
      <b>${T("Post it on")}</b>
      <div class="achips">${can.map((c) => `<button type="button" class="achip ${on.has(c.id) ? "on" : ""}" data-ac="${c.id}" aria-pressed="${on.has(c.id)}">${chAvatar(c, "sm")}<span class="grow ell"><b class="ell">${esc(c.name)}</b><small>${REPLY.includes(c.provider) ? T("Posted as a reply") : PIN.includes(c.provider) ? T("Comment, you pin it") : T("Comment")}</small></span><i>${icon(I.check, "xs")}</i></button>`).join("")}</div>
      <label class="lbl">${T("Use it on")}<select class="select" id="ktag"><option value="">${T("Every post")}</option>${S.tags.map((t) => `<option value="${t.id}" ${k?.tag_id === t.id ? "selected" : ""}>${esc(T("Posts tagged {tag}", { tag: t.name }))}</option>`).join("")}</select></label></div>`,
    buttons: [{ label: T("Cancel"), value: null }, { label: T("Save"), kind: "a", run: async (v) => {
      const text = v.querySelector("#ktext").value.trim();
      if (!text) return say(T("Write the comment first."), "bad"), false;
      if (!on.size) return say(T("Tick at least one channel."), "bad"), false;
      if (text.length > max()) return say(T("Too long for one of the ticked channels."), "bad"), false;
      return !!(await attempt(() => api(k ? `/api/comment-cards/${k.id}` : "/api/comment-cards", k ? "PUT" : "POST", { text, channels: [...on], tagId: v.querySelector("#ktag").value, paused: k?.paused }), T("Saved. It will follow your next posts.")));
    } }],
    onOpen: (v) => {
      const count = () => { const n = v.querySelector("#ktext").value.length, el = v.querySelector("#kcount"); el.textContent = `${n}/${max()}`; el.classList.toggle("over", n > max()); };
      v.querySelector("#ktext").oninput = count;
      v.querySelectorAll("[data-ac]").forEach((b) => b.onclick = () => { const id = b.dataset.ac; on.has(id) ? on.delete(id) : on.add(id); b.classList.toggle("on", on.has(id)); b.setAttribute("aria-pressed", on.has(id)); count(); });
      count();
    },
  });
}

function pTags() {
  const count = (id) => S.posts.filter((p) => p.tags.includes(id)).length;
  spage(`<div class="pagehead"><div><h2>${T("Tags")}</h2><p class="muted">${T("Label posts (Promo, Behind the scenes…) and filter the calendar with them.")}</p></div><button class="btn a" id="addtag">${icon(I.plus, "xs")}${T("New tag")}</button></div>
    ${S.tags.length ? card("", `<div class="rows">${S.tags.map((t) => `<div class="srow"><i class="swatch lg" style="background:${t.color}"></i><span class="grow"><b>${esc(t.name)}</b> <small class="muted">${T("{n} post(s)", { n: count(t.id) })}</small></span><button class="btn b sm" data-tagfilter="${t.id}">${T("See posts")}</button><button class="iconbtn sm" data-edittag="${t.id}" aria-label="${T("Edit")}">${icon(I.edit)}</button><button class="iconbtn sm" data-deltag="${t.id}" aria-label="${T("Delete")}">${icon(I.trash)}</button></div>`).join("")}</div>`)
      : `<div class="blank">${icon(I.tag)}<p>${T("No tags yet.")}</p></div>`}`);
  $("addtag").onclick = () => tagDialog();
  all("[data-edittag]").forEach((b) => b.onclick = () => tagDialog(tagById(b.dataset.edittag)));
  all("[data-deltag]").forEach((b) => b.onclick = async () => { if (await confirmBox(T("Delete this tag?"), T("Posts keep existing, they just lose this tag."), T("Delete"))) attempt(() => api(`/api/tags/${b.dataset.deltag}`, "DELETE"), T("Tag deleted.")); });
  all("[data-tagfilter]").forEach((b) => b.onclick = () => { S.filter.tag = b.dataset.tagfilter; go("/calendar/list?tab=sent"); });
}
function tagDialog(t = null) {
  let color = t?.color ?? COLORS[S.tags.length % COLORS.length];
  dialog({
    title: t ? T("Edit tag") : T("New tag"),
    body: `${field(T("Name"), `<input class="field" id="tgname" maxlength="40" value="${esc(t?.name ?? "")}">`)}<div class="lbl">${T("Color")}<div class="swatches">${COLORS.map((c) => `<button class="swatchbtn ${c === color ? "on" : ""}" data-color="${c}" style="background:${c}" aria-label="${c}"></button>`).join("")}</div></div>`,
    onOpen: (v) => v.querySelector(".swatches").addEventListener("click", (e) => { const b = e.target.closest("[data-color]"); if (!b) return; color = b.dataset.color; all(".swatchbtn", v).forEach((x) => x.classList.toggle("on", x === b)); }),
    buttons: [{ label: T("Cancel"), value: null }, { label: T("Save"), kind: "a", run: async (v) => !!(await attempt(() => api(t ? `/api/tags/${t.id}` : "/api/tags", t ? "PUT" : "POST", { name: v.querySelector("#tgname").value, color }), T("Saved."))) }],
  });
}

function pGroups() {
  spage(`<div class="pagehead"><div><h2>${T("Channel groups")}</h2><p class="muted">${T("Pick several channels in one click in the composer, and filter the calendar by group.")}</p></div><button class="btn a" id="addgroup" ${S.channels.length ? "" : "disabled"}>${icon(I.plus, "xs")}${T("New group")}</button></div>
    ${S.groups.length ? card("", `<div class="rows">${S.groups.map((g) => `<div class="srow"><span class="ava sm allava">${icon(I.folder)}</span><span class="grow"><b>${esc(g.name)}</b><span class="faces">${g.channels.map(chById).filter(Boolean).map((c) => chAvatar(c, "xs")).join("")}</span></span><button class="iconbtn sm" data-editgroup="${g.id}" aria-label="${T("Edit")}">${icon(I.edit)}</button><button class="iconbtn sm" data-delgroup="${g.id}" aria-label="${T("Delete")}">${icon(I.trash)}</button></div>`).join("")}</div>`)
      : `<div class="blank">${icon(I.folder)}<p>${S.channels.length ? T("No groups yet.") : T("Connect channels first, then group them.")}</p></div>`}`);
  $("addgroup").onclick = () => groupDialog();
  all("[data-editgroup]").forEach((b) => b.onclick = () => groupDialog(S.groups.find((g) => g.id === b.dataset.editgroup)));
  all("[data-delgroup]").forEach((b) => b.onclick = async () => { if (await confirmBox(T("Delete this group?"), T("The channels stay connected."), T("Delete"))) attempt(() => api(`/api/groups/${b.dataset.delgroup}`, "DELETE"), T("Group deleted.")); });
}
function groupDialog(g = null) {
  dialog({
    title: g ? T("Edit group") : T("New group"),
    body: `${field(T("Name"), `<input class="field" id="grname" maxlength="40" value="${esc(g?.name ?? "")}" placeholder="${T("e.g. Visual networks")}">`)}<div class="lbl">${T("Channels")}</div>${S.channels.map((c) => `<label class="checkrow">${chAvatar(c, "xs")}<input type="checkbox" value="${c.id}" ${g?.channels.includes(c.id) ? "checked" : ""}> ${esc(c.name)} <small class="muted">${esc(NET_NAME(c.provider))}</small></label>`).join("")}`,
    buttons: [{ label: T("Cancel"), value: null }, { label: T("Save"), kind: "a", run: async (v) => !!(await attempt(() => api(g ? `/api/groups/${g.id}` : "/api/groups", g ? "PUT" : "POST", { name: v.querySelector("#grname").value, channels: all("input[type=checkbox]:checked", v).map((i) => i.value) }), T("Saved."))) }],
  });
}

function pTexts(kind) {
  const list = S.snippets.filter((s) => s.kind === kind);
  const isReply = kind === "reply";
  spage(`<div class="pagehead"><div><h2>${isReply ? T("Saved replies") : T("Snippets")}</h2><p class="muted">${isReply ? T("Answers you reuse in Comments, one click away.") : T("Pieces of text you reuse in posts: opening hours, hashtags, a signature.")}</p></div><button class="btn a" id="addtext">${icon(I.plus, "xs")}${isReply ? T("New reply") : T("New snippet")}</button></div>
    ${list.length ? card("", `<div class="rows">${list.map((s) => `<div class="srow top"><span class="grow">${s.name ? `<b>${esc(s.name)}</b><br>` : ""}<span class="muted pre">${esc(s.text)}</span></span><button class="iconbtn sm" data-edittext="${s.id}" aria-label="${T("Edit")}">${icon(I.edit)}</button><button class="iconbtn sm" data-deltext="${s.id}" aria-label="${T("Delete")}">${icon(I.trash)}</button></div>`).join("")}</div>`)
      : `<div class="blank">${icon(I.text)}<p>${isReply ? T("No saved replies yet.") : T("No snippets yet.")}</p></div>`}`);
  const edit = (s = null) => dialog({
    title: s ? T("Edit") : isReply ? T("New reply") : T("New snippet"),
    body: `${isReply ? "" : field(T("Name"), `<input class="field" id="snname" maxlength="60" value="${esc(s?.name ?? "")}" placeholder="${T("e.g. Opening hours")}">`)}${field(T("Text"), `<textarea class="field" id="sntext" rows="5" maxlength="5000">${esc(s?.text ?? "")}</textarea>`)}`,
    buttons: [{ label: T("Cancel"), value: null }, { label: T("Save"), kind: "a", run: async (v) => !!(await attempt(() => api(s ? `/api/snippets/${s.id}` : "/api/snippets", s ? "PUT" : "POST", { kind, name: v.querySelector("#snname")?.value ?? "", text: v.querySelector("#sntext").value }), T("Saved."))) }],
  });
  $("addtext").onclick = () => edit();
  all("[data-edittext]").forEach((b) => b.onclick = () => edit(S.snippets.find((s) => s.id === b.dataset.edittext)));
  all("[data-deltext]").forEach((b) => b.onclick = async () => { if (await confirmBox(T("Delete?"), T("This can't be undone."), T("Delete"))) attempt(() => api(`/api/snippets/${b.dataset.deltext}`, "DELETE"), T("Deleted.")); });
}

/* ---------- Test mode (laptop only) ---------- */
async function pTest() {
  let emails = [];
  try { emails = (await api("/api/outbox")).emails; } catch {}
  const linkify = (s) => esc(s).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>');
  spage(`<h2>${T("Demo & emails")}</h2>
    <div class="banner">${icon(I.idea)}<span class="grow">${T("Test mode exists only on this laptop. None of this is visible online.")}</span></div>
    ${card(T("Demo workspace"), `<p class="muted">${T("A made-up bakery with 6 channels, a week of posts, numbers, comments, a teammate waiting for approval, a failed post and a channel that needs refreshing. It opens as a separate workspace and can be deleted like any other.")}</p><div class="row"><button class="btn a" data-demo>${T("Create a demo workspace")}</button></div>`)}
    ${card(T("Practice network"), `<p class="muted">${T("A pretend network inside SudoHook, to try real connections safely: its own login page, tokens that expire and renew, posts that land on its own feed.")}</p><ul class="bul"><li>${T("Connect: Channels → Connect channel → Practice network.")}</li><li>${T("A post containing #fail is refused: you get a failure notification.")}</li><li>${T("Channel menu (…) → Test mode: make the login expire, remove access, or make the next post fail.")}</li></ul>`)}
    ${card(T("Emails SudoHook would send"), emails.length ? `<div class="rows">${emails.map((m) => `<details class="mail"><summary><b class="ell">${esc(m.subject)}</b><small class="muted">${esc(m.to_email)} · ${esc(ago(m.created_at))}</small></summary><pre>${linkify(m.body)}</pre></details>`).join("")}</div>` : `<p class="muted">${T("No emails yet. Invitations, password resets and failure alerts show up here.")}</p>`)}`);
}
