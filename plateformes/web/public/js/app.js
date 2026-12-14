// The account screens (sign-in, sign-up, recovery key, forgotten password), then the open application: side menu
// and views (views.js) chosen by the address (#/offres, #/recherche/identite…). No personal data in the DOM beyond
// the screen shown; the vault key only lives in memory.

import { createApi, ApiError } from "./api.js";
import { CryptoError, MIN_PASSWORD_LENGTH } from "./crypto.js";
import { normalizeUsername, Session } from "./vault.js";
import { SessionResume, recordActivity, recentActivity } from "./session_resume.js";
import { saveStep, InvalidProfile } from "./profile.js";
import { aiProvider, cleanKey, suspiciousPrefix, testKey } from "./ai.js";
import { icon, placeIcons, todayView, aiKeysView, stepView, searchView } from "./views.js";
import { usageView, careerView } from "./views_career.js";
import { execute, EngineError, rate } from "./engine.js";
import * as career from "./career.js";
import { ReadError, fileText } from "./document_reader.js";
import * as listings from "./listings.js";
import { addListingView, listingView, offersView, sourcesView } from "./views_listings.js";
import * as evaluationResult from "./evaluation.js";
import * as applicationPackage from "./application_package.js";
import { fileName, fillTemplate } from "./word.js";

const api = createApi();
const IDLE_MS = 30 * 60 * 1000;   // vault closed after 30 minutes of inactivity
let session = null;
let timer = null;
const ui = { ajout: null, filtres: {}, occupe: null, piece: "cv" };   // ajout: the kind of the open add form (« Ton parcours »); filtres: those of « Offres »

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

// --- Messages -------------------------------------------------------------------------------------

const MESSAGES = {
  identifiants_incorrects: "Pseudonyme ou mot de passe incorrect.",
  identifiant_pris: "Ce pseudonyme est déjà pris : choisis-en un autre.",
  inscriptions_fermees: "Les inscriptions sont fermées pour le moment.",
  identifiant_invalide: "Pseudonyme : 3 à 64 caractères, lettres minuscules, chiffres, « . », « _ » ou « - ».",
  trop_de_requetes: "Trop d'essais : attends quelques minutes avant de recommencer.",
  mot_de_passe_court: `Le mot de passe doit faire ${MIN_PASSWORD_LENGTH} caractères au moins.`,
  mot_de_passe_faible: "Ce mot de passe se devine trop vite (suite, répétition, mot courant ou pseudonyme) : choisis une phrase.",
  mots_de_passe_differents: "Les deux mots de passe ne sont pas identiques.",
  conditions_a_accepter: "Pour créer ton compte, accepte les conditions d'utilisation.",
  cle_recuperation_invalide: "Cette clé de récupération n'a pas le bon format (52 caractères).",
  cle_incorrecte: "Impossible d'ouvrir le coffre avec cette clé.",
  coffre_illisible: "Le coffre n'a pas pu être déchiffré.",
  reseau: "Le serveur ne répond pas. Vérifie ta connexion, puis réessaie.",
  coffre_trop_grand: "Ton coffre dépasse la taille permise.",
};

const sentence = (m) => m.charAt(0).toUpperCase() + m.slice(1) + (/[.!?]$/.test(m) ? "" : ".");

function errorText(e) {
  if (e instanceof EngineError) return e.message;
  if (e instanceof evaluationResult.EvaluationError || e instanceof applicationPackage.PackageError) return sentence(e.message);
  if (e instanceof career.InvalidCareer || e instanceof ReadError || e instanceof listings.BrokenRoute) return sentence(e.message);
  if (e instanceof InvalidProfile) return e.message.charAt(0).toUpperCase() + e.message.slice(1) + ".";
  if (e instanceof ApiError && e.code === "trop_de_requetes" && Number.isInteger(e.details.reessayer_dans)) {
    const min = Math.max(1, Math.ceil(e.details.reessayer_dans / 60));
    return `Trop d'essais : réessaie dans ${min} minute${min > 1 ? "s" : ""}.`;
  }
  if (e && typeof e.code === "string" && e.code in MESSAGES) return MESSAGES[e.code];
  if (e instanceof CryptoError) return "Le chiffrement a échoué dans ce navigateur.";
  console.error(e);   // unexpected error: kept in the console so it can be understood
  return "Une erreur est survenue. Réessaie dans un moment.";
}

function showError(form, e) {
  const zone = $("[data-erreur]", form);
  zone.textContent = typeof e === "string" ? e : errorText(e);
  zone.hidden = false;
}

function clearError(form) {
  const zone = $("[data-erreur]", form);
  if (zone) {
    zone.hidden = true;
    zone.textContent = "";
  }
}

// Message after an action (flash_message macro): a success closes by itself, a refusal stays until its cross is
// clicked.
let flashDelay = null;
function flash(text, ok = true) {
  const f = $("[data-flash]");
  f.hidden = true;
  f.classList.toggle("ko", !ok);
  f.setAttribute("role", ok ? "status" : "alert");
  f.querySelector(":scope > svg.icone").replaceWith(icon(ok ? "coche" : "info"));
  $("[data-flash-texte]", f).textContent = text;
  f.hidden = false;
  clearTimeout(flashDelay);
  if (ok) flashDelay = setTimeout(() => { f.hidden = true; }, 5000);
}

// --- Screens --------------------------------------------------------------------------------------

