/* Logging in and signing up, Ideas, Results, Comments. */

/* ---------- logging in, signing up, passwords, invitations ---------- */
const LOGO = `<span class="mark"><img src="/mark.svg" alt=""></span>`;
/** The picture side of the sign-in pages: the week's posts hanging from their hooks. */
function authArt() {
  const card = (k, img, time, net, state) => `<figure class="hang h${k}"><i class="thread"></i>
    <i class="hk"></i>
    <div class="hcard"><span class="hpic"><img src="/home/${img}.jpg" alt=""></span><figcaption><b>${time}</b>${badge(net, "xs")}<small>${T(state)}</small></figcaption></div></figure>`;
  return `<aside class="a2art" aria-hidden="true"><div class="rod"></div>
    <div class="hangs">${card(1, "filming", "09:00", "instagram", "Posted")}${card(2, "dance", "12:30", "tiktok", "Scheduled")}${card(3, "sunset", "19:15", "youtube", "Scheduled")}</div>
    <div class="a2say"><h1>${T("Plan once.")}<br>${T("Post everywhere.")}</h1>
      <p>${T("Hang your week up once. SudoHook takes each post down and publishes it on time.")}</p>
      <div class="a2nets">${["instagram", "facebook", "tiktok", "youtube", "linkedin", "threads", "bluesky", "mastodon", "pinterest", "x"].map((n) => badge(n, "big")).join("")}</div></div></aside>`;
}
function authFrame(inner) {
  const lang = currentLang();
  $("authview").innerHTML = `<div class="auth2">
    <section class="a2side">
      <header class="a2top"><a class="logo" href="/" data-go>${LOGO}<span>sudohook</span></a><span class="grow"></span>${themeButton()}</header>
      <main class="a2main"><div class="a2card">${inner}</div></main>
      <footer class="a2foot"><span class="langs"><button class="${lang === "en" ? "on" : ""}" data-lang="en">English</button> · <button class="${lang === "fr" ? "on" : ""}" data-lang="fr">Français</button></span></footer>
    </section>${authArt()}</div>`;
  $("authview").querySelector(".langs").onclick = (e) => { const b = e.target.closest("[data-lang]"); if (b) { localStorage.setItem("sh_lang", b.dataset.lang); setLang(b.dataset.lang); render(); } };
}
const afterLogin = async () => {
  S.ready = false;
  await load();
  const next = R.query.next && R.query.next.startsWith("/") && !R.query.next.startsWith("//") ? R.query.next : "/calendar";
  go(next, true);
};
function authForm(id, fields, button, onSubmit) {
  const form = $(id);
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = form.querySelector("button[type=submit]");
    const err = form.querySelector(".formerr");
    if (btn.disabled) return; // the code sends itself at the 6th digit: a click right after must not send it twice
    btn.disabled = true; err.textContent = "";
    try { await onSubmit(Object.fromEntries(fields.map((f) => [f, form.querySelector(`[name=${f}]`)?.value ?? ""]))); }
    catch (er) { err.textContent = er.message; }
    btn.disabled = false;
  };
}

/* ---------- "Continue with ..." ---------- */
const GOOGLE_G = `<svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>`;
const SOCIAL = { google: "Google", facebook: "Facebook", instagram: "Instagram", mastodon: "Mastodon" };
const socialMark = (p, cls = "") => (p === "google" ? `<span class="net google ${cls}">${GOOGLE_G}</span>` : badge(p, cls));
let socialReady = null;

/** Fills the place under the form with one button per network that is switched on. */
async function socialButtons(invite) {
  socialReady ??= (await api("/api/auth/social").catch(() => ({ providers: [] }))).providers;
  const box = $("social");
  if (!box || !socialReady.length) return;
  box.innerHTML = `<div class="sso">${socialReady.map((p) => `<button type="button" class="ssobtn" data-sso="${p}">${socialMark(p)}<span>${T("Continue with {network}", { network: SOCIAL[p] })}</span></button>`).join("")}</div>
    <form class="ssoserver hide" novalidate><input class="field" name="instance" placeholder="mastodon.social" autocapitalize="off" spellcheck="false" maxlength="200" aria-label="${T("Your Mastodon server")}"><button class="btn a" type="submit">${T("Continue")}</button></form>
    <p class="formerr center" role="alert"></p>
    <div class="orline"><span>${T("or continue with email")}</span></div>`;
  const server = box.querySelector(".ssoserver"), err = box.querySelector(".formerr");
  const start = async (provider, instance = "") => {
    err.textContent = "";
    try {
      const r = await api("/api/auth/social", "POST", { provider, instance, invite, lang: currentLang(), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone });
      location.href = r.url;
    } catch (e) { err.textContent = e.message; }
  };
  box.querySelectorAll("[data-sso]").forEach((b) => b.onclick = () => {
    if (b.dataset.sso !== "mastodon") return start(b.dataset.sso);
    server.classList.toggle("hide");
    server.querySelector("input").focus();
  });
  server.onsubmit = (e) => { e.preventDefault(); start("mastodon", server.querySelector("input").value); };
}

