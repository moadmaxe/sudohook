/* The composer: write once, customise per channel, every network's rules checked live, then queue / schedule / share now / draft / idea. */
const REPLY_NETS = ["bluesky", "mastodon", "x", "threads"]; // there the "comment" is a reply
const nextCard = (c) => SH_RULES.pickCard(S.cards, c.id, CP.tags, SH_RULES.COMMENT_MAX[c.provider] ?? 0);

/* The comments of the post. One channel: its list, pinned first. Several: a choice for all, then a line per channel to change. */
const commentChannels = () => chosenChannels().filter((c) => SH_RULES.CAN_COMMENT.includes(c.provider));
const liveCards = () => S.cards.filter((k) => !k.paused);
const commentMax = (c) => SH_RULES.COMMENT_MAX[c.provider];
const chosenComment = (c, o) => o.firstComment ?? nextCard(c)?.text ?? "";

function commentBox(c, o) {
  const max = commentMax(c), next = nextCard(c), text = chosenComment(c, o), long = text.length > max;
  const several = commentChannels().length > 1;
  const open = !several || long || (CP.cmtOpen ??= new Set()).has(c.id);
  if (!open) return `<div class="cmtline">${icon(I.chat, "xs")}<span class="grow ell ${text ? "" : "muted"}">${esc(text || T("No comment"))}</span>${o.firstComment === undefined && text ? `<small class="muted">${T("Automatic")}</small>` : ""}<button type="button" class="link" data-cmt-open="${c.id}">${T("Change")}</button></div>`;
  const hint = o.firstComment === "" ? T("No comment on this post") : next ? T("Automatic: {text}", { text: next.text }) : REPLY_NETS.includes(c.provider) ? T("First reply: hashtags, link… (optional)") : T("First comment: hashtags, link… (optional)");
  const mine = liveCards().filter((k) => k.channels.includes(c.id)).sort((x, y) => y.pins.includes(c.id) - x.pins.includes(c.id));
  const others = liveCards().filter((k) => !k.channels.includes(c.id));
  const more = (CP.cmtOthers ??= new Set()).has(c.id);
  const chip = (value, label, on, pin) => `<button type="button" class="cpick ${on ? "on" : ""}" data-pick="${value}" data-ch="${c.id}">${pin ? icon(I.pin, "xs") : ""}${esc(label)}</button>`;
  const card = (k) => chip(k.id, k.text, o.firstComment === k.text, k.pins.includes(c.id));
  return `<div class="cmtbox"><label class="cmt">${icon(I.chat, "xs")}<textarea class="field sm ${long ? "toolong" : ""}" rows="2" data-cp-opt="firstComment" data-ch="${c.id}" maxlength="${max}" placeholder="${esc(hint)}">${esc(o.firstComment ?? "")}</textarea></label>
    ${long ? `<small class="cmtlong">${T("Too long here by {n} characters. Write a shorter one for this channel.", { n: text.length - max })}</small>` : ""}
    ${mine.length || others.length ? `<div class="cpicks">${chip("auto", T("Automatic"), o.firstComment === undefined)}${mine.map(card).join("")}${more ? others.map(card).join("") : ""}${chip("none", T("No comment"), o.firstComment === "")}${others.length ? `<button type="button" class="link" data-cmt-others="${c.id}">${more ? T("Fewer comments") : T("More comments ({n})", { n: others.length })}</button>` : ""}</div>` : ""}</div>`;
}

/* With several channels: one choice that applies to all of them. */
function commentForAll() {
  const chans = commentChannels();
  if (chans.length < 2) return "";
  const texts = chans.map((c) => optsFor(c.id).firstComment);
  const same = texts.every((t) => t === texts[0]) ? texts[0] : null;
  const reach = (k) => chans.filter((c) => k.channels.includes(c.id)).length;
  const cards = liveCards().filter(reach).sort((x, y) => reach(y) - reach(x));
  return `<label class="cmtall"><b>${T("Comment for all")}</b><select class="select sm" id="cmtall">
    <option value="auto" ${same === undefined ? "selected" : ""}>${T("Each channel's default")}</option>
    ${cards.map((k) => `<option value="${k.id}" ${same === k.text ? "selected" : ""}>${esc(k.text.slice(0, 60))} · ${reach(k)}/${chans.length}</option>`).join("")}
    <option value="none" ${same === "" ? "selected" : ""}>${T("No comment")}</option>
    ${same === null ? `<option selected disabled>${T("Different per channel")}</option>` : ""}</select></label>`;
}
function setComment(id, value) {
  const o = optsFor(id);
  if (value === "auto") delete o.firstComment;
  else o.firstComment = value === "none" ? "" : S.cards.find((k) => k.id === value)?.text ?? "";
}
function redrawComments() { CP.dirty = true; drawOptions(); drawChecks(); drawPreview(); refreshFootErrors(); }
document.addEventListener("click", (e) => {
  if (!CP) return;
  const pick = e.target.closest("[data-pick]"), open = e.target.closest("[data-cmt-open]"), others = e.target.closest("[data-cmt-others]");
  if (pick) { setComment(pick.dataset.ch, pick.dataset.pick); return redrawComments(); }
  if (open) { (CP.cmtOpen ??= new Set()).add(open.dataset.cmtOpen); return drawOptions(); }
  if (others) { const set = (CP.cmtOthers ??= new Set()), id = others.dataset.cmtOthers; set.has(id) ? set.delete(id) : set.add(id); return drawOptions(); }
}, true);
document.addEventListener("change", (e) => {
  if (!CP || e.target.id !== "cmtall") return;
  commentChannels().forEach((c) => setComment(c.id, e.target.value));
  CP.cmtOpen = new Set();
  redrawComments();
});
const LINKS = ["pinterest"];
let CP = null;

const chosenChannels = () => CP.channels.map(chById).filter(Boolean);
const textFor = (id) => (CP.customOn && CP.custom[id]?.text !== undefined ? CP.custom[id].text : CP.text);
const optsFor = (id) => (CP.opts[id] ??= { format: RL.formatsOf(chById(id)?.provider)[0] });

/** All checks of one channel's version, translated. */
function checksFor(id) {
  const ch = chById(id);
  const o = optsFor(id);
  return RL.check(ch.provider, o.format, { text: textFor(id), title: o.title ?? "", media: CP.media });
}
const problemsOf = (id) => checksFor(id).filter((c) => !c.ok);
/** Problems are shown once something is written or added (or after trying to post). */
const started = () => CP.showChecks || CP.text.trim() || CP.media.length || Object.values(CP.custom).some((c) => c.text?.trim());
const blockers = () => CP.channels.flatMap((id) => problemsOf(id).filter((c) => c.level === "error").map((c) => ({ id, c })));

