/* The calendar: week (days across from Monday, hours down), month, and the list / queue. Plus the window for one post. */
const STATUS = { idea: "Idea", draft: "Draft", pending: "Awaiting approval", scheduled: "Scheduled", sending: "Sending…", published: "Published", failed: "Failed" };
const VIEWS = ["week", "hours", "month", "list"];
const VIEW_NAME = { week: "Week", hours: "Hours", month: "Month", list: "List" };
const HOUR = 60; // pixels per hour in the week grid (1 px = 1 minute)
const CARD = 52; // a post's height in the week grid

/* Times in another time zone (a channel's posting times are in its own zone). */
const tzFormats = new Map();
function partsTz(tz, ms) {
  let f = tzFormats.get(tz);
  if (!f) tzFormats.set(tz, (f = new Intl.DateTimeFormat("en-GB", { timeZone: tz, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", weekday: "short", hourCycle: "h23" })));
  const o = {};
  for (const x of f.formatToParts(new Date(ms))) o[x.type] = x.value;
  return { y: +o.year, m: +o.month, d: +o.day, h: +o.hour % 24, min: +o.minute, wd: WD.indexOf(o.weekday) };
}
function zonedTz(tz, y, m, d, h, min) {
  const want = Date.UTC(y, m - 1, d, h, min);
  let t = want;
  for (let i = 0; i < 3; i++) { const p = partsTz(tz, t); t += want - Date.UTC(p.y, p.m - 1, p.d, p.h, p.min); }
  return t;
}
/** A channel's posting times between two moments. */
function slotsBetween(ch, from, to) {
  const out = [];
  if (!ch?.times?.length) return out;
  const p = partsTz(ch.timezone, from - DAY);
  for (let k = 0; k < Math.ceil((to - from) / DAY) + 3; k++) {
    const noon = zonedTz(ch.timezone, p.y, p.m, p.d + k, 12, 0);
    const q = partsTz(ch.timezone, noon);
    for (const t of ch.times) {
      if (!(t.days & (1 << q.wd))) continue;
      const [h, m] = t.time.split(":").map(Number);
      const at = zonedTz(ch.timezone, q.y, q.m, q.d, h, m);
      if (at >= from && at < to) out.push(at);
    }
  }
  return [...new Set(out)].sort((a, b) => a - b);
}

function calView() {
  const v = R.parts[1];
  if (VIEWS.includes(v)) return v;
  return S.user.prefs?.view || "week";
}
const postTime = (p) => p.publish_at && p.publish_at > 1 ? p.publish_at : null;
const editable = (p) => ["scheduled", "pending", "draft"].includes(p.status) && (!needsApproval() || p.author_id === S.user.id);

function statusChip(p) { return `<span class="status s-${p.status}">${T(STATUS[p.status] ?? p.status)}</span>`; }
/** The picture of a post: its chosen cover, else its first photo, else a frame of its video. */
function posterMedia(p) {
  const m = p.media?.[0];
  if (p.options?.cover) return `<img src="/api/media/${esc(p.options.cover)}" alt="" loading="lazy" draggable="false">`;
  if (!m) return "";
  return m.mime.startsWith("video") ? thumbImg(m.id, `loading="lazy" draggable="false"`) : `<img src="/api/media/${m.id}" alt="" loading="lazy" draggable="false">`;
}
function thumbOf(p, cls = "th") {
  const m = p.media?.[0];
  if (!m) return "";
  return `<span class="${cls}">${posterMedia(p)}${m.mime.startsWith("video") ? `<i class="play">${icon(I.play)}</i>` : ""}${p.media.length > 1 ? `<i class="more">+${p.media.length - 1}</i>` : ""}</span>`;
}
/* What kind of post it is, for the chips above the calendar. */
const KINDS = [["all", "Everything"], ["short", "Short video"], ["long", "Long video"], ["photo", "Photos"], ["text", "Text"], ["story", "Story"]];
function kindOf(p) {
  const f = p.options?.format;
  if (f === "story") return "story";
  const m = p.media?.[0];
  if (!m) return "text";
  if (!m.mime.startsWith("video")) return "photo";
  if (f === "reel" || f === "short" || chById(p.channel_id)?.provider === "tiktok") return "short";
  if (f === "video") return "long";
  return (m.width && m.height && m.height > m.width) || (m.duration && m.duration <= 90) ? "short" : "long";
}
/** Posts shown on the calendar: the picked channels, tag and kind. */
const calPosts = () => shownPosts().filter((p) => !S.filter.kind || S.filter.kind === "all" || kindOf(p) === S.filter.kind);
const shownTitle = (p) => (["youtube", "pinterest", "tiktok"].includes(chById(p.channel_id)?.provider) ? p.options?.title : "");
const firstLine = (p) => (shownTitle(p) || p.text || "").split("\n")[0] || T("(no text)");

/* ---------- the page ---------- */
function renderCalendar() {
  const view = calView();
  const a = S.cal.anchor;
  let title;
  if (view === "week") {
    const s = startOfDay(a), e = addDays(s, 6);
    title = parts(s).m === parts(e).m ? `${fmt(s, { day: "numeric" })} – ${fmt(e, { day: "numeric", month: "short" })}` : `${fmt(s, { day: "numeric", month: "short" })} – ${fmt(e, { day: "numeric", month: "short" })}`;
  } else if (view === "hours") {
    const s = weekStart(a), e = addDays(s, 6);
    title = parts(s).m === parts(e).m ? `${fmt(s, { day: "numeric" })} – ${fmt(e, { day: "numeric", month: "long", year: "numeric" })}` : `${fmt(s, { day: "numeric", month: "short" })} – ${fmt(e, { day: "numeric", month: "short", year: "numeric" })}`;
  } else if (view === "month") title = fmt(a, { month: "long", year: "numeric" });
  else title = T("Posts");
  const nav = view === "list" ? "" : `<div class="datenav"><button class="iconbtn" data-shift="-1" aria-label="${T("Previous")}">${icon(I.left)}</button><button class="btn b sm" data-today>${T("Today")}</button><button class="iconbtn" data-shift="1" aria-label="${T("Next")}">${icon(I.right)}</button><span class="range">${esc(title)}</span></div>`;
  const seg = `<div class="seg" role="tablist">${VIEWS.map((v) => `<a href="/calendar/${v}" data-go class="${v === view ? "on" : ""}" role="tab">${T(VIEW_NAME[v])}</a>`).join("")}</div>`;
  const tagSel = S.tags.length && !isPhone() ? `<select class="select sm" id="tagfilter" aria-label="${T("Tag")}"><option value="">${T("All tags")}</option>${S.tags.map((t) => `<option value="${t.id}" ${S.filter.tag === t.id ? "selected" : ""}>${esc(t.name)}</option>`).join("")}</select>` : "";
  const shown = S.filter.channel ? chById(S.filter.channel) : null;
  const group = S.filter.group ? S.groups.find((g) => g.id === S.filter.group) : null;
  const who = shown ? `${esc(shown.name)} · ` : group ? `${esc(group.name)} · ` : "";
  topbar(T("Calendar"), `${nav}${seg}${tagSel}`, S.channels.length ? who + summary() : "");
  const kinds = S.channels.length ? `<div class="kinds" role="toolbar" aria-label="${T("Show")}">${isPhone() && S.channels.length > 1 ? `<select class="select sm phonefilter chipsel" id="phonefilter" aria-label="${T("Channels")}"><option value="">${T("All channels")}</option>${S.channels.map((c) => `<option value="${c.id}" ${S.filter.channel === c.id ? "selected" : ""}>${esc(c.name)} · ${esc(NET_NAME(c.provider))}</option>`).join("")}</select>` : ""}${KINDS.map(([k, l]) => `<button class="chip ${(S.filter.kind || "all") === k ? "on" : ""}" data-kind="${k}" aria-pressed="${(S.filter.kind || "all") === k}">${T(l)}</button>`).join("")}</div>` : "";
  const body = view === "week" ? railView() : view === "hours" ? weekView() : view === "month" ? monthView() : listView();
  $("view").innerHTML = banners() + kinds + body;
  if (view === "week") wireRailDrag();
  if (view === "hours") afterWeek();
  if (view === "month") wireMonthDrag();
}

/** "8 scheduled · next Today 19:15 · 1 didn't post" */
function summary() {
  const list = shownPosts();
  const now = Date.now();
  const coming = list.filter((p) => ["scheduled", "pending", "sending"].includes(p.status) && postTime(p) && postTime(p) >= now).sort((a, b) => postTime(a) - postTime(b));
  const failed = list.filter((p) => p.status === "failed").length;
  const out = [coming.length ? T("{n} scheduled", { n: coming.length }) : T("Nothing scheduled")];
  if (coming[0]) out.push(T("next {when}", { when: `<b>${esc(when(postTime(coming[0])))}</b>` }));
  if (failed) out.push(`<a class="link bad" href="/calendar/list?tab=failed" data-go>${failed === 1 ? T("1 didn't post") : T("{n} didn't post", { n: failed })}</a>`);
  return out.join(" · ");
}

/* ---------- the rail: seven days, posters hanging from hooks ---------- */
const HOOK_D = "M 1041 886 C 1011 823 972 729 946 620 L 858 579 C 882 709 928 827 972 919 C 1009 998 1001 1087 949 1158 C 886 1243 779 1268 681 1236 C 650 1226 618 1213 595 1191 C 457 1057 511 900 513 888 C 524 897 553 925 575 945 C 555 912 541 871 536 825 C 532 788 534 753 540 722 C 484 776 446 848 434 925 L 434 927 C 410 1091 512 1261 671 1312 C 796 1351 932 1309 1010 1203 C 1078 1111 1090 989 1041 886 M 888 189 C 907 189 923 204 923 224 C 923 242 909 257 891 258 C 890 258 889 258 888 258 C 887 258 886 258 886 258 C 868 257 854 242 854 224 C 854 204 869 189 888 189 Z M 921 315 C 922 307 923 298 924 289 C 925 284 925 279 926 274 C 925 279 925 284 924 289 C 947 276 963 252 963 224 C 963 182 929 149 888 149 C 847 149 813 182 813 224 C 813 243 821 261 833 274 M 786 312 C 788 321 798 332 811 338 L 841 352 L 917 388 L 920 389 C 926 392 932 393 937 393 C 947 393 952 389 951 380 L 950 374 C 948 365 938 354 925 348 L 918 345 L 844 310 L 816 297 C 809 294 803 293 798 293 C 789 293 783 297 785 306 L 786 312 M 840 399 L 918 435 L 930 441 C 936 444 942 445 947 445 C 957 445 963 440 961 432 L 960 426 C 958 417 948 406 935 400 L 917 392 L 841 356 L 826 349 C 820 346 814 344 809 344 C 799 344 793 349 795 358 L 796 364 C 798 373 808 384 821 390 L 840 399 M 945 452 L 918 439 L 840 403 L 836 401 C 830 398 824 396 819 396 C 809 396 804 401 805 410 L 806 415 C 808 425 818 435 831 441 L 842 446 L 922 484 L 940 493 C 947 496 953 497 958 497 C 967 497 973 492 971 484 L 970 478 C 968 469 958 458 945 452 M 922 488 L 846 452 C 845 452 843 451 842 451 C 837 449 833 448 829 448 C 820 448 814 453 815 461 L 817 467 C 818 476 829 487 841 493 L 846 495 L 929 534 L 950 544 C 957 547 963 549 968 549 C 977 549 983 544 981 535 L 980 530 C 978 520 968 510 955 504 L 922 488 M 929 539 L 856 504 C 853 503 850 501 846 501 C 844 500 841 500 839 500 C 830 500 824 505 826 513 L 827 519 C 829 528 839 539 852 545 L 852 545 L 938 586 L 960 596 C 967 599 973 601 978 601 C 987 601 993 596 991 587 L 990 581 C 988 572 978 562 965 555 L 929 539";
const HOOK = (on) => `<svg width="16" height="29" viewBox="426 145 649 1186" fill="${on ? "var(--accent)" : "var(--deco)"}" stroke="${on ? "var(--accent)" : "var(--deco)"}" stroke-width="30" aria-hidden="true"><path d="${HOOK_D}"/></svg>`;
function railDays() { const s = startOfDay(S.cal.anchor); return Array.from({ length: 7 }, (_, i) => addDays(s, i)); }
/** One poster. Posts written together for several channels at the same time hang as one poster. */
function poster(group) {
  const p = group[0];
  const k = kindOf(p);
  const t = postTime(p);
  const bad = group.some((x) => x.status === "failed");
  const tagk = k === "long" ? T("Long") : k === "story" ? T("Story") : k === "photo" && p.media.length > 1 ? `1/${p.media.length}` : "";
  const visual = k === "text"
    ? `<span class="words">${esc((shownTitle(p) || p.text || "").slice(0, 150)) || T("(no text)")}</span>`
    : `<span class="pic">${posterMedia(p)}${tagk ? `<span class="tagk">${esc(tagk)}</span>` : ""}${bad ? `<span class="flag">${T("Didn't post · open to retry")}</span>` : ""}</span>`;
  const st = group.every((x) => x.status === "published") ? "published" : bad ? "failed" : group.some((x) => x.status === "pending") ? "pending" : p.status;
  const line2 = st === "published" ? `<small class="ok">${icon(I.check, "xs")}${p.metrics?.views ? T("{n} views", { n: num(group.reduce((a, x) => a + (x.metrics?.views || 0), 0)) }) : T("Published")}</small>`
    : st === "pending" ? `<small class="warn">${T("Awaiting approval")}</small>` : st === "draft" ? `<small>${T("Draft")}</small>` : `<small>${esc(firstLine(p))}</small>`;
  const faces = `<span class="faces">${group.slice(0, 4).map((x) => chAvatar(chById(x.channel_id), "xxs")).join("")}${group.length > 4 ? `<b>+${group.length - 4}</b>` : ""}</span>`;
  const drag = group.every(editable);
  return `<button class="item k-${k} s-${st}" data-post="${p.id}" data-ids="${group.map((x) => x.id).join(",")}" ${drag ? 'draggable="true"' : ""} title="${esc(firstLine(p))}">${visual}<span class="info"><span class="line"><time>${t ? hm(t) : T("Draft")}</time>${faces}</span>${line2}</span></button>`;
}
function groupPosts(list) {
  const m = new Map();
  for (const p of list) { const key = (p.batch_id || p.id) + "@" + (postTime(p) || 0); (m.get(key) ?? m.set(key, []).get(key)).push(p); }
  return [...m.values()];
}
function railView() {
  const days = railDays();
  const now = Date.now();
  const list = calPosts();
  const chans = shownChannels().filter((c) => c.times?.length && !c.paused);
  const h = days.map((d) => {
    const end = addDays(d, 1);
    const mine = list.filter((p) => postTime(p) >= d && postTime(p) < end);
    const free = new Map();
    for (const c of chans) for (const at of slotsBetween(c, Math.max(d, now + 120_000), end)) {
      if (S.posts.some((p) => p.channel_id === c.id && postTime(p) === at && p.status !== "idea")) continue;
      (free.get(at) ?? free.set(at, []).get(at)).push(c.id);
    }
    const items = [...groupPosts(mine).map((g) => [postTime(g[0]), poster(g)]),
      ...[...free].slice(0, 2).map(([at, ids]) => [at, `<button class="slotph" data-slot="${at}" data-slot-chs="${ids.join(",")}" title="${esc(T("Free posting time of {channel}", { channel: ids.map((i) => chById(i)?.name).join(", ") }))}"><b>${hm(at)}</b><span>+ ${T("free slot")}</span></button>`])].sort((a, b) => a[0] - b[0]);
    const n = dayNum(d) - dayNum(now);
    const name = n === 0 ? T("Today") : n === 1 ? T("Tomorrow") : fmt(d, { weekday: "long" });
    return `<section class="day ${n === 0 ? "today" : ""} ${end <= now ? "past" : ""}" data-rday="${d}">
      <div class="dhead"><b>${esc(name)}</b><span>${esc(fmt(d, { day: "numeric", month: "short" }))}</span></div>
      <div class="hook">${HOOK(mine.length)}</div>
      <div class="stack">${items.map((x) => x[1]).join("")}${end > now ? `<button class="addday" data-mnew="${d}">${icon(I.plus, "xs")}${T("Add")}</button>` : ""}</div></section>`;
  }).join("");
  const drafts = calPosts().filter((p) => p.status === "draft" && !postTime(p)).sort((a, b) => b.updated_at - a.updated_at);
  const shelf = drafts.length ? `<div class="shelf"><div class="shelf-h"><b>${T("Drafts")}</b><span class="muted small">${T("Not on the calendar yet. Open one to give it a time.")}</span><a class="link small" href="/calendar/list?tab=drafts" data-go>${T("See all")}</a></div><div class="shelf-row">${groupPosts(drafts.slice(0, 12)).map(poster).join("")}</div></div>` : "";
  return `<div class="boardwrap"><div class="board">${h}</div></div>${shelf}`;
}
/* Drag a poster to another day: it keeps its hour. */
function wireRailDrag() {
  let ids = null;
  all(".board .item[draggable]").forEach((el) => {
    el.addEventListener("dragstart", (e) => { ids = el.dataset.ids.split(","); e.dataTransfer.setData("text/plain", ids[0]); e.dataTransfer.effectAllowed = "move"; el.classList.add("dragging"); });
    el.addEventListener("dragend", () => { el.classList.remove("dragging"); all(".day.drop").forEach((d) => d.classList.remove("drop")); ids = null; });
  });
  all(".board .day").forEach((day) => {
    day.addEventListener("dragover", (e) => { if (ids) { e.preventDefault(); day.classList.add("drop"); } });
    day.addEventListener("dragleave", (e) => { if (!day.contains(e.relatedTarget)) day.classList.remove("drop"); });
    day.addEventListener("drop", async (e) => {
      e.preventDefault();
      day.classList.remove("drop");
      const list = ids || [];
      ids = null;
      const first = S.posts.find((x) => x.id === list[0]);
      if (!first) return;
      const d = parts(+day.dataset.rday), t = parts(postTime(first) ?? Date.now());
      const at = zoned(d.y, d.m, d.d, t.h, t.min);
      for (const id of list) await movePost(id, at);
    });
  });
}

function banners() {
  const out = [];
  if (!S.channels.length) return onboarding();
  if (S.workspace.paused) out.push(`<div class="banner warn">${icon(I.pause)}<span class="grow">${T("Posting is paused for the whole workspace. Nothing goes out until you resume.")}</span>${canManage() ? `<button class="btn sm a" data-resume-ws>${T("Resume")}</button>` : ""}</div>`);
  for (const c of S.channels.filter((c) => c.status === "needs_refresh")) out.push(`<div class="banner bad">${chAvatar(c, "xs")}<span class="grow">${T("{channel} needs refreshing. Its posts can't go out until you reconnect it.", { channel: `<b>${esc(c.name)}</b>` })}</span>${canManage() ? `<button class="btn sm a" data-refresh-ch="${c.id}">${T("Refresh")}</button>` : ""}</div>`);
  const over = S.channels.filter((c) => c.locked);
  if (over.length) out.push(`<div class="banner warn">${icon(I.alert)}<span class="grow">${T("{n} channel(s) are over your plan and do not post.", { n: over.length })}</span><a class="btn sm a" href="/settings/channels" data-go>${T("Choose")}</a></div>`);
  const shown = S.filter.channel ? chById(S.filter.channel) : null;
  if (shown?.paused) out.push(`<div class="banner warn">${icon(I.pause)}<span class="grow">${T("This channel's queue is paused.")}</span><button class="btn sm a" data-pause-ch="${shown.id}" data-paused="0">${T("Resume queue")}</button></div>`);
  return out.join("");
}

function onboarding() {
  return `<div class="welcome">
    <div class="wtext"><h2>${T("Welcome to SudoHook, {name}", { name: esc(S.user.name.split(" ")[0]) })}</h2>
    <p class="muted">${T("Three steps and your first post is on its way.")}</p>
    <ol class="steps">
      <li class="${S.channels.length ? "done" : ""}"><b>${T("Connect a channel")}</b><span>${T("Log in to a network once. SudoHook never sees your password.")}</span>${canManage() ? `<button class="btn a sm" data-connect>${T("Connect channel")}</button>` : `<span class="muted small">${T("Ask an admin of this workspace.")}</span>`}</li>
      <li><b>${T("Choose your posting times")}</b><span>${T("Each channel gets good times for its network. New posts fill the next free one.")}</span></li>
      <li><b>${T("Write your first post")}</b><span>${T("Add it to the queue, pick a time, or share it now.")}</span><button class="btn b sm" data-new>${T("New post")}</button></li>
    </ol>
    ${S.testMode ? `<p class="muted small">${T("Test mode: you can also open a demo workspace full of example posts.")} <button class="link" data-demo>${T("Open the demo")}</button></p>` : ""}</div>
    <div class="wart" aria-hidden="true"><div class="mini-week">${Array.from({ length: 21 }, (_, i) => `<i class="${[2, 5, 9, 12, 16, 19].includes(i) ? "on" : ""}"></i>`).join("")}</div></div></div>`;
}

/* ---------- week ---------- */
function weekDays() {
  const s = weekStart(S.cal.anchor);
  const days = Array.from({ length: 7 }, (_, i) => addDays(s, i));
  if (!isPhone()) return days;
  const pick = S.cal.day ?? (days.findIndex((d) => sameDay(d, Date.now())) + 1 || 1) - 1;
  S.cal.day = Math.max(0, Math.min(6, pick));
  return [days[S.cal.day]];
}

/** Puts posts that overlap side by side. */
function lanes(list) {
  const sorted = [...list].sort((a, b) => a.min - b.min);
  const out = [];
  let group = [], end = -1;
  const flush = () => { const n = Math.max(...group.map((g) => g.lane)) + 1; group.forEach((g) => out.push({ ...g, of: n })); group = []; };
  for (const x of sorted) {
    if (group.length && x.min >= end) flush();
    const used = new Set(group.filter((g) => g.min + CARD > x.min).map((g) => g.lane));
    let lane = 0;
    while (used.has(lane)) lane++;
    group.push({ ...x, lane });
    end = Math.max(end, x.min + CARD);
  }
  if (group.length) flush();
  return out;
}

function weekView() {
  const days = weekDays();
  const now = Date.now();
  const from = days[0], to = addDays(days[days.length - 1], 1);
  const posts = calPosts().filter((p) => postTime(p) && postTime(p) >= from && postTime(p) < to);
  const one = S.filter.channel ? chById(S.filter.channel) : null;
  const slots = one ? slotsBetween(one, Math.max(from, now), to) : [];
  const strip = isPhone() ? `<div class="daystrip">${Array.from({ length: 7 }, (_, i) => { const d = addDays(weekStart(S.cal.anchor), i); return `<button class="${i === S.cal.day ? "on" : ""} ${sameDay(d, now) ? "today" : ""}" data-day="${i}"><small>${esc(fmt(d, { weekday: "short" }))}</small><b>${parts(d).d}</b>${calPosts().some((p) => postTime(p) && sameDay(postTime(p), d)) ? "<i></i>" : ""}</button>`; }).join("")}</div>` : "";
  const head = days.map((d) => `<div class="wk-day ${sameDay(d, now) ? "today" : ""} ${d < startOfDay(now) ? "past" : ""}"><span>${esc(fmt(d, { weekday: "short" }))}</span><b>${parts(d).d}</b></div>`).join("");
  const cols = days.map((d) => {
    const end = addDays(d, 1);
    const mine = posts.filter((p) => postTime(p) >= d && postTime(p) < end).map((p) => ({ p, min: Math.round((postTime(p) - d) / 60000) }));
    const cells = Array.from({ length: 24 }, (_, h) => {
      const at = zoned(parts(d).y, parts(d).m, parts(d).d, h);
      const past = at + 3600_000 <= now;
      return `<button class="cell ${past ? "past" : ""}" data-at="${at}" ${past ? "disabled" : ""} aria-label="${esc(`${T("New post")} ${fmt(at, { weekday: "long", day: "numeric", month: "long" })} ${hourLabel(h)}`)}"><span>${icon(I.plus, "xs")}${hourLabel(h)}</span></button>`;
    }).join("");
    const cards = lanes(mine).map(({ p, min, lane, of }) => {
      const ch = chById(p.channel_id);
      return `<button class="pc s-${p.status}" data-post="${p.id}" ${editable(p) ? 'draggable="true"' : ""} style="top:${min}px;left:calc(${(lane / of) * 100}% + 2px);width:calc(${100 / of}% - 4px)" title="${esc(firstLine(p))}">
        ${chAvatar(ch, "xs")}<span class="pct"><span class="pcl"><b>${hm(postTime(p))}</b>${p.status !== "scheduled" ? `<i class="sdot s-${p.status}" title="${T(STATUS[p.status])}"></i>` : p.queued ? `<i class="qmark" title="${T("In the queue")}">Q</i>` : ""}</span><span class="ell">${esc(firstLine(p))}</span></span>${of < 3 ? thumbOf(p, "pth") : ""}</button>`;
    }).join("");
    const taken = new Set(mine.map((x) => postTime(x.p)));
    const marks = slots.filter((s) => s >= d && s < end && !taken.has(s)).map((s) => `<button class="slot" data-slot="${s}" style="top:${Math.round((s - d) / 60000)}px" title="${T("Free posting time of {channel}", { channel: one.name })}">${icon(I.plus, "xs")}${hm(s)} · ${T("free slot")}</button>`).join("");
    const nowLine = sameDay(d, now) ? `<i class="nowline" style="top:${Math.round((now - d) / 60000)}px"></i>` : "";
    return `<div class="wk-col ${sameDay(d, now) ? "today" : ""}" data-col="${d}">${cells}${marks}${cards}${nowLine}</div>`;
  }).join("");
  const hours = Array.from({ length: 24 }, (_, h) => `<div class="hl"><span>${h ? hourLabel(h) : ""}</span></div>`).join("");
  return `${strip}<div class="week" style="--n:${days.length}">
    <div class="wk-head"><div class="gutter"></div>${head}</div>
    <div class="wk-scroll" id="wkscroll"><div class="wk-grid"><div class="gutter">${hours}</div>${cols}<div class="dropline hide" id="dropline"><span></span></div></div></div></div>`;
}

function afterWeek() {
  const box = $("wkscroll");
  if (!box) return;
  const key = `${S.workspace.id}-${weekStart(S.cal.anchor)}-${isPhone() ? S.cal.day : ""}`;
  if (S.cal.scrolled !== key) {
    S.cal.scrolled = key;
    const days = weekDays();
    const mins = shownPosts().filter((p) => postTime(p) >= days[0] && postTime(p) < addDays(days[days.length - 1], 1)).map((p) => parts(postTime(p)).h);
    const nowH = parts(Date.now()).h;
    const startH = Math.max(0, Math.min(mins.length ? Math.min(...mins) : 8, days.some((d) => sameDay(d, Date.now())) && nowH >= 7 ? nowH - 1 : 8, 8) - 0.5);
    box.scrollTop = S.cal.scrollTop = startH * HOUR;
  } else box.scrollTop = S.cal.scrollTop ?? box.scrollTop;
  box.onscroll = () => { S.cal.scrollTop = box.scrollTop; };
  wireWeekDrag(box);
}

/* Drag a post to another hour or day: it gets that time (snapped to 15 minutes) and leaves the queue. */
let dragId = null;
function wireWeekDrag(box) {
  const line = $("dropline");
  const at = (col, e) => {
    const r = col.getBoundingClientRect();
    const min = Math.max(0, Math.min(1439, Math.round((e.clientY - r.top) / 15) * 15));
    const d = +col.dataset.col;
    const p = parts(d);
    return { ms: zoned(p.y, p.m, p.d, Math.floor(min / 60), min % 60), min, r };
  };
  all(".pc[draggable]", box).forEach((el) => {
    el.addEventListener("dragstart", (e) => { dragId = el.dataset.post; e.dataTransfer.setData("text/plain", dragId); e.dataTransfer.effectAllowed = "move"; el.classList.add("dragging"); });
    el.addEventListener("dragend", () => { el.classList.remove("dragging"); line.classList.add("hide"); dragId = null; });
  });
  all(".wk-col", box).forEach((col) => {
    col.addEventListener("dragover", (e) => {
      if (!dragId) return;
      e.preventDefault();
      const { ms, min, r } = at(col, e);
      const grid = box.querySelector(".wk-grid").getBoundingClientRect();
      line.classList.remove("hide");
      line.classList.toggle("bad", ms < Date.now());
      line.style.top = min + "px";
      line.style.left = r.left - grid.left + "px";
      line.style.width = r.width + "px";
      line.querySelector("span").textContent = hm(ms);
    });
    col.addEventListener("dragleave", (e) => { if (!col.contains(e.relatedTarget)) line.classList.add("hide"); });
    col.addEventListener("drop", async (e) => {
      e.preventDefault();
      line.classList.add("hide");
      const id = dragId || e.dataTransfer.getData("text/plain");
      if (!id) return;
      const { ms } = at(col, e);
      await movePost(id, ms);
    });
  });
}
async function movePost(id, ms) {
  if (ms < Date.now()) return say(T("That time has already passed."), "bad");
  const p = S.posts.find((x) => x.id === id);
  if (p && postTime(p) === ms) return;
  if (p) { p.publish_at = ms; p.queued = false; render(); }
  await attempt(() => api(`/api/posts/${id}/time`, "PATCH", { publishAt: ms }), () => T("Moved to {when}", { when: when(ms) }));
}

/* ---------- month ---------- */
function monthView() {
  const a = parts(S.cal.anchor);
  const first = zoned(a.y, a.m, 1);
  const start = weekStart(first);
  const now = Date.now();
  const posts = calPosts().filter((p) => postTime(p));
  const head = Array.from({ length: 7 }, (_, i) => `<div class="mh-d">${esc(fmt(addDays(start, i), { weekday: isPhone() ? "narrow" : "short" }))}</div>`).join("");
  const cells = Array.from({ length: 42 }, (_, i) => {
    const d = addDays(start, i);
    const end = addDays(d, 1);
    const inMonth = parts(d).m === a.m;
    const list = posts.filter((p) => postTime(p) >= d && postTime(p) < end).sort((x, y) => postTime(x) - postTime(y));
    const max = isPhone() ? 2 : 3;
    const chips = list.slice(0, max).map((p) => `<button class="mchip s-${p.status}" data-post="${p.id}" ${editable(p) ? 'draggable="true"' : ""} title="${esc(firstLine(p))}">${chAvatar(chById(p.channel_id), "xxs")}<b>${hm(postTime(p))}</b><span class="ell">${esc(firstLine(p))}</span></button>`).join("");
    const more = list.length > max ? `<button class="mmore" data-week="${d}">${T("+{n} more", { n: list.length - max })}</button>` : "";
    return `<div class="mcell ${inMonth ? "" : "out"} ${sameDay(d, now) ? "today" : ""} ${end <= now ? "past" : ""}" data-mday="${d}">
      <div class="mnum"><b>${parts(d).d}</b></div><div class="mlist">${chips}${more}</div>${end > now ? `<button class="madd" data-mnew="${d}" aria-label="${T("New post")}">${icon(I.plus, "xs")}</button>` : ""}</div>`;
  }).join("");
  return `<div class="month"><div class="mhead">${head}</div><div class="mgrid">${cells}</div></div>`;
}
function wireMonthDrag() {
  all(".mchip[draggable]").forEach((el) => {
    el.addEventListener("dragstart", (e) => { dragId = el.dataset.post; e.dataTransfer.setData("text/plain", dragId); el.classList.add("dragging"); });
    el.addEventListener("dragend", () => { el.classList.remove("dragging"); all(".mcell.drop").forEach((c) => c.classList.remove("drop")); dragId = null; });
  });
  all(".mcell").forEach((cell) => {
    cell.addEventListener("dragover", (e) => { if (dragId) { e.preventDefault(); cell.classList.add("drop"); } });
    cell.addEventListener("dragleave", (e) => { if (!cell.contains(e.relatedTarget)) cell.classList.remove("drop"); });
    cell.addEventListener("drop", async (e) => {
      e.preventDefault();
      cell.classList.remove("drop");
      const p = S.posts.find((x) => x.id === (dragId || e.dataTransfer.getData("text/plain")));
      if (!p) return;
      const d = parts(+cell.dataset.mday), t = parts(postTime(p) ?? Date.now());
      await movePost(p.id, zoned(d.y, d.m, d.d, t.h, t.min));
    });
  });
}
/** A sensible time when a day is clicked in the month: its first free posting time, else noon (or the next hour today). */
function defaultTimeOn(day) {
  const one = S.filter.channel ? chById(S.filter.channel) : null;
  const free = one ? slotsBetween(one, Math.max(day, Date.now() + 5 * 60_000), addDays(day, 1)) : [];
  if (free.length) return free[0];
  const p = parts(day);
  const noon = zoned(p.y, p.m, p.d, 12);
  if (noon > Date.now()) return noon;
  const n = parts(Date.now() + 3600_000);
  return zoned(n.y, n.m, n.d, n.h, 0);
}

/* ---------- list and queue ---------- */
const TABS = [["queue", "Queue"], ["approval", "Awaiting approval"], ["drafts", "Drafts"], ["sent", "Sent"], ["failed", "Failed"]];
const tabOf = (p) => (p.status === "pending" ? "approval" : p.status === "draft" ? "drafts" : p.status === "published" ? "sent" : p.status === "failed" ? "failed" : ["scheduled", "sending"].includes(p.status) ? "queue" : null);
function listView() {
  const tab = TABS.some((t) => t[0] === R.query.tab) ? R.query.tab : "queue";
  const posts = calPosts();
  const counts = Object.fromEntries(TABS.map(([k]) => [k, posts.filter((p) => tabOf(p) === k || (k === "queue" && p.status === "pending")).length]));
  const tabs = `<div class="tabs">${TABS.map(([k, l]) => `<a href="/calendar/list?tab=${k}" data-go class="${k === tab ? "on" : ""} ${k === "failed" && counts[k] ? "bad" : ""}">${T(l)}${counts[k] ? ` <span class="n">${counts[k]}</span>` : ""}</a>`).join("")}</div>`;
  const one = S.filter.channel ? chById(S.filter.channel) : null;
  let body = "";
  if (tab === "queue") body = one ? queueOf(one, posts) : dayGroups(posts.filter((p) => ["scheduled", "sending", "pending"].includes(p.status)).sort((a, b) => (postTime(a) ?? 9e15) - (postTime(b) ?? 9e15)), T("Nothing scheduled. Write a post and add it to the queue."));
  else {
    const list = posts.filter((p) => tabOf(p) === tab);
    if (tab === "drafts") body = flat(list.sort((a, b) => b.updated_at - a.updated_at), T("No drafts. Save a post as a draft to finish it later."));
    else if (tab === "approval") body = flat(list.sort((a, b) => (postTime(a) ?? 9e15) - (postTime(b) ?? 9e15)), needsApproval() ? T("Nothing waiting. Posts you write wait here until an admin approves them.") : T("Nothing waiting for approval."));
    else if (tab === "sent") body = dayGroups(list.sort((a, b) => (b.published_at ?? 0) - (a.published_at ?? 0)), T("Nothing published yet."), (p) => p.published_at ?? postTime(p));
    else body = flat(list.sort((a, b) => (postTime(b) ?? 0) - (postTime(a) ?? 0)), T("No failed posts. When a network refuses a post, it lands here with the reason."));
  }
  const hint = !one && tab === "queue" && S.channels.length ? `<p class="hint">${icon(I.idea, "xs")} ${isPhone() ? T("Pick one channel in the list above to see its queue with the free posting times, shuffle it or pause it.") : T("Pick one channel on the left to see its queue with the free posting times, shuffle it or pause it.")}</p>` : "";
  return `<div class="listview">${tabs}${hint}${body}</div>`;
}
function flat(list, emptyText) {
  return list.length ? `<div class="plist">${list.map((p) => postItem(p)).join("")}</div>` : `<div class="blank">${icon(I.list)}<p>${emptyText}</p></div>`;
}
function dayGroups(list, emptyText, timeOf = postTime) {
  if (!list.length) return `<div class="blank">${icon(I.cal)}<p>${emptyText}</p><button class="btn a" data-new>${T("New post")}</button></div>`;
  let out = "", last = null;
  for (const p of list) {
    const t = timeOf(p);
    const key = t ? dayNum(t) : "none";
    if (key !== last) { out += `<h3 class="dayh">${t ? esc(dayLabel(t, true)) : T("Waiting for a posting time")}</h3>`; last = key; }
    out += postItem(p);
  }
  return `<div class="plist">${out}</div>`;
}
/** One channel's queue, Buffer style: its posting times for the coming days, filled or free. */
function queueOf(ch, posts) {
  const list = posts.filter((p) => ["scheduled", "sending", "pending"].includes(p.status)).sort((a, b) => (postTime(a) ?? 9e15) - (postTime(b) ?? 9e15));
  const queued = list.filter((p) => p.queued);
  const lastAt = Math.max(Date.now(), ...list.map((p) => postTime(p) ?? 0));
  const slots = slotsBetween(ch, Date.now() + 60_000, Math.max(lastAt + DAY, Date.now() + 7 * DAY)).slice(0, 60);
  const items = [...list.map((p) => ({ t: postTime(p) ?? 9e15, p })), ...slots.filter((s) => !list.some((p) => postTime(p) === s)).map((s) => ({ t: s, slot: s }))].sort((a, b) => a.t - b.t);
  const tools = `<div class="qtools">
    <span class="muted small">${T("{n} in the queue", { n: queued.length })} · ${ch.times.length ? T("{n} posting times", { n: ch.times.length }) : `<span class="warn">${T("no posting times yet")}</span>`}</span>
    <span class="grow"></span>
    <button class="btn b sm" data-shuffle="${ch.id}" ${queued.length < 2 ? "disabled" : ""}>${icon(I.shuffle, "xs")}${T("Shuffle queue")}</button>
    <button class="btn b sm" data-pause-ch="${ch.id}" data-paused="${ch.paused ? 0 : 1}">${icon(ch.paused ? I.play : I.pause, "xs")}${ch.paused ? T("Resume queue") : T("Pause queue")}</button>
    <a class="btn b sm" href="/settings/channels/${ch.id}" data-go>${icon(I.clock, "xs")}${T("Posting times")}</a></div>`;
  if (!items.length) return tools + `<div class="blank">${icon(I.clock)}<p>${T("This channel has no posting times. Add some so the queue knows when to post.")}</p><a class="btn a" href="/settings/channels/${ch.id}" data-go>${T("Add posting times")}</a></div>`;
  let out = "", last = null;
  for (const it of items) {
    const key = it.t < 9e15 ? dayNum(it.t) : "none";
    if (key !== last) { out += `<h3 class="dayh">${it.t < 9e15 ? esc(dayLabel(it.t, true)) : T("Waiting for a posting time")}</h3>`; last = key; }
    if (it.slot) out += `<button class="emptyslot" data-slot="${it.slot}" data-slot-ch="${ch.id}"><b>${hm(it.slot)}</b><span>${T("Free posting time")}</span><span class="grow"></span><span class="addq">${icon(I.plus, "xs")}${T("Add a post")}</span></button>`;
    else out += postItem(it.p, { queue: queued });
  }
  return tools + `<div class="plist">${out}</div>`;
}

/** One post as a card in the list (and in the post window). */
function postItem(p, o = {}) {
  const ch = chById(p.channel_id);
  const t = postTime(p);
  const timeInfo = p.status === "published" ? `${T("Published")} ${when(p.published_at ?? t)}` : t ? `${when(t)}${p.queued ? ` · ${T("from the queue")}` : ""}` : p.queued ? T("Waiting for a posting time") : "";
  const tags = p.tags.map(tagById).filter(Boolean).map((tg) => `<span class="tagchip" style="--c:${tg.color}">${esc(tg.name)}</span>`).join("");
  const media = p.media.length ? `<div class="pmedia">${p.media.slice(0, 4).map((m) => `<span class="th">${m.mime.startsWith("video") ? `${thumbImg(m.id)}<i class="play">${icon(I.play)}</i>` : `<img src="/api/media/${m.id}" alt="${esc(m.alt)}" loading="lazy">`}</span>`).join("")}${p.media.length > 4 ? `<span class="th more">+${p.media.length - 4}</span>` : ""}</div>` : "";
  const m = p.metrics;
  const stats = p.status === "published" && m && (m.views || m.likes || m.comments || m.shares) ? `<div class="pstats">${[["Views", m.views], ["Likes", m.likes], ["Comments", m.comments], ["Shares", m.shares]].filter(([k, v]) => k !== "Views" || v).map(([k, v]) => `<span><b>${num(v)}</b> ${T(k)}</span>`).join("")}</div>` : "";
  const qi = o.queue ? o.queue.findIndex((x) => x.id === p.id) : -1;
  const move = qi >= 0 && o.queue.length > 1 ? `<span class="qmove"><button class="iconbtn sm" data-qmove="${p.id}" data-dir="-1" ${qi === 0 ? "disabled" : ""} aria-label="${T("Move up")}">${icon(I.up)}</button><button class="iconbtn sm" data-qmove="${p.id}" data-dir="1" ${qi === o.queue.length - 1 ? "disabled" : ""} aria-label="${T("Move down")}">${icon(I.down)}</button></span>` : "";
  return `<article class="pitem s-${p.status}" data-open="${p.id}">
    <div class="phead">${chAvatar(ch, "sm")}<div class="grow pwho"><b class="ell">${esc(ch?.name ?? T("Deleted channel"))}</b><small>${esc(NET_NAME(ch?.provider))}${p.options?.format && RL.formatsOf(ch?.provider).length > 1 ? ` · ${esc(T(formatName(p.options.format)))}` : ""}${timeInfo ? ` · ${esc(timeInfo)}` : ""}</small></div>${move}${statusChip(p)}</div>
    <div class="pbody"><div class="grow">${shownTitle(p) ? `<b class="ptitle">${esc(shownTitle(p))}</b>` : ""}<p class="ptext">${esc(p.text) || `<span class="muted">${T("(no text)")}</span>`}</p></div>${media}</div>
    ${p.status === "failed" && p.error ? `<div class="perr">${icon(I.alert, "xs")}<span>${esc(p.error)}</span></div>` : ""}
    ${stats}
    <div class="pfoot">${tags}${p.author_name && p.author_id !== S.user.id ? `<span class="muted small">${T("by {name}", { name: esc(p.author_name) })}</span>` : ""}<span class="grow"></span>${postButtons(p)}</div>
  </article>`;
}
const formatName = (f) => ({ post: "Post", reel: "Reel", story: "Story", short: "Short", video: "Video", photo: "Photos", pin: "Pin" })[f] ?? f;

function postButtons(p) {
  const b = [];
  if (p.status === "pending" && canManage()) b.push(`<button class="btn sm a" data-act="approve" data-id="${p.id}">${icon(I.check, "xs")}${T("Approve")}</button>`, `<button class="btn sm b" data-act="reject" data-id="${p.id}">${T("Send back")}</button>`);
  if (p.status === "failed" && !needsApproval()) b.push(`<button class="btn sm a" data-act="retry" data-id="${p.id}">${icon(I.refresh, "xs")}${T("Try again now")}</button>`);
  if (p.status === "draft") b.push(`<button class="btn sm b" data-act="requeue" data-id="${p.id}">${T("Add to queue")}</button>`);
  if (p.status === "published" && p.external_url) b.push(`<a class="btn sm b" href="${esc(p.external_url)}" target="_blank" rel="noopener">${icon(I.eye, "xs")}${T("View post")}</a>`);
  if (editable(p) || (p.status === "failed" && !needsApproval())) b.push(`<button class="btn sm b" data-act="edit" data-id="${p.id}">${icon(I.edit, "xs")}${T("Edit")}</button>`);
  if (p.status === "published" && !needsApproval()) b.push(`<button class="btn sm b" data-act="fix" data-id="${p.id}">${icon(I.edit, "xs")}${T("Edit")}</button>`);
  if (p.status !== "idea") b.push(`<button class="btn sm b" data-act="reuse" data-id="${p.id}">${icon(I.repost, "xs")}${T("Reuse")}</button>`);
  b.push(`<button class="iconbtn sm" data-act="more" data-id="${p.id}" aria-label="${T("More")}">${icon(I.dots)}</button>`);
  return `<span class="pbtns">${b.join("")}</span>`;
}

function postMenu(anchor, p) {
  const canEdit = editable(p) || (p.status === "failed" && !needsApproval());
  popMenu(anchor, [
    { label: T("Share now"), icon: I.send, run: () => shareNow(p), hide: !["scheduled", "draft", "failed"].includes(p.status) || needsApproval() },
    { label: T("Add to queue"), icon: I.list, run: () => postAction(p, "requeue"), hide: !(canEdit && !p.queued && p.status !== "published") },
    { label: T("Move to drafts"), icon: I.edit, run: () => toDraft(p), hide: !(canEdit && ["scheduled", "pending", "failed"].includes(p.status)) },
    { label: T("Post to another network"), icon: I.send, run: () => reusePost(p) },
    { label: T("Post it again"), icon: I.repost, run: () => postAgain(p), hide: p.status !== "published" },
    { label: T("Duplicate"), icon: I.copy, run: () => postAction(p, "duplicate"), hide: p.status === "published" },
    { sep: true },
    { label: T("Delete on {network}", { network: NET_NAME(chById(p.channel_id)?.provider) }), icon: I.trash, danger: true, run: () => deletePublished(p), hide: !(p.status === "published" && !needsApproval() && chById(p.channel_id)) },
    { label: p.status === "published" ? T("Remove from SudoHook only") : T("Delete"), icon: I.trash, danger: true, run: () => deletePostAsk(p), hide: !(canEdit || p.status === "published" && !needsApproval()) },
  ]);
}
/** Delete a published post on the network (SudoHook keeps it as a draft). Where the network doesn't allow it, send the person to the post. */
async function deletePublished(p) {
  const net = chById(p.channel_id)?.provider, network = NET_NAME(net);
  closeDrawer();
  if (!SH_RULES.CAN_DELETE.includes(net)) {
    await dialog({
      title: T("{network} can't delete posts from here", { network }),
      body: `<p class="muted">${T("{network} doesn't let apps delete a post. Delete it on {network}, then choose “Remove from SudoHook only”.", { network })}</p>${p.external_url ? `<p><a class="link" href="${esc(p.external_url)}" target="_blank" rel="noopener">${T("Open the post")}</a></p>` : ""}`,
      buttons: [{ label: T("Close"), value: false }],
    });
    return;
  }
  let deleted = false;
  const remove = async (veil) => {
    try {
      await api(`/api/posts/${p.id}/delete-published`, "POST", {});
      say(T("Deleted on {network}. The post is in your drafts.", { network }), "ok");
      deleted = true;
      return true;
    } catch (e) { veil.querySelector("#dp-err").textContent = e.message; return false; }
  };
  let again = false;
  await dialog({
    title: T("Delete on {network}?", { network }),
    body: `<p class="muted">${T("The post is deleted on {network}, with its likes and comments. SudoHook keeps it as a draft so you can post it again.", { network })}</p><p class="cxerr" id="dp-err" role="alert"></p>`,
    buttons: [{ label: T("Cancel"), value: false }, { label: T("Delete"), kind: "danger-solid", run: remove }, { label: T("Delete and reschedule"), kind: "a", run: async (veil) => (again = await remove(veil)) }],
  });
  if (deleted) await load().catch(() => {});
  const draft = again && S.posts.find((x) => x.id === p.id);
  if (draft) { await openComposer({ post: draft }); setAction("schedule"); }
}
/** Change a published post. Where the network doesn't allow it, offer a corrected copy instead. */
async function editPublished(p) {
  const ch = chById(p.channel_id), net = ch?.provider, name = NET_NAME(net);
  closeDrawer();
  if (!SH_RULES.CAN_EDIT.includes(net)) {
    const ok = await dialog({
      title: T("{network} can't edit posts", { network: name }),
      body: `<p class="muted">${T("{network} doesn't let apps change a published post. You can post a corrected copy, then delete the old one on {network}.", { network: name })}</p>${p.external_url ? `<p><a class="link" href="${esc(p.external_url)}" target="_blank" rel="noopener">${T("Open the old post")}</a></p>` : ""}`,
      buttons: [{ label: T("Cancel"), value: false }, { label: T("Write a corrected copy"), kind: "a", value: true }],
    });
    if (ok) openComposer({ reuse: p, channels: [p.channel_id] });
    return;
  }
  const titled = net === "youtube" || net === "pinterest";
  const video = p.media?.[0]?.mime.startsWith("video") ? p.media[0] : null;
  const thumbable = net === "youtube" && video;
  const was = p.options?.privacy ?? "public";
  let cover = null, seen = was; // what was picked in this window
  await dialog({
    title: T("Edit published post"), wide: true,
    body: `<p class="muted small">${T("This changes the post on {network} too. The video itself stays as it is.", { network: name })}</p>
      <div class="epost ${thumbable ? "" : "solo"}">
        ${thumbable ? `<div class="epside"><span class="lbl">${T("Thumbnail")}</span>
          <button type="button" class="epthumb" id="ep-cover">${p.options?.cover ? `<img src="/api/media/${esc(p.options.cover)}" alt="">` : thumbImg(video.id)}<span>${icon(I.edit, "xs")}${T("Change")}</span></button></div>` : ""}
        <div class="epform">
          ${titled ? `<label class="lbl">${T("Title")}<input class="field" id="ep-title" maxlength="100" value="${esc(p.options?.title ?? "")}"></label>` : ""}
          <label class="lbl">${T("Text")}<textarea class="field" id="ep-text" rows="4">${esc(p.text ?? "")}</textarea></label>
          ${SH_RULES.CAN_EDIT_COMMENT.includes(net) ? `<label class="lbl">${T("First comment")}<textarea class="field" id="ep-comment" rows="2" maxlength="${SH_RULES.COMMENT_MAX[net] ?? 2000}">${esc(p.options?.posted?.text ?? p.options?.firstComment ?? "")}</textarea></label>` : ""}
          ${net === "youtube" ? `<div class="lbl">${T("Who can see it")}<div class="seg sm" role="group">${[["public", "Public"], ["unlisted", "Unlisted"], ["private", "Private"]].map(([v, l]) => `<button type="button" class="${was === v ? "on" : ""}" data-epv="${v}">${T(l)}</button>`).join("")}</div></div>` : ""}
        </div>
      </div>
      <p class="cxerr" id="ep-err" role="alert"></p>`,
    onOpen: (veil) => {
      veil.querySelectorAll("[data-epv]").forEach((b) => b.addEventListener("click", () => {
        seen = b.dataset.epv;
        veil.querySelectorAll("[data-epv]").forEach((x) => x.classList.toggle("on", x === b));
      }));
      veil.querySelector("#ep-cover")?.addEventListener("click", async (e) => {
        const box = e.currentTarget;
        const v = await pickCover(video, { at0: cover?.at ?? +(p.options?.coverAt ?? 0), title: "Choose thumbnail" });
        if (!v || v === "remove") return;
        cover = v;
        box.querySelector("img").outerHTML = `<img src="/api/media/${esc(v.id)}" alt="">`;
      });
    },
    buttons: [{ label: T("Cancel"), value: false }, { label: T("Save changes"), kind: "a", run: async (veil) => {
      const err = veil.querySelector("#ep-err"); err.textContent = "";
      try {
        const done = await api(`/api/posts/${p.id}/edit-published`, "POST", { cover: cover?.id, privacy: seen !== was ? seen : undefined,
          text: veil.querySelector("#ep-text").value, title: veil.querySelector("#ep-title")?.value, comment: veil.querySelector("#ep-comment")?.value });
        say(T(done.coverLater ? "Post updated. The thumbnail will follow once {network} has processed the video." : "Post updated.", { network: name }), "ok");
        load().catch(() => {}); // the change is saved: close now, refresh behind
        return true;
      } catch (e) { err.textContent = e.message; return false; }
    } }],
  });
}
/** Networks that want a title get the original's, or the first line of the text. */
const reuseTitle = (p) => p.options?.title || String(p.text ?? "").split("\n")[0].slice(0, 100);
/** The same text and files on the other channels, ready to check and send. */
function reusePost(p) {
  const others = S.channels.filter((c) => c.id !== p.channel_id).map((c) => c.id);
  closeDrawer();
  if (!others.length) {
    say(T("Connect a second channel first: then any post can be sent to it."), "bad");
    return canManage() ? openConnect() : null;
  }
  // Preselect only the channels that can take this post as it is (a photo can't go to a video-only network).
  const post = { text: p.text ?? "", title: reuseTitle(p), media: p.media ?? [] };
  const fits = others.filter((id) => !SH_RULES.blocking(SH_RULES.check(chById(id).provider, undefined, post)).length);
  openComposer({ reuse: p, channels: fits.length ? fits : [others[0]] });
}
async function postAction(p, act) {
  const ok = {
    approve: T("Approved. It's scheduled."), reject: T("Sent back to drafts."), retry: T("Trying again now…"), requeue: T("Added to the queue."), duplicate: T("Copy saved in drafts."),
  }[act];
  if (act === "edit") return openComposer({ post: p });
  const r = await attempt(() => api(`/api/posts/${p.id}/${act}`, "POST", {}), ok);
  if (r && act === "duplicate") go("/calendar/list?tab=drafts");
}
async function shareNow(p) {
  const ch = chById(p.channel_id);
  if (!(await confirmBox(T("Share now?"), T("This post goes out on {channel} right away.", { channel: ch?.name ?? "" }), T("Share now"), false))) return;
  if (p.status === "failed") return postAction(p, "retry");
  const body = { text: p.text, options: p.options, media: p.media.map((m) => ({ id: m.id, alt: m.alt })), tags: p.tags, action: "now" };
  await attempt(() => api(`/api/posts/${p.id}`, "PUT", body), T("Sending…"));
  setTimeout(load, 1500);
}
async function toDraft(p) {
  const body = { text: p.text, options: p.options, media: p.media.map((m) => ({ id: m.id, alt: m.alt })), tags: p.tags, action: "draft" };
  await attempt(() => api(`/api/posts/${p.id}`, "PUT", body), T("Moved to drafts."));
}
async function deletePostAsk(p) {
  const text = p.status === "published" ? T("It stays on the network. Only SudoHook's copy and its numbers are removed.") : T("This can't be undone.");
  if (!(await confirmBox(T("Delete this post?"), text, T("Delete")))) return;
  closeDrawer();
  await attempt(() => api(`/api/posts/${p.id}`, "DELETE"), T("Deleted."));
}

/* ---------- the window for one post ---------- */
function openPost(id) {
  const p = S.posts.find((x) => x.id === id);
  if (!p) return;
  if (p.status === "idea") return openComposer({ post: p });
  const ch = chById(p.channel_id);
  const big = p.media[0] ? (p.media[0].mime.startsWith("video") ? `<video src="/api/media/${p.media[0].id}" poster="${thumbUrl(p.media[0].id)}" controls playsinline preload="none"></video>` : `<img src="/api/media/${p.media[0].id}" alt="${esc(p.media[0].alt)}">`) : "";
  const rows = [
    [T("Channel"), `${chAvatar(ch, "xs")} ${esc(ch?.name ?? "")} · ${esc(NET_NAME(ch?.provider))}`],
    [T("Status"), statusChip(p)],
    [p.status === "published" ? T("Published") : T("Time"), postTime(p) || p.published_at ? esc(fmt(p.published_at ?? postTime(p), { weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit", hour12: h12() })) + (p.queued ? ` · ${T("from the queue")}` : "") : T("No time yet")],
    [T("Written by"), esc(p.author_name ?? "—")],
  ];
  $("drawer").innerHTML = `<div class="drawer" role="dialog" aria-modal="true" aria-label="${T("Post")}">
    <div class="dhead"><h3>${T("Post")}</h3><button class="iconbtn" data-close-drawer aria-label="${T("Close")}">${icon(I.x)}</button></div>
    <div class="dscroll">${big ? `<div class="dmedia">${big}</div>` : ""}
      <dl class="facts">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl>
      ${postItem(p)}</div></div>`;
  $("drawer").classList.add("open");
}
function closeDrawer() { $("drawer").classList.remove("open"); all("#drawer video").forEach((v) => v.pause()); }

/* ---------- clicks ---------- */
document.addEventListener("click", async (e) => {
  const t = e.target;
  if (t.closest("[data-close-drawer]") || t === $("drawer")) return closeDrawer();
  const act = t.closest("[data-act]");
  if (act) {
    e.stopPropagation();
    const p = S.posts.find((x) => x.id === act.dataset.id);
    if (!p) return;
    if (act.dataset.act === "more") return postMenu(act, p);
    if (act.dataset.act === "reuse") return reusePost(p);
    if (act.dataset.act === "fix") return editPublished(p);
    if (act.dataset.act === "edit") { closeDrawer(); return openComposer({ post: p }); }
    return postAction(p, act.dataset.act);
  }
  const qm = t.closest("[data-qmove]");
  if (qm) {
    e.stopPropagation();
    const p = S.posts.find((x) => x.id === qm.dataset.qmove);
    const queue = S.posts.filter((x) => x.channel_id === p.channel_id && x.queued && ["scheduled", "pending"].includes(x.status)).sort((a, b) => (postTime(a) ?? 9e15) - (postTime(b) ?? 9e15)).map((x) => x.id);
    const i = queue.indexOf(p.id), j = i + +qm.dataset.dir;
    if (j < 0 || j >= queue.length) return;
    [queue[i], queue[j]] = [queue[j], queue[i]];
    return attempt(() => api(`/api/channels/${p.channel_id}/queue-order`, "POST", { ids: queue }), T("Queue order saved."));
  }
  if (t.closest(".pitem") && t.closest("a,button")) return; // links and buttons inside a card do their own thing
  const open = t.closest("[data-open]");
  if (open && !t.closest("a,button")) return openPost(open.dataset.open);
  const pc = t.closest("[data-post]");
  if (pc) return openPost(pc.dataset.post);
  const cell = t.closest(".cell[data-at]");
  if (cell) return openComposer({ at: +cell.dataset.at, channels: defaultChannels() });
  const slot = t.closest("[data-slot]");
  if (slot) return openComposer({ at: +slot.dataset.slot, channels: slot.dataset.slotCh ? [slot.dataset.slotCh] : slot.dataset.slotChs ? slot.dataset.slotChs.split(",") : defaultChannels() });
  const kind = t.closest("[data-kind]");
  if (kind) { S.filter.kind = kind.dataset.kind; return render(); }
  const mnew = t.closest("[data-mnew]");
  if (mnew) return openComposer({ at: defaultTimeOn(+mnew.dataset.mnew), channels: defaultChannels() });
  const mcell = t.closest(".mcell");
  if (mcell && !t.closest("button")) { const d = +mcell.dataset.mday; S.cal.anchor = weekStart(d); S.cal.day = parts(d).wd; return go("/calendar/week"); }
  const wk = t.closest("[data-week]");
  if (wk) { S.cal.anchor = +wk.dataset.week; S.cal.day = parts(+wk.dataset.week).wd; return go("/calendar/hours"); }
  const sh = t.closest("[data-shift]");
  if (sh) {
    const n = +sh.dataset.shift;
    const v = calView();
    if (v === "month") { const p = parts(S.cal.anchor); S.cal.anchor = zoned(p.y, p.m + n, 1, 12); }
    else if (v === "hours" && isPhone()) { S.cal.day = (S.cal.day ?? 0) + n; if (S.cal.day > 6) { S.cal.anchor = addDays(S.cal.anchor, 7); S.cal.day = 0; } else if (S.cal.day < 0) { S.cal.anchor = addDays(S.cal.anchor, -7); S.cal.day = 6; } }
    else S.cal.anchor = addDays(S.cal.anchor, 7 * n);
    return render();
  }
  if (t.closest("[data-today]")) { S.cal.anchor = Date.now(); S.cal.day = parts(Date.now()).wd; S.cal.scrolled = null; return render(); }
  const ds = t.closest("[data-day]");
  if (ds) { S.cal.day = +ds.dataset.day; return render(); }
  const shuf = t.closest("[data-shuffle]");
  if (shuf) return attempt(() => api(`/api/channels/${shuf.dataset.shuffle}/shuffle`, "POST", {}), T("Queue shuffled."));
  const pause = t.closest("[data-pause-ch]");
  if (pause) { const paused = pause.dataset.paused === "1"; return attempt(() => api(`/api/channels/${pause.dataset.pauseCh}`, "PATCH", { paused }), paused ? T("Queue paused. Nothing goes out on this channel until you resume.") : T("Queue resumed.")); }
  if (t.closest("[data-resume-ws]")) return attempt(() => api("/api/workspace", "PATCH", { paused: false }), T("Posting resumed."));
  const rf = t.closest("[data-refresh-ch]");
  if (rf) return refreshChannel(rf.dataset.refreshCh);
  if (t.closest("[data-demo]")) return openDemo();
});
document.addEventListener("change", (e) => {
  if (e.target.id === "tagfilter") { S.filter.tag = e.target.value || null; render(); }
});
/** Channels a new post starts with: the one or the group picked on the left, or what was used last time. */
function defaultChannels() {
  if (S.filter.channel) return [S.filter.channel];
  if (S.filter.group) return S.groups.find((g) => g.id === S.filter.group)?.channels ?? [];
  return null;
}
async function openDemo() {
  const r = await attempt(() => api("/api/demo", "POST", {}), T("Demo workspace ready."));
  if (r) { S.filter = { channel: null, group: null, tag: null }; S.cal.anchor = Date.now(); go("/calendar/week"); }
}
