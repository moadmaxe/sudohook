/* "Connect your AI": the page that gives the address and lists the connected apps, and the "Allow" screen. */

/* The products' own marks: Claude and Cursor from Simple Icons (CC0), OpenAI from Lobe Icons (MIT). */
const AIMARK = {
  claude: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4.7144 15.9555 4.7174-2.6471.079-.2307-.079-.1275h-.2307l-.7893-.0486-2.6956-.0729-2.3375-.0971-2.2646-.1214-.5707-.1215-.5343-.7042.0546-.3522.4797-.3218.686.0608 1.5179.1032 2.2767.1578 1.6514.0972 2.4468.255h.3886l.0546-.1579-.1336-.0971-.1032-.0972L6.973 9.8356l-2.55-1.6879-1.3356-.9714-.7225-.4918-.3643-.4614-.1578-1.0078.6557-.7225.8803.0607.2246.0607.8925.686 1.9064 1.4754 2.4893 1.8336.3643.3035.1457-.1032.0182-.0728-.164-.2733-1.3539-2.4467-1.445-2.4893-.6435-1.032-.17-.6194c-.0607-.255-.1032-.4674-.1032-.7285L6.287.1335 6.6997 0l.9957.1336.419.3642.6192 1.4147 1.0018 2.2282 1.5543 3.0296.4553.8985.2429.8318.091.255h.1579v-.1457l.1275-1.706.2368-2.0947.2307-2.6957.0789-.7589.3764-.9107.7468-.4918.5828.2793.4797.686-.0668.4433-.2853 1.8517-.5586 2.9021-.3643 1.9429h.2125l.2429-.2429.9835-1.3053 1.6514-2.0643.7286-.8196.85-.9046.5464-.4311h1.0321l.759 1.1293-.34 1.1657-1.0625 1.3478-.8804 1.1414-1.2628 1.7-.7893 1.36.0729.1093.1882-.0183 2.8535-.607 1.5421-.2794 1.8396-.3157.8318.3886.091.3946-.3278.8075-1.967.4857-2.3072.4614-3.4364.8136-.0425.0304.0486.0607 1.5482.1457.6618.0364h1.621l3.0175.2247.7892.522.4736.6376-.079.4857-1.2142.6193-1.6393-.3886-3.825-.9107-1.3113-.3279h-.1822v.1093l1.0929 1.0686 2.0035 1.8092 2.5075 2.3314.1275.5768-.3218.4554-.34-.0486-2.2039-1.6575-.85-.7468-1.9246-1.621h-.1275v.17l.4432.6496 2.3436 3.5214.1214 1.0807-.17.3521-.6071.2125-.6679-.1214-1.3721-1.9246L14.38 17.959l-1.1414-1.9428-.1397.079-.674 7.2552-.3156.3703-.7286.2793-.6071-.4614-.3218-.7468.3218-1.4753.3886-1.9246.3157-1.53.2853-1.9004.17-.6314-.0121-.0425-.1397.0182-1.4328 1.9672-2.1796 2.9446-1.7243 1.8456-.4128.164-.7164-.3704.0667-.6618.4008-.5889 2.386-3.0357 1.4389-1.882.929-1.0868-.0062-.1579h-.0546l-6.3385 4.1164-1.1293.1457-.4857-.4554.0608-.7467.2307-.2429 1.9064-1.3114Z"/></svg>`,
  chatgpt: `<svg viewBox="0 0 24 24" aria-hidden="true" fill-rule="evenodd"><path d="M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z"/></svg>`,
  cursor: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11.503.131 1.891 5.678a.84.84 0 0 0-.42.726v11.188c0 .3.162.575.42.724l9.609 5.55a1 1 0 0 0 .998 0l9.61-5.55a.84.84 0 0 0 .42-.724V6.404a.84.84 0 0 0-.42-.726L12.497.131a1.01 1.01 0 0 0-.996 0M2.657 6.338h18.55c.263 0 .43.287.297.515L12.23 22.918c-.062.107-.229.064-.229-.06V12.335a.59.59 0 0 0-.295-.51l-9.11-5.257c-.109-.063-.064-.23.061-.23"/></svg>`,
};
const aiMark = (kind, cls = "") => `<span class="aimark ${AIMARK[kind] ? kind : "other"} ${cls}">${AIMARK[kind] ?? icon(I.link)}</span>`;

const AI_PREF = () => localStorage.getItem("sh_ai_tab") || "claude";
let aiData = null;

