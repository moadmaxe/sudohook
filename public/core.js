/* SudoHook: shared helpers (DOM, server, time zones, uploads, networks). Screens live in the other files. */
const $ = (id) => document.getElementById(id);
const all = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const MB = 1024 * 1024;
const DAY = 864e5;
const pad = (n) => String(n).padStart(2, "0");
const icon = (d, cls = "") => `<svg class="ic ${cls}" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const I = {
  spark: "M11 3l1.8 5.2L18 10l-5.2 1.8L11 17l-1.8-5.2L4 10l5.2-1.8zM18.5 15l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z",
  pin: "M12 16v6M8 3h8l-1.5 6.5L18 13H6l3.5-3.5z",
  plus: "M12 5v14M5 12h14", studio: "M4 9h16v11H4zM4 9l1.5-5 15 1.5-.5 3.5M9 4.5L11 9M14.500 5L16.500 9M10 12.500l5 2.500-5 2.500z",
  mic: "M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3M9 21h6", cal: "M4 6h16v14H4zM4 10h16M9 3v4M15 3v4", list: "M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01",
  idea: "M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.8.8 1 1.5 1 2.5h6c0-1 .2-1.7 1-2.5A6 6 0 0 0 12 3z", chart: "M4 20V10M10 20V4M16 20v-7M22 20H2",
  chat: "M20 12a8 8 0 0 1-11.6 7L4 20l1-4.4A8 8 0 1 1 20 12z", gear: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
  bell: "M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0", left: "M15 18l-6-6 6-6", right: "M9 18l6-6-6-6", down: "M6 9l6 6 6-6",
  x: "M18 6L6 18M6 6l12 12", check: "M20 6L9 17l-5-5", dots: "M5 11.1a.9.9 0 1 0 0 1.8a.9.9 0 1 0 0-1.8M12 11.1a.9.9 0 1 0 0 1.8a.9.9 0 1 0 0-1.8M19 11.1a.9.9 0 1 0 0 1.8a.9.9 0 1 0 0-1.8", users: "M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM23 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8",
  refresh: "M23 4v6h-6M1 20v-6h6M3.5 9a9 9 0 0 1 14.9-3.4L23 10M1 14l4.6 4.4A9 9 0 0 0 20.5 15", image: "M3 5h18v14H3zM3 16l5-5 4 4 3-3 6 6M15.5 9.5h.01",
  folder: "M3 6h6l2 2h10v11H3z", tag: "M20.6 13.4L13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8zM7.5 7.5h.01", text: "M4 7V5h16v2M9 19h6M12 5v14",
  shuffle: "M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5", pause: "M6 4h4v16H6zM14 4h4v16h-4z", play: "M6 4l14 8-14 8z", lock: "M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4", clock: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6v6l4 2",
  trash: "M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6", edit: "M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z", copy: "M9 9h11v11H9zM5 15H4V4h11v1",
  send: "M22 2L11 13M22 2l-7 20-4-9-9-4z", grip: "M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01", link: "M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7",
  globe: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM2 12h20M12 2a15 15 0 0 1 0 20M12 2a15 15 0 0 0 0 20", logout: "M9 21H5V3h4M16 17l5-5-5-5M21 12H9", menu: "M3 6h18M3 12h18M3 18h18",
  up: "M18 15l-6-6-6 6", search: "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3", alert: "M12 9v4M12 17h.01M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z", eye: "M1 12s4-8 11-8 11 8 11 8-4 8-11 8S1 12 1 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  download: "M21 15v4H3v-4M7 10l5 5 5-5M12 15V3", upload: "M21 15v4H3v-4M17 8l-5-5-5 5M12 3v12", star: "M12 2l3 7h7l-5.5 4.5 2 7.5L12 17l-6.5 4 2-7.5L2 9h7z", home: "M3 10l9-7 9 7v10H3z", repost: "M4 12a8 8 0 0 1 14-5l2 2M20 4v5h-5M20 12a8 8 0 0 1-14 5l-2-2M4 20v-5h5",
};

/* ---------- networks ---------- */
const RL = globalThis.SH_RULES;
/** The workspace's picture, or its initials on a colour of its own. */
const wsMark = (w, cls = "") => (w.picture
  ? `<img class="wsmark ${cls}" src="${esc(w.picture)}" alt="">`
  : `<span class="wsmark ${cls}" style="background:hsl(${hue(w.name)} 55% 86%);color:hsl(${hue(w.name)} 45% 28%)">${esc(initials(w.name))}</span>`);
const NET_NAME = (p) => RL.NETWORKS[p]?.name ?? p;
const GLYPH = {
  /* The networks' official marks (Simple Icons, CC0; LinkedIn from Font Awesome Free, CC BY 4.0). The practice network is ours. */
  practice: "<b>P</b>",
  instagram: "<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M7.0301.084c-1.2768.0602-2.1487.264-2.911.5634-.7888.3075-1.4575.72-2.1228 1.3877-.6652.6677-1.075 1.3368-1.3802 2.127-.2954.7638-.4956 1.6365-.552 2.914-.0564 1.2775-.0689 1.6882-.0626 4.947.0062 3.2586.0206 3.6671.0825 4.9473.061 1.2765.264 2.1482.5635 2.9107.308.7889.72 1.4573 1.388 2.1228.6679.6655 1.3365 1.0743 2.1285 1.38.7632.295 1.6361.4961 2.9134.552 1.2773.056 1.6884.069 4.9462.0627 3.2578-.0062 3.668-.0207 4.9478-.0814 1.28-.0607 2.147-.2652 2.9098-.5633.7889-.3086 1.4578-.72 2.1228-1.3881.665-.6682 1.0745-1.3378 1.3795-2.1284.2957-.7632.4966-1.636.552-2.9124.056-1.2809.0692-1.6898.063-4.948-.0063-3.2583-.021-3.6668-.0817-4.9465-.0607-1.2797-.264-2.1487-.5633-2.9117-.3084-.7889-.72-1.4568-1.3876-2.1228C21.2982 1.33 20.628.9208 19.8378.6165 19.074.321 18.2017.1197 16.9244.0645 15.6471.0093 15.236-.005 11.977.0014 8.718.0076 8.31.0215 7.0301.0839m.1402 21.6932c-1.17-.0509-1.8053-.2453-2.2287-.408-.5606-.216-.96-.4771-1.3819-.895-.422-.4178-.6811-.8186-.9-1.378-.1644-.4234-.3624-1.058-.4171-2.228-.0595-1.2645-.072-1.6442-.079-4.848-.007-3.2037.0053-3.583.0607-4.848.05-1.169.2456-1.805.408-2.2282.216-.5613.4762-.96.895-1.3816.4188-.4217.8184-.6814 1.3783-.9003.423-.1651 1.0575-.3614 2.227-.4171 1.2655-.06 1.6447-.072 4.848-.079 3.2033-.007 3.5835.005 4.8495.0608 1.169.0508 1.8053.2445 2.228.408.5608.216.96.4754 1.3816.895.4217.4194.6816.8176.9005 1.3787.1653.4217.3617 1.056.4169 2.2263.0602 1.2655.0739 1.645.0796 4.848.0058 3.203-.0055 3.5834-.061 4.848-.051 1.17-.245 1.8055-.408 2.2294-.216.5604-.4763.96-.8954 1.3814-.419.4215-.8181.6811-1.3783.9-.4224.1649-1.0577.3617-2.2262.4174-1.2656.0595-1.6448.072-4.8493.079-3.2045.007-3.5825-.006-4.848-.0608M16.953 5.5864A1.44 1.44 0 1 0 18.39 4.144a1.44 1.44 0 0 0-1.437 1.4424M5.8385 12.012c.0067 3.4032 2.7706 6.1557 6.173 6.1493 3.4026-.0065 6.157-2.7701 6.1506-6.1733-.0065-3.4032-2.771-6.1565-6.174-6.1498-3.403.0067-6.156 2.771-6.1496 6.1738M8 12.0077a4 4 0 1 1 4.008 3.9921A3.9996 3.9996 0 0 1 8 12.0077\"/></svg>",
  facebook: "<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M9.101 23.691v-7.98H6.627v-3.667h2.474v-1.58c0-4.085 1.848-5.978 5.858-5.978.401 0 .955.042 1.468.103a8.68 8.68 0 0 1 1.141.195v3.325a8.623 8.623 0 0 0-.653-.036 26.805 26.805 0 0 0-.733-.009c-.707 0-1.259.096-1.675.309a1.686 1.686 0 0 0-.679.622c-.258.42-.374.995-.374 1.752v1.297h3.919l-.386 2.103-.287 1.564h-3.246v8.245C19.396 23.238 24 18.179 24 12.044c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.628 3.874 10.35 9.101 11.647Z\"/></svg>",
  youtube: "<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z\"/></svg>",
  tiktok: "<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.090 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.150-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.150-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z\"/></svg>",
  threads: "<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M18.263 11.097c-.03-3.486-1.92-5.586-5.111-5.586-2.13 0-3.922.963-4.863 2.499l2.062 1.438c.535-.843 1.272-1.543 2.628-1.543 1.528 0 2.318.85 2.544 2.431a15 15 0 0 0-2.236-.173c-4.125 0-6.068 1.867-6.068 4.336s1.943 3.99 4.804 3.99c3.139 0 5.013-2.115 5.781-4.735.798.361 1.348 1.204 1.348 2.47 0 3.387-3.907 5.232-7.22 5.232-4.885 0-8.077-3.207-8.077-8.424 0-6.392 4.223-10.487 9.9-10.487 3.808 0 5.69 1.671 6.97 3.914l2.108-1.475C21.44 2.078 18.331 0 13.663 0 6.227 0 1.168 5.277 1.168 12.934c0 7 4.953 11.066 10.856 11.066 4.878 0 9.809-2.846 9.809-7.716 0-2.545-1.460-4.231-3.569-5.187m-6.33 4.855c-1.077 0-2.026-.512-2.026-1.453 0-1.483 1.822-1.934 3.606-1.934.678 0 1.34.045 1.927.173-.422 1.927-1.671 3.215-3.508 3.214Z\"/></svg>",
  bluesky: "<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M5.202 2.857C7.954 4.922 10.913 9.11 12 11.358c1.087-2.247 4.046-6.436 6.798-8.501C20.783 1.366 24 .213 24 3.883c0 .732-.42 6.156-.667 7.037-.856 3.061-3.978 3.842-6.755 3.370 4.854.826 6.089 3.562 3.422 6.299-5.065 5.196-7.28-1.304-7.847-2.97-.104-.305-.152-.448-.153-.327 0-.121-.05.022-.153.327-.568 1.666-2.782 8.166-7.847 2.97-2.667-2.737-1.432-5.473 3.422-6.3-2.777.473-5.899-.308-6.755-3.369C.42 10.04 0 4.615 0 3.883c0-3.67 3.217-2.517 5.202-1.026\"/></svg>",
  mastodon: "<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M23.268 5.313c-.35-2.578-2.617-4.61-5.304-5.004C17.51.242 15.792 0 11.813 0h-.03c-3.98 0-4.835.242-5.288.309C3.882.692 1.496 2.518.917 5.127.64 6.412.61 7.837.661 9.143c.074 1.874.088 3.745.26 5.611.118 1.24.325 2.47.62 3.68.55 2.237 2.777 4.098 4.96 4.857 2.336.792 4.849.923 7.256.38.265-.061.527-.132.786-.213.585-.184 1.270-.39 1.774-.753a.057.057 0 0 0 .023-.043v-1.809a.052.052 0 0 0-.02-.041.053.053 0 0 0-.046-.01 20.282 20.282 0 0 1-4.709.545c-2.73 0-3.463-1.284-3.674-1.818a5.593 5.593 0 0 1-.319-1.433.053.053 0 0 1 .066-.054c1.517.363 3.072.546 4.632.546.376 0 .75 0 1.125-.01 1.57-.044 3.224-.124 4.768-.422.038-.008.077-.015.11-.024 2.435-.464 4.753-1.92 4.989-5.604.008-.145.03-1.52.03-1.67.002-.512.167-3.63-.024-5.545zm-3.748 9.195h-2.561V8.29c0-1.309-.55-1.976-1.67-1.976-1.23 0-1.846.79-1.846 2.35v3.403h-2.546V8.663c0-1.56-.617-2.35-1.848-2.350-1.112 0-1.668.668-1.67 1.977v6.218H4.822V8.102c0-1.31.337-2.350 1.011-3.12.696-.77 1.608-1.164 2.740-1.164 1.311 0 2.302.5 2.962 1.498l.638 1.06.638-1.06c.66-.999 1.65-1.498 2.960-1.498 1.13 0 2.043.395 2.740 1.164.675.77 1.012 1.81 1.012 3.12z\"/></svg>",
  pinterest: "<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M12.017 0C5.396 0 .029 5.367.029 11.987c0 5.079 3.158 9.417 7.618 11.162-.105-.949-.199-2.403.041-3.439.219-.937 1.406-5.957 1.406-5.957s-.359-.72-.359-1.781c0-1.663.967-2.911 2.168-2.911 1.024 0 1.518.769 1.518 1.688 0 1.029-.653 2.567-.992 3.992-.285 1.193.6 2.165 1.775 2.165 2.128 0 3.768-2.245 3.768-5.487 0-2.861-2.063-4.869-5.008-4.869-3.41 0-5.409 2.562-5.409 5.199 0 1.033.394 2.143.889 2.741.099.12.112.225.085.345-.09.375-.293 1.199-.334 1.363-.053.225-.172.271-.401.165-1.495-.69-2.433-2.878-2.433-4.646 0-3.776 2.748-7.252 7.920-7.252 4.158 0 7.392 2.967 7.392 6.923 0 4.135-2.607 7.462-6.233 7.462-1.214 0-2.354-.629-2.758-1.379l-.749 2.848c-.269 1.045-1.004 2.352-1.498 3.146 1.123.345 2.306.535 3.55.535 6.607 0 11.985-5.365 11.985-11.987C23.97 5.39 18.592.026 11.985.026L12.017 0z\"/></svg>",
  x: "<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M14.234 10.162 22.977 0h-2.072l-7.591 8.824L7.251 0H.258l9.168 13.343L.258 24H2.33l8.016-9.318L16.749 24h6.993zm-2.837 3.299-.929-1.329L3.076 1.56h3.182l5.965 8.532.929 1.329 7.754 11.090h-3.182z\"/></svg>",
  discord: "<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z\"/></svg>",
  telegram: "<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z\"/></svg>",
  linkedin: "<svg viewBox=\"0 0 448 512\" aria-hidden=\"true\"><path d=\"M100.28 448H7.4V148.9h92.88zM53.79 108.1C24.09 108.1 0 83.5 0 53.8a53.79 53.79 0 0 1 107.58 0c0 29.7-24.1 54.3-53.79 54.3zM447.9 448h-92.68V302.4c0-34.7-.7-79.2-48.290-79.2-48.290 0-55.690 37.7-55.690 76.7V448h-92.78V148.9h89.08v40.8h1.3c12.4-23.5 42.69-48.3 87.88-48.3 94 0 111.28 61.9 111.28 142.3V448z\"/></svg>",
};
const badge = (p, cls = "") => `<span class="net ${p} ${cls}" title="${esc(NET_NAME(p))}">${GLYPH[p] ?? "<b>?</b>"}</span>`;
const initials = (s) => String(s || "?").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => [...w][0].toUpperCase()).join("");
const hue = (s) => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
/** A channel's picture with its network's mark in the corner. */
function chAvatar(ch, cls = "") {
  if (!ch) return `<span class="ava ${cls}"><b>?</b></span>`;
  const face = ch.avatar ? `<img src="${esc(ch.avatar)}" alt="" loading="lazy">` : `<b>${esc(initials(ch.name))}</b>`;
  return `<span class="ava ${cls}">${face}${badge(ch.provider, "badge")}</span>`;
}
function personAvatar(u, cls = "") {
  if (u?.avatar) return `<span class="ava ${cls}"><img src="${esc(u.avatar)}" alt=""></span>`;
  return `<span class="ava ${cls}" style="background:hsl(${hue(u?.name || "?")} 45% 82%);color:hsl(${hue(u?.name || "?")} 40% 25%)"><b>${esc(initials(u?.name))}</b></span>`;
}

/* ---------- time: everything is shown in your time zone (Account → Preferences) ---------- */
let TZ = Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Paris";
let PARTS;
function setZone(tz) { TZ = tz || TZ; PARTS = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", weekday: "short", hourCycle: "h23" }); }
setZone(TZ);
const WD = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
function parts(ms) {
  const o = {};
  for (const x of PARTS.formatToParts(new Date(+ms))) o[x.type] = x.value;
  return { y: +o.year, m: +o.month, d: +o.day, h: +o.hour % 24, min: +o.minute, wd: WD.indexOf(o.weekday) };
}
/** The moment of a local date and time. Days, hours and months may overflow. */
function zoned(y, m, d, h = 0, min = 0) {
  const want = Date.UTC(y, m - 1, d, h, min);
  let t = want;
  for (let i = 0; i < 3; i++) { const p = parts(t); t += want - Date.UTC(p.y, p.m - 1, p.d, p.h, p.min); }
  return t;
}
const dayNum = (ms) => { const p = parts(ms); return Date.UTC(p.y, p.m - 1, p.d) / DAY; };
const sameDay = (a, b) => dayNum(a) === dayNum(b);
const startOfDay = (ms) => { const p = parts(ms); return zoned(p.y, p.m, p.d); };
/** Monday 00:00 of the week of `ms`. */
const weekStart = (ms) => { const p = parts(ms); return zoned(p.y, p.m, p.d - p.wd); };
const addDays = (ms, n) => { const p = parts(ms); return zoned(p.y, p.m, p.d + n, p.h, p.min); };
const LOCALE = () => (currentLang() === "fr" ? "fr-FR" : "en-GB");
const fmt = (ms, o) => new Date(+ms).toLocaleString(LOCALE(), { timeZone: TZ, ...o });
const h12 = () => S.user?.prefs?.clock === "12";
const hm = (ms) => fmt(ms, { hour: "numeric", minute: "2-digit", hour12: h12() });
const hourLabel = (h) => (h12() ? `${((h + 11) % 12) + 1} ${h < 12 ? "am" : "pm"}` : `${pad(h)}:00`);
const ymd = (ms) => { const p = parts(ms); return `${p.y}-${pad(p.m)}-${pad(p.d)}`; };
const hhmm = (ms) => { const p = parts(ms); return `${pad(p.h)}:${pad(p.min)}`; };
const fromInputs = (date, time) => { const [y, m, d] = date.split("-").map(Number); const [h, min] = time.split(":").map(Number); return zoned(y, m, d, h, min); };
function dayLabel(ms, long = false) {
  const n = dayNum(ms) - dayNum(Date.now());
  if (n === 0) return T("Today");
  if (n === 1) return T("Tomorrow");
  if (n === -1) return T("Yesterday");
  return fmt(ms, long ? { weekday: "long", day: "numeric", month: "long" } : { weekday: "short", day: "numeric", month: "short" });
}
const when = (ms) => `${dayLabel(ms)} · ${hm(ms)}`;
function ago(ms) {
  const s = (Date.now() - ms) / 1000;
  if (s < 60) return T("just now");
  if (s < 3600) return T("{n} min ago", { n: Math.round(s / 60) });
  if (s < 86400) return T("{n} h ago", { n: Math.round(s / 3600) });
  return T("{n} d ago", { n: Math.round(s / 86400) });
}
/** 12.4k in English, 12,4 k in French. */
const dec = (s) => (LANG === "fr" ? String(s).replace(".", ",") : String(s));
const short = (v, unit) => dec(v) + (LANG === "fr" ? "\u00a0" : "") + unit;
const money = (n) => (LANG === "fr" ? `${n}\u00a0€` : `€${n}`);
const num = (n) => (n >= 1e6 ? short((n / 1e6).toFixed(1), "M") : n >= 1e4 ? short(Math.round(n / 1000), "k") : n >= 1000 ? short((n / 1000).toFixed(1), "k") : String(Math.round(n || 0)));
const sizeText = (b) => (b >= MB ? (b / MB).toFixed(b >= 10 * MB ? 0 : 1) + " MB" : Math.max(1, Math.round(b / 1024)) + " KB");
const mmss = (s) => `${Math.floor(s / 60)}:${pad(Math.round(s % 60))}`;

/* ---------- the server ---------- */
class ApiError extends Error { constructor(code, vars, status) { super(errText(code, vars)); this.code = code; this.vars = vars || {}; this.status = status; } }
async function api(path, method = "GET", body) {
  let res;
  try { res = await fetch(path, { method, headers: body !== undefined ? { "Content-Type": "application/json" } : {}, body: body !== undefined ? JSON.stringify(body) : undefined, credentials: "same-origin", signal: AbortSignal.timeout(30_000) }); }
  catch (e) { throw new ApiError(e.name === "TimeoutError" ? "no_answer" : "offline"); } // never wait for ever: a lost reply must not leave a button stuck
  const data = await res.json().catch(() => { if (res.ok) throw new ApiError("no_answer"); return {}; });
  if (res.status === 401 && data.error === "login" && !path.startsWith("/api/auth/")) { if (S.ready) { S.ready = false; go("/login"); } throw new ApiError("login", {}, 401); }
  if (!res.ok) throw new ApiError(data.error || "unknown", data.vars, res.status);
  return data;
}

function sendWithProgress(method, url, body, headers, onProgress) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open(method, url);
    for (const [k, v] of Object.entries(headers)) if (v != null) x.setRequestHeader(k, v);
    x.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded);
    x.onload = () => {
      let d = {};
      try { d = JSON.parse(x.responseText); } catch {}
      x.status < 300 ? resolve(d) : reject(new ApiError(d.error || "upload_failed", d.vars));
    };
    x.onerror = () => reject(new ApiError("offline"));
    x.send(body);
  });
}

/** Size and length of a picture or video, measured here (the networks' rules need them). */
function measure(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    let done = false;
    const finish = (o) => { if (done) return; done = true; URL.revokeObjectURL(url); resolve(o); };
    if (file.type.startsWith("image/")) {
      const im = new Image();
      im.onload = () => finish({ width: im.naturalWidth, height: im.naturalHeight });
      im.onerror = () => finish({});
      im.src = url;
    } else {
      const v = document.createElement("video");
      v.muted = true; v.playsInline = true; v.preload = "metadata"; v.src = url;
      v.onloadedmetadata = () => finish({ width: v.videoWidth, height: v.videoHeight, duration: v.duration || 0 });
      v.onerror = () => finish({});
    }
    setTimeout(() => finish({}), 8000);
  });
}

/** Sends a file to the media library and returns its row. Big files go in 20 MB pieces, up to 500 MB. */
/** One small picture of a video, so that lists and calendars never have to download the video itself. */
function videoThumb(file) {
  return new Promise((resolve) => {
    const v = document.createElement("video"), url = URL.createObjectURL(file);
    const end = (blob) => { clearTimeout(timer); v.removeAttribute("src"); URL.revokeObjectURL(url); resolve(blob); };
    const timer = setTimeout(() => end(null), 8000);
    v.muted = true; v.playsInline = true; v.preload = "auto";
    v.onerror = () => end(null);
    v.onloadedmetadata = () => { v.currentTime = Math.min(0.5, (v.duration || 1) / 2); };
    v.onseeked = () => {
      const w = Math.min(480, v.videoWidth), c = document.createElement("canvas");
      if (!w) return end(null);
      c.width = w; c.height = Math.round(w * v.videoHeight / v.videoWidth);
      c.getContext("2d").drawImage(v, 0, 0, c.width, c.height);
      c.toBlob(end, "image/jpeg", 0.8);
    };
    v.src = url;
  });
}
const thumbUrl = (id) => `/api/media/${id}/thumb`;
const thumbImg = (id, extra = "") => `<img data-vthumb src="${thumbUrl(id)}" alt="" ${extra}>`;
// A video from before the small pictures existed: show a plain tile instead.
const NO_THUMB = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 12"><rect width="9" height="12" fill="#3a3542"/></svg>');
document.addEventListener("error", (e) => { const t = e.target; if (t.dataset?.vthumb !== undefined && !t.src.startsWith("data:")) t.src = NO_THUMB; }, true);

/** A cover picture as a JPEG under 2 MB, the most YouTube takes. */
async function asCover(file) {
  if (/^image\/(jpeg|png)$/.test(file.type) && file.size <= 1_900_000) return file;
  const pic = await createImageBitmap(file), k = Math.min(1, 1920 / Math.max(pic.width, pic.height)), c = document.createElement("canvas");
  c.width = Math.round(pic.width * k); c.height = Math.round(pic.height * k);
  c.getContext("2d").drawImage(pic, 0, 0, c.width, c.height);
  const blob = await new Promise((res) => c.toBlob(res, "image/jpeg", 0.85));
  return new File([blob], "cover.jpg", { type: "image/jpeg" });
}

async function upload(file, onProgress = () => {}) {
  const meta = await measure(file);
  const mime = file.type;
  let id;
  if (file.size <= 90 * MB) {
    id = (await sendWithProgress("POST", "/api/media", file, { "Content-Type": mime, "X-File-Name": encodeURIComponent(file.name), "X-Width": meta.width, "X-Height": meta.height, "X-Duration": meta.duration }, (n) => onProgress(n / file.size))).id;
  } else {
    const start = await api("/api/uploads", "POST", { mime, size: file.size, name: file.name });
    const list = [];
    for (let from = 0, n = 1; from < file.size; from += start.part, n++) {
      const piece = file.slice(from, from + start.part);
      const url = `/api/uploads/${start.id}/${n}?mime=${encodeURIComponent(mime)}&uploadId=${encodeURIComponent(start.uploadId)}`;
      list.push(await sendWithProgress("PUT", url, piece, { "Content-Type": "application/octet-stream" }, (k) => onProgress((from + k) / file.size)));
    }
    id = (await api(`/api/uploads/${start.id}/done`, "POST", { mime, uploadId: start.uploadId, parts: list, name: file.name, width: meta.width, height: meta.height, duration: meta.duration })).id;
  }
  if (mime.startsWith("video")) {
    const thumb = await videoThumb(file);
    if (thumb) await sendWithProgress("PUT", thumbUrl(id), thumb, { "Content-Type": "image/jpeg" }, () => {}).catch(() => {}); // the upload itself is fine without it
  }
  return { id, mime, size: file.size, name: file.name, width: meta.width ?? null, height: meta.height ?? null, duration: meta.duration ?? null, alt: "" };
}

/* ---------- small pieces of UI ---------- */
let toastTimer;
function say(text, kind = "") {
  const t = $("toast");
  t.textContent = text;
  t.className = `toast show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 4200);
}
/** Runs an action, reloads what changed, and says how it went. */
async function attempt(fn, done, reload = true) {
  try { const r = await fn(); if (reload) await load(); if (done) say(typeof done === "function" ? done(r) : done, "ok"); return r ?? true; }
  catch (e) { if (e.code !== "login") say(e.message, "bad"); return false; }
}

