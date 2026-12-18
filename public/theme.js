// Runs before the page draws, so the chosen theme never flashes.
(function () {
  if (location.protocol === "file:") location.replace("http://localhost:8787/");
  const t = localStorage.getItem("sh_theme") || "light";
  const dark = t === "dark" || (t === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
  document.documentElement.lang = localStorage.getItem("sh_lang") || ((navigator.language || "en").slice(0, 2) === "fr" ? "fr" : "en");
})();
