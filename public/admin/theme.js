// Runs before the page draws, so the chosen theme never flashes. The control room keeps its own choice.
(function () {
  const t = localStorage.getItem("sh_admin_theme") || "light";
  document.documentElement.classList.toggle("dark", t === "dark");
})();