/** A small window with a title, content and buttons. Resolves with the button's value (or null when closed). */
function dialog({ title, body = "", buttons = [], wide = false, onOpen }) {
  return new Promise((resolve) => {
    const veil = document.createElement("div");
    veil.className = "veil open dialog-veil";
    veil.innerHTML = `<div class="dialog ${wide ? "wide" : ""}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="dhead"><h3>${esc(title)}</h3><button class="iconbtn" data-close aria-label="${T("Close")}">${icon(I.x)}</button></div>
      <div class="dbody">${body}</div>
      ${buttons.length ? `<div class="dfoot">${buttons.map((b, i) => `<button class="btn ${b.kind || "b"}" data-i="${i}">${esc(b.label)}</button>`).join("")}</div>` : ""}</div>`;
    const close = (v) => { veil.remove(); document.removeEventListener("keydown", key); resolve(v); };
    const key = (e) => e.key === "Escape" && veil === [...document.querySelectorAll(".dialog-veil")].pop() && close(null);
    veil.addEventListener("click", async (e) => {
      if (e.target === veil || e.target.closest("[data-close]")) return close(null);
      const b = e.target.closest("[data-i]");
      if (!b) return;
      const spec = buttons[+b.dataset.i];
      if (spec.run) { const foot = [...veil.querySelectorAll(".dfoot .btn")]; foot.forEach((x) => (x.disabled = true)); const label = b.textContent; b.textContent = label + " …"; const ok = await spec.run(veil); b.textContent = label; foot.forEach((x) => (x.disabled = false)); if (ok === false) return; close(ok ?? spec.value); }
      else close(spec.value);
    });
    veil.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && e.target.matches("input:not([type=checkbox])")) { const last = veil.querySelector(".dfoot .btn:last-child"); last?.click(); }
    });
    document.addEventListener("keydown", key);
    document.body.append(veil);
    onOpen?.(veil);
    veil.querySelector("input:not([type=hidden]),select,textarea")?.focus();
  });
}
const confirmBox = (title, text, label, danger = true) =>
  dialog({ title, body: `<p class="muted">${esc(text)}</p>`, buttons: [{ label: T("Cancel"), value: false }, { label, kind: danger ? "danger-solid" : "a", value: true }] });

