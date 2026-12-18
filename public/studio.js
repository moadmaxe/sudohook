/* SudoHook Studio: a catalog of video styles. Nothing is made or stored here: each style gives a full,
 * ready-to-paste prompt for the person's own AI, which makes the video on their computer. */
const ST = { cat: "all", lq: "" };

function renderStudio() {
  if (R.parts[1]) return go("/studio"); // the old order, library and video pages
  renderLibrary();
}

/** The full prompt for one style, in English (every AI follows it), with the person's language and idea. */
function stylePrompt(it, idea) {
  const lang = currentLang() === "fr" ? "French" : "English";
  const how = SH_LIB.MAKERS[it.by].how(it.ref, it);
  return [
    `I want to make a video on my computer with your help, in the style "${it.en}" (made by ${styleMaker(it)}: ${it.page}).`,
    idea?.trim() ? `My idea: ${idea.trim()}` : "First ask me what the video is about, who it is for and how long it should be.",
    "",
    "About the style:",
    how,
    "",
    "How to work:",
    "1. Ask me anything you still need: the idea, length, language, shape (vertical 9:16, square or wide 16:9), voice-over or not, music or not.",
    "2. Check what is installed on my computer. Ask me before installing anything, and never use a paid service without my yes.",
    "3. Write a short script and the scene list, and show them to me before making the video.",
    "4. Make the video, check it plays, and save it as an MP4 in a folder I can find. Tell me where it is.",
    "5. If you are connected to SudoHook, offer to post it for me: send the file with start_upload and finish_upload, then create_post. Ask me for the channels and the time first.",
    "",
    `Talk to me in ${lang}, in short and simple words.`,
  ].join("\n");
}
function copyPrompt(it, idea) {
  const text = stylePrompt(it, idea);
  (navigator.clipboard?.writeText(text) ?? Promise.reject()).then(() => say(T("Prompt copied. Paste it into your AI."), "ok"), () => {
    dialog({ title: T("Copy the prompt"), body: `<p class="muted small">${T("Your browser blocked copying. The text is selected: copy it, then paste it into your AI.")}</p><textarea class="field" id="stfull" rows="12" readonly>${esc(text)}</textarea>`, buttons: [{ label: T("Close"), value: null }] });
    setTimeout(() => { const t = $("stfull"); t?.focus(); t?.select(); }, 50);
  });
}
/** Three plain steps for people who don't know what their AI can do yet. */
function stHow() {
  const step = (n, title, text) => `<li><span class="num">${n}</span><b>${title}</b><p class="muted">${text}</p></li>`;
  return `<section class="sthow">
    <ol class="ststeps3">
      ${step(1, T("Pick a style"), T("Point at a picture to watch it, click it to see it big."))}
      ${step(2, T("Copy its prompt"), T("Add your idea if you want, then click Copy the prompt."))}
      ${step(3, T("Paste it into your AI"), T("Claude, ChatGPT, Cursor… It makes the video on your computer, step by step, with you."))}
    </ol>
    <p class="muted small">${T("Your AI can also post the video for you.")} <a class="link" href="/ai" data-go>${T("Connect your AI")}</a></p>
  </section>`;
}

