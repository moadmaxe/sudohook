/* What each network accepts. One file used by the browser (live checks in the composer) and by the server (checks
 * before scheduling). Figures follow each network's published limits in Dec 2026; each one is checked again on the
 * network's official developer site before its real connector is built (Phase B).
 * A check is { key, ok, level: "error" | "warn", vars }. "error" blocks scheduling, "warn" is advice. */
(function (G) {
  const MB = 1024 * 1024;
  const R = (o) => Object.assign({ media: "optional", photos: 0, video: null, text: 2200, title: 0, ratio: null, mix: false, imageSize: 8 }, o);
  const NETWORKS = {
    practice: { name: "Practice network", color: "#5b6cf0", ready: true, formats: {
      post: R({ text: 500, photos: 4, video: { min: 1, max: 60, size: 50 } }) } },
    instagram: { name: "Instagram", color: "#dc2743", formats: {
      post: R({ media: "required", photos: 10, video: { min: 3, max: 60, size: 100 }, ratio: [0.8, 1.91, "4:5 – 1.91:1"], hashtags: 30, mix: true }),
      reel: R({ media: "video", photos: 0, video: { min: 3, max: 180, size: 300 }, ratio: [0.5, 0.6, "9:16"], ratioWarn: true, hashtags: 30 }),
      story: R({ media: "required", photos: 1, video: { min: 1, max: 60, size: 100 }, ratio: [0.5, 0.6, "9:16"], ratioWarn: true, text: 0 }) } },
    facebook: { name: "Facebook", color: "#1877f2", formats: {
      post: R({ text: 63206, photos: 10, video: { min: 1, max: 14400, size: 500 } }),
      reel: R({ media: "video", video: { min: 3, max: 90, size: 500 }, ratio: [0.5, 0.6, "9:16"], ratioWarn: true }),
      story: R({ media: "required", photos: 1, video: { min: 1, max: 60, size: 500 }, text: 0 }) } },
    youtube: { name: "YouTube", color: "#e5332a", formats: {
      short: R({ media: "video", video: { min: 1, max: 180, size: 500 }, ratio: [0.5, 1, "9:16 or 1:1"], ratioWarn: true, text: 5000, title: 100 }),
      video: R({ media: "video", video: { min: 1, max: 43200, size: 500 }, text: 5000, title: 100 }) } },
    tiktok: { name: "TikTok", color: "#111111", formats: {
      video: R({ media: "video", video: { min: 3, max: 600, size: 500 }, ratio: [0.5, 0.6, "9:16"], ratioWarn: true }),
      photo: R({ media: "image", photos: 35, text: 4000 }) } },
    linkedin: { name: "LinkedIn", color: "#0a66c2", formats: {
      post: R({ text: 3000, photos: 20, video: { min: 3, max: 900, size: 500 } }) } },
    threads: { name: "Threads", color: "#000000", formats: {
      post: R({ text: 500, photos: 20, video: { min: 1, max: 300, size: 500 }, mix: true }) } },
    bluesky: { name: "Bluesky", color: "#1185fe", formats: {
      post: R({ text: 300, photos: 4, video: { min: 1, max: 180, size: 100 }, imageSize: 1 }) } },
    mastodon: { name: "Mastodon", color: "#6364ff", formats: {
      post: R({ text: 500, photos: 4, video: { min: 1, max: 3600, size: 40 } }) } },
    pinterest: { name: "Pinterest", color: "#e60023", formats: {
      pin: R({ media: "required", photos: 1, video: { min: 4, max: 900, size: 500 }, ratio: [0.66, 0.67, "2:3"], ratioWarn: true, text: 500, title: 100 }) } },
    x: { name: "X", color: "#000000", paid: true, formats: {
      post: R({ text: 280, photos: 4, video: { min: 1, max: 140, size: 500 } }) } },
    discord: { name: "Discord", color: "#5865f2", formats: {
      post: R({ text: 2000, photos: 10, video: { min: 1, max: 43200, size: 10 }, imageSize: 10, mix: true }) } },
    telegram: { name: "Telegram", color: "#26a5e4", formats: {
      post: R({ text: 4096, caption: 1024, photos: 10, video: { min: 1, max: 43200, size: 50 }, imageSize: 10, mix: true }) } },
  };
  /** Networks whose API lets an app change the text of a published post. The others (Bluesky, Instagram, Threads,
   *  TikTok, X) don't. */
  // Networks that let an app write the first comment (or first reply), and its length limit.
  const COMMENT_MAX = { practice: 500, bluesky: 300, mastodon: 500, x: 280, threads: 500, instagram: 2000, facebook: 2000, linkedin: 1250, youtube: 2000 };
  const CAN_COMMENT = Object.keys(COMMENT_MAX);
  // Which automatic comment goes under a post: a card for one of its tags, else the channel's pinned one, else the everyday cards take turns.
  const pickCard = (cards, channelId, tagIds, max) => {
    const fit = cards.filter((c) => !c.paused && c.channels.includes(channelId) && c.text.length <= max);
    const tagged = fit.filter((c) => c.tag_id && tagIds.includes(c.tag_id));
    const turns = (list) => list.sort((a, b) => a.used_at - b.used_at || a.created_at - b.created_at)[0] ?? null;
    if (tagged.length) return turns(tagged);
    const everyday = fit.filter((c) => !c.tag_id);
    return everyday.find((c) => c.pins?.includes(channelId)) ?? turns(everyday);
  };
  const CAN_EDIT = ["practice", "mastodon", "facebook", "linkedin", "pinterest", "youtube", "discord", "telegram"];
  /** Networks whose API lets an app delete a published post. Instagram and TikTok don't. */
  const CAN_DELETE = ["practice", "bluesky", "mastodon", "facebook", "linkedin", "threads", "pinterest", "youtube", "x", "discord", "telegram"];
  const CAN_EDIT_COMMENT = ["practice", "youtube", "mastodon"]; // the first comment, after publishing
  /** What a winner is measured by: views where the channel has them, else likes, comments and shares together
   *  (then it also takes a few real reactions, so 2 likes against a usual 1 is not a "winner"). */
  const MIN_REACTIONS = 5;
  const reach = (m, byViews) => (byViews ? m.views || 0 : (m.likes || 0) + (m.comments || 0) + (m.shares || 0));
  /** How many times the channel's usual a post did (0 = not measurable). */
  const timesUsual = (m, usual, byViews) => {
    const n = reach(m, byViews);
    if (byViews) return usual ? n / usual : 0;
    return n >= MIN_REACTIONS ? n / Math.max(1, usual) : 0;
  };
  /** What a real network needs before it can be switched on (shown in the "Connect channel" picker). */
  const SETUP = {
    bluesky: "free", mastodon: "free", linkedin: "dev_app", instagram: "meta_review", facebook: "meta_review", threads: "meta_review",
    youtube: "google_review", tiktok: "tiktok_audit", pinterest: "dev_app", x: "paid",
    discord: "free", telegram: "free",
  };

  const formatsOf = (n) => Object.keys(NETWORKS[n]?.formats ?? {});
  const ruleOf = (n, f) => { const fs = NETWORKS[n]?.formats ?? {}; return fs[f] ?? fs[Object.keys(fs)[0]]; };
  const length = (s) => [...String(s ?? "")].length;
  /** Telegram allows less text under a picture or a video than in a plain message. */
  const textMax = (r, hasMedia) => (hasMedia && r.caption ? r.caption : r.text);

  /** Every check for one channel's version of a post. `media` items: { mime, size, width, height, duration }. */
  function check(network, format, { text = "", title = "", media = [] }) {
    const r = ruleOf(network, format);
    if (!r) return [{ key: "unknown_network", ok: false, level: "error", vars: {} }];
    const out = [];
    const add = (key, ok, vars = {}, level = "error") => out.push({ key, ok, level, vars });
    const videos = media.filter((m) => String(m.mime).startsWith("video"));
    const images = media.filter((m) => String(m.mime).startsWith("image"));

    if (r.text === 0) { if (length(text)) add("no_text", false, {}, "warn"); }
    else add("text", length(text) <= textMax(r, media.length), { n: length(text), max: textMax(r, media.length) });
    if (r.hashtags) { const n = (String(text).match(/#[\p{L}\p{N}_]+/gu) || []).length; if (n) add("hashtags", n <= r.hashtags, { n, max: r.hashtags }); }
    if (r.title) add("title", !!String(title).trim() && length(title) <= r.title, { n: length(title), max: r.title });

    if (r.media === "required" || r.media === "video" || r.media === "image") add("media_needed", media.length > 0, { kind: r.media });
    if (!media.length && !length(text) && r.media === "optional") add("empty", false);
    if (r.media === "video" && images.length) add("video_only", false);
    if (r.media === "image" && videos.length) add("image_only", false);
    if (videos.length && images.length && !r.mix) add("no_mix", false);
    if (videos.length > 1) add("one_video", false);
    if (!r.video && videos.length) add("no_video", false);
    if (images.length && r.media !== "video") add("photos", images.length <= Math.max(r.photos, 0) && r.photos > 0, { n: images.length, max: r.photos });

    for (const v of videos) {
      if (!r.video) break;
      if (v.duration) add("duration", v.duration >= r.video.min && v.duration <= r.video.max, { n: Math.round(v.duration), min: r.video.min, max: r.video.max });
      if (v.size) add("size", v.size <= r.video.size * MB, { n: Math.round(v.size / MB), max: r.video.size });
    }
    for (const i of images) if (i.size && i.size > r.imageSize * MB) { add("image_size", false, { n: +(i.size / MB).toFixed(1), max: r.imageSize }); break; }
    if (r.ratio) for (const m of media) {
      if (!m.width || !m.height) continue;
      const k = m.width / m.height;
      add("ratio", k >= r.ratio[0] - 0.02 && k <= r.ratio[1] + 0.02, { want: r.ratio[2], got: `${m.width}×${m.height}` }, r.ratioWarn ? "warn" : "error");
    }
    return out;
  }
  const blocking = (checks) => checks.filter((c) => !c.ok && c.level === "error");

  G.SH_RULES = { reach, timesUsual, CAN_COMMENT, COMMENT_MAX, pickCard, CAN_EDIT, CAN_EDIT_COMMENT, CAN_DELETE, NETWORKS, SETUP, formatsOf, ruleOf, textMax, check, blocking };
})(globalThis);