function goTo(name) {
  for (const e of $$("[data-ecran]")) e.hidden = e.dataset.ecran !== name;
  const screen = $(`[data-ecran="${name}"]`);
  const form = $("form", screen);
  if (form) clearError(form);
  const first = screen && $$("input:not([readonly]):not([type=checkbox])", screen).find((i) => !i.value);
  if (first) {
    first.focus();
  } else if (screen) {
    const title = $("h1", screen) || screen;
    title.setAttribute("tabindex", "-1");
    title.focus();
  }
}

async function busy(text, work) {
  const previousScreen = $("[data-ecran]:not([hidden])");
  $("[data-attente-texte]").textContent = text;
  for (const e of $$("[data-ecran]")) e.hidden = e.dataset.ecran !== "attente";
  try {
    return await work();
  } catch (e) {
    for (const x of $$("[data-ecran]")) x.hidden = x !== previousScreen;
    throw e;
  }
}

function values(form) {
  return Object.fromEntries(new FormData(form).entries());
}

function checkBoth(v) {
  if ((v.mdp || "").length < MIN_PASSWORD_LENGTH) throw { code: "mot_de_passe_court" };
  if (v.mdp !== v.mdp2) throw { code: "mots_de_passe_differents" };
}

function clearPasswords() {
  for (const i of $$("input[type=password]")) i.value = "";
}

// --- Vault open ----------------------------------------------------------------------------------

const sessionResume = new SessionResume({ dureeMs: IDLE_MS });

function openVault(s) {
  session = s;
  sessionResume.keep(s.username, s.rawVaultKey);
  clearPasswords();
  $("[data-identifiant]").textContent = s.username;
  appMode(true);
  show();
  watchIdle();
}

function versionBump() {
  $("[data-version]").textContent = session ? `Coffre enregistré (version ${session.version}).` : "";
}

function closeVault(message) {
  sessionResume.erase();
  if (session) session.forget();
  session = null;
  clearTimeout(timer);
  clearPasswords();
  for (const d of $$("dialog[open]")) d.close();
  appMode(false);
  $("[data-vue-app]").replaceChildren();
  if (location.hash) history.replaceState(null, "", location.pathname);
  goTo("connexion");
  if (message) flash(message);
}

// --- Application open: side menu and views ---------------------------------------------------------

/** Switches from the welcome cards (bar with the brand) to the application (side menu), or back. */
function appMode(yes) {
  document.body.classList.toggle("accueil", !yes);
  $("header.barre-accueil").hidden = yes;
  const menu = $("body > aside.menu-lateral");
  if (yes && !menu) {
    const m = $("#modele-menu").content.firstElementChild.cloneNode(true);
    placeIcons(m);
    document.body.prepend(m);
  } else if (!yes && menu) {
    menu.remove();
  }
  if (yes) for (const e of $$("[data-ecran]")) e.hidden = true;
  else for (const v of $$("[data-vue-app], [data-vue]")) v.hidden = true;
}

const VIEWS = {
  aujourdhui: { titre: "Aujourd'hui", nav: "aujourdhui", render: todayView },
  offres: { titre: "Offres", nav: "offres", render: (d) => offersView(d, ui.filtres, ui) },
  recherche: { titre: "Ma recherche", nav: "recherche", render: searchView },
  parcours: { titre: "Ton parcours", nav: "parcours", render: (d) => careerView(d, ui) },
  sources: { titre: "Sources d'annonces", nav: "sources", render: sourcesView },
  "cles-ia": { titre: "Clés d'IA", nav: "cles-ia", render: aiKeysView },
  consommation: { titre: "Consommation de l'IA", nav: "consommation", render: usageView },
  compte: { titre: "Ton compte", nav: "compte", statique: true },
};

/** The view for the address: #/ (Aujourd'hui), #/offres, #/recherche, #/recherche/<step>, #/cles-ia, #/compte…; an
 *  unknown address (including the old #/reglages) leads to Aujourd'hui. */