/** After a network's page: ask for the email, then the code we send there (or the password of an account that exists). */
async function renderWelcome() {
  authFrame(`<p class="muted">${T("Loading…")}</p>`);
  let flow;
  try { flow = await api("/api/auth/flow"); }
  catch { return go("/login?error=state", true); }
  const mail = flow.provider === "email";
  const who = mail ? "" : `<div class="ssowho">${flow.avatar ? `<img src="${esc(flow.avatar)}" alt="">` : ""}${socialMark(flow.provider, "big")}<b class="ell">${esc(flow.name || SOCIAL[flow.provider])}</b></div>`;
  const tz = async (r) => { if (r.next) { history.replaceState(null, "", r.next); parseRoute(); S.ready = false; await load(); offerChannel(); } };
  const email = (value) => {
    authFrame(`<h2>${mail ? T("Your email") : T("One last step")}</h2><p class="muted">${T("Add your email. We send it a 6-digit code.")}</p>${who}
      <form id="f" class="aform" novalidate>${field(T("Email"), `<input class="field" name="email" type="email" autocomplete="email" value="${esc(value)}" autofocus>`)}
      <p class="formerr" role="alert"></p><button class="btn a wide" type="submit">${T("Send the code")}</button></form>`);
    authForm("f", ["email"], "", async (v) => { await api("/api/auth/flow/email", "POST", v); code(v.email.trim()); });
  };
  const code = async (to) => {
    authFrame(`<h2>${T("Check your email")}</h2><p class="muted">${T("Type the 6-digit code sent to {email}.", { email: `<b>${esc(to)}</b>` })}</p>${who}
      <form id="f" class="aform" novalidate><label class="codebox">${"<i></i>".repeat(6)}<input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" aria-label="${T("Code")}" autofocus></label>
      <p class="formerr" role="alert"></p><button class="btn a wide" type="submit">${T("Confirm")}</button></form>
      <p class="muted center small">${T("Nothing arrived? Look in your spam folder, or")} <button type="button" class="link strong" id="again">${T("change the address")}</button></p>
      <p class="muted center small" id="devmail"></p>`);
    authForm("f", ["code"], "", async (v) => { const r = await api("/api/auth/flow/code", "POST", v); if (r.step === "password") return password(to); await tz(r); });
    const input = $("f").querySelector("[name=code]");
    const boxes = () => { input.value = input.value.replace(/\D/g, ""); $("f").querySelectorAll(".codebox i").forEach((b, i) => { b.textContent = input.value[i] ?? ""; b.classList.toggle("on", i === Math.min(input.value.length, 5)); }); };
    input.oninput = () => { boxes(); if (input.value.length === 6) $("f").requestSubmit(); };
    boxes();
    $("again").onclick = () => email(to);
    const d = await fetch(`/api/dev/last-email?to=${encodeURIComponent(to.toLowerCase())}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const sent = d?.email?.subject?.match(/\d{6}/)?.[0];
    if (sent && $("devmail")) $("devmail").textContent = `${T("Test mode: emails are not sent. Code:")} ${sent}`;
  };
  const password = (to) => {
    authFrame(`<h2>${T("You already have an account")}</h2><p class="muted">${T(mail ? "Type the password of {email} once." : "Type the password of {email} once to link {network}.", { email: `<b>${esc(to)}</b>`, network: SOCIAL[flow.provider] })}</p>${who}
      <form id="f" class="aform" novalidate>${field(T("Password"), `<input class="field" name="password" type="password" autocomplete="current-password" autofocus>`)}
      <a class="link small right" href="/forgot" data-go>${T("Forgot your password?")}</a>
      <p class="formerr" role="alert"></p><button class="btn a wide" type="submit">${mail ? T("Log in") : T("Link and log in")}</button></form>`);
    authForm("f", ["password"], "", async (v) => { await tz(await api("/api/auth/flow/password", "POST", v)); });
  };
  if (flow.step === "password") password(flow.email); else if (flow.step === "code") code(flow.email); else email(flow.email);
}

/** Just signed up through a network: offer to make it a channel. The network then asks to post on its own page. */
async function offerChannel() {
  const from = R.query.welcome, server = R.query.server ?? "";
  if (!from || !SOCIAL[from]) return;
  history.replaceState(null, "", location.pathname);
  R.query = {};
  if (!canManage() || S.plan.usedChannels >= S.plan.channels) return;
  providers ??= (await api("/api/providers").catch(() => ({ providers: [] }))).providers;
  const offer = ({ google: ["youtube"], facebook: ["facebook", "instagram"], instagram: ["instagram"], mastodon: ["mastodon"] })[from]
    .filter((id) => providers.find((p) => p.id === id)?.ready && !S.channels.some((c) => c.provider === id));
  if (!offer.length) return;
  const WHAT = { youtube: "Your YouTube channel", facebook: "Your Facebook Page", instagram: "Your Instagram Business or Creator account", mastodon: "Your Mastodon account" };
  dialog({
    title: T("Connect a channel too?"),
    body: `<p class="muted">${T("Signing in does not let SudoHook post. Pick what to connect: the network asks for permission on its own page.")}</p>
      <div class="offers">${offer.map((id) => `<div class="offer">${badge(id, "big")}<span class="grow"><b>${NET_NAME(id)}</b><small class="muted">${T(WHAT[id])}</small></span><button class="btn a sm" data-offer="${id}">${T("Connect")}</button></div>`).join("")}</div>`,
    buttons: [{ label: T("Not now"), value: null }],
    onOpen: (v) => v.querySelectorAll("[data-offer]").forEach((b) => b.onclick = () => {
      v.querySelector("[data-close]").click();
      connectWindow(b.dataset.offer, { handle: server ? `@me@${server}` : "" });
    }),
  });
}

function passwordLogin(email) {
  authFrame(`<h2>${T("Sign in with password")}</h2>
    <form id="f" class="aform" novalidate>${field(T("Email"), `<input class="field" name="email" type="email" autocomplete="email" required value="${esc(email)}">`)}
    ${field(T("Password"), `<input class="field" name="password" type="password" autocomplete="current-password" required>`)}
    <a class="link small right" href="/forgot" data-go>${T("Forgot your password?")}</a>
    <p class="formerr" role="alert"></p><button class="btn a wide" type="submit">${T("Log in")}</button></form>
    <button type="button" class="link center" id="back">${T("Other ways to sign in")}</button>`);
  authForm("f", ["email", "password"], "", async (v) => { await api("/api/auth/login", "POST", v); await afterLogin(); });
  $("back").onclick = () => render();
  $("f").querySelector(email ? "[name=password]" : "[name=email]").focus();
}

async function renderAuth(page) {
  document.title = "SudoHook";
  if (page === "welcome") return renderWelcome();
  const problem = { state: "That connection link expired. Try again.", denied: "You cancelled on the network's page. Nothing was connected.", network: "The network refused the connection. Try again.", signup_closed: "New accounts are not open yet for this email." }[R.query.error];
  const banner = problem ? `<div class="banner warn">${icon(I.alert)}<span class="grow">${T(problem)}</span></div>` : "";
  if (page === "login" || page === "signup") {
    authFrame(`<h2>${T("Log in or sign up")}</h2>${banner}<div id="social"></div>
      <form id="f" class="aform" novalidate>${field(T("Email"), `<input class="field" name="email" type="email" autocomplete="email" required value="${esc(R.query.email ?? "")}">`)}
      <p class="formerr" role="alert"></p><button class="btn a wide" type="submit">${T("Send me a code")}</button></form>
      <button type="button" class="btn b wide" id="usepw">${T("Sign in with password")}</button>
      <p class="muted center small">${T("By continuing, you agree to the {terms} and the {privacy}.", { terms: `<a class="link" href="/terms" target="_blank">${T("terms")}</a>`, privacy: `<a class="link" href="/privacy" target="_blank">${T("privacy policy")}</a>` })}</p>`);
    authForm("f", ["email"], "", async (v) => {
      await api("/api/auth/email", "POST", { ...v, lang: currentLang(), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone });
      go("/welcome");
    });
    $("usepw").onclick = () => passwordLogin($("f").querySelector("[name=email]").value);
    socialButtons();
  } else if (page === "forgot") {
    authFrame(`<h2>${T("Forgot your password?")}</h2><p class="muted">${T("Give your email. If it has an account, you get a link to choose a new password.")}</p>
      <form id="f" class="aform" novalidate>${field(T("Email"), `<input class="field" name="email" type="email" autocomplete="email" required autofocus>`)}
      <p class="formerr" role="alert"></p><button class="btn a wide" type="submit">${T("Send the link")}</button></form>
      <div id="sent"></div><p class="muted center"><a href="/login" data-go class="link">${T("Back to log in")}</a></p>`);
    authForm("f", ["email"], "", async (v) => {
      await api("/api/auth/forgot", "POST", v);
      $("sent").innerHTML = `<div class="banner ok">${icon(I.check)}<span class="grow">${T("If this email has an account, the link is on its way. It works for 1 hour.")}</span></div>
        <p class="muted small" id="devmail"></p>`;
      const d = await fetch(`/api/dev/last-email?to=${encodeURIComponent(v.email)}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      const link = d?.email?.body?.match(/https?:\/\/\S+\/reset\/\S+/)?.[0];
      if (link) $("devmail").innerHTML = `${T("Test mode: emails are not sent yet.")} <a class="link strong" href="${esc(new URL(link).pathname)}" data-go>${T("Open the reset link")}</a>`;
    });
  } else if (page === "reset") {
    authFrame(`<h2>${T("Choose a new password")}</h2>
      <form id="f" class="aform" novalidate>${field(T("New password"), `<input class="field" name="password" type="password" autocomplete="new-password" required autofocus>`, T("At least 8 characters."))}
      <p class="formerr" role="alert"></p><button class="btn a wide" type="submit">${T("Save and log in")}</button></form>`);
    authForm("f", ["password"], "", async (v) => { await api("/api/auth/reset", "POST", { token: R.parts[1], password: v.password }); await afterLogin(); say(T("Password changed."), "ok"); });
  } else if (page === "invite") {
    authFrame(`<p class="muted">${T("Loading…")}</p>`);
    let inv;
    try { inv = await api(`/api/auth/invite/${encodeURIComponent(R.parts[1] ?? "")}`); }
    catch (e) { return authFrame(`<h2>${T("This invitation has expired")}</h2><p class="muted">${T("Ask the person who invited you for a new link.")}</p><a class="btn a wide" href="/login" data-go>${T("Log in")}</a>`); }
    const head = `<h2>${T("{who} invited you", { who: esc(inv.inviter) })}</h2><p class="muted">${T("Join {ws} on SudoHook as {role}.", { ws: `<b>${esc(inv.workspace)}</b>`, role: T(roleName(inv.role)) })}</p>`;
    const accept = async () => { await api(`/api/invites/${encodeURIComponent(R.parts[1])}/accept`, "POST", {}); await afterLogin(); say(T("Welcome to {ws}!", { ws: inv.workspace }), "ok"); };
    if (inv.loggedInAs === inv.email) {
      authFrame(`${head}<form id="f" class="aform"><p class="formerr" role="alert"></p><button class="btn a wide" type="submit">${T("Join the workspace")}</button></form>`);
      authForm("f", [], "", accept);
    } else if (inv.loggedInAs) {
      authFrame(`${head}<div class="banner warn">${icon(I.alert)}<span class="grow">${T("This invitation is for {email}, but you are logged in as {me}.", { email: esc(inv.email), me: esc(inv.loggedInAs) })}</span></div><button class="btn b wide" id="switchacc">${T("Log out and continue")}</button>`);
      $("switchacc").onclick = async () => { await api("/api/auth/logout", "POST", {}); S.ready = false; renderAuth("invite"); };
    } else if (inv.exists) {
      authFrame(`${head}<form id="f" class="aform" novalidate>${field(T("Email"), `<input class="field" name="email" type="email" value="${esc(inv.email)}" readonly>`)}${field(T("Password"), `<input class="field" name="password" type="password" autocomplete="current-password" autofocus>`)}<p class="formerr" role="alert"></p><button class="btn a wide" type="submit">${T("Log in and join")}</button></form>`);
      authForm("f", ["email", "password"], "", async (v) => { await api("/api/auth/login", "POST", v); await accept(); });
    } else {
      authFrame(`${head}<div id="social"></div><form id="f" class="aform" novalidate>${field(T("Your name"), `<input class="field" name="name" maxlength="60" autofocus>`)}${field(T("Email"), `<input class="field" name="email" type="email" value="${esc(inv.email)}" readonly>`)}${field(T("Password"), `<input class="field" name="password" type="password" autocomplete="new-password">`, T("At least 8 characters."))}<p class="formerr" role="alert"></p><button class="btn a wide" type="submit">${T("Create my account and join")}</button></form>`);
      socialButtons(R.parts[1]);
      authForm("f", ["name", "email", "password"], "", async (v) => { await api("/api/auth/signup", "POST", { ...v, invite: R.parts[1], lang: currentLang(), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }); await afterLogin(); say(T("Welcome to {ws}!", { ws: inv.workspace }), "ok"); });
    }
  }
}