/** A small menu next to a button. items: [{label, icon, run, danger, hide, sep}] */
function popMenu(anchor, items) {
  closeMenus();
  const m = document.createElement("div");
  m.className = "menu";
  m.setAttribute("role", "menu");
  items.filter((i) => i && !i.hide).forEach((it) => {
    if (it.sep) { m.insertAdjacentHTML("beforeend", `<hr>`); return; }
    if (it.head) { m.insertAdjacentHTML("beforeend", `<div class="mh">${esc(it.head)}</div>`); return; }
    const b = document.createElement("button");
    b.className = `mi ${it.danger ? "danger" : ""} ${it.on ? "on" : ""}`;
    b.setAttribute("role", "menuitem");
    b.innerHTML = `${it.icon ? icon(it.icon) : it.html ?? ""}<span>${esc(it.label)}</span>${it.hint ? `<small>${esc(it.hint)}</small>` : ""}`;
    b.onclick = (e) => { e.stopPropagation(); closeMenus(); it.run(); };
    m.append(b);
  });
  document.body.append(m);
  const r = anchor.getBoundingClientRect();
  const w = m.offsetWidth, h = m.offsetHeight;
  m.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.right - w)) + "px";
  m.style.top = (r.bottom + h + 8 > innerHeight ? Math.max(8, r.top - h - 6) : r.bottom + 6) + "px";
}
function closeMenus() { all(".menu").forEach((m) => m.remove()); }
// A menu closes when the mouse goes down outside it. Never on "click": the click that opens a menu could close it again.
document.addEventListener("pointerdown", (e) => { if (!e.target.closest?.(".menu")) closeMenus(); }, true);

const download = (name, text, type = "text/plain") => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};