/* ---------- opening ---------- */
function openComposer(o = {}) {
  if (!S.channels.length && !o.asIdea && !o.post) {
    if (canManage()) return dialog({ title: T("Connect a channel first"), body: `<p class="muted">${S.tester ? T("Posts go to channels. Connect one (the practice network works without any account) or save your text as an idea.") : T("Posts go to channels. Connect one or save your text as an idea.")}</p>`, buttons: [{ label: T("Save as idea instead"), value: "idea" }, { label: T("Connect channel"), kind: "a", value: "connect" }] }).then((v) => v === "connect" ? openConnect() : v === "idea" && openComposer({ asIdea: true }));
    return openComposer({ asIdea: true });
  }
  const p = o.post;
  // o.copy = "post it again" (same channel); o.reuse = the same content on other channels.
  const o2 = o.idea ?? o.copy ?? o.reuse;
  const last = (() => { try { return JSON.parse(localStorage.getItem("sh_last_channels") || "[]"); } catch { return []; } })().filter(chById);
  CP = {
    mode: p ? (p.status === "idea" ? "idea" : "edit") : o.asIdea ? "idea" : "new",
    post: p ?? null, ideaId: o.idea?.id ?? null,
    channels: p?.channel_id ? [p.channel_id] : o.copy ? [o.copy.channel_id] : o.channels?.length ? o.channels.filter(chById) : last.length ? last : S.channels.length <= 3 ? S.channels.map((c) => c.id) : [],
    text: p?.text ?? o2?.text ?? "",
    custom: {}, customOn: false, opts: {}, active: "shared",
    media: (p?.media ?? o2?.media ?? []).map((m) => ({ ...m })),
    repostOf: o.copy ? o.copy.repost_of || o.copy.id : null,
    uploading: [], reuse: !!o.reuse,
    tags: [...(p?.tags ?? o2?.tags ?? [])],
    action: o.at ? "schedule" : p ? (p.status === "draft" ? "draft" : p.queued ? "queue" : postTime(p) ? "schedule" : "queue") : needsApproval() ? "queue" : "queue",
    at: o.at ?? (p && postTime(p)) ?? null,
    pv: null, dirty: false,
    cover: (() => { const o = p?.options ?? o2?.options; return o?.cover ? { id: o.cover, at: o.coverAt != null ? +o.coverAt : null } : null; })(),
  };
  if (o.copy) CP.opts[o.copy.channel_id] = { format: o.copy.options?.format, title: o.copy.options?.title, firstComment: o.copy.options?.firstComment, link: o.copy.options?.link, privacy: o.copy.options?.privacy };
  // A title and a link make sense on the other network too; the format is picked again for it.
  if (o.reuse) for (const id of CP.channels) CP.opts[id] = { title: reuseTitle(o.reuse), link: o.reuse.options?.link };
  if (p?.channel_id) CP.opts[p.channel_id] = { format: p.options?.format, title: p.options?.title, firstComment: p.options?.firstComment, link: p.options?.link, privacy: p.options?.privacy };
  if (CP.mode === "edit" && p.status === "failed") CP.action = "schedule";
  if (CP.action === "schedule" && !CP.at) CP.at = Date.now() + 3600_000;
  CP.pv = CP.channels[0] ?? null;
  drawComposer();
  $("composer").classList.add("open");
  setTimeout(() => $("cp-text")?.focus(), 30);
}

function closeComposer(force = false) {
  if (!force && CP?.dirty && (CP.text.trim() || CP.media.length)) {
    return confirmBox(T("Discard this post?"), T("What you wrote will be lost."), T("Discard")).then((ok) => ok && closeComposer(true));
  }
  $("composer").classList.remove("open");
  all("#composer video").forEach((v) => v.pause());
  CP = null;
}

/* ---------- drawing ---------- */
function drawComposer() {
  const title = CP.mode === "idea" ? (CP.post ? T("Edit idea") : T("New idea")) : CP.mode === "edit" ? T("Edit post") : CP.repostOf ? T("Post it again") : CP.reuse ? T("Post to another network") : CP.ideaId ? T("Create a post from this idea") : T("New post");
  $("composer").innerHTML = `<div class="cp" role="dialog" aria-modal="true" aria-label="${esc(title)}">
    <div class="cp-head"><h3>${esc(title)}</h3><span class="grow"></span>${CP.mode !== "idea" && !isPhone() ? "" : ""}<button class="iconbtn" data-cp-close aria-label="${T("Close")}">${icon(I.x)}</button></div>
    <div class="cp-main">
      <div class="cp-left" id="cp-left">
        ${CP.mode === "idea" ? "" : `<div class="cp-sec"><div class="cp-lbl">${T("Post to")}</div><div id="cp-channels"></div></div>`}
        <div class="cp-editor" id="cp-editor"></div>
        <div id="cp-options"></div>
        <div id="cp-checks"></div>
      </div>
      <div class="cp-right ${CP.mode === "idea" ? "hide" : ""}" id="cp-right"></div>
    </div>
    <div class="cp-foot" id="cp-foot"></div>
    <input type="file" id="cp-file" class="hide" multiple accept="video/mp4,video/quicktime,image/jpeg,image/png,image/webp,image/gif">
  </div>`;
  drawChannels(); drawEditor(); drawOptions(); drawChecks(); drawPreview(); drawFoot();
}