/* ---------- ideas ---------- */
function renderIdeas() {
  const ideas = S.posts.filter((p) => p.status === "idea" && (!S.filter.tag || p.tags.includes(S.filter.tag))).sort((a, b) => b.updated_at - a.updated_at);
  topbar(T("Ideas"), `<button class="btn a sm" id="newidea">${icon(I.plus, "xs")}${T("New idea")}</button>`, T("Keep ideas here until they're ready to become posts."));
  $("view").innerHTML = ideas.length ? `<div class="ideas">${ideas.map((p) => `<article class="idea">
      ${p.media[0] ? `<div class="ithumb">${p.media[0].mime.startsWith("video") ? thumbImg(p.media[0].id) : `<img src="/api/media/${p.media[0].id}" alt="">`}</div>` : ""}
      <p class="itext">${esc(p.text) || `<span class="muted">${T("(no text)")}</span>`}</p>
      <div class="itags">${p.tags.map(tagById).filter(Boolean).map((t) => `<span class="tagchip" style="--c:${t.color}">${esc(t.name)}</span>`).join("")}</div>
      <div class="ifoot"><small class="muted">${esc(ago(p.updated_at))}</small><span class="grow"></span><button class="iconbtn sm" data-idea-edit="${p.id}" aria-label="${T("Edit")}">${icon(I.edit)}</button><button class="iconbtn sm" data-idea-del="${p.id}" aria-label="${T("Delete")}">${icon(I.trash)}</button><button class="btn a sm" data-idea-use="${p.id}">${T("Create post")}</button></div></article>`).join("")}</div>`
    : `<div class="blank">${icon(I.idea)}<b>${T("No ideas yet")}</b><p>${T("Write down post ideas as they come. Turn one into a post when you're ready.")}</p><button class="btn a" id="newidea2">${T("New idea")}</button></div>`;
  $("newidea").onclick = () => openComposer({ asIdea: true });
  if ($("newidea2")) $("newidea2").onclick = () => openComposer({ asIdea: true });
  all("[data-idea-use]").forEach((b) => b.onclick = () => openComposer({ idea: S.posts.find((p) => p.id === b.dataset.ideaUse), channels: defaultChannels() }));
  all("[data-idea-edit]").forEach((b) => b.onclick = () => openComposer({ post: S.posts.find((p) => p.id === b.dataset.ideaEdit) }));
  all("[data-idea-del]").forEach((b) => b.onclick = async () => { if (await confirmBox(T("Delete this idea?"), T("This can't be undone."), T("Delete"))) attempt(() => api(`/api/posts/${b.dataset.ideaDel}`, "DELETE"), T("Deleted.")); });
}