/** The set-up steps for each app. `<b>` marks what to click, in the app's own words. */
function aiSteps(id, url) {
  const box = (text, label) => `<div class="copyline"><code>${esc(text)}</code><button class="btn b sm" data-copy="${esc(text)}" aria-label="${esc(label)}">${icon(I.copy, "xs")}<span>${T("Copy")}</span></button></div>`;
  const out = (href, label) => `<a class="btn a sm" href="${href}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  const ol = (list) => `<ol class="aiol">${list.map((s) => `<li><div>${s}</div></li>`).join("")}</ol>`;
  if (id === "claude") return `<div class="banner ok aiok">${icon(I.check, "xs")}<span class="grow">${T("SudoHook is in Claude's official connectors directory: no address to paste.")}</span></div>` + ol([
    `${T("Open Claude's connectors page ({where}).", { where: "<b>Customize › Connectors</b>" })}<div>${out("https://claude.ai/customize/connectors", T("Open Claude"))}</div>`,
    T("Browse the connectors, search for {a} and click {b}.", { a: "<b>SudoHook</b>", b: "<b>Connect</b>" }),
    T("SudoHook opens: sign in, check the name and click {a}.", { a: `<b>${T("Allow")}</b>` }),
    T("In a chat, click {a} and switch SudoHook on.", { a: "<b>+ › Connectors</b>" }),
  ]) + `<p class="muted small">${T("It works on every Claude plan, and in the Claude phone app once added.")}</p>`
    + `<div class="aifallback"><p><b>${T("Can't find it? Add it by hand.")}</b></p>${ol([
      T("On the same page, click {a}, then {b}.", { a: "<b>+ Add</b>", b: "<b>Add custom connector</b>" }),
      T("Name it SudoHook, paste your address, and click {a}. Leave the sign-in choices as Claude suggests them, then {b}.", { a: "<b>Continue</b>", b: "<b>Add</b>" }),
      T("Click {a}, then {b} on SudoHook.", { a: "<b>Connect</b>", b: `<b>${T("Allow")}</b>` }),
    ])}<p class="muted small">${T("By hand, the Free plan allows one custom connector.")}</p></div>`;
  if (id === "chatgpt") return ol([
    `${T("On a computer, open ChatGPT's plugins page.")}<div>${out("https://chatgpt.com/plugins", T("Open ChatGPT"))}</div>`,
    T("Click {a}, then {b}.", { a: "<b>+</b>", b: "<b>Add custom MCP server</b>" }),
    T("Name it SudoHook, paste your address under {a} and choose {b}.", { a: "<b>Server URL</b>", b: "<b>OAuth</b>" }),
    T("Tick {a}, click {b}, then install it.", { a: "<b>I understand and want to continue</b>", b: "<b>Create as a plugin</b>" }),
    T("Sign in and click {a}. In a chat, type {b} and pick SudoHook.", { a: `<b>${T("Allow")}</b>`, b: "<b>@</b>" }),
  ]) + `<p class="muted small">${T("Custom servers depend on your ChatGPT plan and workspace settings.")}</p>`;
  if (id === "cursor") {
    const link = `cursor://anysphere.cursor-deeplink/mcp/install?name=SudoHook&config=${encodeURIComponent(btoa(JSON.stringify({ url })))}`;
    return ol([
      `${T("On the computer where Cursor is installed, click this button.")}<div><a class="btn a sm" href="${esc(link)}">${T("Add to Cursor")}</a></div>`,
      `${T("Or add this to the file {file}:", { file: "<code>~/.cursor/mcp.json</code>" })}${box(JSON.stringify({ mcpServers: { sudohook: { url } } }), T("Copy"))}`,
      T("In Cursor's MCP settings, sign in to SudoHook and click {a}.", { a: `<b>${T("Allow")}</b>` }),
    ]);
  }
  if (id === "code") return ol([
    `${T("Type this in a terminal:")}${box(`claude mcp add --transport http sudohook ${url}`, T("Copy"))}`,
    T("Start Claude Code, type {a}, choose sudohook and sign in.", { a: "<code>/mcp</code>" }),
    T("SudoHook opens in your browser: click {a}.", { a: `<b>${T("Allow")}</b>` }),
  ]);
  return ol([
    T("In your AI app, look for MCP servers or connectors."),
    T("Add a server of type {a} with your address.", { a: "<b>Streamable HTTP</b>" }),
    T("Choose {a} sign-in, then click {b} on SudoHook.", { a: "<b>OAuth</b>", b: `<b>${T("Allow")}</b>` }),
  ]) + `<p class="muted small">${T("It works with any app that supports remote MCP servers with OAuth sign-in.")}</p>`;
}
const AI_TABS = [["claude", "Claude", "claude"], ["chatgpt", "ChatGPT", "chatgpt"], ["cursor", "Cursor", "cursor"], ["code", "Claude Code", "claude"], ["other", "Other", "other"]];

