// The English / Français switch on the privacy, terms and legal notice pages.
(function () {
  const root = document.documentElement;
  function show(lang) {
    root.lang = lang === "fr" ? "fr" : "en";
    document.title = root.dataset[root.lang] + " · SudoHook";
    for (const b of document.querySelectorAll("[data-lang]")) b.setAttribute("aria-pressed", String(b.dataset.lang === root.lang));
  }
  for (const b of document.querySelectorAll("[data-lang]")) b.onclick = () => { localStorage.setItem("sh_lang", b.dataset.lang); show(b.dataset.lang); };
  show(root.lang);
  // /privacy#youtube-ai works in both languages: it lands on the French copy (id + "-fr") when French is shown.
  const jump = () => {
    const id = decodeURIComponent(location.hash.slice(1));
    if (!id) return;
    const en = document.getElementById(id.replace(/-fr$/, "")), fr = document.getElementById(id.replace(/-fr$/, "") + "-fr");
    const el = root.lang === "fr" ? fr ?? en : en ?? fr;
    el?.scrollIntoView();
  };
  for (const b of document.querySelectorAll("[data-lang]")) b.addEventListener("click", jump);
  addEventListener("hashchange", jump);
  jump();
})();