/* ---------- results ---------- */
const RS = { days: 30, metric: "views", sort: "views", dir: -1 };
const METRICS = { views: "Views", likes: "Likes", comments: "Comments", shares: "Shares", eng: "Engagement" };
const engOf = (m) => (m?.views ? ((m.likes + m.comments + m.shares + m.saves) / m.views) * 100 : 0);
const pct = (n) => (n >= 10 ? Math.round(n) : n.toFixed(1)) + "%";
function totals(list) {
  const t = { posts: list.length, views: 0, likes: 0, comments: 0, shares: 0, saves: 0, clicks: 0 };
  for (const p of list) for (const k of ["views", "likes", "comments", "shares", "saves", "clicks"]) t[k] += p.metrics?.[k] ?? 0;
  const seen = list.filter((p) => p.metrics?.views);
  t.eng = t.views ? (seen.reduce((a, p) => a + p.metrics.likes + p.metrics.comments + p.metrics.shares + p.metrics.saves, 0) / t.views) * 100 : 0;
  return t;
}
function renderResults() {
  const now = Date.now();
  const from = now - RS.days * DAY, before = from - RS.days * DAY;
  const published = shownPosts().filter((p) => p.status === "published");
  const cur = published.filter((p) => (p.published_at ?? 0) >= from);
  const prev = published.filter((p) => (p.published_at ?? 0) >= before && (p.published_at ?? 0) < from);
  const a = totals(cur), b = totals(prev);
  const change = (k) => { const x = a[k], y = b[k]; if (!y) return ""; const d = ((x - y) / y) * 100; return `<span class="delta ${d >= 0 ? "up" : "down"}">${d >= 0 ? "▲" : "▼"} ${pct(Math.abs(d))}</span>`; };
  const tiles = [["posts", "Posts", num(a.posts)], ["views", "Views", a.views ? num(a.views) : "–"], ["eng", "Engagement rate", a.views ? pct(a.eng) : "–"], ["likes", "Likes", num(a.likes)], ["comments", "Comments", num(a.comments)], ["shares", "Shares", num(a.shares)]];
  topbar(T("Results"), `<div class="seg">${[7, 30, 90].map((d) => `<button class="${RS.days === d ? "on" : ""}" data-rdays="${d}">${T("{n} days", { n: d })}</button>`).join("")}</div>`,
    S.filter.channel ? esc(chById(S.filter.channel).name) : T("All channels"));
  // Bars: one per day, the chosen number.
  if (!a.views && (RS.metric === "views" || RS.metric === "eng")) RS.metric = "likes";
  const days = Array.from({ length: RS.days }, (_, i) => startOfDay(now - (RS.days - 1 - i) * DAY));
  const val = (list) => RS.metric === "eng" ? totals(list).eng : list.reduce((s, p) => s + (p.metrics?.[RS.metric] ?? 0), 0);
  const series = days.map((d) => ({ d, v: val(cur.filter((p) => sameDay(p.published_at, d))) }));
  const max = Math.max(1, ...series.map((x) => x.v));
  const W = 1000, H = 180, bw = W / series.length;
  const bars = series.map((x, i) => `<rect x="${i * bw + bw * 0.18}" y="${H - (x.v / max) * (H - 10)}" width="${bw * 0.64}" height="${(x.v / max) * (H - 10)}" rx="${Math.min(4, bw * 0.2)}"><title>${esc(fmt(x.d, { day: "numeric", month: "short" }))}: ${RS.metric === "eng" ? pct(x.v) : num(x.v)}</title></rect>`).join("");
  const labels = series.filter((_, i) => i % Math.ceil(series.length / 6) === 0).map((x) => `<span style="left:${(series.indexOf(x) / series.length) * 100}%">${esc(fmt(x.d, { day: "numeric", month: "short" }))}</span>`).join("");
  // Per channel.
  const perCh = S.channels.filter((c) => shownChannels().includes(c)).map((c) => ({ c, t: totals(cur.filter((p) => p.channel_id === c.id)) })).filter((x) => x.t.posts);
  const sorted = [...cur].sort((x, y) => RS.dir * ((RS.sort === "eng" ? engOf(x.metrics) : RS.sort === "date" ? x.published_at : x.metrics?.[RS.sort] ?? 0) - (RS.sort === "eng" ? engOf(y.metrics) : RS.sort === "date" ? y.published_at : y.metrics?.[RS.sort] ?? 0)));
  const th = (k, l) => `<th><button data-rsort="${k}" class="${RS.sort === k ? "on" : ""}">${T(l)}${RS.sort === k ? (RS.dir < 0 ? " ↓" : " ↑") : ""}</button></th>`;
  $("view").innerHTML = `${S.workspace.demo ? `<div class="banner">${icon(I.chart)}<span class="grow">${T("Demo numbers. Real numbers come from each network once its connection is live.")}</span></div>` : !published.length ? "" : `<div class="banner">${icon(I.chart)}<span class="grow">${T("Numbers update by themselves. Bluesky, Mastodon, Instagram and Facebook give no view counts here; LinkedIn and TikTok give no numbers.")}</span></div>`}
    <div class="tiles">${tiles.map(([k, l, v]) => `<div class="tile"><small>${T(l)}</small><b>${v}</b>${change(k)}</div>`).join("")}</div>
    ${cur.length ? `<section class="scard"><div class="schead row"><h3>${T("By day")}</h3><span class="grow"></span><div class="seg sm">${Object.entries(METRICS).map(([k, l]) => `<button class="${RS.metric === k ? "on" : ""}" data-rmetric="${k}">${T(l)}</button>`).join("")}</div></div>
      <div class="chart"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${T(METRICS[RS.metric])}">${bars}</svg><div class="xlabels">${labels}</div></div></section>
    ${perCh.length > 1 ? `<section class="scard"><div class="schead"><h3>${T("By channel")}</h3></div><div class="rows">${perCh.sort((x, y) => y.t.views - x.t.views).map(({ c, t }) => `<div class="srow">${chAvatar(c, "sm")}<span class="grow ell"><b>${esc(c.name)}</b> <small class="muted">${esc(NET_NAME(c.provider))}</small></span><span class="kv"><b>${t.posts}</b> ${T("posts")}</span><span class="kv"><b>${t.views ? num(t.views) : "–"}</b> ${T("views")}</span><span class="kv hide-phone"><b>${t.views ? pct(t.eng) : "–"}</b> ${T("engagement")}</span></div>`).join("")}</div></section>` : ""}
    <section class="scard"><div class="schead row"><h3>${T("Posts")}</h3><span class="grow"></span><button class="btn b sm" id="csv">${icon(I.download, "xs")}${T("Download CSV")}</button></div>
      <div class="tablewrap"><table class="rtable"><thead><tr><th>${T("Post")}</th>${th("date", "Date")}${th("views", "Views")}${th("likes", "Likes")}${th("comments", "Comments")}${th("shares", "Shares")}${th("eng", "Engagement")}</tr></thead>
      <tbody>${sorted.map((p) => `<tr data-open="${p.id}"><td><span class="rpost">${chAvatar(chById(p.channel_id), "xs")}${thumbOf(p, "th xs")}<span class="ell">${esc(firstLine(p))}</span></span></td><td>${esc(fmt(p.published_at, { day: "numeric", month: "short" }))}</td><td>${p.metrics?.views ? num(p.metrics.views) : "–"}</td><td>${num(p.metrics?.likes)}</td><td>${num(p.metrics?.comments)}</td><td>${num(p.metrics?.shares)}</td><td>${p.metrics?.views ? pct(engOf(p.metrics)) : "–"}</td></tr>`).join("")}</tbody></table></div></section>`
    : `<div class="blank">${icon(I.chart)}<b>${T("Nothing published in this period")}</b><p>${T("Once posts go out, their numbers show here, compared with the period before.")}</p></div>`}`;
  all("[data-rdays]").forEach((b) => b.onclick = () => { RS.days = +b.dataset.rdays; renderResults(); });
  all("[data-rmetric]").forEach((b) => b.onclick = () => { RS.metric = b.dataset.rmetric; renderResults(); });
  all("[data-rsort]").forEach((b) => b.onclick = () => { RS.dir = RS.sort === b.dataset.rsort ? -RS.dir : -1; RS.sort = b.dataset.rsort; renderResults(); });
  if ($("csv")) $("csv").onclick = () => {
    const q = (s) => `"${String(s ?? "").replace(/"/g, '""')}"`;
    const rows = [["date", "channel", "network", "text", "views", "likes", "comments", "shares", "saves", "engagement %"].join(","),
      ...sorted.map((p) => [new Date(p.published_at).toISOString(), q(chById(p.channel_id)?.name), chById(p.channel_id)?.provider, q(p.text), p.metrics?.views ?? 0, p.metrics?.likes ?? 0, p.metrics?.comments ?? 0, p.metrics?.shares ?? 0, p.metrics?.saves ?? 0, engOf(p.metrics).toFixed(2)].join(","))];
    download(`sudohook-results-${ymd(now)}.csv`, rows.join("\n"), "text/csv");
  };
}

