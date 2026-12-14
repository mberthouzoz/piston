// Terms and Privacy pages: readable without an account. Only the operator's identity comes from the server
// (config.php, « exploitant »); if it is missing, the page says so instead of making up a name.
const MISSING = "(à compléter par l'exploitant dans config.php)";

async function fill() {
  let e = {};
  try {
    const r = await fetch("/api/exploitant", { headers: { "X-Piston": "1" }, credentials: "same-origin", cache: "no-store" });
    if (r.ok) e = await r.json();
  } catch {
    // Network down: the fields stay « à compléter ».
  }
  for (const el of document.querySelectorAll("[data-exploitant]")) {
    const v = String(e[el.dataset.exploitant] || "").trim();
    if (el.dataset.exploitant === "contact" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) {
      const a = document.createElement("a");
      a.href = `mailto:${v}`;
      a.textContent = v;
      el.replaceChildren(a);
    } else {
      el.textContent = v || MISSING;
    }
  }
}

fill();
