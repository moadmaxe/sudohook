/**
 * The demo workspace (test mode only): a made-up bakery, "Fern & Fable", with channels, a week of posts, numbers,
 * comments, a teammate waiting for approval, a failed post and a channel that needs refreshing. It is its own
 * workspace, never mixed with real data, and can be deleted like any other.
 */
import { seal } from "./crypto";
import { issueForDemo } from "./practice";
import { partsIn, zonedIn } from "./time";
import { reflow } from "./queue";
import { uid } from "./util";
import type { Env, User } from "./types";

const DAY = 86400_000;
const L = (lang: string, en: string, fr: string) => (lang === "fr" ? fr : en);

const FILES: Record<string, [string, string, number, number, number?]> = {
  sourdough: ["sourdough.jpg", "image/jpeg", 1080, 1350], croissants: ["croissants.jpg", "image/jpeg", 1080, 1350],
  cinnamon: ["cinnamon.jpg", "image/jpeg", 1080, 1080], baguettes: ["baguettes.jpg", "image/jpeg", 1080, 1350],
  cake: ["cake.jpg", "image/jpeg", 1080, 1080], coffee: ["coffee.jpg", "image/jpeg", 1080, 1350],
  bakers: ["bakers.jpg", "image/jpeg", 1080, 1350], pin: ["holiday_pin.jpg", "image/jpeg", 1000, 1500],
  story: ["story.jpg", "image/jpeg", 1080, 1920], reel: ["reel.mp4", "video/mp4", 720, 1280, 12], kitchen: ["kitchen.mp4", "video/mp4", 1280, 720, 20],
};