/* ---------- comments ---------- */
const CM = { post: null, all: null }; // all: null until the person picks a tab
let commentsLooked = 0;
/** Ask the networks for new comments while the page is open (at most every 30 seconds). */
async function lookForComments(force = false) {
  if (!force && Date.now() - commentsLooked < 30_000) return;
  commentsLooked = Date.now();
  try {
    const r = await api("/api/comments/sync", "POST", {});
    const { comments } = await api("/api/comments");
    const mark = (list) => JSON.stringify(list.map((c) => [c.id, c.text, c.reply, c.done]));
    const changed = mark(comments) !== mark(S.comments);
    S.comments = comments;
    if (r.errors?.length) say(`${r.errors[0].channel}: ${r.errors[0].reason || T("Something went wrong. Try again.")}`, "bad");
    else if (force && !changed) say(T("No new comments."), "ok");
    // Redraw only on news, so a reply being typed is never wiped.
    if (changed && (R.parts[0] === "comments") && !document.activeElement?.matches("textarea")) renderComments();
  } catch (e) { if (force) say(e.message, "bad"); }
}
function renderComments() {
  if (!S.workspace.demo) lookForComments();
  const open = (c) => !c.mine && !c.reply && !c.done;
  const ids = new Set(shownChannels().map((c) => c.id));
  const list = S.comments.filter((c) => ids.has(c.channel_id));
  const byPost = new Map();
  for (const c of list) (byPost.get(c.post_id) ?? byPost.set(c.post_id, []).get(c.post_id)).push(c);
  const all_ = CM.all ?? !list.some(open); // nothing waiting: show everything rather than an empty page
  const posts = [...byPost.keys()].map((id) => S.posts.find((p) => p.id === id)).filter(Boolean).filter((p) => all_ || byPost.get(p.id).some(open))
    .sort((a, b) => Math.max(...byPost.get(b.id).map((c) => c.at)) - Math.max(...byPost.get(a.id).map((c) => c.at)));
  if (!posts.some((p) => p.id === CM.post)) CM.post = posts[0]?.id ?? null;
  const toDo = list.filter(open).length;
  topbar(T("Comments"), `<div class="seg"><button class="${all_ ? "" : "on"}" data-cmall="0">${T("To answer")}${toDo ? ` (${toDo})` : ""}</button><button class="${all_ ? "on" : ""}" data-cmall="1">${T("All")}</button></div>`, T("Answer your audience from one place."));
  if (!list.length) {
    $("view").innerHTML = `<div class="blank">${icon(I.chat)}<b>${T("No comments yet")}</b>${S.workspace.demo ? "" : `<button class="btn a" data-cmlook>${T("Check now")}</button>`}<p>${T("Comments under your YouTube, Mastodon and Bluesky posts arrive here.")}</p>${S.testMode ? `<button class="btn b" data-demo>${T("Open the demo")}</button>` : ""}</div>`;
    all("[data-cmlook]").forEach((b) => b.onclick = () => lookForComments(true));
    return;
  }
  const p = S.posts.find((x) => x.id === CM.post);
  const thread = p ? byPost.get(p.id).sort((a, b) => a.at - b.at) : [];
  const replies = S.snippets.filter((s) => s.kind === "reply");
  $("view").innerHTML = `<div class="inbox">
    <div class="ilist">${posts.length ? posts.map((x) => { const n = byPost.get(x.id).filter(open).length; return `<button class="ipost ${x.id === CM.post ? "on" : ""}" data-cmpost="${x.id}">${thumbOf(x, "th sm") || chAvatar(chById(x.channel_id), "sm")}<span class="grow ell"><b class="ell">${esc(firstLine(x))}</b><small class="muted">${esc(chById(x.channel_id)?.name ?? "")} · ${esc(ago(Math.max(...byPost.get(x.id).map((c) => c.at))))}</small></span>${n ? `<span class="n red">${n}</span>` : ""}</button>`; }).join("") : `<p class="muted pad">${T("All answered. Nice.")}</p>`}</div>
    <div class="ithread">${p ? `<div class="ihead">${chAvatar(chById(p.channel_id), "sm")}<span class="grow ell"><b>${esc(chById(p.channel_id)?.name ?? "")}</b><small class="muted ell">${esc(firstLine(p))}</small></span><button class="btn b sm" data-open="${p.id}">${T("See post")}</button></div>
      ${thread.map((c) => `<div class="cmt ${open(c) ? "" : "dim"}"><span class="ava sm" style="background:hsl(${hue(c.author)} 45% 85%);color:hsl(${hue(c.author)} 40% 28%)"><b>${esc(initials(c.author))}</b></span>
        <div class="grow"><div class="cmeta"><b>${esc(c.author)}</b>${c.mine ? `<span class="mine">${T("You")}</span>` : ""}<small class="muted">${esc(ago(c.at))}</small>${c.done && !c.reply ? `<span class="status">${T("No answer needed")}</span>` : ""}</div><p>${esc(c.text)}</p>
        ${c.mine ? "" : c.reply ? `<div class="myreply">${chAvatar(chById(c.channel_id), "xxs")}<span>${esc(c.reply)}</span></div>` : `<div class="replybox"><textarea class="field" rows="2" id="r-${c.id}" placeholder="${T("Write a reply…")}"></textarea>
          ${replies.length ? `<div class="quick">${replies.map((r) => `<button class="chip sm" data-quick="${c.id}" data-text="${esc(r.text)}">${esc(r.text.slice(0, 40))}</button>`).join("")}</div>` : ""}
          <div class="row"><button class="link small" data-cmdone="${c.id}" data-v="${c.done ? 0 : 1}">${c.done ? T("Needs an answer") : T("No answer needed")}</button><span class="grow"></span><button class="btn a sm" data-reply="${c.id}">${T("Reply")}</button></div></div>`}</div></div>`).join("")}
      ${S.workspace.demo ? "" : `<button class="link small" data-cmlook>${T("Check now")}</button>`}
      <p class="muted tiny">${S.workspace.demo ? T("Demo comments: replies are saved in SudoHook only.") : T("Your reply is posted on the network, under the comment.")}</p>` : ""}</div></div>`;
  all("[data-cmlook]").forEach((b) => b.onclick = () => lookForComments(true));
  all("[data-cmall]").forEach((b) => b.onclick = () => { CM.all = b.dataset.cmall === "1"; renderComments(); });
  all("[data-cmpost]").forEach((b) => b.onclick = () => { CM.post = b.dataset.cmpost; renderComments(); });
  all("[data-quick]").forEach((b) => b.onclick = () => { const ta = $(`r-${b.dataset.quick}`); ta.value = b.dataset.text; ta.focus(); });
  all("[data-reply]").forEach((b) => b.onclick = () => attempt(() => api(`/api/comments/${b.dataset.reply}/reply`, "POST", { text: $(`r-${b.dataset.reply}`).value }), T("Reply sent.")));
  all("[data-cmdone]").forEach((b) => b.onclick = () => attempt(() => api(`/api/comments/${b.dataset.cmdone}`, "PATCH", { done: b.dataset.v === "1" }), null));
}