async function renderAi() {
  topbar(T("Connect your AI"), "", T("Plan your posts by talking to Claude, ChatGPT or Cursor."));
  if (!$("aipage")) $("view").innerHTML = `<div id="aipage"><p class="muted">${T("Loading…")}</p></div>`;
  try { aiData = await api("/api/ai"); }
  catch (e) { if (e.code !== "login" && $("aipage")) $("aipage").innerHTML = `<p class="muted">${esc(e.message)}</p>`; return; }
  if ((R.parts[0] || "") === "ai") drawAi();
}

/** Many people, many AIs: search, then one group per person (you first), most recently used first. */
let aiQ = "";
function aiConnList(row) {
  const { connections } = aiData;
  const q = aiQ.trim().toLowerCase();
  const kept = connections.filter((g) => !q || `${g.name} ${g.person ?? ""} ${g.workspace} ${g.kind}`.toLowerCase().includes(q))
    .sort((a, b) => (b.last_used_at ?? 0) - (a.last_used_at ?? 0));
  const search = connections.length > 4 ? `<label class="searchbox aifind">${icon(I.search)}<input id="aiq" type="search" value="${esc(aiQ)}" placeholder="${T("Search an AI or a person")}" aria-label="${T("Search an AI or a person")}"></label>` : "";
  const people = [...new Set(kept.map((g) => (g.mine ? "" : g.person ?? "")))].sort((a, b) => (a === "" ? -1 : b === "" ? 1 : a.localeCompare(b)));
  const grouped = people.length > 1 || (people[0] ?? "") !== ""
    ? people.map((p) => { const list = kept.filter((g) => (g.mine ? "" : g.person ?? "") === p); return `<div class="aigroup"><div class="aigh">${personAvatar(p ? { name: p } : S.user, "xs")}<b>${p ? esc(p) : T("Me")}</b><span class="count">${list.length}</span></div>${list.map(row).join("")}</div>`; }).join("")
    : kept.map(row).join("");
  return `${search}<div id="aiconnrows">${kept.length ? grouped : `<p class="muted small">${T("No AI matches.")}</p>`}</div>`;
}
document.addEventListener("input", (e) => {
  if (e.target.id !== "aiq") return;
  aiQ = e.target.value;
  const pos = e.target.selectionStart, box = $("aiconns");
  box.innerHTML = aiConnList(AI_ROW);
  $("aiq").focus(); $("aiq").setSelectionRange(pos, pos);
});
let AI_ROW = () => "";
function drawAi() {
  const { url, canSchedule, connections } = aiData;
  const tab = AI_TABS.some((t) => t[0] === AI_PREF()) ? AI_PREF() : "claude";
  const row = (g) => `<div class="srow airow">${aiMark(g.kind)}<div class="grow"><b class="ell">${esc(g.name)}</b>
      <small class="muted">${g.write ? T("Read and write") : T("Read only")} · ${esc(g.workspace)}${g.mine ? "" : ` · ${esc(g.person)}`}</small>
      <small class="muted">${g.last_used_at ? T("Last used {when}", { when: esc(ago(g.last_used_at)) }) : T("Not used yet")}${g.host && g.host !== "localhost" ? ` · ${esc(g.host.replace(/:$/, ""))}` : ""}</small></div>
    <button class="btn danger sm" data-revoke="${g.id}" data-name="${esc(g.name)}">${T("Revoke")}</button></div>`;
  AI_ROW = row;
  const prompts = [T("What is scheduled this week?"), T("Give me five post ideas and save them in SudoHook."), T("Draft a post for Monday at 9:00 on all my channels."), T("Which of my posts did best this month?"), T("Which comments still need an answer?")];
  $("view").innerHTML = `<div id="aipage">
    ${!canSchedule ? `<div class="banner warn">${icon(I.alert)}<span class="grow">${T("On the Free plan your AI can read your posts and write drafts and ideas. To let it schedule, publish and reply, choose Essentials or Team.")}</span>${S.role === "owner" ? `<a class="btn a sm" href="/settings/billing" data-go>${T("See plans")}</a>` : ""}</div>` : ""}
    <div class="aigrid">
      <div class="aicol">
        <section class="scard">
          <div class="schead"><h3>${T("1. Copy your address")}</h3><p>${T("The same address for everyone. You sign in on SudoHook and approve: there is no key to copy and your password never reaches the AI.")}</p></div>
          <div class="copyline big"><code>${esc(url)}</code><button class="btn a" data-copy="${esc(url)}">${icon(I.copy, "xs")}<span>${T("Copy")}</span></button></div>
        </section>
        <section class="scard">
          <div class="schead"><h3>${T("2. Add it to your AI")}</h3></div>
          <div class="aitabs" role="tablist">${AI_TABS.map(([id, label, mark]) => `<button role="tab" aria-selected="${id === tab}" class="${id === tab ? "on" : ""}" data-aitab="${id}">${aiMark(mark, "sm")}<span>${id === "other" ? T(label) : label}</span></button>`).join("")}</div>
          <div id="aisteps">${aiSteps(tab, url)}</div>
        </section>
      </div>
      <div class="aicol">
        <section class="scard">
          <div class="schead"><h3>${T("Connected AIs")}</h3></div>
          <div id="aiconns">${connections.length ? aiConnList(row) : `<div class="aiempty">${["claude", "chatgpt", "cursor"].map((k) => aiMark(k)).join("")}<p class="muted">${T("No AI connected yet.")}</p></div>`}</div>
          ${connections.length ? `<button class="link small left" data-aireload>${T("Refresh the list")}</button>` : `<button class="btn b sm" data-aireload>${icon(I.refresh, "xs")}${T("I just connected one")}</button>`}
        </section>
        <section class="scard">
          <div class="schead"><h3>${T("Try asking")}</h3></div>
          <div class="prompts">${prompts.map((p) => `<button data-copy="${esc(p)}"><span>${esc(p)}</span>${icon(I.copy, "xs")}</button>`).join("")}</div>
        </section>
        <section class="scard">
          <div class="schead"><h3>${T("What it can do")}</h3></div>
          <ul class="cans">
            <li class="yes">${icon(I.check, "xs")}<span>${T("See your channels, posts, ideas, results and comments")}</span></li>
            <li class="yes">${icon(I.check, "xs")}<span>${T("Write, schedule, edit and delete posts, if you allow writing")}</span></li>
            <li class="yes">${icon(I.check, "xs")}<span>${T("Stay within your role, your channels and your plan")}</span></li>
            <li class="no">${icon(I.x, "xs")}<span>${T("Never your password, billing, team or channel connections")}</span></li>
            <li class="no">${icon(I.x, "xs")}<span>${T("YouTube is never available to AI assistants or the SudoHook connector.")} ${T("Everything you post to YouTube, you write and approve yourself on the SudoHook website.")}</span></li>
          </ul>
        </section>
      </div>
    </div></div>`;
}

