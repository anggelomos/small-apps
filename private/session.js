// Logged-in dashboard: private apps first, the "Public" label, and the logout pill + dialog.
// Served only with a valid session (middleware.js); the public dashboard imports it after /api/me says OK.

const PRIVATE_APPS = [
  { name: "Viandas Tottis", desc: "Pick the week's viandas and send them to Sexto.", href: "/private/viandas/",
    icon: `<span class="icon plain"><span class="emoji">🍱</span></span>` },
  { name: "Morning visualization", desc: "Listen to a day in your life in 2030.", href: "/private/morning-visualization/",
    icon: `<span class="icon plain"><span class="emoji">🌅</span></span>` },
  { name: "Craving Log", desc: "Pause before a craving, or log one you already did.", href: "/private/craving-log/",
    icon: `<span class="icon plain"><svg viewBox="0 0 48 48">
      <circle cx="24" cy="24" r="16" fill="#fff" stroke="#15181d" stroke-width="2.4"></circle>
      <rect x="17.4" y="16" width="4.8" height="16" rx="2.4" fill="#7c5cf0"></rect>
      <rect x="25.8" y="16" width="4.8" height="16" rx="2.4" fill="#7c5cf0"></rect>
    </svg></span>` },
  { name: "Morning Pages", desc: "Write your morning pages, then send them.", href: "/private/morning-pages/",
    icon: `<span class="icon plain"><svg viewBox="0 0 48 48">
      <rect x="12" y="8" width="24" height="32" rx="3.5" fill="#fff" stroke="#15181d" stroke-width="2.4"></rect>
      <path d="M17 17h14M17 23h14M17 29h9" stroke="#11a05a" stroke-width="2.4" stroke-linecap="round"></path>
    </svg></span>` },
];

const CSS = `
  .logout-btn {
    position: absolute;
    top: 0.9rem;
    right: 0;
    padding: 0.45rem 0.8rem;
    border: 1px solid var(--line);
    border-radius: 999px;
    background: var(--surface);
    color: var(--muted);
    font-size: 0.85rem;
    cursor: pointer;
    transition: color 160ms ease, border-color 160ms ease;
  }
  .logout-btn:hover, .logout-btn:focus-visible { color: var(--ink); border-color: #cfcfcf; outline: 0; }
  .icon .emoji { font-size: 1.75rem; line-height: 1; }

  .overlay {
    position: fixed;
    inset: 0;
    z-index: 20;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 1rem;
    background: rgba(10, 10, 10, 0.32);
    animation: fade 160ms ease;
  }
  .sheet {
    width: min(100%, 23rem);
    padding: 1.4rem;
    border-radius: 1.1rem;
    background: var(--surface);
    box-shadow: 0 24px 80px rgba(0, 0, 0, 0.2);
    animation: rise 200ms ease;
  }
  .sheet h2 { font-size: 1.2rem; font-weight: 700; margin-bottom: 0.4rem; }
  .sheet p { color: var(--muted); font-size: 0.93rem; line-height: 1.45; margin-bottom: 1.1rem; }
  .actions { display: flex; gap: 0.6rem; justify-content: flex-end; }
  .btn {
    min-width: 5.5rem;
    padding: 0.7rem 1rem;
    border: 1px solid var(--line);
    border-radius: 0.75rem;
    background: var(--surface);
    font-size: 0.95rem;
    font-weight: 600;
    cursor: pointer;
  }
  .btn.danger { border-color: var(--danger); background: var(--danger); color: #fff; }
  .btn:disabled { opacity: 0.6; cursor: default; }

  @keyframes fade { from { opacity: 0; } }
  @keyframes rise { from { transform: translateY(12px); opacity: 0; } }

  @media (max-width: 520px) {
    .overlay { align-items: flex-end; padding: 0; }
    .sheet {
      width: 100%;
      border-radius: 1.2rem 1.2rem 0 0;
      padding-bottom: calc(1.4rem + env(safe-area-inset-bottom));
    }
    .actions .btn { flex: 1; }
  }

  @media (min-width: 760px) {
    .logout-btn { top: 1rem; }
  }
`;

const DIALOG = `
  <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
    <h2 id="confirm-title">Log out on this device?</h2>
    <p>You'll need a new code to get back in on this device.</p>
    <div class="actions">
      <button class="btn" type="button" data-cancel>Cancel</button>
      <button class="btn danger" type="button" data-yes>Yes</button>
    </div>
  </div>
`;

export default function init({ card, refresh }) {
  const style = document.createElement("style");
  style.textContent = CSS;
  document.head.append(style);

  // Private apps go in their own section above the public one, which gets a "Public" label.
  const publicSection = document.getElementById("apps-section");
  const section = document.createElement("section");
  section.className = "apps-section";
  section.setAttribute("aria-label", "Private apps");
  const gallery = document.createElement("div");
  gallery.className = "gallery";
  gallery.append(...PRIVATE_APPS.map(card));
  section.append(gallery);
  publicSection.before(section);

  const label = document.createElement("h2");
  label.className = "section-label";
  label.textContent = "Public";
  publicSection.prepend(label);

  // Logout pill + confirmation (a bottom sheet on mobile).
  const pill = document.createElement("button");
  pill.className = "logout-btn";
  pill.type = "button";
  pill.textContent = "Log out";
  document.querySelector("header").append(pill);

  const dialog = document.createElement("div");
  dialog.className = "overlay";
  dialog.hidden = true;
  dialog.innerHTML = DIALOG;
  document.body.append(dialog);
  const yes = dialog.querySelector("[data-yes]");

  const close = () => { dialog.hidden = true; };
  pill.onclick = () => { dialog.hidden = false; yes.focus(); };
  dialog.addEventListener("click", (e) => { if (e.target === dialog) close(); });
  dialog.querySelector("[data-cancel]").onclick = close;
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !dialog.hidden) close(); });
  yes.onclick = async () => {
    yes.disabled = true;
    try {
      localStorage.removeItem("small-apps:session");
      await fetch("/api/logout", { method: "POST" });
    } finally {
      location.reload();
    }
  };

  refresh();
}