/* ---------- the style library ---------- */
const styleName = (it) => (currentLang() === "fr" ? it.fr : it.en);
const styleMaker = (it) => it.maker ?? SH_LIB.MAKERS[it.by].name;
/** In plain words: is it free? The licence and the maker's name are in the preview window. */
const styleTerms = (it) => (it.paid ? T("Paid service needed") : SH_LIB.MAKERS[it.by].terms === "small" ? T("Free for small teams") : T("Free to use"));
const catName = (id) => styleName(SH_LIB.CATS.find((c) => c.id === id) ?? { en: "All styles", fr: "Tous les styles" });
const styleCats = (it) => SH_LIB.CATS.filter((c) => SH_LIB.inCat(it, c.id));
// Words people search with that are not in the names.
const CAT_WORDS = { comedy: "funny humor meme joke sketch drôle marrant blague rire", long: "youtube long documentary documentaire", "3d": "blender three", explain: "explainer tutorial tuto 2d", story: "cartoon anime dessin animé histoire", edit: "montage footage clips", short: "reel tiktok shorts vertical", promo: "ad pub product produit", audio: "music musique podcast song chanson", doc: "map carte documentary documentaire", title: "text texte typography captions" };
const styleText = (it) => [it.en, it.fr, styleMaker(it), ...styleCats(it).flatMap((c) => [c.en, c.fr, CAT_WORDS[c.id] ?? ""])].join(" ").toLowerCase();
/** A clip is a video, or an animated picture. */
const stAnimated = (it) => it.kind === "gif" || it.kind === "webp";
/** The maker's picture over a soft blur of itself (tall pictures fill the frame); the clip plays on top when asked. All from the maker's site. */
function styleMedia(it, play) {
  const crop = SH_LIB.CROP[it.id]?.split(" ");
  const pic = it.img ? `<img class="still ${crop ? "crop" : ""}" src="${esc(it.img)}" alt="" loading="lazy" referrerpolicy="no-referrer" ${crop ? `style="--pos:${crop[0]} ${crop[1]};--zoom:${crop[2]}"` : ""}>`
    : `<video class="still" src="${esc(it.video)}#t=1.5" preload="metadata" muted playsinline></video>`;
  const blur = it.img && !crop ? `<img class="blur" src="${esc(it.img)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : "";
  return `<span class="stylemedia" ${play && it.video ? `data-play="${it.id}"` : ""}>${blur}${pic}${play && it.video ? `<span class="playbadge">${icon(I.play, "xs")}</span>` : ""}</span>`;
}
function styleCard(it) {
  return `<button type="button" class="stylecard" data-st="style" data-id="${it.id}" aria-label="${esc(styleName(it))}">
    ${styleMedia(it, true)}
    <span class="styleinfo"><b class="ell">${esc(styleName(it))}</b><small class="ell">${esc(catName(it.cat))} · ${styleTerms(it)}</small></span></button>`;
}
const styleGrid = (list, cls = "") => `<div class="stylegrid ${cls}">${list.map(styleCard).join("")}</div>`;
function renderLibrary() {
  topbar(T("Video styles"), "", T("Ready-made prompts to make videos with your own AI, on your own computer."));
  const key = `${ST.cat} ${currentLang()}`;
  if ($("stlib")?.dataset.key === key) return; // drawn already: don't cut a playing preview
  const cats = [{ id: "all", en: "All styles", fr: "Tous les styles" }, ...SH_LIB.CATS];
  const n = (id) => SH_LIB.ITEMS.filter((it) => SH_LIB.inCat(it, id)).length;
  $("view").innerHTML = `<div id="stlib" data-key="${esc(key)}">
    <nav class="libcats" aria-label="${T("Categories")}">${cats.map((c) => `<button type="button" class="${ST.cat === c.id ? "on" : ""}" data-st="cat" data-id="${c.id}" aria-current="${ST.cat === c.id}"><span>${esc(styleName(c))}</span><small>${n(c.id)}</small></button>`).join("")}</nav>
    <div class="libmain">
      <label class="searchbox big">${icon(I.search)}<input id="libq" type="search" value="${esc(ST.lq)}" placeholder="${T("Search {n} styles: funny, anime, map, 3D…", { n: SH_LIB.ITEMS.length })}" aria-label="${T("Search styles")}"></label>
      <div id="libbody"></div>
      <p class="muted small stylenote">${T("Previews are played from their makers' own sites and belong to them. Your AI makes the video on your computer with the maker's free tool: nothing is made or stored on SudoHook.")}</p>
    </div></div>`;
  $("libq").oninput = (e) => { ST.lq = e.target.value; drawLibBody(); };
  drawLibBody();
}
function drawLibBody() {
  stopPreview();
  const box = $("libbody"), q = ST.lq.trim().toLowerCase();
  const order = ST.cat === "all" && !q ? stHow() : "";
  if (q) {
    const words = q.split(/\s+/);
    const hits = SH_LIB.sorted(SH_LIB.ITEMS.filter((it) => { const t = styleText(it); return words.every((w) => t.includes(w)); }));
    box.innerHTML = `${order}<div class="libhead"><h2>${T("Results")}</h2><span class="muted">${hits.length}</span></div>${hits.length ? styleGrid(hits)
      : `<div class="blank">${icon(I.search)}<p class="muted">${T("No style matches. Try another word.")}</p><button class="btn b sm" data-st="clearlib">${T("Show all styles")}</button></div>`}`;
    return;
  }
  if (ST.cat === "all") {
    const feat = SH_LIB.FEATURED.map(SH_LIB.get).filter(Boolean);
    box.innerHTML = `${order}<section class="libshelf"><div class="libhead"><h2>${T("Popular picks")}</h2><span class="muted small hide-phone">${T("Point at a picture to watch it. Click it to see it big.")}</span><span class="muted small show-phone">${T("Tap a picture to watch it.")}</span></div>${styleGrid(feat, "feat")}</section>
      ${SH_LIB.CATS.map((c) => { const list = SH_LIB.sorted(SH_LIB.ITEMS.filter((it) => SH_LIB.inCat(it, c.id) && !SH_LIB.FEATURED.includes(it.id))); return `<section class="libshelf">
        <div class="libhead"><h2>${esc(styleName(c))}</h2><button type="button" class="link" data-st="cat" data-id="${c.id}">${T("See all {n}", { n: SH_LIB.ITEMS.filter((it) => SH_LIB.inCat(it, c.id)).length })}${icon(I.right, "xs")}</button></div>
        ${styleGrid(list.slice(0, 4))}</section>`; }).join("")}`;
    stAutoplay(box.querySelector(".stylegrid.feat"));
    return;
  }
  const list = SH_LIB.sorted(SH_LIB.ITEMS.filter((it) => SH_LIB.inCat(it, ST.cat)));
  box.innerHTML = `${order}<div class="libhead"><h2>${esc(catName(ST.cat))}</h2><span class="muted">${list.length}</span></div>${styleGrid(list)}`;
}
/** The big preview: the clip, what it is in plain words, and the button to use it. */
function openStyle(id) {
  const it = SH_LIB.get(id);
  if (!it) return;
  stopPreview();
  const media = it.video ? (stAnimated(it) ? `<img src="${esc(it.video)}" alt="" referrerpolicy="no-referrer">`
    : `<video src="${esc(it.video)}" ${it.img ? `poster="${esc(it.img)}"` : ""} autoplay muted loop playsinline controls></video>`) : `<img src="${esc(it.img)}" alt="" referrerpolicy="no-referrer">`;
  const who = it.by === "gh" ? T("A community skill by {who}, free and open source ({lic} licence). Your AI reads its instructions before using it.", { who: `<b>${esc(styleMaker(it))}</b>`, lic: esc(it.lic) })
    : it.by === "rm" ? T("An official {tool} template. Free for people and teams of up to 3; bigger companies need a Remotion licence.", { tool: "<b>Remotion</b>" })
    : T("An official {tool} style, free to use.", { tool: `<b>${esc(styleMaker(it))}</b>` });
  return dialog({
    title: styleName(it), wide: true,
    body: `<div class="stylebig">${media}</div>
      <div class="styledesc"><div class="row wrap">${styleCats(it).map((c) => `<span class="stchip">${esc(styleName(c))}</span>`).join("")}${!it.video ? `<span class="stchip">${T("Picture only")}</span>` : ""}</div>
        <p>${who}</p>
        ${it.paid ? `<div class="banner warn">${icon(I.alert)}<span class="grow">${T("This style uses a paid service. Your AI will ask you before using it.")}</span></div>` : ""}
        <label class="flabel" for="stidea">${T("Your idea (optional)")}</label>
        <textarea class="field" id="stidea" rows="2" maxlength="600" placeholder="${T("Example: 3 tips to save money on groceries, for students, 30 seconds")}"></textarea>
        <p class="muted small">${T("The prompt tells your AI which free tool to use and asks it to check with you before anything paid. Paste it into Claude, ChatGPT, Cursor… on your computer.")} <a class="link" href="${esc(it.page)}" target="_blank" rel="noopener noreferrer">${T("Maker's page")}</a></p></div>`,
    buttons: [{ label: T("Close"), value: null }, { label: T("Copy the prompt"), kind: "a", run: (v) => { copyPrompt(it, v.querySelector("#stidea")?.value); return false; } }],
  });
}
let stPlaying = null;
const stMotion = () => !matchMedia("(prefers-reduced-motion:reduce)").matches;
function stopPreview() {
  if (!stPlaying) return;
  if (!stPlaying.auto) { stPlaying.clip.remove(); stPlaying.box.classList.remove("playing"); }
  stPlaying = null;
}
function stClip(box) {
  const it = SH_LIB.get(box.dataset.play);
  const clip = document.createElement(stAnimated(it) ? "img" : "video");
  if (stAnimated(it)) Object.assign(clip, { alt: "", referrerPolicy: "no-referrer", src: it.video });
  else Object.assign(clip, { muted: true, loop: true, playsInline: true, autoplay: true, src: it.video });
  clip.className = "preview";
  clip.onerror = () => { clip.remove(); box.classList.remove("playing"); };
  box.appendChild(clip);
  box.classList.add("playing");
  clip.play?.().catch(() => {});
  return clip;
}
function playPreview(box) {
  if (stPlaying?.box === box || box.classList.contains("playing")) return;
  stopPreview();
  stPlaying = { box, clip: stClip(box) };
}
/** The popular picks play by themselves on a computer, so the page is alive at first sight. */
function stAutoplay(grid) {
  if (!grid || !matchMedia("(hover:hover) and (min-width:761px)").matches || !stMotion()) return;
  all("[data-play]", grid).forEach((b) => stClip(b));
}
// A mouse plays by pointing; a click (or a tap) opens the big preview.
const stMouse = () => matchMedia("(hover:hover)").matches;
document.addEventListener("pointerover", (e) => { const b = e.target.closest?.("[data-play]"); if (b && stMouse() && stMotion()) playPreview(b); });
document.addEventListener("pointerout", (e) => { const b = e.target.closest?.("[data-play]"); if (b && stMouse() && !b.contains(e.relatedTarget) && stPlaying?.box === b) stopPreview(); });

document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-st]");
  if (!el || R.parts[0] !== "studio") return;
  const act = el.dataset.st, id = el.dataset.id;
  if (act === "cat") { stopPreview(); ST.cat = id; ST.lq = ""; renderLibrary(); return $("main")?.scrollTo?.(0, 0); }
  if (act === "style") return openStyle(id);
  if (act === "clearlib") { ST.lq = ""; $("libq").value = ""; return drawLibBody(); }
});
