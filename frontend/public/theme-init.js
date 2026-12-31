(function () {
  var theme = "system";
  try {
    var stored = localStorage.getItem("kitewell.theme");
    if (stored === "light" || stored === "dark" || stored === "high-contrast") {
      theme = stored;
    }
  } catch {
    // Storage can be disabled; keep the system default.
  }
  var resolved = theme;
  if (theme === "system") {
    try {
      if (matchMedia("(prefers-contrast: more)").matches) resolved = "high-contrast";
      else if (matchMedia("(prefers-color-scheme: dark)").matches) resolved = "dark";
      else resolved = "light";
    } catch {
      resolved = "dark";
    }
  }
  document.documentElement.setAttribute("data-theme", resolved);
})();