document.addEventListener("click", async (e) => {
  const t = e.target;
  const copy = t.closest("[data-copy]");
  if (copy) {
    try { await navigator.clipboard.writeText(copy.dataset.copy); say(T("Copied."), "ok"); }
    catch { say(T("Couldn't copy. Select the text and copy it."), "bad"); }
    return;
  }
  const tab = t.closest("[data-aitab]");
  if (tab) {
    localStorage.setItem("sh_ai_tab", tab.dataset.aitab);
    all("[data-aitab]").forEach((b) => { b.classList.toggle("on", b === tab); b.setAttribute("aria-selected", b === tab); });
    $("aisteps").innerHTML = aiSteps(tab.dataset.aitab, aiData.url);
    return;
  }
  if (t.closest("[data-aireload]")) return renderAi();
  const rv = t.closest("[data-revoke]");
  if (rv && (await confirmBox(T("Revoke access?"), T("{name} will no longer reach your SudoHook. Your posts stay.", { name: rv.dataset.name }), T("Revoke")))) {
    try { await api(`/api/ai/${rv.dataset.revoke}`, "DELETE"); say(T("Access revoked."), "ok"); } catch (er) { say(er.message, "bad"); }
    renderAi();
  }
});
// Back from the AI's window: the new connection shows without reloading.
addEventListener("focus", () => { if (S.ready && R.parts[0] === "ai" && !document.querySelector(".dialog-veil")) renderAi(); });