/* ---------- the home page, for visitors who are not logged in ---------- */
const LIVE_NETS = ["bluesky", "mastodon", "youtube"], NEXT_NETS = ["instagram"];
function renderLanding() {
  document.title = T("SudoHook · Plan your posts on every network");
  const lang = currentLang();
  const nets = ["instagram", "tiktok", "youtube", "facebook", "linkedin", "threads", "bluesky", "pinterest", "mastodon", "x"].filter((n) => RL.NETWORKS[n]);
  // network tiles floating around the title (positions in % of the hero)
  const spots = [[7, 14], [17, 56], [5, 80], [24, 28], [84, 12], [93, 44], [80, 70], [70, 22], [91, 86], [30, 88]];
  const tiles = nets.map((n, i) => `<span class="ltile" style="left:${spots[i][0]}%;top:${spots[i][1]}%;animation-delay:${(i % 5) * -1.3}s">${badge(n, "big")}</span>`).join("");
  const poster = (img, time, net, k = "") => `<div class="item k-${k}"><span class="pic"><img src="/home/${img}" alt="" loading="lazy"></span><span class="info"><span class="line"><time>${time}</time>${badge(net, "xs")}</span><small>${T("Scheduled")}</small></span></div>`;
  const words = (text, time, net) => `<div class="item k-text"><span class="words">${text}</span><span class="info"><span class="line"><time>${time}</time>${badge(net, "xs")}</span><small>${T("Scheduled")}</small></span></div>`;
  const slot = (time) => `<div class="slotph"><b>${time}</b><span>+ ${T("free slot")}</span></div>`;
  const wd = (n) => fmt(Date.now() + n * DAY, { weekday: "long" });
  const day = (name, cards, on = true) => `<div class="lday"><div class="dhead"><b>${name}</b></div><div class="hook">${HOOK(on)}</div><div class="stack">${cards}</div></div>`;
  const ok = (t, n) => `<div class="mcheck"><i class="ok">${icon(I.check, "xs")}</i><span>${t}</span>${n ? `<small>${n}</small>` : ""}</div>`;
  const warn = (t) => `<div class="mcheck"><i class="warn">!</i><span>${t}</span></div>`;
  const feats = [
    ["peach", T("Plan"), T("See your whole week at a glance"), T("Every post hangs on its day as a picture. Drag it to another day and it keeps its hour."),
      `<div class="mwin"><div class="mrail">${day(T("Today"), poster("filming.jpg", "19:15", "instagram"))}${day(T("Tomorrow"), poster("dance.jpg", "09:00", "facebook", "photo"))}${day(wd(2), slot("12:30"), false)}</div></div>`],
    ["mint", T("Check"), T("Every network's rules, checked as you write"), T("Length, format, video size and shape are checked for each network before anything is scheduled."),
      `<div class="mwin"><div class="mtext">${T("Rooftop party on Saturday. Bring your crew!")} <b>#weekend</b></div>${ok("Instagram", "62 / 2200")}${ok("TikTok", "0:42")}${warn(T("YouTube needs a title"))}</div>`],
    ["lilac", T("Queue"), T("A queue that fills your best times"), T("Give each channel its posting times. New posts take the next free one. Shuffle, reorder or pause it."),
      `<div class="mwin">${[["09:00", T("Behind the scenes of the shoot"), "tiktok"], ["12:30", "", ""], ["18:00", T("New dance challenge"), "instagram"], ["19:15", T("Friday night plans"), "threads"]].map(([t, txt, n]) => `<div class="mq ${txt ? "" : "free"}"><time>${t}</time>${txt ? `${badge(n, "xs")}<span>${txt}</span>` : `<span>+ ${T("free slot")}</span>`}</div>`).join("")}</div>`],
    ["sky", T("Grow"), T("Post your winners again"), T("SudoHook spots the posts that did far better than usual and plans them again for the people who missed them."),
      `<div class="mwin mwinner"><span class="mpic"><img src="/home/sunset.jpg" alt="" loading="lazy"><b>×${dec("3.4")}</b></span><div><b>${T("Rooftop night")}</b><small>${num(12400)} ${T("views")} · ${T("usual {n}", { n: num(3600) })}</small><span class="btn sm a">${icon(I.repost, "xs")}${T("Post it again")}</span></div></div>`],
  ];
  const more = [[I.users, T("Your team, without passwords"), T("Invite people with roles. Some write, others approve.")], [I.chat, T("Comments in one place"), T("Answer the comments of all your posts from one inbox.")], [I.chart, T("Results that make sense"), T("Views and engagement per post and per channel.")]];
  const state = (n) => LIVE_NETS.includes(n) ? `<em class="on">${T("Available")}</em>` : NEXT_NETS.includes(n) ? `<em>${T("Soon")}</em>` : `<em class="later">${T("Later")}</em>`;
  $("authview").innerHTML = `<div class="landing2">
    <header class="l2nav"><a class="logo" href="/" data-go>${LOGO}<span>sudohook</span></a>
      <nav class="l2links"><a href="#features">${T("Features")}</a><a href="#networks">${T("Networks")}</a><a href="#pricing">${T("Pricing")}</a></nav>
      <span class="grow"></span>${themeButton()}
      <a class="pill ghost" href="/login" data-go>${T("Log in")}</a><a class="pill a hide-phone" href="/signup" data-go>${T("Get started for free")}</a></header>
    <section class="l2hero"><div class="ltiles" aria-hidden="true">${tiles}</div>
      <h1>${T("Plan once.")}<br>${T("Post everywhere.")}</h1>
      <p>${T("One calm calendar for every network you post to, with a queue for each channel and your team in the loop.")}</p>
      <form class="l2form" id="lsign"><input type="email" name="email" placeholder="${T("Your email")}" aria-label="${T("Your email")}" autocomplete="email"><button class="pill a" type="submit">${T("Get started for free")}${icon(I.right, "xs")}</button></form>
      <small class="l2note">${T("Free plan: 3 channels, no card needed.")}</small></section>
    <section class="l2crew">${[["disco", "Creators"], ["selfie", "Crews"], ["room", "Small brands"]].map(([img, who]) => `<figure><img src="/home/${img}.jpg" alt="${T("Young people having fun together")}"><figcaption>${T(who)}</figcaption></figure>`).join("")}</section>
    <section class="l2shot" aria-hidden="true"><div class="l2frame"><div class="l2fhead"><b>${T("Calendar")}</b><span>${T("{n} scheduled", { n: 6 })} · ${T("next {when}", { when: `<b>${T("Today")} 19:15</b>` })}</span></div>
      <div class="lboard">${day(T("Today"), poster("filming.jpg", "19:15", "instagram"))}${day(T("Tomorrow"), poster("dance.jpg", "09:00", "facebook", "photo") + slot("18:00"))}${day(wd(2), words(T("New drop on Friday. Who is in?"), "08:30", "threads") + poster("disco.jpg", "12:30", "tiktok"))}${day(wd(3), poster("moves.jpg", "18:00", "youtube", "long") + poster("sunset.jpg", "19:15", "pinterest"))}${day(wd(4), slot("09:00") + poster("stage.jpg", "18:00", "bluesky"), false)}</div></div></section>
    <section class="l2sec" id="features"><span class="l2eyebrow">${T("Features")}</span><h2>${T("Everything a busy week needs")}</h2>
      <div class="l2feats">${feats.map(([c, tag, h, p, art]) => `<article class="l2feat"><div class="l2art ${c}">${art}</div><div class="l2txt"><span class="l2tag">${tag}</span><h3>${h}</h3><p>${p}</p></div></article>`).join("")}</div>
      <h3 class="l2more">${T("…and more")}</h3>
      <div class="l2small">${more.map(([ic, h, p]) => `<div><span class="lic">${icon(ic)}</span><b>${h}</b><p>${p}</p></div>`).join("")}</div></section>
    <section class="l2sec" id="networks"><span class="l2eyebrow">${T("Networks")}</span><h2>${T("Connect the accounts you post to")}</h2>
      <p class="l2lead">${T("Networks open one by one, each through its official connection.")}</p>
      <div class="l2nets">${nets.map((n) => `<div class="l2net">${badge(n, "big")}<b>${esc(NET_NAME(n))}</b>${state(n)}</div>`).join("")}</div></section>
    <section class="l2sec" id="pricing"><span class="l2eyebrow">${T("Pricing")}</span><h2>${T("Simple prices")}</h2><p class="l2lead">${T("One flat price, no fee per channel. 10 channels for €9 a month.")}</p>
      <div class="l2plans">
        <div class="l2plan on"><h3>${T("Free")}</h3><div class="price">${money(0)}<small> / ${T("month")}</small></div><ul>${["3 channels", "2 people", "10 scheduled posts per channel", "Queue, calendar, ideas", "Your AI reads and drafts"].map((x) => `<li>${icon(I.check, "xs")}${T(x)}</li>`).join("")}</ul><a class="pill a" href="/signup" data-go>${T("Get started for free")}</a></div>
        <div class="l2plan"><h3>${T("Essentials")}</h3><div class="price">${money(9)}<small> / ${T("month")}</small></div><ul>${["10 channels", "3 people", "Unlimited scheduled posts", "Results and reports", "Your AI schedules and publishes"].map((x) => `<li>${icon(I.check, "xs")}${T(x)}</li>`).join("")}</ul><a class="pill ghost" href="/signup" data-go>${T("Start free, upgrade later")}</a></div>
        <div class="l2plan"><h3>${T("Team")}</h3><div class="price">${money(19)}<small> / ${T("month")}</small></div><ul>${["25 channels", "25 people", "Approvals and roles", "Everything in Essentials"].map((x) => `<li>${icon(I.check, "xs")}${T(x)}</li>`).join("")}</ul><a class="pill ghost" href="/signup" data-go>${T("Start free, upgrade later")}</a></div>
      </div>
      <p class="l2aiyt">${icon(I.lock, "xs")}<span><b>${T("YouTube is never available to AI assistants or the SudoHook connector.")}</b> ${T("Everything you post to YouTube, you write and approve yourself on the SudoHook website.")} <a class="link" href="/privacy#youtube-ai">${T("Privacy policy")}</a></span></p></section>
    <section class="l2cta"><h2>${T("Your next week, planned tonight.")}</h2><p>${T("Free plan: 3 channels, no card needed.")}</p><a class="pill a big" href="/signup" data-go>${T("Get started for free")}</a></section>
    <footer class="l2foot"><span class="logo small">${LOGO}<span>sudohook</span></span><span class="faint small">© 2026 SudoHook</span>
      <a class="link small" href="/privacy">${T("Privacy policy")}</a><a class="link small" href="/terms">${T("Terms of use")}</a><a class="link small" href="/legal">${T("Legal notice")}</a>${S.contact ? `<a class="link small" href="mailto:${esc(S.contact)}">${esc(S.contact)}</a>` : ""}<span class="grow"></span>
      <span class="langs"><button class="${lang === "en" ? "on" : ""}" data-lang="en">English</button> · <button class="${lang === "fr" ? "on" : ""}" data-lang="fr">Français</button></span></footer>
  </div>`;
  const root = $("authview");
  root.querySelector(".langs").onclick = (e) => { const b = e.target.closest("[data-lang]"); if (b) { localStorage.setItem("sh_lang", b.dataset.lang); setLang(b.dataset.lang); render(); } };
  all(".l2links a").forEach((a) => a.onclick = (e) => { e.preventDefault(); document.querySelector(a.getAttribute("href"))?.scrollIntoView({ behavior: "smooth" }); });
  $("lsign").onsubmit = (e) => { e.preventDefault(); const v = e.target.email.value.trim(); go(v ? `/signup?email=${encodeURIComponent(v)}` : "/signup"); };
}