function drawChannels() {
  const box = $("cp-channels");
  if (!box) return;
  const locked = CP.mode === "edit";
  const list = locked ? chosenChannels() : S.channels;
  box.innerHTML = `<div class="pick">${list.map((c) => {
    const on = CP.channels.includes(c.id);
    const bad = on && started() && problemsOf(c.id).some((x) => x.level === "error");
    return `<button class="chpill ${on ? "on" : ""} ${bad ? "bad" : ""}" data-cp-ch="${c.id}" ${locked ? "disabled" : ""} aria-pressed="${on}" title="${esc(c.name)} · ${esc(NET_NAME(c.provider))}${c.status === "needs_refresh" ? " · " + T("Requires refreshing") : ""}">${chAvatar(c, "xs")}<span class="ell">${esc(c.name)}</span>${c.status === "needs_refresh" ? `<small>${T("Reconnect")}</small>` : ""}<i class="baddot" title="${T("Can't be posted yet")}"></i></button>`;
  }).join("")}
  ${!locked && S.groups.length ? S.groups.map((g) => `<button class="chip sm" data-cp-group="${g.id}">${icon(I.folder, "xs")}${esc(g.name)}</button>`).join("") : ""}
  ${!locked && S.channels.length > 1 ? `<button class="link small pickall" data-cp-allch>${CP.channels.length === S.channels.length ? T("Clear") : T("Select all")}</button>` : ""}</div>
  ${!CP.channels.length ? `<p class="muted small">${T("Pick at least one channel.")}</p>` : `<p class="muted small">${CP.channels.length === 1 ? esc(chById(CP.channels[0]).name) + " · " + esc(NET_NAME(chById(CP.channels[0]).provider)) : T("{n} channels, one post each", { n: CP.channels.length })}</p>`}`;
}

function drawEditor() {
  const box = $("cp-editor");
  const chans = chosenChannels();
  const custom = CP.customOn && chans.length > 0 && CP.mode !== "idea";
  if (CP.active !== "shared" && !CP.channels.includes(CP.active)) CP.active = "shared";
  const tabs = custom ? `<div class="cp-tabs"><button class="${CP.active === "shared" ? "on" : ""}" data-cp-tab="shared">${T("All channels")}</button>${chans.map((c) => `<button class="${CP.active === c.id ? "on" : ""}" data-cp-tab="${c.id}">${chAvatar(c, "xxs")}<span class="ell">${esc(c.name)}</span>${CP.custom[c.id]?.text !== undefined ? "<i class='edited'></i>" : ""}</button>`).join("")}</div>` : "";
  const value = CP.active === "shared" ? CP.text : textFor(CP.active);
  const ph = CP.mode === "idea" ? T("Write down your idea…") : T("What do you want to share?");
  box.innerHTML = `${tabs}
    <div class="cp-box" id="cp-drop">
      <textarea id="cp-text" placeholder="${esc(ph)}" aria-label="${T("Text")}">${esc(value)}</textarea>
      ${CP.active !== "shared" ? `<div class="cp-note">${T("Only for {channel}.", { channel: esc(chById(CP.active).name) })} ${CP.custom[CP.active]?.text !== undefined ? `<button class="link small" data-cp-reset="${CP.active}">${T("Use the shared text again")}</button>` : ""}</div>` : ""}
      <div class="cp-media" id="cp-media"></div>
      <div class="cp-tools">
        <button class="tool" data-cp-upload title="${T("Add photos or a video")}">${icon(I.image)}<span>${T("Media")}</span></button>
        <button class="tool" data-cp-library title="${T("Media library")}">${icon(I.folder)}<span>${T("Library")}</span></button>
        <button class="tool" data-cp-snippets title="${T("Snippets")}">${icon(I.text)}<span>${T("Snippets")}</span></button>
        <button class="tool" data-cp-tags title="${T("Tags")}">${icon(I.tag)}<span>${T("Tags")}</span></button>
        <span class="grow"></span>
        <span class="counts" id="cp-counts"></span>
      </div>
    </div>
    <div class="cp-tagrow" id="cp-tagrow"></div>
    ${CP.mode !== "idea" && chans.length ? `<label class="switchrow"><button class="switch" role="switch" aria-checked="${CP.customOn}" data-cp-custom></button><span>${T("Customize for each channel")}</span></label>` : ""}`;
  drawMedia(); drawCounts(); drawTagRow();
}

function drawCounts() {
  const box = $("cp-counts");
  if (!box) return;
  if (CP.mode === "idea") { box.textContent = [...CP.text].length ? T("{n} characters", { n: [...CP.text].length }) : ""; return; }
  box.innerHTML = chosenChannels().map((c) => {
    const r = RL.ruleOf(c.provider, optsFor(c.id).format);
    if (!r?.text) return "";
    const n = [...textFor(c.id)].length, max = RL.textMax(r, CP.media.length);
    const cls = n > max ? "over" : n > max * 0.9 ? "near" : "";
    return `<span class="cnt ${cls}" title="${esc(c.name)}">${badge(c.provider, "xs")}${n}/${max}</span>`;
  }).join("");
}

function drawMedia() {
  const box = $("cp-media");
  if (!box) return;
  box.innerHTML = CP.media.map((m, i) => `<div class="mthumb ${m.mime.startsWith("video") ? "vp" : ""}" data-i="${i}">
      ${m.mime.startsWith("video") ? `<video src="${LOCAL.get(m.id) ?? `/api/media/${m.id}`}" poster="${i === 0 && CP.cover ? `/api/media/${esc(CP.cover.id)}` : thumbUrl(m.id)}" preload="none" muted playsinline loop></video><button class="vp-btn sm" data-vp aria-label="${T("Play")}">${icon(I.play)}${icon(I.pause)}</button><i class="dur">${m.duration ? mmss(m.duration) : T("video")}</i>${i === 0 ? `<button class="mcover ${CP.cover ? "on" : ""}" data-cp-cover title="${T("Choose the picture people see before the video plays")}">${CP.cover ? T("Cover ✓") : T("Cover")}</button>` : ""}` : `<img src="/api/media/${m.id}" alt="${esc(m.alt)}">`}
      <button class="mx" data-cp-rm="${i}" aria-label="${T("Remove")}">${icon(I.x)}</button>
      ${m.mime.startsWith("image") ? `<button class="malt ${m.alt ? "on" : ""}" data-cp-alt="${i}" title="${T("Describe the picture for people who can't see it")}">ALT</button>` : ""}
      ${i > 0 ? `<button class="mleft" data-cp-left="${i}" aria-label="${T("Move left")}">${icon(I.left)}</button>` : ""}
    </div>`).join("") + CP.uploading.map((u) => `<div class="mthumb up"><span class="ring" style="--p:${Math.round(u.p * 100)}"></span><small class="ell">${esc(u.name)}</small></div>`).join("");
  box.classList.toggle("hide", !CP.media.length && !CP.uploading.length);
}

function drawTagRow() {
  const box = $("cp-tagrow");
  if (!box) return;
  box.innerHTML = CP.tags.map(tagById).filter(Boolean).map((t) => `<span class="tagchip" style="--c:${t.color}">${esc(t.name)}<button data-cp-untag="${t.id}" aria-label="${T("Remove")}">${icon(I.x)}</button></span>`).join("");
}

const VISIBLE_TO = {
  youtube: [["public", "Public"], ["unlisted", "Unlisted"], ["private", "Private"]],
  mastodon: [["public", "Public"], ["unlisted", "Unlisted"], ["private", "Followers only"]],
};
function drawOptions() {
  const box = $("cp-options");
  if (!box) return;
  if (CP.mode === "idea") { box.innerHTML = ""; return; }
  const rows = chosenChannels().map((c) => {
    const formats = RL.formatsOf(c.provider);
    const o = optsFor(c.id);
    const r = RL.ruleOf(c.provider, o.format);
    const parts = [];
    if (formats.length > 1) parts.push(`<div class="seg sm">${formats.map((f) => `<button class="${o.format === f ? "on" : ""}" data-cp-format="${c.id}" data-f="${f}">${T(formatName(f))}</button>`).join("")}</div>`);
    if (r.title) parts.push(`<input class="field sm" data-cp-opt="title" data-ch="${c.id}" maxlength="${r.title}" placeholder="${T("Title")} (${T("required")})" value="${esc(o.title ?? "")}">`);
    if (VISIBLE_TO[c.provider]) parts.push(`<div class="seg sm" role="group" aria-label="${T("Who can see it")}">${VISIBLE_TO[c.provider].map(([v, label]) => `<button class="${(o.privacy ?? "public") === v ? "on" : ""}" data-cp-privacy="${c.id}" data-v="${v}">${T(label)}</button>`).join("")}</div>`);
    if (SH_RULES.CAN_COMMENT.includes(c.provider)) parts.push(commentBox(c, o));
    if (LINKS.includes(c.provider)) parts.push(`<input class="field sm" data-cp-opt="link" data-ch="${c.id}" maxlength="500" placeholder="${T("Link (optional)")}" value="${esc(o.link ?? "")}">`);
    if (!parts.length) return "";
    return `<div class="optrow">${chAvatar(c, "xs")}<span class="optname ell">${esc(c.name)}</span><div class="optparts">${parts.join("")}</div></div>`;
  }).join("");
  box.innerHTML = rows ? `<div class="cp-sec"><div class="cp-lbl">${T("Options per channel")}</div>${commentForAll()}${rows}</div>` : "";
}

/** Text of one check, in the person's language. */
function checkText(c) {
  const v = c.vars || {};
  const kind = { video: T("a video"), image: T("photos"), required: T("a photo or a video") }[v.kind] ?? T("a photo or a video");
  return {
    text: T("Text: {n} / {max} characters", v), hashtags: T("Hashtags: {n} / {max}", v), title: T("Title: {n} / {max} characters (required)", v),
    media_needed: T("Needs {kind}", { kind }), empty: T("Write something or add a file"), video_only: T("Only a video works here"), image_only: T("Only photos work here"),
    no_mix: T("Photos and a video can't be mixed here"), one_video: T("One video at most"), no_video: T("Videos are not accepted here"),
    photos: T("Photos: {n} / {max}", v), duration: T("Video length: {n}s (allowed {min}s to {max}s)", { ...v, max: v.max >= 120 ? mmss(v.max).replace(/:00$/, " min") : v.max }),
    size: T("Video size: {n} MB / {max} MB", v), image_size: T("Picture size: {n} MB / {max} MB", v), ratio: T("Shape {got}: best is {want}", v), no_text: T("Text is not shown in this format"),
    unknown_network: T("Unknown network"),
  }[c.key] ?? c.key;
}

function drawChecks() {
  const box = $("cp-checks");
  if (!box || CP.mode === "idea") { if (box) box.innerHTML = ""; return; }
  const chans = chosenChannels();
  if (!chans.length || !started()) { box.innerHTML = ""; return; }
  const opened = new Set(all("#cp-checks details[open]").map((d) => d.dataset.ch));
  box.innerHTML = `<div class="cp-sec"><div class="cp-lbl">${T("Checks")}</div><div class="checks">${chans.map((c) => {
    const list = checksFor(c.id);
    const bad = list.filter((x) => !x.ok);
    const err = bad.some((x) => x.level === "error");
    const state = err ? "bad" : bad.length ? "warn" : "ok";
    const firstBad = bad.find((x) => x.level === "error") ?? bad[0];
    const head = err ? checkText(firstBad) : bad.length ? T("Ready, with advice") : T("Ready");
    return `<details class="check ${state}" data-ch="${c.id}" ${opened.has(c.id) ? "open" : ""}><summary>${chAvatar(c, "xs")}<b class="ell">${esc(c.name)}</b><span class="muted small">${esc(T(formatName(optsFor(c.id).format)))}</span><span class="grow"></span><span class="cstate">${icon(err ? I.x : bad.length ? I.alert : I.check, "xs")}${head}</span></summary>
      <ul>${list.map((x) => `<li class="${x.ok ? "ok" : x.level}">${icon(x.ok ? I.check : x.level === "error" ? I.x : I.alert, "xs")}${esc(checkText(x))}</li>`).join("") || `<li class="ok">${icon(I.check, "xs")}${T("Nothing to check")}</li>`}</ul></details>`;
  }).join("")}</div></div>`;
}

/** A video people can play and pause: tap the picture or the button. */
function playerHtml(m, cover, key, cls = "") {
  return `<div class="pvm vp ${cls}" data-key="${esc(key)}"><video src="${LOCAL.get(m.id) ?? `/api/media/${m.id}`}" poster="${cover ? `/api/media/${esc(cover)}` : thumbUrl(m.id)}" preload="none" playsinline loop></video>
    <button class="vp-btn" data-vp aria-label="${T("Play")}">${icon(I.play)}${icon(I.pause)}</button><i class="vp-bar"><i></i></i></div>`;
}
function drawPreview() {
  const box = $("cp-right");
  if (!box || CP.mode === "idea") return;
  const chans = chosenChannels();
  if (!chans.length) { box.innerHTML = `<div class="pv-empty">${icon(I.eye)}<p>${T("Pick a channel to see the preview.")}</p></div>`; return; }
  if (!CP.channels.includes(CP.pv)) CP.pv = CP.channels[0];
  const c = chById(CP.pv);
  const o = optsFor(c.id);
  const text = textFor(c.id);
  const vertical = ["reel", "story", "short"].includes(o.format) || c.provider === "tiktok";
  const m = CP.media[0];
  const cover = m && m.mime.startsWith("video") ? CP.cover?.id : null;
  const key = m ? `${m.id}|${cover || ""}|${vertical}` : "";
  // The picture or video is kept between redraws, so typing never reloads it and a playing video keeps playing.
  const old = box.querySelector(".pvm");
  const keep = old && old.dataset.key === key ? old : null;
  keep?.remove();
  if (old && !keep) old.querySelector("video")?.pause();
  const media = m ? `<span class="pvm-slot"></span>` : "";
  const more = CP.media.length > 1 ? `<span class="pv-count">1/${CP.media.length}</span>` : "";
  const r = RL.ruleOf(c.provider, o.format);
  const shown = r.text && [...text].length > 160 ? esc([...text].slice(0, 160).join("")) + `<span class="muted">… ${T("more")}</span>` : esc(text);
  const card = vertical
    ? `<div class="pv-phone">${media || `<div class="pv-blank">${T("Add a video")}</div>`}<div class="pv-over">${chAvatar(c, "xs")}<b>${esc(c.handle || c.name)}</b><p>${shown}</p></div></div>`
    : `<div class="pv-card"><div class="pv-top">${chAvatar(c, "sm")}<div><b>${esc(c.name)}</b><small>${T(CP.action === "now" ? "Just now" : "Scheduled")}</small></div></div>
        ${r.title && o.title ? `<b class="pv-title">${esc(o.title)}</b>` : ""}${c.provider === "instagram" || c.provider === "pinterest" ? `<div class="pv-media">${media}${more}</div><p class="pv-text">${shown}</p>` : `<p class="pv-text">${shown || `<span class="muted">${T("Your text shows here.")}</span>`}</p>${media ? `<div class="pv-media">${media}${more}</div>` : ""}`}
        ${(o.firstComment ?? nextCard(c)?.text) ? `<p class="pv-first"><b>${esc(c.handle || c.name)}</b> ${esc(o.firstComment ?? nextCard(c)?.text)}</p>` : ""}</div>`;
  box.innerHTML = `${chans.length > 1 ? `<div class="pv-tabs" role="tablist">${chans.map((x) => `<button class="${x.id === c.id ? "on" : ""}" data-cp-pv="${x.id}" role="tab" aria-selected="${x.id === c.id}">${chAvatar(x, "xxs")}<span class="ell">${esc(x.name)}</span></button>`).join("")}</div>` : ""}
    <div class="pv-net">${badge(c.provider, "xs")} ${esc(NET_NAME(c.provider))} · ${esc(T(formatName(o.format)))}</div>${card}
    <p class="muted tiny center">${T("Preview. Each network shows it a little differently.")}</p>`;
  const slot = box.querySelector(".pvm-slot");
  if (slot) {
    if (keep) slot.replaceWith(keep);
    else {
      const t = document.createElement("template");
      t.innerHTML = m.mime.startsWith("video") ? playerHtml(m, cover, key) : `<div class="pvm" data-key="${esc(key)}"><img src="/api/media/${m.id}" alt=""></div>`;
      slot.replaceWith(t.content.firstElementChild);
    }
  }
}

/* ---------- the cover of a video ---------- */
async function openCover() {
  const m = CP.media[0];
  if (!m?.mime.startsWith("video")) return;
  const v = await pickCover(m, { at0: CP.cover?.at ?? 0, removable: !!CP.cover });
  if (!v || !CP) return;
  CP.cover = v === "remove" ? null : v;
  CP.dirty = true;
  drawMedia(); drawPreview();
  say(T(CP.cover ? "Cover saved." : "Cover removed."), "ok");
}
/** The thumbnail window: a moment of the video or your own picture. Gives {id, at}, "remove" or null. */
async function pickCover(m, { at0 = 0, removable = false, title = "Choose cover" } = {}) {
  let mode = "frame", picked = null, removed = false, player = null;
  const v = await dialog({
    title: T(title), wide: true,
    body: `<p class="muted small">${T("The picture people see before the video plays, on the networks that allow it and in your calendar.")}</p>
      <div class="coverbox">
        <div class="coverstage"><video id="cv" src="${LOCAL.get(m.id) ?? `/api/media/${m.id}`}" muted playsinline preload="auto"></video><span class="cvwait">${T("Loading…")}</span><img id="cvimg" class="hide" alt=""></div>
        <div class="coverside">
          <div class="seg sm" role="tablist"><button class="on" data-cvmode="frame" role="tab">${T("A frame of the video")}</button><button data-cvmode="upload" role="tab">${T("Upload an image")}</button></div>
          <div id="cvframe" class="cvpane"><label class="lbl">${T("Slide to pick the moment")}<input type="range" id="cvr" min="0" max="${Math.max(0.1, m.duration || 1)}" step="0.04" value="${at0}"></label><span class="muted small" id="cvt">${mmss(at0)}</span></div>
          <div id="cvupload" class="cvpane hide"><button class="btn b" id="cvpick">${icon(I.upload, "xs")}${T("Pick an image")}</button><p class="muted small">${T("JPG, PNG or WebP. Best in the same shape as the video.")}</p><input type="file" id="cvfile" class="hide" accept="image/jpeg,image/png,image/webp"></div>
          ${removable ? `<button class="link small" id="cvremove">${T("Remove the cover")}</button>` : ""}
        </div>
      </div>`,
    buttons: [{ label: T("Cancel"), value: null }, { label: T("Use this cover"), kind: "a", run: async (veil) => {
      try {
        if (mode === "upload") {
          if (!picked) { say(T("Pick an image."), "bad"); return false; }
          const up = await upload(await asCover(picked));
          return { id: up.id, at: null };
        }
        const vid = veil.querySelector("#cv"), ready = () => vid.readyState >= 2 && !vid.seeking;
        // The buttons are locked while this runs, so wait for the picture instead of sending the person away.
        for (let i = 0; i < 100 && !ready(); i++) await new Promise((res) => setTimeout(res, 200));
        if (vid.readyState < 2 || vid.seeking) { say(T("The picture is still loading. Try again in a moment."), "bad"); return false; }
        const w = Math.min(1080, vid.videoWidth || 1080), h = Math.round(w * (vid.videoHeight || 1920) / (vid.videoWidth || 1080));
        const cv = document.createElement("canvas");
        cv.width = w; cv.height = h;
        cv.getContext("2d").drawImage(vid, 0, 0, w, h);
        const blob = await new Promise((res) => cv.toBlob(res, "image/jpeg", 0.88));
        if (!blob) { say(T("Something went wrong. Try again."), "bad"); return false; }
        const up = await upload(await asCover(new File([blob], "cover.jpg", { type: "image/jpeg" })));
        return { id: up.id, at: +vid.currentTime.toFixed(1) };
      } catch (e) { say(e.message, "bad"); return false; }
    } }],
    onOpen: (veil) => {
      const vid = veil.querySelector("#cv"), img = veil.querySelector("#cvimg"), r = veil.querySelector("#cvr");
      player = vid;
      vid.addEventListener("loadedmetadata", () => { r.max = vid.duration || r.max; vid.currentTime = Math.max(0.05, Math.min(at0, vid.duration || at0)); }, { once: true }); // never exactly 0: some browsers then paint nothing
      const wait = veil.querySelector(".cvwait");
      vid.addEventListener("seeking", () => wait.classList.remove("hide"));
      for (const e of ["loadeddata", "seeked"]) vid.addEventListener(e, () => wait.classList.add("hide"));
      vid.addEventListener("error", () => { wait.textContent = T("This video cannot be shown here. Use Upload an image instead."); wait.classList.remove("hide"); });
      r.addEventListener("input", () => { vid.currentTime = +r.value; veil.querySelector("#cvt").textContent = mmss(+r.value); });
      veil.querySelectorAll("[data-cvmode]").forEach((b) => b.addEventListener("click", () => {
        mode = b.dataset.cvmode;
        veil.querySelectorAll("[data-cvmode]").forEach((x) => x.classList.toggle("on", x === b));
        veil.querySelector("#cvframe").classList.toggle("hide", mode !== "frame");
        veil.querySelector("#cvupload").classList.toggle("hide", mode !== "upload");
        vid.classList.toggle("hide", mode === "upload" && !!picked);
        img.classList.toggle("hide", !(mode === "upload" && picked));
      }));
      veil.querySelector("#cvpick").addEventListener("click", () => veil.querySelector("#cvfile").click());
      veil.querySelector("#cvfile").addEventListener("change", (e) => {
        const f = e.target.files[0];
        if (!f) return;
        if (!/^image\/(jpeg|png|webp)$/.test(f.type)) return say(T("Use a JPG, PNG or WebP picture."), "bad");
        picked = f;
        img.src = URL.createObjectURL(f);
        img.classList.remove("hide"); vid.classList.add("hide");
      });
      veil.querySelector("#cvremove")?.addEventListener("click", () => { removed = true; veil.querySelector("[data-close]").click(); });
    },
  });
  if (player) { player.removeAttribute("src"); player.load(); } // stop downloading once the window is closed
  return removed ? "remove" : v;
}
const coverOpts = () => (CP.cover && CP.media[0]?.mime.startsWith("video") ? { cover: CP.cover.id, coverAt: CP.cover.at } : {});

/** The next free posting time of a channel, worked out here for the "Add to queue" summary. */
function nextFree(ch) {
  const mine = S.posts.filter((p) => p.channel_id === ch.id && ["scheduled", "pending", "sending"].includes(p.status));
  const fixed = new Set(mine.filter((p) => !p.queued && postTime(p)).map(postTime));
  const queued = mine.filter((p) => p.queued && (!CP.post || p.id !== CP.post.id)).length;
  const free = slotsBetween(ch, Date.now() + 60_000, Date.now() + 120 * DAY).filter((t) => !fixed.has(t));
  return (CP.action === "next" ? free[0] : free[queued]) ?? null;
}

function drawFoot() {
  const box = $("cp-foot");
  const chans = chosenChannels();
  const label = {
    queue: T("Add to queue"), next: T("Share next"), now: T("Share now"), schedule: T("Schedule post"), draft: T("Save draft"),
  };
  let primary, info = "";
  if (CP.mode === "idea") primary = CP.post ? T("Save idea") : T("Save idea");
  else if (CP.mode === "edit") primary = CP.action === "draft" ? T("Save draft") : needsApproval() ? T("Send for approval") : T("Save changes");
  else primary = CP.action === "draft" ? T("Save draft") : needsApproval() ? T("Send for approval") : label[CP.action];
  if (CP.mode !== "idea") {
    if (CP.action === "schedule") info = `<div class="when sched"><input type="date" id="cp-date" value="${CP.at ? ymd(CP.at) : ""}" min="${ymd(Date.now())}" aria-label="${T("Date")}"><input type="time" id="cp-time" value="${CP.at ? hhmm(CP.at) : ""}" aria-label="${T("Time")}"><span class="muted small">${esc(TZ.split("/").pop().replace(/_/g, " "))}</span></div>`;
    else if (CP.action === "queue" || CP.action === "next") {
      const parts = chans.map((c) => { const t = nextFree(c); return c.times.length ? `${esc(c.name)}: ${t ? esc(when(t)) : "—"}` : `<span class="warn">${esc(c.name)}: ${T("no posting times")}</span>`; });
      info = `<div class="when muted small">${icon(I.clock, "xs")}<span class="ell">${CP.action === "next" ? T("First in the queue") : T("Next free time")} · ${parts.join(" · ") || "—"}</span></div>`;
    } else if (CP.action === "now") info = `<div class="when muted small">${icon(I.send, "xs")}${T("Goes out right away")}</div>`;
    else if (CP.action === "draft") info = `<div class="when muted small">${icon(I.edit, "xs")}${T("Stays in drafts until you schedule it")}</div>`;
  }
  const errors = CP.mode === "idea" || !started() ? [] : blockers();
  box.innerHTML = `
    ${CP.mode === "idea" ? "" : `<div class="fl">${CP.mode === "new" ? `<button class="btn b" data-cp-save="idea">${icon(I.idea, "xs")}<span class="hide-phone">${T("Save as idea")}</span></button>` : ""}${CP.action === "draft" ? "" : `<button class="btn b" data-cp-save="draft">${T("Save draft")}</button>`}</div>`}
    ${info}
    <span class="grow"></span>
    ${errors.length && CP.action !== "draft" ? `<span class="ferr small">${icon(I.alert, "xs")}${T("{n} to fix", { n: errors.length })}</span>` : ""}
    <div class="split"><button class="btn a" data-cp-save="main" ${CP.uploading.length ? "disabled" : ""}>${esc(primary)}</button>${CP.mode === "idea" ? "" : `<button class="btn a splitbtn" data-cp-when aria-label="${T("Other ways to post")}">${icon(I.down)}</button>`}</div>`;
}

/* ---------- changes ---------- */
function setText(v) {
  CP.dirty = true;
  if (CP.active === "shared") CP.text = v;
  else (CP.custom[CP.active] ??= {}).text = v;
  drawCounts(); drawChecks(); drawPreview(); refreshFootErrors();
}
function refreshFootErrors() { drawFoot(); markChannels(); }
function markChannels() {
  all(".chpill[data-cp-ch]").forEach((b) => { const id = b.dataset.cpCh; b.classList.toggle("bad", CP.channels.includes(id) && started() && problemsOf(id).some((x) => x.level === "error")); });
}
function allChanged() { drawChannels(); drawEditor(); drawOptions(); drawChecks(); drawPreview(); drawFoot(); }

async function addFiles(files) {
  for (const f of files) {
    if (!/^(video\/(mp4|quicktime)|image\/(jpeg|png|webp|gif))$/.test(f.type)) { say(T("Use an MP4 or MOV video, or a JPG, PNG, WebP or GIF picture."), "bad"); continue; }
    if (f.size > 500 * MB) { say(T("That file is over 500 MB."), "bad"); continue; }
    const u = { name: f.name, p: 0 };
    CP.uploading.push(u);
    drawMedia(); drawFoot();
    try {
      const m = await upload(f, (x) => { u.p = x; const ring = all("#cp-media .ring")[CP.uploading.indexOf(u)]; ring?.style.setProperty("--p", Math.round(x * 100)); });
      if (!CP) return;
      CP.media.push(m);
      if (m.mime.startsWith("video")) LOCAL.set(m.id, URL.createObjectURL(f));
      LIBRARY?.unshift(m);
      CP.dirty = true;
    } catch (e) { say(e.message, "bad"); }
    if (!CP) return;
    CP.uploading = CP.uploading.filter((x) => x !== u);
    drawMedia(); drawChecks(); drawPreview(); refreshFootErrors();
  }
}

const LOCAL = new Map(); // videos picked on this device: the cover picker reads them from here, without downloading
let LIBRARY = null; // kept between openings so the library shows at once
async function openLibrary() {
  let media = LIBRARY ?? [];
  const picked = new Set();
  const grid = () => media.length ? media.map((m) => `<button class="libitem ${picked.has(m.id) ? "on" : ""}" data-lib="${m.id}">${m.mime.startsWith("video") ? `${thumbImg(m.id)}<i class="dur">${m.duration ? mmss(m.duration) : ""}</i>` : `<img src="/api/media/${m.id}" alt="" loading="lazy">`}<i class="tick">${icon(I.check)}</i><span class="libdel" data-libdel="${m.id}" title="${T("Delete from the library")}">${icon(I.trash)}</span></button>`).join("")
    : LIBRARY ? `<p class="muted">${T("Nothing here yet. Every file you upload is kept here so you can use it again.")}</p>` : `<p class="muted">${T("Loading…")}</p>`;
  const add = await dialog({
    title: T("Media library"), wide: true,
    body: `<p class="muted small">${T("Pick files to add them to this post.")}</p><div class="libgrid" id="libgrid">${grid()}</div>`,
    buttons: [{ label: T("Cancel"), value: null }, { label: T("Add"), kind: "a", value: true }],
    onOpen: (v) => {
      api("/api/library").then((r) => { LIBRARY = media = r.media; if (v.isConnected) v.querySelector("#libgrid").innerHTML = grid(); }).catch(() => { LIBRARY = media; });
      v.querySelector("#libgrid").addEventListener("click", async (e) => {
        const del = e.target.closest("[data-libdel]");
        if (del) {
          e.stopPropagation();
          if (!(await confirmBox(T("Delete this file?"), T("Posts that already use it keep their copy."), T("Delete")))) return;
          try { await api(`/api/library/${del.dataset.libdel}`, "DELETE"); media.splice(media.findIndex((m) => m.id === del.dataset.libdel), 1); v.querySelector("#libgrid").innerHTML = grid(); } catch (er) { say(er.message, "bad"); }
          return;
        }
        const b = e.target.closest("[data-lib]");
        if (!b) return;
        picked.has(b.dataset.lib) ? picked.delete(b.dataset.lib) : picked.add(b.dataset.lib);
        b.classList.toggle("on", picked.has(b.dataset.lib));
      });
    },
  });
  if (!add || !CP) return;
  for (const id of picked) { const m = media.find((x) => x.id === id); if (m) CP.media.push({ ...m, alt: "" }); }
  CP.dirty = true;
  drawMedia(); drawChecks(); drawPreview(); refreshFootErrors();
}

function insertText(s) {
  const ta = $("cp-text");
  const a = ta.selectionStart ?? ta.value.length, b = ta.selectionEnd ?? ta.value.length;
  const glue = a > 0 && !/\s$/.test(ta.value.slice(0, a)) ? " " : "";
  ta.value = ta.value.slice(0, a) + glue + s + ta.value.slice(b);
  ta.selectionStart = ta.selectionEnd = a + glue.length + s.length;
  ta.focus();
  setText(ta.value);
}

function snippetsMenu(anchor) {
  const list = S.snippets.filter((s) => s.kind === "snippet");
  popMenu(anchor, [
    ...(list.length ? list.map((s) => ({ label: s.name || s.text.slice(0, 30), hint: s.text.slice(0, 60), icon: I.text, run: () => insertText(s.text) })) : [{ label: T("No snippets yet"), icon: I.text, run: () => {} }]),
    { sep: true },
    { label: T("Manage snippets"), icon: I.gear, run: () => { closeComposer(true); go("/settings/snippets"); } },
  ]);
}

function tagsMenu(anchor) {
  popMenu(anchor, [
    ...S.tags.map((t) => ({ label: t.name, html: `<i class="swatch" style="background:${t.color}"></i>`, on: CP.tags.includes(t.id), run: () => { CP.tags = CP.tags.includes(t.id) ? CP.tags.filter((x) => x !== t.id) : [...CP.tags, t.id]; CP.dirty = true; drawTagRow(), drawOptions(), drawPreview(); } })),
    ...(S.tags.length ? [{ sep: true }] : []),
    { label: T("New tag…"), icon: I.plus, run: newTagInline },
  ]);
}
async function newTagInline() {
  const name = await dialog({
    title: T("New tag"), body: `<label class="lbl">${T("Name")}<input class="field" id="ntag" maxlength="40" placeholder="${T("e.g. Promo")}"></label>`,
    buttons: [{ label: T("Cancel"), value: null }, { label: T("Create"), kind: "a", run: (v) => v.querySelector("#ntag").value.trim() || false }],
  });
  if (!name) return;
  try {
    const colors = ["#e0795a", "#6a9bd8", "#5fae7b", "#b98ad8", "#d8a03a", "#d86a9b"];
    const { id } = await api("/api/tags", "POST", { name, color: colors[S.tags.length % colors.length] });
    S.tags = (await api("/api/tags")).tags;
    if (CP) { CP.tags.push(id); drawTagRow(), drawOptions(), drawPreview(); }
  } catch (e) { say(e.message, "bad"); }
}

function whenMenu(anchor) {
  const items = [
    { label: T("Add to queue"), hint: T("Next free posting time"), icon: I.list, run: () => setAction("queue"), on: CP.action === "queue" },
    { label: T("Share next"), hint: T("First in the queue"), icon: I.up, run: () => setAction("next"), on: CP.action === "next" },
    { label: T("Share now"), hint: T("Right away"), icon: I.send, run: () => setAction("now"), on: CP.action === "now" },
    { label: T("Schedule for a time…"), hint: T("Pick a date and hour"), icon: I.cal, run: () => setAction("schedule"), on: CP.action === "schedule" },
  ];
  popMenu(anchor, items);
}
function setAction(a) {
  CP.action = a;
  if (a === "schedule" && !CP.at) { const n = parts(Date.now() + 3600_000); CP.at = zoned(n.y, n.m, n.d, n.h, 0); }
  drawFoot(); drawPreview();
}

/* ---------- saving ---------- */
async function saveComposer(kind) {
  if (!CP) return;
  const action = kind === "main" ? (CP.mode === "idea" ? "idea" : CP.action) : kind;
  if (action === "schedule") {
    const d = $("cp-date")?.value, t = $("cp-time")?.value;
    if (!d || !t) return say(T("Pick a date and a time."), "bad");
    CP.at = fromInputs(d, t);
    if (CP.at < Date.now()) return say(T("That time has already passed."), "bad");
  }
  if (action !== "idea" && !CP.channels.length) return say(T("Pick at least one channel."), "bad");
  if (action === "idea" && !CP.text.trim() && !CP.media.length) return say(T("Write something or add a file"), "bad");
  if (!["draft", "idea"].includes(action)) {
    const errs = blockers();
    if (errs.length) {
      const first = errs[0];
      CP.pv = first.id;
      CP.showChecks = true;
      drawChecks(); drawPreview();
      $("cp-checks")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      return say(`${chById(first.id).name}: ${checkText(first.c)}`, "bad");
    }
  }
  const media = CP.media.map((m) => ({ id: m.id, alt: m.alt || "" }));
  const custom = Object.fromEntries(CP.channels.map((id) => [id, { options: { ...optsFor(id), ...coverOpts() }, ...(CP.customOn && CP.custom[id]?.text !== undefined ? { text: CP.custom[id].text } : {}) }]));
  const btn = document.querySelector(`[data-cp-save="${kind}"]`);
  const label = btn?.textContent;
  if (btn) { btn.disabled = true; btn.textContent = action === "now" ? T("Sending now…") : T("Saving…"); }
  let slow; // never leave the window stuck: after 25 s, show the calendar, where the post can be checked
  const inTime = (p) => Promise.race([p, new Promise((_, no) => { slow = setTimeout(() => no({ code: "slow" }), 25_000); })]).finally(() => clearTimeout(slow));
  try {
    let r;
    if (CP.post) {
      const id = CP.post.channel_id;
      r = await inTime(api(`/api/posts/${CP.post.id}`, "PUT", { text: id ? textFor(id) : CP.text, options: id ? { ...optsFor(id), ...coverOpts() } : coverOpts(), media, tags: CP.tags, action: action === "idea" ? "idea" : action, publishAt: CP.at }));
    } else {
      r = await inTime(api("/api/posts", "POST", { channels: action === "idea" ? [] : CP.channels, text: CP.text, options: coverOpts(), custom, repostOf: CP.repostOf, media, tags: CP.tags, action, publishAt: CP.at, ideaId: CP.ideaId }));
      if (action !== "idea") localStorage.setItem("sh_last_channels", JSON.stringify(CP.channels));
    }
    const n = r.ids?.length ?? 1;
    closeComposer(true);
    await load();
    const posted = (r.ids ?? [CP?.post?.id]).map((id) => S.posts.find((p) => p.id === id)).filter(Boolean);
    const first = posted.map(postTime).filter(Boolean).sort()[0];
    const msg = r.status === "pending" ? T("Sent for approval. An admin will check it.")
      : action === "idea" ? T("Idea saved.") : action === "draft" ? T("Saved in drafts.") : action === "now" ? T("Sending now…")
      : first ? (n > 1 ? T("{n} posts planned. First one {when}.", { n, when: when(first) }) : T("Planned for {when}.", { when: when(first) })) : T("Saved.");
    say(msg, "ok");
    if (action === "now") setTimeout(load, 1500);
  } catch (e) {
    if (e.code === "slow") { closeComposer(true); await load(); return say(T("This is taking long. Check the calendar before sending it again."), "bad"); }
    if (btn) { btn.disabled = false; btn.textContent = label; }
    if (e.code === "rules" && e.vars?.problems?.length) { const p = e.vars.problems[0]; say(`${chById(p.channel)?.name}: ${checkText(p)}`, "bad"); }
    else say(e.message, "bad");
  }
}

/* ---------- wiring ---------- */
document.addEventListener("input", (e) => {
  if (!CP) return;
  if (e.target.id === "cp-text") return setText(e.target.value);
  const o = e.target.closest("[data-cp-opt]");
  if (o) { optsFor(o.dataset.ch)[o.dataset.cpOpt] = o.value;
    if (o.dataset.cpOpt === "firstComment" && !o.value) delete optsFor(o.dataset.ch).firstComment; // emptied: back to automatic
    CP.dirty = true; drawChecks(); drawPreview(); refreshFootErrors(); }
});
document.addEventListener("change", (e) => {
  if (!CP) return;
  if (e.target.id === "cp-file") { addFiles([...e.target.files]); e.target.value = ""; }
  if (e.target.id === "cp-date" || e.target.id === "cp-time") { const d = $("cp-date").value, t = $("cp-time").value; if (d && t) CP.at = fromInputs(d, t); }
});
document.addEventListener("click", async (e) => {
  if (!CP) return;
  const t = e.target;
  if (t === $("composer")) return closeComposer();
  if (!t.closest("#composer")) return;
  if (t.closest("[data-cp-close]")) return closeComposer();
  const ch = t.closest("[data-cp-ch]");
  if (ch) {
    const id = ch.dataset.cpCh;
    CP.channels = CP.channels.includes(id) ? CP.channels.filter((x) => x !== id) : [...CP.channels, id];
    if (CP.channels.includes(id)) CP.pv = id;
    CP.dirty = true;
    return allChanged();
  }
  const g = t.closest("[data-cp-group]");
  if (g) { CP.channels = [...new Set([...CP.channels, ...(S.groups.find((x) => x.id === g.dataset.cpGroup)?.channels ?? [])])].filter(chById); return allChanged(); }
  if (t.closest("[data-cp-allch]")) { CP.channels = CP.channels.length === S.channels.length ? [] : S.channels.map((c) => c.id); return allChanged(); }
  const tab = t.closest("[data-cp-tab]");
  if (tab) { CP.active = tab.dataset.cpTab; if (CP.active !== "shared") CP.pv = CP.active; drawEditor(); drawPreview(); return $("cp-text").focus(); }
  if (t.closest("[data-cp-custom]")) { CP.customOn = !CP.customOn; if (!CP.customOn) CP.active = "shared"; drawEditor(); drawChecks(); drawPreview(); return drawFoot(); }
  const reset = t.closest("[data-cp-reset]");
  if (reset) { delete CP.custom[reset.dataset.cpReset].text; drawEditor(); drawChecks(); drawPreview(); return drawFoot(); }
  if (t.closest("[data-cp-cover]")) return openCover();
  if (t.closest("[data-cp-upload]")) return $("cp-file").click();
  if (t.closest("[data-cp-library]")) return openLibrary();
  if (t.closest("[data-cp-snippets]")) { e.stopPropagation(); return snippetsMenu(t.closest("[data-cp-snippets]")); }
  if (t.closest("[data-cp-tags]")) { e.stopPropagation(); return tagsMenu(t.closest("[data-cp-tags]")); }
  const untag = t.closest("[data-cp-untag]");
  if (untag) { CP.tags = CP.tags.filter((x) => x !== untag.dataset.cpUntag); return drawTagRow(), drawOptions(), drawPreview(); }
  const rm = t.closest("[data-cp-rm]");
  if (rm) { CP.media.splice(+rm.dataset.cpRm, 1); if (!CP.media[0]?.mime.startsWith("video")) CP.cover = null; CP.dirty = true; drawMedia(); drawChecks(); drawPreview(); return refreshFootErrors(); }
  const left = t.closest("[data-cp-left]");
  if (left) { const i = +left.dataset.cpLeft; [CP.media[i - 1], CP.media[i]] = [CP.media[i], CP.media[i - 1]]; drawMedia(); return drawPreview(); }
  const alt = t.closest("[data-cp-alt]");
  if (alt) {
    const m = CP.media[+alt.dataset.cpAlt];
    const v = await dialog({ title: T("Describe this picture"), body: `<p class="muted small">${T("Read aloud to people who can't see it (alt text). Used by networks that support it.")}</p><textarea class="field" id="alttext" maxlength="1000" rows="4">${esc(m.alt)}</textarea>`, buttons: [{ label: T("Cancel"), value: null }, { label: T("Save"), kind: "a", run: (veil) => veil.querySelector("#alttext").value }] });
    if (v !== null && v !== undefined) { m.alt = v.trim(); drawMedia(); }
    return;
  }
  const seen = t.closest("[data-cp-privacy]");
  if (seen) { optsFor(seen.dataset.cpPrivacy).privacy = seen.dataset.v; CP.dirty = true; return drawOptions(); }
  const fmtb = t.closest("[data-cp-format]");
  if (fmtb) { optsFor(fmtb.dataset.cpFormat).format = fmtb.dataset.f; CP.pv = fmtb.dataset.cpFormat; drawOptions(); drawCounts(); drawChecks(); drawPreview(); return refreshFootErrors(); }
  const pv = t.closest("[data-cp-pv]");
  if (pv) { CP.pv = pv.dataset.cpPv; return drawPreview(); }
  if (t.closest("[data-cp-when]")) { e.stopPropagation(); return whenMenu(t.closest("[data-cp-when]")); }
  const sv = t.closest("[data-cp-save]");
  if (sv) return saveComposer(sv.dataset.cpSave);
});
document.addEventListener("keydown", (e) => {
  if (!CP) return;
  if (e.key === "Escape" && !document.querySelector(".dialog-veil,.menu")) closeComposer();
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) saveComposer("main");
});
document.addEventListener("dragover", (e) => { if (CP && e.target.closest?.("#composer") && e.dataTransfer?.types?.includes("Files")) { e.preventDefault(); $("cp-drop")?.classList.add("drop"); } });
document.addEventListener("dragleave", (e) => { if (CP && !e.relatedTarget?.closest?.("#cp-drop")) $("cp-drop")?.classList.remove("drop"); });
document.addEventListener("drop", (e) => {
  if (!CP || !e.target.closest?.("#composer")) return;
  e.preventDefault();
  $("cp-drop")?.classList.remove("drop");
  if (e.dataTransfer.files.length) addFiles([...e.dataTransfer.files]);
});
document.addEventListener("paste", (e) => {
  if (!CP || !e.clipboardData?.files?.length) return;
  e.preventDefault();
  addFiles([...e.clipboardData.files]);
});

/* Play and pause any video with a play button (composer thumbnails, preview, post window). */
document.addEventListener("click", (e) => {
  const box = e.target.closest(".vp");
  if (!box || !(e.target.closest("[data-vp]") || e.target.tagName === "VIDEO")) return;
  e.stopPropagation();
  const v = box.querySelector("video");
  if (v.paused) { all("video").forEach((x) => x !== v && x.pause()); v.play().catch(() => {}); } else v.pause();
}, true);
for (const ev of ["play", "pause", "ended"]) document.addEventListener(ev, (e) => {
  const box = e.target.closest?.(".vp");
  if (!box) return;
  box.classList.toggle("playing", !e.target.paused);
  box.querySelector("[data-vp]")?.setAttribute("aria-label", e.target.paused ? T("Play") : T("Pause"));
}, true);
document.addEventListener("timeupdate", (e) => {
  const bar = e.target.closest?.(".vp")?.querySelector(".vp-bar>i");
  if (bar && e.target.duration) bar.style.width = (e.target.currentTime / e.target.duration) * 100 + "%";
}, true);