/* ---------- the "Allow" screen (/oauth/authorize) ---------- */
let consentDrawn = "";
async function renderConsent() {
  const key = location.search + currentLang();
  if (consentDrawn === key && $("consent")) return;
  consentDrawn = key;
  sessionStorage.removeItem("sh_ai");
  authFrame(`<p class="muted">${T("Loading…")}</p>`);
  let d;
  try { d = await api(`/api/ai/request${location.search}`); }
  catch (e) { return authFrame(`<h2>${T("This connection link doesn't work")}</h2><p class="muted">${T("Start again from your AI app.")}</p><a class="btn a wide" href="/ai" data-go>${T("Open Connect your AI")}</a>`); }
  const name = d.kind === "other" ? d.name : { claude: "Claude", chatgpt: "ChatGPT", cursor: "Cursor" }[d.kind];
  const where = d.host === "localhost" ? T("an app on this computer") : d.host.endsWith(":") ? T("the {name} app on this device", { name: esc(name) }) : `<b>${esc(d.host)}</b>`;
  const choice = (value, title, text, on) => `<label class="choice"><input type="radio" name="access" value="${value}" ${on ? "checked" : ""}><span><b>${title}</b><small>${text}</small></span></label>`;
  authFrame(`<div id="consent">
    <div class="pair">${aiMark(d.kind, "xl")}<i></i>${LOGO}</div>
    <h2>${T("Connect {name} to SudoHook?", { name: esc(name) })}</h2>
    <p class="muted who">${T("Signed in as {email}.", { email: `<b>${esc(S.user.email)}</b>` })} <button type="button" class="link" id="aiswitch">${T("Not you?")}</button></p>
    ${d.workspaces.length > 1 ? field(T("Workspace"), `<select class="select" id="aiws">${d.workspaces.map((w) => `<option value="${w.id}" ${w.id === d.current ? "selected" : ""}>${esc(w.name)}</option>`).join("")}</select>`) : ""}
    <div class="choices" role="radiogroup">
      ${choice("write", T("Read and write"), T("It can also write, schedule, edit and delete posts."), d.write)}
      ${choice("read", T("Read only"), T("It can only look at your channels, posts, results and comments."), !d.write)}
    </div>
    <p class="banner warn" id="aifree">${icon(I.alert)}<span class="grow">${T("Free plan: it can write drafts and ideas, but not schedule or publish.")}</span></p>
    <p class="muted small">${T("YouTube is never available to AI assistants or the SudoHook connector.")}</p>
    <p class="muted small">${T("You will be sent back to {where}. Allow only if you started this yourself. You can revoke it at any time.", { where })}</p>
    <p class="formerr" role="alert"></p>
    <div class="row two"><button type="button" class="btn b wide" id="aino">${T("Cancel")}</button><button type="button" class="btn a wide" id="aiyes">${T("Allow")}</button></div>
  </div>`);
  const chosen = () => d.workspaces.find((w) => w.id === ($("aiws")?.value ?? d.current)) ?? d.workspaces[0];
  const note = () => $("aifree").classList.toggle("hide", chosen().canSchedule || $("consent").querySelector("[name=access]:checked").value !== "write");
  $("consent").onchange = note;
  note();
  $("aiswitch").onclick = async () => { await api("/api/auth/logout", "POST", {}).catch(() => {}); location.href = `/login?next=${encodeURIComponent(location.pathname + location.search)}`; };
  const send = async (allow) => {
    const buttons = [$("aino"), $("aiyes")];
    buttons.forEach((b) => (b.disabled = true));
    try {
      const r = await api("/api/ai/authorize", "POST", { query: location.search, workspace: chosen().id, write: $("consent").querySelector("[name=access]:checked").value === "write", allow });
      $("consent").innerHTML = `<div class="pair">${aiMark(d.kind, "xl")}<i></i>${LOGO}</div><h2>${allow ? T("Connected") : T("Cancelled")}</h2>
        <p class="muted">${T("You can go back to {name}.", { name: esc(name) })}</p><a class="btn b wide" href="/ai" data-go>${T("Open Connect your AI")}</a>`;
      location.href = r.redirect;
    } catch (e) {
      buttons.forEach((b) => (b.disabled = false));
      $("consent").querySelector(".formerr").textContent = e.message;
    }
  };
  $("aiyes").onclick = () => send(true);
  $("aino").onclick = () => send(false);
}