/* ---------- winners: posts that did much better than usual, to post again ---------- */
const WMODES = { off: ["Off", "SudoHook never suggests or reposts anything."], suggest: ["Suggest", "One winner a week is suggested here. You choose when it goes out, or skip it."], auto: ["Automatic", "A winner is planned by itself in a free posting time at least a day ahead. You get a notice and can cancel it."] };
const repostRules = () => S.workspace.repost ?? { mode: "suggest", score: 1.5, perWeek: 1, gapDays: 60, skipped: [] };
const rootOf = (p) => p.repost_of || p.id;
const medianOf = (a) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : 0; };
/** Usual views of each channel (median of its last 6 months), and how far above it each published post went. */
function winnerData() {
  const r = repostRules(), now = Date.now();
  const pub = S.posts.filter((p) => p.status === "published" && p.metrics && (p.published_at ?? 0) > now - 180 * DAY);
  const usual = {}, byViews = {};
  for (const ch of S.channels) {
    const of = pub.filter((p) => p.channel_id === ch.id);
    byViews[ch.id] = of.some((p) => p.metrics.views > 0);
    if (of.length >= 3) usual[ch.id] = medianOf(of.map((p) => SH_RULES.reach(p.metrics, byViews[ch.id])));
  }
  const x = (p) => usual[p.channel_id] === undefined ? 0 : SH_RULES.timesUsual(p.metrics, usual[p.channel_id], byViews[p.channel_id]);
  const copies = (p) => S.posts.filter((c) => c.repost_of === rootOf(p));
  const planned = (p) => copies(p).find((c) => ["scheduled", "pending", "sending", "draft"].includes(c.status));
  const lastUse = (p) => Math.max(0, ...pub.filter((c) => c.repost_of && c.repost_of === rootOf(p)).map((c) => c.published_at));
  const list = pub.filter((p) => x(p) >= r.score && shownChannels().some((c) => c.id === p.channel_id)).sort((a, b) => x(b) - x(a));
  const ready = (p) => !planned(p) && !r.skipped.includes(rootOf(p)) && lastUse(p) < now - r.gapDays * DAY;
  const thisWeek = S.posts.filter((c) => c.repost_of && (c.created_at ?? 0) > now - 7 * DAY).length;
  const pick = r.mode === "off" || thisWeek >= r.perWeek ? null : list.find(ready) ?? null;
  return { r, list, usual, byViews, x, copies, planned, ready, pick, thisWeek };
}
function winnersToRepost() { try { const d = winnerData(); return d.r.mode === "suggest" && d.pick ? [d.pick] : []; } catch { return []; } }
const xLabel = (v) => `×${v >= 10 ? Math.round(v) : v.toFixed(1)}`;
function wcard(p, d, big = false) {
  const ch = chById(p.channel_id), plan = d.planned(p), n = d.copies(p).filter((c) => c.status === "published").length;
  const pic = posterMedia(p) || `<div class="words">${esc((p.text || "").slice(0, 140))}</div>`;
  return `<article class="wcard ${big ? "big" : ""}">
    <button class="wpic k-${kindOf(p)}" data-open="${p.id}" aria-label="${esc(firstLine(p))}">${pic}<span class="wx">${xLabel(d.x(p))}</span></button>
    <div class="wbody">
      <div class="row wch">${chAvatar(ch, "xs")}<span class="ell">${esc(ch?.name ?? "")}</span><small class="faint">${esc(fmt(p.published_at, { day: "numeric", month: "short" }))}</small></div>
      ${big ? `<p class="wtext">${esc(firstLine(p))}</p>` : ""}
      <div class="wnums"><span><b>${num(SH_RULES.reach(p.metrics, d.byViews[p.channel_id]))}</b> ${d.byViews[p.channel_id] ? T("views") : T("reactions")}</span><span class="faint">${T("usual {n}", { n: num(Math.round(d.usual[p.channel_id])) })}</span></div>
      ${n ? `<small class="faint">${T(n > 1 ? "Posted again {n} times" : "Posted again once", { n })}</small>` : ""}
      <div class="wact">${plan ? `<button class="btn sm b" data-open="${plan.id}">${icon(I.cal, "xs")}${plan.status === "draft" ? T("Copy in drafts") : esc(fmt(postTime(plan), { weekday: "short", day: "numeric", month: "short" }) + " " + hhmm(postTime(plan)))}</button>`
        : `<button class="btn sm a" data-again="${p.id}">${icon(I.repost, "xs")}${T("Post it again")}</button>${big ? `<button class="btn sm b" data-wskip="${rootOf(p)}">${T("Skip it")}</button>` : ""}`}</div>
    </div></article>`;
}
function renderWinners() {
  const d = winnerData(), r = d.r;
  topbar(T("Winners"), canManage() ? `<div class="seg">${Object.entries(WMODES).map(([k, [l]]) => `<button class="${r.mode === k ? "on" : ""}" data-wmode="${k}">${T(l)}</button>`).join("")}</div>` : "",
    T("Posts that did much better than usual. Post them again for the people who missed them."));
  const rules = `<section class="scard wrules"><div class="row"><div class="grow"><b>${T("Reposting")}: ${T(WMODES[r.mode][0])}</b><p class="muted small">${T(WMODES[r.mode][1])}</p>
      <p class="small">${T("A winner does at least {x} its channel's usual. At most {n} a week. Never the same post within {d} days.", { x: "×" + r.score, n: r.perWeek, d: r.gapDays })}</p></div>
      ${canManage() ? `<button class="btn sm b" data-wrules>${icon(I.gear, "xs")}${T("Change the rules")}</button>` : ""}</div></section>`;
  const pick = d.pick && r.mode === "suggest" ? `<h2 class="sec">${T("This week's pick")}</h2><div class="wpick">${wcard(d.pick, d, true)}</div>` : "";
  const auto = r.mode === "auto" ? `<div class="banner">${icon(I.repost)}<span class="grow">${d.thisWeek >= r.perWeek ? T("This week's repost is already planned. Find it in the calendar.") : d.pick ? T("Next automatic repost: the best winner below, in the first free time at least a day ahead.") : T("No winner is ready to post again right now.")}</span></div>` : "";
  const noUsual = !Object.keys(d.usual).length;
  const grid = d.list.length ? `<div class="wgrid">${d.list.map((p) => wcard(p, d)).join("")}</div>`
    : `<div class="empty">${icon(I.repost)}<h3>${noUsual ? T("Not enough posts yet") : T("No winner yet")}</h3><p class="muted">${noUsual ? T("Once a channel has 3 published posts, SudoHook knows what is usual for it and can spot the ones that beat it. Numbers are collected automatically.") : T("Nothing went {x} above its channel's usual views in the last 6 months.", { x: "×" + r.score })}</p></div>`;
  const skipped = r.skipped.length && canManage() ? `<p class="small faint">${T("{n} skipped", { n: r.skipped.length })} · <button class="link" data-wunskip>${T("Suggest them again")}</button></p>` : "";
  $("view").innerHTML = `<div class="winners">${rules}${auto}${pick}<h2 class="sec">${T("All winners")} <small class="faint">${T("last 6 months")}</small></h2>${grid}${skipped}</div>`;
}
const putRules = (patch, ok) => attempt(() => api("/api/workspace", "PATCH", { repost: { ...repostRules(), ...patch } }), ok);
/** A copy of a published post in the composer, set for its channel's next free posting time. */
function postAgain(p) {
  const ch = chById(p.channel_id), now = Date.now();
  const taken = new Set(S.posts.filter((c) => c.channel_id === p.channel_id && postTime(c)).map(postTime));
  const at = slotsBetween(ch, now + 3600_000, now + 21 * DAY).find((t) => !taken.has(t)) ?? now + DAY;
  openComposer({ copy: p, channels: [p.channel_id], at });
}
document.addEventListener("click", async (e) => {
  const t = e.target.closest("[data-again],[data-wmode],[data-wskip],[data-wunskip],[data-wrules]");
  if (!t) return;
  if (t.dataset.again) return postAgain(S.posts.find((p) => p.id === t.dataset.again));
  if (t.dataset.wmode) { const m = t.dataset.wmode; return putRules({ mode: m }, { off: T("Reposting is off."), suggest: T("SudoHook will suggest one winner a week."), auto: T("Automatic reposting is on. You get a notice before each one.") }[m]); }
  if (t.dataset.wskip) return putRules({ skipped: [...repostRules().skipped, t.dataset.wskip] }, T("Skipped. It won't be suggested again."));
  if (t.hasAttribute("data-wunskip")) return putRules({ skipped: [] }, T("Skipped posts can be suggested again."));
  if (t.hasAttribute("data-wrules")) {
    const r = repostRules();
    const f = (k, label, min, max, step, unit, help) => `<div class="rule"><label class="lbl">${T(label)}<span class="row"><input class="field" type="number" id="wr-${k}" min="${min}" max="${max}" step="${step}" value="${r[k]}"><small class="muted">${T(unit)}</small></span></label><p class="muted small" id="wr-${k}-help">${help}</p></div>`;
    const example = (x) => T("Example: if your posts usually get 100 views, a winner needs at least {n}.", { n: Math.round(100 * x) });
    const ok = await dialog({
      title: T("Reposting rules"),
      body: `<p>${T("A winner is a post that did much better than your usual ones. Most followers missed it, so it is worth posting again. You decide here what counts as a winner and how often old posts come back.")}</p><p class="muted small">${T("Posts are compared by views. Where a network gives none (Bluesky, Mastodon), likes, comments and shares are counted instead, and a winner needs at least 5.")}</p>
        ${f("score", "How much better than usual?", 1.1, 5, 0.1, "times your usual result", example(r.score))}
        ${f("perWeek", "How many reposts a week, at most?", 1, 7, 1, "a week", T("1 is a safe choice: your page stays mostly new."))}
        ${f("gapDays", "Wait before posting the same one again", 7, 365, 1, "days", T("So followers don't see the same post twice too soon."))}`,
      onOpen: (v) => v.querySelector("#wr-score").addEventListener("input", (e) => { v.querySelector("#wr-score-help").textContent = example(+e.target.value || 0); }),
      buttons: [{ label: T("Cancel"), value: false }, { label: T("Save"), kind: "a", run: () => ({ score: +$("wr-score").value, perWeek: +$("wr-perWeek").value, gapDays: +$("wr-gapDays").value }) }],
    });
    if (ok && typeof ok === "object") putRules(ok, T("Rules saved."));
  }
});
