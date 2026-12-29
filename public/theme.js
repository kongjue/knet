// Sets the theme before the first paint. A file of its own: the panel's CSP blocks inline scripts.
(function () {
  try {
    var pref = localStorage.getItem("homelab-theme");
    var isDark =
      pref === "dark" ||
      (pref !== "light" &&
        window.matchMedia &&
        window.matchMedia("(prefers-color-scheme: dark)").matches);
    var isDesktop =
      window.matchMedia && window.matchMedia("(min-width: 768px)").matches;
    var themeColor = isDark ? "#0d0e11" : isDesktop ? "#ffffff" : "#f4f5f7";
    var root = document.documentElement;
    root.classList.toggle("dark", isDark);
    root.style.colorScheme = isDark ? "dark" : "light";
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", themeColor);
    var scheme = document.querySelector('meta[name="color-scheme"]');
    if (scheme) scheme.setAttribute("content", isDark ? "dark" : "light");
  } catch (err) {
    console.warn("[theme] bootstrap failed:", err);
  }
})();