function show({ garderDefilement: keepScroll = false } = {}) {
  if (!session) return;
  const [name = "", under = ""] = location.hash.replace(/^#\/?/, "").split("/");
  let view = VIEWS[name || "aujourdhui"] || VIEWS.aujourdhui;
  let nodes = null;
  let title = view.titre;
  let nav = view.nav;
  if (name === "recherche" && under) {
    nodes = stepView(under, session.data);
    if (nodes) title = under === "pretri" ? nodes[1].textContent : `${nodes[1].textContent} · Ma recherche`;
    if (under === "pretri") nav = "pretri";
  } else if (name === "annonce" && under) {
    view = VIEWS.offres;
    nodes = listingView(session.data, under, ui);
    const f = (session.data.annonces || []).find((x) => x.empreinte === under);
    title = f ? `${f.entreprise} · ${f.titre}` : "Annonce introuvable";
  } else if (name === "offres" && under === "ajout") {
    nodes = addListingView();
    title = "Ajouter une annonce · Offres";
  }
  if (!nodes && !view.statique) nodes = view.render(session.data);
  const app = $("[data-vue-app]");
  const account = $('[data-vue="compte"]');
  if (view.statique) {
    app.hidden = true;
    app.replaceChildren();
    versionBump();
    account.hidden = false;
  } else {
    account.hidden = true;
    app.replaceChildren(...nodes.flat(Infinity).filter(Boolean));
    app.hidden = false;
    if (window.PistonChamps) window.PistonChamps.preparer(app);
  }
  document.title = `${title} · Piston`;
  for (const a of $$("aside.menu-lateral [data-nav]")) {
    const active = a.dataset.nav === nav;
    a.classList.toggle("actif", active);
    if (active) a.setAttribute("aria-current", under && nav !== "pretri" ? "true" : "page");
    else a.removeAttribute("aria-current");
  }
  // Narrow screen: the menu is a scrolling bar; the link of the open page stays visible in it.
  const bar = $("aside.menu-lateral nav");
  const opened = $("aside.menu-lateral a.actif");
  if (bar && opened && bar.scrollWidth > bar.clientWidth) {
    bar.scrollLeft = opened.offsetLeft - (bar.clientWidth - opened.offsetWidth) / 2;
  }
  if (!keepScroll) {
    window.scrollTo(0, 0);
    const h1 = $("h1", view.statique ? account : app);
    if (h1) h1.focus({ preventScroll: true });
  }
}

window.addEventListener("hashchange", () => {
  ui.ajout = null;
  ui.piece = "cv";
  show();
});

/** Saves a change to the vault; an expired session closes the vault. */
async function modifyVault(fn) {
  try {
    await session.modify(fn);
  } catch (e) {
    if (e instanceof ApiError && e.code === "session_requise") closeVault("Ta session a expiré : reconnecte-toi.");
    throw e;
  }
}

// A step of « Ma recherche »: the fields are validated as in the desktop app, then saved encrypted.
$("[data-vue-app]").addEventListener("submit", async (ev) => {
  const f = ev.target.closest("form[data-etape]");
  if (!f) return;
  ev.preventDefault();
  clearError(f);
  const button = $("button.go", f);
  button.disabled = true;
  f.setAttribute("aria-busy", "true");
  try {
    const profile = saveStep(session.data.profil || {}, f.dataset.etape, new FormData(f));
    await modifyVault((d) => { d.profil = profile; });
    show({ garderDefilement: true });
    flash("Enregistré.");
  } catch (e) {
    if (!session) return;
    showError(f, e);
    $("[data-erreur]", f).scrollIntoView({ block: "center" });
    button.disabled = false;
    f.removeAttribute("aria-busy");
  }
});

// --- Listings ------------------------------------------------------------------------------------ The search
// reads job sites through the server relay (CORS), at a person's pace: at most one request every 0.8 s. It works
// on a copy, then saves the listings all at once.

let lastRequest = 0;
async function relay(method, url, json = null) {
  const pending = 800 - (Date.now() - lastRequest);
  if (pending > 0) await new Promise((r) => { setTimeout(r, pending); });
  lastRequest = Date.now();
  const r = await api("POST", "/relais", json ? { methode: method, url, json } : { methode: method, url });
  const path = url.split("?")[0];
  if (r.statut >= 400) throw new listings.BrokenRoute(`${method} ${path} → HTTP ${r.statut}`);
  try {
    return JSON.parse(r.corps);
  } catch {
    throw new listings.BrokenRoute(`${method} ${path} → réponse non JSON`);
  }
}

let searchInProgress = false;
const LISTING_FORMS = {
  async rechercherAnnonces(f) {
    if (searchInProgress) return;
    searchInProgress = true;
    const pending = $("[data-attente]", f);
    try {
      const copy = structuredClone(session.data);
      const r = await listings.runSearch(copy, relay, (t) => { if (pending) pending.textContent = t; });
      await modifyVault((d) => {
        d.annonces = copy.annonces;
        d.recherche = copy.recherche;
      });
      ui.filtres = {};
      show();
      flash(r.nouvelles ? `${r.nouvelles} nouvelle${r.nouvelles > 1 ? "s" : ""} annonce${r.nouvelles > 1 ? "s" : ""}, dont ${r.nouvelles - r.ecartees} à trancher.`
        : "Aucune nouvelle annonce depuis la dernière recherche.", !r.erreurs.length || r.trouvees > 0);
    } finally {
      searchInProgress = false;
    }
  },

  async decision(f, ev) {
    const type = ev.submitter && ev.submitter.value;
    const fd = new FormData(f);
    await modifyVault((d) => {
      listings.decide(d.annonces || [], f.dataset.decision, type, { raisons: fd.getAll("raisons"), note: fd.get("note") });
    });
    show({ garderDefilement: true });
    flash(`${listings.DECISION_LABELS[type].texte} : enregistré.`);
  },

  async ajoutAnnonce(f) {
    const v = values(f);
    let sheet;
    await modifyVault(async (d) => {
      d.annonces ||= [];
      sheet = await listings.addManually(d.annonces, v);
      listings.preSort(d.annonces, d.profil, new Set([sheet.empreinte]));
    });
    location.hash = `#/annonce/${sheet.empreinte}`;
    flash(sheet.statut === "C" ? `Ajoutée, mais écartée par le pré-tri : ${sheet.motif}.` : "Annonce ajoutée.");
  },

  async sources(f) {
    const chosenItems = new FormData(f).getAll("sources");
    if (!chosenItems.length) throw new listings.BrokenRoute("garde au moins une source");
    await modifyVault((d) => { (d.recherche ||= {}).sources_actives = chosenItems; });
    flash("Enregistré.");
  },
};

$("[data-vue-app]").addEventListener("submit", (ev) => {
  const f = ev.target;
  const key = Object.keys(LISTING_FORMS).find((k) => k in f.dataset);
  if (!key) return;
  ev.preventDefault();
  send(f, () => LISTING_FORMS[key](f, ev));
});

// Offres filters: applied immediately (the text one after a short pause).
let filterDelay = null;
function filterOffers(f, keepFocus) {
  ui.filtres = values(f);
  show({ garderDefilement: true });
  if (keepFocus) {
    const field = $(`[data-filtres-offres] [name="${keepFocus}"]`);
    if (field) {
      field.focus();
      if (field.setSelectionRange) field.setSelectionRange(field.value.length, field.value.length);
    }
  }
}
$("[data-vue-app]").addEventListener("input", (ev) => {
  const f = ev.target.closest("form[data-filtres-offres]");
  if (!f || ev.target.name !== "q") return;
  clearTimeout(filterDelay);
  filterDelay = setTimeout(() => filterOffers(f, "q"), 250);
});
$("[data-vue-app]").addEventListener("change", (ev) => {
  const f = ev.target.closest("form[data-filtres-offres]");
  if (f && ev.target.tagName === "SELECT") filterOffers(f, ev.target.name);
});
$("[data-vue-app]").addEventListener("submit", (ev) => {
  if (ev.target.matches("form[data-filtres-offres]")) ev.preventDefault();
});

/** An AI task on a listing: it works on a copy; only the listing and the usage come back. */
async function withListingAi(fingerprintId, work) {
  const copy = structuredClone(session.data);
  const calls = [];
  const exec = async (t) => {
    const r = await execute(copy, t);
    calls.push([t.nom, r]);
    return r;
  };
  const result = await work(copy, exec);
  for (const [name, r] of calls) rate(copy, name, r.fournisseur, r);
  const sheet = (copy.annonces || []).find((f) => f.empreinte === fingerprintId);
  await modifyVault((d) => {
    d.consommation = copy.consommation;
    const i = (d.annonces || []).findIndex((f) => f.empreinte === fingerprintId);
    if (i >= 0 && sheet) d.annonces[i] = sheet;
  });
  return result;
}

/** A long AI action: only one at a time, and the screen shows it (ui.busy). */
async function holdAi(key, work) {
  if (ui.occupe) return;
  ui.occupe = key;
  show({ garderDefilement: true });
  try {
    await work();
  } finally {
    ui.occupe = null;
    if (session) show({ garderDefilement: true });
  }
}

const verdictCaption = (ev) => evaluationResult.verdict(ev.note_globale, ev.adequation_profil, ev.criteres).libelle.toLowerCase();

async function evaluateOne(fingerprintId) {
  await holdAi(`evaluer:${fingerprintId}`, async () => {
    const { ev, ecartee: dismissed } = await withListingAi(fingerprintId, (copy, exec) => evaluationResult.evaluate(copy, fingerprintId, exec));
    flash(`Évaluée : ${ev.note_globale}/100, profil ${ev.adequation_profil} %, avis ${verdictCaption(ev)}.${dismissed ? " Hors de ta recherche selon l'IA : rangée dans les non." : ""}`);
  });
}

async function evaluateAll() {
  const list = (await evaluationResult.toEvaluate(session.data)).filter((f) => f.statut === "nouvelle");
  if (!list.length) {
    flash("Rien à évaluer : chaque annonce à trancher a déjà sa note.");
    return;
  }
  await holdAi("evaluer-toutes", async () => {
    let n = 0;
    let dismissedList = 0;
    for (const f of list) {
      const state = $("[data-progres-evaluation]");
      if (state) state.textContent = `Évaluation ${n + 1} sur ${list.length} : ${f.titre}`;
      try {
        const r = await withListingAi(f.empreinte, (copy, exec) => evaluationResult.evaluate(copy, f.empreinte, exec));
        n++;
        if (r.ecartee) dismissedList++;
      } catch (e) {
        if (!session) return;
        flash(`${n} annonce${n > 1 ? "s" : ""} évaluée${n > 1 ? "s" : ""}, puis : ${errorText(e)}`, false);
        return;
      }
    }
    flash(`${n} annonce${n > 1 ? "s" : ""} évaluée${n > 1 ? "s" : ""}${dismissedList ? `, dont ${dismissedList} rangée${dismissedList > 1 ? "s" : ""} dans les non par l'IA` : ""}.`);
  });
}

async function producePackage(fingerprintId) {
  const f = session.data.annonces.find((x) => x.empreinte === fingerprintId);
  if (f && f.dossier && !await confirm("Refaire le dossier ?", "L'IA réécrit l'analyse, le CV et la lettre ; la version actuelle est remplacée.", "Refaire")) return;
  await holdAi(`dossier:${fingerprintId}`, async () => {
    await withListingAi(fingerprintId, (copy, exec) => applicationPackage.produce(copy, fingerprintId, exec, (t) => {
      const state = $("[data-progres-dossier]");
      if (state) state.textContent = `Préparation du dossier : ${t}…`;
    }));
    ui.piece = "cv";
    flash("Dossier prêt : relis le CV et la lettre avant de les envoyer.");
  });
}

async function downloadDocument(fingerprintId, piece) {
  const f = session.data.annonces.find((x) => x.empreinte === fingerprintId);
  if (!f || !f.dossier) return;
  const r = await fetch(`/templates/${piece === "cv" ? "CV" : "Lettre"}.docx`);
  if (!r.ok) throw new listings.BrokenRoute("le modèle Word n'a pas pu être chargé");
  const bytes = await fillTemplate(new Uint8Array(await r.arrayBuffer()), f.dossier.pieces[piece], piece);
  downloadFile(fileName((session.data.profil || {}).identite || {}, f, piece), bytes,
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
}

async function listingAction(b) {
  if (b.dataset.evaluer) return evaluateOne(b.dataset.evaluer);
  if ("evaluerToutes" in b.dataset) return evaluateAll();
  if (b.dataset.produireDossier) return producePackage(b.dataset.produireDossier);
  if (b.dataset.telechargerPiece) return downloadDocument(b.dataset.empreinte, b.dataset.telechargerPiece);
  if (b.dataset.piece) {
    ui.piece = b.dataset.piece;
    show({ garderDefilement: true });
    const active = $(`[data-piece="${ui.piece}"]`);
    if (active) active.focus();
    return;
  }
  if (b.dataset.filtreStatut) {
    ui.filtres = { statut: b.dataset.filtreStatut };
    if (location.hash === "#/offres") show();
    return;
  }
  if (b.dataset.oublierAnnonce) {
    const fingerprintId = b.dataset.oublierAnnonce;
    if (!await confirm("Oublier cette annonce ?", "Elle disparaît de ton coffre ; une prochaine recherche pourra la retrouver comme nouvelle.", "Oublier")) return;
    await modifyVault((d) => { d.annonces = (d.annonces || []).filter((f) => f.empreinte !== fingerprintId); });
    location.hash = "#/offres";
    flash("Annonce oubliée.");
  }
}

// --- Ton parcours --------------------------------------------------------------------------------- An AI task
// works on a copy of the vault: nothing is written if it fails. Then the sections it changed (parcours, profil,
// consommation) are saved all at once.

const AI_SECTIONS = ["parcours", "profil", "consommation"];

async function withAi(work) {
  const copy = structuredClone(session.data);
  const calls = [];
  const exec = async (t) => {
    const r = await execute(copy, t);
    calls.push([t.nom, r]);
    return r;
  };
  const result = await work(copy, exec);
  for (const [name, r] of calls) rate(copy, name, r.fournisseur, r);
  await modifyVault((d) => { for (const k of AI_SECTIONS) if (k in copy) d[k] = copy[k]; });
  return result;
}

/** A simple change to the career base, saved immediately. */
async function changeCareer(fn) {
  await modifyVault((d) => fn(career.inside(d)));
}

let confirmationResponse = null;
function confirm(title, text, button) {
  const d = $("#modale-confirmer");
  $("[data-confirmer-titre]", d).textContent = title;
  $("[data-confirmer-texte]", d).textContent = text;
  $("[data-confirmer-ok]", d).textContent = button;
  d.returnValue = "";
  d.showModal();
  return new Promise((resolve) => {
    confirmationResponse = resolve;
  });
}
$("#modale-confirmer").addEventListener("close", (ev) => {
  if (confirmationResponse) confirmationResponse(ev.target.returnValue === "oui");
  confirmationResponse = null;
});

function importSummary(b) {
  const chunks = [`${b.ajoutes} élément${b.ajoutes > 1 ? "s" : ""} rangé${b.ajoutes > 1 ? "s" : ""} dans ta base`];
  if (b.doublons) chunks.push(`${b.doublons} déjà là`);
  const profile = Object.entries(b.profil || {}).map(([g, n]) => `${n} ${{ formation: "formation", certification: "certification", langue: "langue" }[g]}${n > 1 ? "s" : ""}`);
  if (profile.length) chunks.push(`${profile.join(", ")} ajoutée${profile.length > 1 || Object.values(b.profil)[0] > 1 ? "s" : ""} à « Ma recherche »`);
  if (b.niveau) chunks.push(`niveau visé : ${b.niveau}`);
  let t = chunks.join(" ; ") + ".";
  if (b.ecartes.length) t += ` ${b.ecartes.length} passage${b.ecartes.length > 1 ? "s" : ""} écarté${b.ecartes.length > 1 ? "s" : ""} : introuvable${b.ecartes.length > 1 ? "s" : ""} mot pour mot dans ton CV.`;
  return t;
}

/** Submits a form of the screen, with the button disabled and the error shown in its area. */
async function send(f, work) {
  clearError(f);
  const buttons = $$("button", f);
  buttons.forEach((b) => { b.disabled = true; });
  f.setAttribute("aria-busy", "true");
  const pending = $("[data-attente]", f);
  if (pending) pending.hidden = false;
  try {
    await work();
  } catch (e) {
    if (!session) return;
    if (e instanceof ApiError && e.code === "session_requise") return;
    if (pending) pending.hidden = true;
    showError(f, e);
    buttons.forEach((b) => { b.disabled = false; });
    f.removeAttribute("aria-busy");
  }
}

const CAREER_FORMS = {
  async importCv(f) {
    const file = $("input[type=file]", f).files[0];
    const pasted = $("textarea[name=texte]", f).value.trim();
    let text;
    let name;
    if (file) {
      text = await fileText(file);
      name = file.name;
    } else if (pasted) {
      text = pasted;
      name = "CV collé";
    } else {
      throw new career.InvalidCareer("choisis ton CV ou colle son texte");
    }
    const b = await withAi((copy, exec) => career.importCv(copy, text, name, exec).then((x) => x.bilan));
    show();
    flash(importSummary(b));
  },

  async repondre(f) {
    const response = $("textarea[name=reponse]", f).value;
    const b = await withAi((copy, exec) => career.answer(copy, response, exec).then((x) => x.bilan));
    show({ garderDefilement: true });
    const field = $("[data-repondre] textarea");
    if (field) field.focus();
    if (b.suivant) flash("Expérience approfondie : on passe à la suivante.");
    else if (b.ecartes.length) flash(`${b.ecartes.length} ajout${b.ecartes.length > 1 ? "s" : ""} écarté${b.ecartes.length > 1 ? "s" : ""} : introuvable${b.ecartes.length > 1 ? "s" : ""} mot pour mot dans ta réponse.`, false);
  },

  async modifierElement(f) {
    const v = values(f);
    await changeCareer((pc) => career.modify(pc, Number(f.dataset.modifierElement), v));
    show({ garderDefilement: true });
    flash("Enregistré.");
  },

  async ajoutElement(f) {
    const v = values(f);
    const kind = v.genre;
    const parentItem = v.parent ? Number(v.parent) : null;
    const interview = v.entretien === "oui";
    delete v.genre;
    delete v.parent;
    delete v.entretien;
    await changeCareer((pc) => career.addManually(pc, kind, v, { parent: parentItem, entretien: interview }));
    ui.ajout = null;
    show();
    flash(career.FRAMES.includes(kind) && interview ? "Ajouté : réponds à sa première question." : "Ajouté à ta base.");
  },

  async viderParcours() {
    await changeCareer((pc) => career.clear(pc));
    show();
    flash("Ton parcours est vidé.");
  },
};

$("[data-vue-app]").addEventListener("submit", (ev) => {
  const f = ev.target;
  const key = Object.keys(CAREER_FORMS).find((k) => k in f.dataset);
  if (!key) return;
  ev.preventDefault();
  send(f, () => CAREER_FORMS[key](f));
});

$("[data-vue-app]").addEventListener("change", async (ev) => {
  const t = ev.target;
  if ("fichier" in t.dataset) {
    const name = t.closest("form") && $("[data-nom-fichier]", t.closest("form"));
    if (name) name.textContent = t.files[0] ? t.files[0].name : "Choisir mon CV";
  } else if ("genreAjout" in t.dataset) {
    ui.ajout = t.value;
    show({ garderDefilement: true });
    const g = $("#ajout-genre");
    if (g) g.focus();
  } else if (t.dataset.modeleIa) {
    const id = t.dataset.modeleIa;
    try {
      await modifyVault((d) => { d.cles_ia[id].modele = t.value; });
      show({ garderDefilement: true });
      flash(`${aiProvider(id).nom} utilisera ${t.value}.`);
    } catch (e) {
      if (session) flash(errorText(e), false);
    }
  } else if ("importerParcours" in t.dataset && t.files[0]) {
    const file = t.files[0];
    t.value = "";
    try {
      const text = await file.text();
      const pc = career.inside(session.data);
      let replace = false;
      if (pc.elements.length) {
        replace = await confirm("Remplacer ta base ?", `Oui : ses ${pc.elements.length} éléments et leurs entretiens sont remplacés par le contenu du fichier. Annuler : le fichier s'ajoute à ta base.`, "Remplacer ma base");
      }
      let n = 0;
      await changeCareer((x) => { n = career.importExport(x, text, replace); });
      show();
      flash(`${n} élément${n > 1 ? "s" : ""} repris du fichier.`);
    } catch (e) {
      if (session) flash(errorText(e), false);
    }
  }
});

$("[data-vue-app]").addEventListener("keydown", (ev) => {
  if (ev.key === "Enter" && (ev.ctrlKey || ev.metaKey) && ev.target.matches("[data-repondre] textarea")) {
    ev.preventDefault();
    ev.target.form.requestSubmit();
  }
});

async function careerAction(b) {
  const d = b.dataset;
  if ("ouvrirAjout" in d) {
    ui.ajout = d.ouvrirAjout;
    show({ garderDefilement: true });
    const g = $("#ajout-titre");
    if (g) g.focus();
  } else if ("fermerAjout" in d) {
    ui.ajout = null;
    show({ garderDefilement: true });
  } else if ("passerEntretien" in d) {
    await changeCareer((pc) => career.skip(pc));
    show();
  } else if (d.reprendreElement) {
    await changeCareer((pc) => career.resume(pc, Number(d.reprendreElement)));
    show();
  } else if (d.retirerElement) {
    const ok = await confirm(`Retirer « ${d.titre} » ?`, d.enfants ? "Ce qui est rangé dessous et son entretien partent avec lui." : "Il est retiré de ta base.", "Retirer");
    if (!ok) return;
    await changeCareer((pc) => career.remove(pc, Number(d.retirerElement)));
    show({ garderDefilement: true });
    flash("Retiré de ta base.");
  } else if ("exporterParcours" in d) {
    downloadFile(`piston-parcours-${new Date().toISOString().slice(0, 10)}.json`, career.exportData(career.inside(session.data)), "application/json");
  }
}

const FLASH_STATES = {
  valide: (f) => `Clé ${f.nom} valide, enregistrée dans ton coffre.`,
  limitee: (f) => `Clé ${f.nom} enregistrée ; ${f.editeur} limite les appels pour l'instant (quota ou crédit).`,
  injoignable: (f) => `Clé ${f.nom} enregistrée, mais ${f.editeur} n'a pas répondu : teste-la plus tard.`,
};

function openModal(id, fid) {
  const d = document.getElementById(id);
  const f = aiProvider(fid);
  $$("input:not([type=hidden])", d).forEach((i) => { i.value = ""; });
  $("input[name=fournisseur]", d).value = fid;
  for (const x of $$("[data-nom-ia]", d)) x.textContent = f.nom;
  for (const x of $$("[data-editeur-ia]", d)) x.textContent = f.editeur;
  const link = $("[data-lien-ia]", d);
  if (link) link.href = f.ou;
  clearError($("form", d));
  d.showModal();
}

function restartTimer() {
  clearTimeout(timer);
  if (!session) return;
  timer = setTimeout(closeForInactivity, IDLE_MS);
  sessionResume.extend();
  recordActivity();
}

/** Forgets the vault key and, unless another tab is in use, closes the session on the server. */
function closeForInactivity() {
  if (!recentActivity(IDLE_MS)) api("DELETE", "/session").catch(() => {});
  closeVault("Coffre refermé après 30 minutes d'inactivité.");
}
for (const ev of ["pointerdown", "keydown"]) document.addEventListener(ev, restartTimer, { passive: true });

function watchIdle() {
  restartTimer();
}

function showKey(key, followUp) {
  $("[data-cle-recuperation]").value = key;
  $("[data-cle-rangee]").checked = false;
  $("[data-cle-continuer]").disabled = true;
  $("[data-copie-faite]").textContent = "";
  $("[data-formulaire=cle]").onsubmit = (ev) => {
    ev.preventDefault();
    $("[data-cle-recuperation]").value = "";
    followUp();
  };
  goTo("cle");
}

function downloadFile(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// --- Forms ----------------------------------------------------------------------------------------

const ACTIONS = {
  async connexion(f, v) {
    const s = await busy("Ouverture du coffre…", () => Session.signIn(api, v.identifiant, v.mdp));
    openVault(s);
  },

  async creation(f, v) {
    checkBoth(v);
    // Accepting the terms is not recorded anywhere: the checkbox is only a required step.
    if (v.conditions !== "oui") throw { code: "conditions_a_accepter" };
    const { session: s, cleRecuperation: recoveryKey } = await busy("Création du compte et chiffrement du coffre…", () =>
      Session.create(api, v.identifiant, v.mdp));
    clearPasswords();
    session = s;
    showKey(recoveryKey, () => {
      history.replaceState(null, "", "#/");
      openVault(s);
    });
  },

  async recuperation(f, v) {
    checkBoth(v);
    const s = await busy("Ouverture du coffre avec ta clé…", () => Session.recover(api, v.identifiant, v.cle, v.mdp));
    $("#recuperation-cle").value = "";
    openVault(s);
    flash("Nouveau mot de passe enregistré.");
  },

  async mdp(f, v) {
    checkBoth(v);
    await session.changePassword(v.ancien, v.mdp);
    f.closest("dialog").close();
    clearPasswords();
    flash("Mot de passe changé. Les autres appareils sont déconnectés.");
  },

  async recup(f, v) {
    const key = await session.newRecoveryKey(v.mdp);
    f.closest("dialog").close();
    clearPasswords();
    appMode(false);
    showKey(key, () => {
      appMode(true);
      show();
      flash("Nouvelle clé de récupération en place.");
    });
  },

  async cle_ia(f, v) {
    const provider = aiProvider(v.fournisseur);
    const key = cleanKey(v.cle);
    if (!key) throw "Cette clé n'a pas l'air complète : copie-la en entier depuis le site du fournisseur.";
    const other = suspiciousPrefix(provider.id, key);
    if (other) throw `Cette clé ressemble à une clé ${other} : ajoute-la sur la ligne ${other}.`;
    const { etat: state, modeles: models = [], modele: model = "" } = await testKey(provider.id, key);
    if (state === "refusee") throw `${provider.editeur} refuse cette clé : vérifie-la, ou crée-en une nouvelle.`;
    const now = new Date().toISOString();
    await modifyVault((d) => {
      d.cles_ia = d.cles_ia || {};
      d.cles_ia[provider.id] = { cle: key, etat: state, modeles: models, modele: model, ajoutee_le: now, testee_le: now };
      d.ia = d.ia || {};
      if (!d.ia.fournisseur || !d.cles_ia[d.ia.fournisseur]) d.ia.fournisseur = provider.id;
    });
    f.closest("dialog").close();
    f.reset();
    show({ garderDefilement: true });
    flash(FLASH_STATES[state](provider));
  },

  async retirer_ia(f, v) {
    const provider = aiProvider(v.fournisseur);
    await modifyVault((d) => {
      if (d.cles_ia) delete d.cles_ia[provider.id];
      if (d.ia && d.ia.fournisseur === provider.id) {
        const rest = Object.keys(d.cles_ia || {});
        if (rest.length) d.ia.fournisseur = rest[0];
        else delete d.ia.fournisseur;
      }
    });
    f.closest("dialog").close();
    show({ garderDefilement: true });
    flash(`Clé ${provider.nom} retirée de ton coffre.`);
  },

  async supprimer(f, v) {
    await session.deleteAccount(v.mdp);
    session = null;
    f.closest("dialog").close();
    closeVault("Ton compte et ton coffre sont effacés.");
  },
};

for (const f of $$("form[data-formulaire]")) {
  const action = ACTIONS[f.dataset.formulaire];
  if (!action) continue;
  f.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    clearError(f);
    const buttons = $$("button", f);
    buttons.forEach((b) => { b.disabled = true; });
    f.setAttribute("aria-busy", "true");
    try {
      const v = values(f);
      if ("identifiant" in v) v.identifiant = normalizeUsername(v.identifiant);
      await action(f, v);
    } catch (e) {
      if (e instanceof ApiError && e.code === "session_requise") return closeVault("Ta session a expiré : reconnecte-toi.");
      showError(f, e);
    } finally {
      buttons.forEach((b) => { b.disabled = false; });
      f.removeAttribute("aria-busy");
      if (f.dataset.formulaire === "cle") $("[data-cle-continuer]").disabled = !$("[data-cle-rangee]").checked;
    }
  });
}

// --- Buttons --------------------------------------------------------------------------------------

document.addEventListener("click", async (ev) => {
  const b = ev.target.closest("button, a");
  if (!b) return;
  const LISTING_ACTIONS = ["filtreStatut", "oublierAnnonce", "evaluer", "evaluerToutes", "produireDossier", "telechargerPiece", "piece"];
  if (session && LISTING_ACTIONS.some((k) => k in b.dataset)) {
    if ("piece" in b.dataset) ev.preventDefault();
    try {
      await listingAction(b);
    } catch (e) {
      if (session) flash(errorText(e), false);
    }
    return;
  }
  const CAREER_ACTIONS = ["ouvrirAjout", "fermerAjout", "passerEntretien", "reprendreElement", "retirerElement", "exporterParcours"];
  if (session && CAREER_ACTIONS.some((k) => k in b.dataset)) {
    try {
      await careerAction(b);
      return;
    } catch (e) {
      if (session) flash(errorText(e), false);
      return;
    }
  }
  if (b.dataset.aller) {
    const screen = b.dataset.aller;
    const id = $("[data-ecran]:not([hidden]) input[name=identifiant]");
    const target = $(`[data-ecran="${screen}"] input[name=identifiant]`);
    if (id && target && !target.value) target.value = id.value;
    goTo(screen);
  } else if (b.dataset.ajouterIa) {
    openModal("modale-cle-ia", b.dataset.ajouterIa);
  } else if (b.dataset.retirerIa) {
    openModal("modale-retirer-ia", b.dataset.retirerIa);
  } else if (b.dataset.utiliserIa && session) {
    const provider = aiProvider(b.dataset.utiliserIa);
    try {
      await modifyVault((d) => { d.ia = { ...(d.ia || {}), fournisseur: provider.id }; });
      show({ garderDefilement: true });
      flash(`L'IA passe par ${provider.nom}.`);
    } catch (e) {
      if (session) flash(errorText(e), false);
    }
  } else if (b.dataset.testerIa && session) {
    const provider = aiProvider(b.dataset.testerIa);
    const k = session.data.cles_ia[provider.id];
    b.disabled = true;
    b.setAttribute("aria-busy", "true");
    try {
      const { etat: state, modeles: models, modele: model } = await testKey(provider.id, k.cle);
      await modifyVault((d) => {
        const x = d.cles_ia[provider.id];
        Object.assign(x, { etat: state, testee_le: new Date().toISOString() });
        if (models && models.length) {
          x.modeles = models;
          if (!models.includes(x.modele)) x.modele = model;
        }
      });
      show({ garderDefilement: true });
      flash({ valide: `Clé ${provider.nom} valide.`, limitee: `Clé ${provider.nom} valide, mais ${provider.editeur} limite les appels pour l'instant.`,
        refusee: `${provider.editeur} refuse cette clé : remplace-la.`, injoignable: `${provider.editeur} n'a pas répondu : réessaie plus tard.` }[state],
        state === "valide" || state === "limitee");
    } catch (e) {
      if (session) flash(errorText(e), false);
    } finally {
      b.disabled = false;
      b.removeAttribute("aria-busy");
    }
  } else if (b.dataset.ouvrir) {
    const d = document.getElementById(b.dataset.ouvrir);
    $$("input", d).forEach((i) => { i.value = ""; });
    clearError($("form", d));
    d.showModal();
  } else if ("fermerModale" in b.dataset) {
    b.closest("dialog").close();
  } else if ("fermerFlash" in b.dataset) {
    $("[data-flash]").hidden = true;
  } else if ("copierCle" in b.dataset) {
    const field = $("[data-cle-recuperation]");
    try {
      await navigator.clipboard.writeText(field.value);
      $("[data-copie-faite]").textContent = "Copiée.";
    } catch {
      field.select();
      $("[data-copie-faite]").textContent = "Sélectionnée : copie-la avec Ctrl+C.";
    }
  } else if ("telechargerCle" in b.dataset) {
    const id = session ? session.username : "piston";
    downloadFile(`piston-cle-recuperation-${id}.txt`,
      `Clé de récupération Piston\nPseudonyme : ${id}\nClé : ${$("[data-cle-recuperation]").value}\n`, "text/plain");
  } else if ("exporter" in b.dataset && session) {
    downloadFile(`piston-export-${session.username}-${new Date().toISOString().slice(0, 10)}.json`, session.exportData(), "application/json");
  } else if ("deconnecter" in b.dataset && session) {
    try {
      await session.signOut();
    } finally {
      closeVault("Tu es déconnecté.");
    }
  }
});

$("[data-cle-rangee]").addEventListener("change", (ev) => {
  $("[data-cle-continuer]").disabled = !ev.target.checked;
});

// --- Startup --------------------------------------------------------------------------------------

placeIcons();
// After a reload, the tab's session resume reopens the vault (session_resume.js). Otherwise, a session still open
// on the server is not enough: we offer to reopen the vault with the password, username already filled in.

(async () => {
  try {
    const s = await Session.resume(api, sessionResume);
    if (s) {
      openVault(s);
      return;
    }
  } catch {
    // server unreachable: we fall back to the sign-in screen
  }
  try {
    const s = await api("GET", "/session");
    if (s.ouverte) {
      if (!s.recuperation) $("#connexion-identifiant").value = s.identifiant;
      // A recovery left unfinished, or a session nobody has used for a while (browser closed): closed.
      if (s.recuperation || !recentActivity(IDLE_MS)) await api("DELETE", "/session");
    }
  } catch {
    // server unreachable: the sign-in screen will say so on submit
  }
  goTo("connexion");
})();