export async function makeDemo(env: Env, user: User, origin: string) {
  const db = env.DB;
  const lang = user.lang;
  const tz = user.timezone || "Europe/Paris";
  const now = Date.now();
  const ws = uid();

  // Two made-up teammates (they can't log in: no password works for them).
  const mates: Record<string, string> = {};
  for (const [key, name, email] of [["sam", "Sam Rivera", "sam.rivera@demo.invalid"], ["ana", "Ana Costa", "ana.costa@demo.invalid"]]) {
    const old = await db.prepare(`SELECT id FROM users WHERE email=?`).bind(email).first<{ id: string }>();
    mates[key] = old?.id ?? uid();
    if (!old) await db.prepare(`INSERT INTO users (id, email, name, pass, lang, timezone, created_at) VALUES (?,?,?,?,?,?,?)`).bind(mates[key], email, name, "disabled$0$00$00", lang, tz, now).run();
  }
  await db.batch([
    db.prepare(`INSERT INTO workspaces (id, name, plan, owner_id, timezone, demo, created_at) VALUES (?,?,?,?,?,1,?)`).bind(ws, L(lang, "Fern & Fable Bakery (demo)", "Boulangerie Fern & Fable (démo)"), "team", user.id, tz, now),
    db.prepare(`INSERT INTO members (workspace_id, user_id, role, created_at) VALUES (?,?,?,?)`).bind(ws, user.id, "owner", now),
    db.prepare(`INSERT INTO members (workspace_id, user_id, role, created_at) VALUES (?,?,?,?)`).bind(ws, mates.ana, "editor", now + 1),
    db.prepare(`INSERT INTO members (workspace_id, user_id, role, created_at) VALUES (?,?,?,?)`).bind(ws, mates.sam, "contributor", now + 2),
    db.prepare(`UPDATE users SET current_ws=? WHERE id=?`).bind(ws, user.id),
  ]);

  // Channels. The practice one is really connected (real tokens from the practice network); the others only pretend.
  const av = "/practice/avatar/pr_fern.svg";
  const CH: Record<string, any> = {
    practice: { provider: "practice", account: "pr_fern", name: "Fern & Fable Bakery", handle: "fernfable", times: [[127, "08:30"], [127, "17:00"]] },
    instagram: { provider: "instagram", account: "ig_fern", name: "fernfable.bakery", handle: "fernfable.bakery", times: [[31, "08:00"], [127, "12:30"], [96, "10:00"]] },
    tiktok: { provider: "tiktok", account: "tt_fern", name: "fernfable", handle: "fernfable", times: [[127, "19:00"]] },
    linkedin: { provider: "linkedin", account: "li_fern", name: "Fern & Fable Bakery", handle: "fern-fable", times: [[31, "09:00"]] },
    youtube: { provider: "youtube", account: "yt_fern", name: "Fern & Fable", handle: "@fernfable", times: [[16, "18:00"]], broken: true },
    pinterest: { provider: "pinterest", account: "pin_fern", name: "Fern & Fable Bakery", handle: "fernfable", times: [[85, "20:00"]] },
  };
  const tokens = await issueForDemo(env, ["pr_fern"]);
  let pos = 0;
  for (const [key, c] of Object.entries(CH)) {
    c.id = uid();
    const real = c.provider === "practice";
    await db.batch([
      db.prepare(`INSERT INTO channels (id, workspace_id, provider, account_id, name, handle, avatar, token, refresh, token_expires_at, status, error, timezone, position, demo, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(c.id, ws, c.provider, c.account, c.name, c.handle, av, real ? await seal(env, tokens.access) : null, real ? await seal(env, tokens.refresh) : null, real ? tokens.expiresAt : null,
          c.broken ? "needs_refresh" : "ok", c.broken ? "The login expired (demo)." : null, tz, pos++, real ? 0 : 1, now),
      ...c.times.map(([days, time]: [number, string]) => db.prepare(`INSERT INTO posting_times (id, channel_id, days, time) VALUES (?,?,?,?)`).bind(uid(), c.id, days, time)),
    ]);
    CH[key] = c;
  }

  // Files go to the media library once; posts get their own rows pointing at the same stored file.
  const lib: Record<string, any> = {};
  for (const [key, [file, mime, w, h, d]] of Object.entries(FILES)) {
    const res = await env.ASSETS.fetch(new URL(`/demo/${file}`, origin));
    if (!res.ok) continue;
    const bytes = await res.arrayBuffer();
    const id = uid(), r2 = `${ws}/${id}.${file.split(".").pop()}`;
    await env.MEDIA.put(r2, bytes, { httpMetadata: { contentType: mime } });
    lib[key] = { r2, mime, size: bytes.byteLength, name: file, w, h, d: d ?? null };
    await db.prepare(`INSERT INTO media (id, workspace_id, r2_key, mime, size, name, width, height, duration, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)`).bind(id, ws, r2, mime, bytes.byteLength, file, w, h, d ?? null, now).run();
  }

  const tags: Record<string, string> = {};
  for (const [key, en, fr, color] of [["promo", "Promo", "Promo", "#e0795a"], ["bts", "Behind the scenes", "Coulisses", "#6a9bd8"], ["season", "Seasonal", "De saison", "#5fae7b"], ["product", "Product", "Produit", "#b98ad8"]]) {
    tags[key] = uid();
    await db.prepare(`INSERT INTO tags (id, workspace_id, name, color) VALUES (?,?,?,?)`).bind(tags[key], ws, L(lang, en, fr), color).run();
  }
  await db.batch([
    db.prepare(`INSERT INTO channel_groups (id, workspace_id, name, channels) VALUES (?,?,?,?)`).bind(uid(), ws, L(lang, "Visual", "Visuels"), JSON.stringify([CH.instagram.id, CH.tiktok.id, CH.pinterest.id])),
    db.prepare(`INSERT INTO channel_groups (id, workspace_id, name, channels) VALUES (?,?,?,?)`).bind(uid(), ws, L(lang, "Professional", "Pro"), JSON.stringify([CH.linkedin.id, CH.youtube.id])),
    ...[
      ["snippet", L(lang, "Opening hours", "Horaires"), L(lang, "Open every day 7 am – 8 pm · 12 Rue des Lilas", "Ouvert tous les jours 7 h – 20 h · 12 rue des Lilas")],
      ["snippet", L(lang, "Bakery hashtags", "Hashtags boulangerie"), "#bakery #sourdough #freshbread #localbakery"],
      ["reply", "", L(lang, "Thank you so much! 🧡", "Merci beaucoup ! 🧡")],
      ["reply", "", L(lang, "We open at 7 am every day.", "On ouvre à 7 h tous les jours.")],
      ["reply", "", L(lang, "Yes! We deliver within 5 km.", "Oui ! On livre à moins de 5 km.")],
    ].map(([kind, name, text], i) => db.prepare(`INSERT INTO snippets (id, workspace_id, kind, name, text, created_at) VALUES (?,?,?,?,?,?)`).bind(uid(), ws, kind, name, text, now + i)),
  ]);

  const today = partsIn(tz, now);
  const at = (day: number, hhmm: string) => { const [h, m] = hhmm.split(":").map(Number); return zonedIn(tz, today.y, today.m, today.d + day, h, m); };
  type P = { ch: string; text: [string, string]; media?: string[]; day?: number; time?: string; status: string; queued?: boolean; tags?: string[]; format?: string; title?: string; author?: string; views?: number; error?: string };
  const POSTS: P[] = [
    { ch: "instagram", text: ["Sourdough Saturday is back. 48 hours of fermentation, one perfect crust. 🍞 #sourdough #bakery", "Le samedi du levain est de retour. 48 h de fermentation, une croûte parfaite. 🍞 #levain #boulangerie"], media: ["sourdough"], day: -12, time: "12:30", status: "published", tags: ["product"], views: 4200 },
    { ch: "tiktok", text: ["How we fold 27 layers into a croissant 🥐", "Comment on plie 27 couches dans un croissant 🥐"], media: ["reel"], day: -11, time: "19:00", status: "published", tags: ["bts"], views: 18600 },
    { ch: "linkedin", text: ["We are hiring a morning baker in Lyon. Early starts, great team, warm kitchen. Apply by email.", "On recrute un boulanger du matin à Lyon. Départ tôt, super équipe, cuisine chaude. Candidature par e-mail."], day: -10, time: "09:00", status: "published", views: 2300 },
    { ch: "instagram", text: ["Butter, flour, time. That's the whole recipe. #croissant", "Beurre, farine, temps. C'est toute la recette. #croissant"], media: ["croissants"], day: -9, time: "08:00", status: "published", tags: ["product"], views: 6100 },
    { ch: "pinterest", text: ["Our holiday bread guide: 5 loaves for your table.", "Notre guide des pains de fête : 5 pains pour votre table."], media: ["pin"], day: -8, time: "20:00", status: "published", tags: ["season"], title: "Holiday bread guide", views: 1400 },
    { ch: "practice", text: ["Fresh at 7 am, three bakes a day, never frozen.", "Frais à 7 h, trois fournées par jour, jamais surgelé."], media: ["baguettes"], day: -7, time: "08:30", status: "published", views: 900 },
    { ch: "instagram", text: ["Cinnamon season starts today. 🍂", "La saison de la cannelle commence aujourd'hui. 🍂"], media: ["cinnamon"], day: -6, time: "12:30", status: "published", tags: ["season"], views: 9800 },
    { ch: "tiktok", text: ["A morning in our kitchen, 4 am to opening.", "Une matinée dans notre cuisine, de 4 h à l'ouverture."], media: ["reel"], day: -5, time: "19:00", status: "published", tags: ["bts"], views: 25400 },
    { ch: "youtube", text: ["Inside our kitchen: a full morning at Fern & Fable.", "Dans notre cuisine : une matinée complète chez Fern & Fable."], media: ["kitchen"], day: -4, time: "18:00", status: "published", format: "video", title: "Inside our kitchen", views: 3100 },
    { ch: "instagram", text: ["Coffee + croissant for €4.20 before 10 am. ☕", "Café + croissant à 4,20 € avant 10 h. ☕"], media: ["coffee"], day: -3, time: "08:00", status: "published", tags: ["promo"], views: 7300 },
    { ch: "linkedin", text: ["Small bakeries can work with local farms: our flour now comes from 40 km away.", "Une petite boulangerie peut travailler avec les fermes du coin : notre farine vient de 40 km."], day: -3, time: "09:00", status: "published", views: 4100 },
    { ch: "instagram", text: ["Meet Lina and Tom, who start at 4 am so you don't have to. 👋", "Voici Lina et Tom, debout à 4 h pour que vous n'ayez pas à l'être. 👋"], media: ["bakers"], day: -2, time: "12:30", status: "published", tags: ["bts"], views: 5600 },
    { ch: "practice", text: ["Last call for weekend orders! #fail", "Dernier appel pour les commandes du week-end ! #fail"], day: -1, time: "17:00", status: "failed", error: "The practice network refused this post because it contains #fail." },
    // This week and next: the queue fills the posting times, a few have a fixed time.
    { ch: "instagram", text: ["Birthday orders are open. Order 48 hours ahead. 🎂", "Les commandes d'anniversaire sont ouvertes. Commandez 48 h avant. 🎂"], media: ["cake"], status: "scheduled", queued: true, tags: ["promo"] },
    { ch: "instagram", text: ["New: the pistachio swirl. Weekends only.", "Nouveau : le roulé pistache. Le week-end seulement."], media: ["cinnamon"], status: "scheduled", queued: true, tags: ["product"] },
    { ch: "instagram", text: ["Open until 8 pm all December.", "Ouvert jusqu'à 20 h tout le mois de décembre."], media: ["story"], status: "scheduled", queued: true, format: "story", tags: ["season"] },
    { ch: "tiktok", text: ["Can you guess how many croissants we bake a day? 🥐", "Combien de croissants on cuit par jour, à votre avis ? 🥐"], media: ["reel"], status: "scheduled", queued: true, tags: ["bts"] },
    { ch: "tiktok", text: ["The sound of a crust cracking. 🔊", "Le bruit d'une croûte qui craque. 🔊"], media: ["reel"], status: "scheduled", queued: true },
    { ch: "linkedin", text: ["What 3 years of opening at 7 am taught us about consistency.", "Ce que 3 ans d'ouverture à 7 h nous ont appris sur la régularité."], status: "scheduled", queued: true },
    { ch: "practice", text: ["Sourdough is ready! Come early, it goes fast.", "Le levain est prêt ! Venez tôt, il part vite."], media: ["sourdough"], status: "scheduled", queued: true },
    { ch: "practice", text: ["Thank you for 1,000 followers. Free coffee on Friday! ☕", "Merci pour les 1 000 abonnés. Café offert vendredi ! ☕"], media: ["coffee"], status: "scheduled", queued: true, tags: ["promo"] },
    { ch: "pinterest", text: ["Croissant layers, explained.", "Les couches du croissant, expliquées."], media: ["pin"], status: "scheduled", queued: true, title: "Croissant layers" },
    { ch: "instagram", text: ["Christmas log pre-orders open Monday.", "Précommandes des bûches de Noël lundi."], media: ["cake"], day: 2, time: "18:15", status: "scheduled", tags: ["season", "promo"] },
    { ch: "linkedin", text: ["We're opening a second shop in spring. Here's why.", "On ouvre une deuxième boutique au printemps. Voici pourquoi."], day: 4, time: "11:00", status: "scheduled" },
    { ch: "instagram", text: ["Gingerbread is back! Who's in? 🍪", "Le pain d'épices est de retour ! Qui en veut ? 🍪"], media: ["croissants"], day: 5, time: "16:00", status: "pending", author: "sam", tags: ["season"] },
    { ch: "tiktok", text: ["Behind the oven door, part 2.", "Derrière la porte du four, partie 2."], status: "draft", author: "ana" },
    { ch: "linkedin", text: ["Draft: our numbers for the year.", "Brouillon : nos chiffres de l'année."], status: "draft" },
  ];
  const IDEAS: [string, string, string?][] = [
    ["Film the first bake at 4 am (timelapse)", "Filmer la première fournée à 4 h (timelapse)", "bakers"],
    ["Poll: which bread for the next Sourdough Saturday?", "Sondage : quel pain pour le prochain samedi du levain ?"],
    ["Customer story: the couple who orders the same loaf every Friday", "Histoire client : le couple qui commande le même pain chaque vendredi", "sourdough"],
  ];
  const SHARE: Record<string, number> = { instagram: 0.07, tiktok: 0.09, linkedin: 0.035, pinterest: 0.03, youtube: 0.05, practice: 0.04 };
  const COMMENTS: [string, string, string][] = [
    ["marie.lyon", "Best sourdough in town, no contest 😍", "Le meilleur levain de la ville, sans hésiter 😍"],
    ["julien_b", "Do you deliver to Villeurbanne?", "Vous livrez à Villeurbanne ?"],
    ["sofia.eats", "What time do you open on Sunday?", "Vous ouvrez à quelle heure le dimanche ?"],
    ["tom.k", "That crust sound 🔊🔥", "Ce bruit de croûte 🔊🔥"],
    ["nadia_r", "Can I order a cake for Saturday?", "Je peux commander un gâteau pour samedi ?"],
    ["leo.m", "27 layers?! Respect.", "27 couches ?! Respect."],
  ];

  let ci = 0;
  for (const p of POSTS) {
    const ch = CH[p.ch];
    const id = uid();
    const publishAt = p.day !== undefined ? at(p.day, p.time!) : null;
    const options: any = { format: p.format ?? (p.ch === "instagram" ? (p.media?.[0] === "reel" ? "reel" : "post") : p.ch === "youtube" ? "short" : p.ch === "tiktok" ? "video" : p.ch === "pinterest" ? "pin" : "post") };
    if (p.title) options.title = p.title;
    const author = p.author ? mates[p.author] : user.id;
    const st = [
      db.prepare(`INSERT INTO posts (id, workspace_id, channel_id, author_id, status, text, options, publish_at, queued, error, published_at, external_id, demo, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1,?,?)`)
        .bind(id, ws, ch.id, author, p.status, L(lang, ...p.text), JSON.stringify(options), publishAt, p.queued ? 1 : 0, p.error ?? null,
          p.status === "published" ? publishAt : null, p.status === "published" ? `demo-${id.slice(0, 8)}` : null, now - 20 * DAY, now),
      ...(p.media ?? []).filter((k) => lib[k]).map((k, i) => db.prepare(`INSERT INTO media (id, workspace_id, post_id, position, r2_key, mime, size, name, width, height, duration, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(uid(), ws, id, i, lib[k].r2, lib[k].mime, lib[k].size, lib[k].name, lib[k].w, lib[k].h, lib[k].d, now)),
      ...(p.tags ?? []).map((t) => db.prepare(`INSERT INTO post_tags (post_id, tag_id) VALUES (?,?)`).bind(id, tags[t])),
    ];
    if (p.views) {
      const v = p.views, rate = SHARE[p.ch] ?? 0.04;
      st.push(db.prepare(`INSERT INTO metrics (post_id, views, likes, comments, shares, saves, clicks, updated_at) VALUES (?,?,?,?,?,?,?,?)`)
        .bind(id, v, Math.round(v * rate), Math.round(v * rate * 0.08), Math.round(v * rate * 0.12), Math.round(v * rate * 0.15), Math.round(v * 0.012), now));
      if (["instagram", "tiktok", "youtube"].includes(p.ch)) for (let k = 0; k < 2 && (ci < COMMENTS.length || p.ch === "youtube"); k++, ci++) {
        const [who, en, fr] = COMMENTS[ci % COMMENTS.length];
        st.push(db.prepare(`INSERT INTO comments (id, workspace_id, post_id, channel_id, author, text, at, reply) VALUES (?,?,?,?,?,?,?,?)`)
          .bind(uid(), ws, id, ch.id, who, L(lang, en, fr), Math.min(now - 3600_000 * (ci + 1), publishAt! + 3600_000 * (k + 2)), ci === 0 ? L(lang, "Thank you so much! 🧡", "Merci beaucoup ! 🧡") : null));
      }
    }
    await db.batch(st);
  }
  for (const [en, fr, pic] of IDEAS) {
    const id = uid();
    await db.batch([
      db.prepare(`INSERT INTO posts (id, workspace_id, author_id, status, text, demo, created_at, updated_at) VALUES (?,?,?,'idea',?,1,?,?)`).bind(id, ws, user.id, L(lang, en, fr), now, now),
      ...(pic && lib[pic] ? [db.prepare(`INSERT INTO media (id, workspace_id, post_id, position, r2_key, mime, size, name, width, height, created_at) VALUES (?,?,?,0,?,?,?,?,?,?,?)`).bind(uid(), ws, id, lib[pic].r2, lib[pic].mime, lib[pic].size, lib[pic].name, lib[pic].w, lib[pic].h, now)] : []),
    ]);
  }
  for (const c of Object.values(CH)) await reflow(env, c.id);
  return ws;
}

