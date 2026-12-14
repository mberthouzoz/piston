// Listing screens: Offres (list, filters, search), the page of a listing, adding by hand and choosing sources.
// Same Nexus components as registre.html, _annonce_detail.html, ajout.html and sources.html.

import DEF from "./definitions.js";
import { DISMISSED, SOURCES, STATUSES } from "./listings.js";
import { verdict, CATEGORY_LABELS, scoreLevel } from "./evaluation.js";
import { DOCUMENTS } from "./application_package.js";
import { chipsField, header, emptyState, h, icon } from "./views.js";

const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];

/** « 3 novembre 2026 »; `short`: « 3 nov. ». */
export function frenchDate(iso, short = false) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
  if (!m) return "";
  const month = MONTHS[Number(m[2]) - 1];
  return short ? `${Number(m[3])} ${month.length > 4 ? month.slice(0, 3) + "." : month}` : `${Number(m[3])} ${month} ${m[1]}`;
}

const caption = (s) => STATUSES[s] || s;
const chip = (s) => h("span", { class: `puce ${s}` }, caption(s));
const meta = (f) => `${f.lieu || "lieu ?"}${f.sources && f.sources.length ? ` · ${f.sources.map(sourceName).join(", ")}` : ""}`;
const sourceName = (id) => (id === "ajout" ? "à la main" : (SOURCES.find((s) => s.id === id) || {}).nom || id);

/** « **bold** » of a line as nodes (text only, never HTML from the listing). */
function online(t) {
  return String(t).split(/\*\*(.+?)\*\*/g).map((x, i) => (i % 2 ? h("strong", {}, x) : x)).filter((x) => x !== "");
}

/** The text of a listing or document (subheadings « # », bullets « - », bold) as blocks, line by line, like
 *  formatage.annonce_html: an empty line closes a paragraph; consecutive bullets make a list. */
export function formattedText(text) {
  const blocks = [];
  let para = null;
  let list = null;
  for (const rawKey of String(text || "").split("\n")) {
    const l = rawKey.trim();
    if (!l) {
      para = null;
      if (list && list.dernierVide) list = null;
      else if (list) list.dernierVide = true;
      continue;
    }
    if (/^#{1,6}\s/.test(l)) {
      blocks.push(h("h3", {}, online(l.replace(/^#+\s*/, ""))));
      para = null;
      list = null;
    } else if (/^[-•*]\s/.test(l)) {
      if (!list) {
        list = h("ul");
        blocks.push(list);
      }
      list.dernierVide = false;
      list.append(h("li", {}, online(l.replace(/^[-•*]\s+/, ""))));
      para = null;
    } else {
      list = null;
      if (para) para.append(h("br"), ...online(l));
      else {
        para = h("p", {}, online(l));
        blocks.push(para);
      }
    }
  }
  return blocks;
}

/** Safe external link: https only (a listing comes from a third-party site). */
function externalLink(url, ...children) {
  if (!/^https:\/\//i.test(String(url || ""))) return null;
  return h("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, ...children);
}

function filterItems(list, { q = "", statut: status = "", source = "" }) {
  const word = q.trim().toLowerCase();
  return list.filter((f) => {
    if (status === "" && DISMISSED.includes(f.statut)) return false;
    if (status && status !== "tous" && f.statut !== status) return false;
    if (source && !(f.sources || []).includes(source)) return false;
    return !word || `${f.entreprise} ${f.titre}`.toLowerCase().includes(word);
  });
}

function searchSummary(b) {
  if (!b) return null;
  const t = `Dernière recherche le ${frenchDate(b.le)} : ${b.trouvees} annonce${b.trouvees > 1 ? "s" : ""} lue${b.trouvees > 1 ? "s" : ""}, ${b.nouvelles} nouvelle${b.nouvelles > 1 ? "s" : ""}, ${b.ecartees} écartée${b.ecartees > 1 ? "s" : ""} par le pré-tri.`;
  return [h("p", { class: "petit muet" }, t),
    (b.erreurs || []).length ? h("div", { class: "bandeau attention" }, h("span", { class: "point" }),
      h("span", {}, `Une source n'a pas répondu comme prévu : ${b.erreurs.join(" ; ")}.`)) : null];
}

/** The form that starts a search (main button of Offres and of its empty state). */
function searchForm(cssClass = "go") {
  return h("form", { "data-rechercher-annonces": "" },
    h("button", { class: `bouton ${cssClass} avec-icone`, type: "submit" }, icon("recherche"), h("span", {}, "Chercher des annonces")),
    h("p", { class: "petit muet", "data-attente": "", "aria-live": "polite", hidden: true }, "Recherche en cours…"),
    h("p", { class: "erreur", "data-erreur": "", role: "alert", hidden: true }));
}

/** Offres: all the listings found, to follow first (registre.html). */
export function offersView(data, filters = {}, ui = {}) {
  const list = data.annonces || [];
  const p = data.profil || {};
  const ready = (p.recherche || {}).postes && (p.recherche || {}).postes.length && (p.recherche || {}).cantons && p.recherche.cantons.length;
  const addition = h("a", { class: "bouton avec-icone", href: "#/offres/ajout" }, icon("plus"), h("span", {}, "Ajouter une annonce"));
  if (!list.length) {
    return [h("h1", { class: "cache", tabindex: "-1" }, "Offres"),
      emptyState("recherche", "Aucune annonce pour le moment",
        ready ? "Piston lit les sites d'emploi de tes sources pour les postes et les cantons de « Ma recherche », puis range ici les annonces trouvées, retenues ou écartées par le pré-tri."
          : "Remplis d'abord tes postes et tes cantons dans « Ma recherche » : Piston les cherche sur chaque site d'emploi.",
        ready ? searchForm() : h("a", { class: "bouton go", href: "#/recherche/recherche" }, "Remplir Ma recherche"), addition),
      searchSummary((data.recherche || {}).bilan)];
  }
  const byStatus = {};
  const bySource = {};
  for (const f of list) {
    byStatus[f.statut] = (byStatus[f.statut] || 0) + 1;
    for (const s of f.sources || []) bySource[s] = (bySource[s] || 0) + 1;
  }
  const sheets = filterItems(list, filters).sort((a, b) => String(b.vue_le).localeCompare(String(a.vue_le)) || a.titre.localeCompare(b.titre));
  const dismissedList = list.filter((f) => DISMISSED.includes(f.statut)).length;
  const unfiltered = !filters.q && !filters.statut && !filters.source;
  const shown = sheets.slice(0, 400);
  const withReason = shown.some((f) => f.motif);
  const withScore = shown.some((f) => f.evaluation);
  const toScore = list.filter((f) => f.statut === "nouvelle" && f.texte && !f.evaluation).length;
  const aiKey = Object.values(data.cles_ia || {}).some((x) => x && x.cle && x.etat !== "refusee");
  const opt = (v, t, isSelected) => h("option", { value: v, selected: isSelected }, t);
  let body;
  if (!sheets.length && unfiltered) {
    body = emptyState("recherche", "Aucune annonce à suivre", "Les annonces écartées (non, doublons, expirées) ne s'affichent pas ici ; elles restent consultables.",
      h("button", { class: "bouton go", type: "button", "data-filtre-statut": "C" }, "Voir les non"));
  } else if (!sheets.length) {
    body = emptyState("recherche", filters.q ? `Aucun résultat pour « ${filters.q} »` : "Aucune annonce avec ces filtres",
      "Essaie un autre mot, ou retire un filtre.", h("button", { class: "bouton go", type: "button", "data-filtre-statut": "tous" }, "Tout afficher"));
  } else {
    body = [
      h("p", { class: "petit muet" }, `${sheets.length} annonce${sheets.length > 1 ? "s" : ""}${unfiltered ? " à suivre" : ""}${sheets.length > 400 ? " (400 affichées)" : ""}.`,
        unfiltered && dismissedList ? [` ${dismissedList} écartée${dismissedList > 1 ? "s" : ""} (non, doublons, expirées) : `,
          h("button", { class: "lien", type: "button", "data-filtre-statut": "C" }, "voir les non"), "."] : null),
      h("div", { class: "tableau" }, h("table", {},
        h("thead", {}, h("tr", {}, ["Annonce", "Source", "Statut", withScore ? "Note" : null, withReason ? "Motif" : null, "Vue le"].filter(Boolean).map((t) => h("th", { scope: "col" }, t)))),
        h("tbody", {}, shown.map((f) => h("tr", {},
          h("td", {}, h("a", { href: `#/annonce/${f.empreinte}` }, f.titre), h("div", { class: "muet petit" }, `${f.entreprise} · ${f.lieu || "lieu ?"}`)),
          h("td", { class: "petit" }, (f.sources || []).map(sourceName).join(", ") || "?", " ",
            externalLink(f.url, icon("externe")) ? h("a", { class: "lien-neutre lien-externe", href: f.url, target: "_blank", rel: "noopener noreferrer", "aria-label": "Voir l'annonce en ligne" }, icon("externe")) : null),
          h("td", {}, chip(f.statut)),
          withScore ? h("td", {}, f.evaluation ? scores(f.evaluation.resultat) : null) : null,
          withReason ? h("td", { class: "petit" }, String(f.motif || "").slice(0, 140)) : null,
          h("td", { class: "petit" }, frenchDate(f.vue_le, true))))))),
    ];
  }
  return [
    h("header", { class: "entete-page" }, h("div", { class: "ligne-entete-page" },
      h("div", { class: "titre-entete-page" }, h("h1", { tabindex: "-1" }, "Offres")),
      h("div", { class: "actions-entete" }, addition, ready ? searchForm("go") : null))),
    searchSummary((data.recherche || {}).bilan),
    toScore || ui.occupe === "evaluer-toutes" ? h("div", { class: "bandeau info" }, icon("info"),
      ui.occupe === "evaluer-toutes" ? h("span", { role: "status", "data-progres-evaluation": "" }, "Évaluation en cours…")
        : [h("span", {}, `${toScore} annonce${toScore > 1 ? "s" : ""} à trancher sans note. ${aiKey ? "L'IA les note d'après ta base « Ton parcours » ; chaque note est facturée par ton fournisseur." : "Ajoute ta clé d'IA pour les faire noter."}`),
          aiKey ? h("button", { class: "bouton petit", type: "button", "data-evaluer-toutes": "", disabled: ui.occupe || null }, "Évaluer avec l'IA")
            : h("a", { class: "bouton petit", href: "#/cles-ia" }, "Ajouter ma clé")]) : null,
    h("form", { class: "filtres", role: "search", "data-filtres-offres": "" },
      h("input", { type: "text", name: "q", value: filters.q || "", placeholder: "Entreprise ou intitulé", "aria-label": "Chercher une entreprise ou un intitulé" }),
      h("select", { name: "statut", "aria-label": "Statut" },
        opt("", "À suivre (sans les non)", !filters.statut), opt("tous", "Tous les statuts", filters.statut === "tous"),
        Object.keys(STATUSES).filter((s) => byStatus[s]).map((s) => opt(s, `${caption(s)[0].toUpperCase()}${caption(s).slice(1)} (${byStatus[s]})`, filters.statut === s))),
      h("select", { name: "source", "aria-label": "Source" }, opt("", "Toutes les sources", !filters.source),
        Object.entries(bySource).map(([s, n]) => opt(s, `${sourceName(s)} (${n})`, filters.source === s)))),
    body,
  ];
}

/** What the person decides about a listing (decision macro); the buttons follow its status. */
function decision(f) {
  const reasons = DEF.pretri.raisons || {};
  const tags = (group, list) => [h("span", { class: "groupe" }, group),
    (list || []).map((r) => h("label", {}, h("input", { type: "checkbox", name: "raisons", value: r }), r))];
  const button = (type, text, cssClass = null) => h("button", { class: cssClass, name: "type", value: type }, text);
  let buttons;
  if (["nouvelle", "A", "B"].includes(f.statut)) buttons = [button("go", "Oui", "go"), f.statut === "B" ? null : button("attendre", "Peut-être"), button("pasgo", "Non", "non")];
  else if (f.statut === "retenue") buttons = [button("candidature", "Candidature envoyée", "go"), button("pasgo", "Non, finalement", "non")];
  else if (["candidature", "entretien", "offre"].includes(f.statut)) buttons = [f.statut === "candidature" ? button("entretien", "Entretien obtenu", "go") : null, f.statut === "entretien" ? button("offre", "Offre reçue", "go") : null, button("refus", "Refus", "non")];
  else buttons = [button("remettre", "Remettre à trancher")];
  return h("form", { class: "decision", "data-decision": f.empreinte },
    ["nouvelle", "A", "B", "retenue"].includes(f.statut) ? h("details", { class: "raisons" },
      h("summary", {}, "Pourquoi ? (un clic, facultatif)", icon("chevron", "icone chevron")),
      h("div", { class: "tags" }, tags("Pour", reasons.pour), tags("Contre", reasons.contre))) : null,
    h("div", { class: "boutons" },
      h("input", { class: "note", type: "text", name: "note", maxlength: "500", placeholder: "Note (facultatif)", "aria-label": "Note" }),
      buttons),
    h("p", { class: "erreur", "data-erreur": "", role: "alert", hidden: true }));
}

const checks = (pros, cons, [lp, lc] = ["Pour : ", "Contre : "]) => ((pros || []).length || (cons || []).length
  ? h("ul", { class: "verifs" },
    (pros || []).map((a) => h("li", { class: "ok" }, h("span", { class: "marque-verif" }, icon("coche")), h("span", {}, h("span", { class: "cache" }, lp), a))),
    (cons || []).map((x) => h("li", { class: "ko" }, h("span", { class: "marque-verif" }, icon("fermer")), h("span", {}, h("span", { class: "cache" }, lc), x))))
  : null);

/** The two figures and the verdict (notes macro). */
export function scores(ev) {
  const a = verdict(ev.note_globale, ev.adequation_profil, ev.criteres);
  return h("div", { class: "notes" },
    h("span", { class: `note-glob ${ev.note_globale >= 80 ? "haute" : ev.note_globale >= 50 ? "moyenne" : "basse"}`, title: "Adéquation globale : profil, annonce et critères" }, String(ev.note_globale), h("small", {}, "/100")),
    h("span", { class: "note-profil", title: "Part des exigences majeures couvertes par le profil" }, `Profil ${ev.adequation_profil} %`),
    h("span", { class: `puce ${a.classe}`, title: `Avis tiré de la moyenne de la note et du profil (${a.moyenne} %) : oui dès 50 %` }, `IA : ${a.libelle.toLowerCase()}`));
}

/** The Adéquation card (tab of the same name on the desktop). */
function fitCard(f, ui) {
  const e = f.evaluation;
  const r = e ? e.resultat : null;
  const button = h("button", { class: "discret petit", type: "button", "data-evaluer": f.empreinte, disabled: ui.occupe || null }, e ? "Réévaluer" : "Évaluer avec l'IA");
  const body = [];
  if (ui.occupe === `evaluer:${f.empreinte}`) body.push(h("p", { class: "muet", role: "status" }, "Évaluation en cours…"));
  else if (!r) body.push(h("p", { class: "petit muet ligne-carte" }, f.texte ? "Pas encore évaluée." : "Pas de texte : rien à évaluer."));
  else {
    const a = verdict(r.note_globale, r.adequation_profil, r.criteres);
    const ko = (r.criteres || []).filter((c) => c.etat === "ko");
    const doubt = (r.criteres || []).filter((c) => c.etat === "incertain");
    const cats = (r.categories || []).filter((c) => c.demande);
    const without = (r.categories || []).filter((c) => !c.demande).map((c) => (CATEGORY_LABELS[c.categorie] || c.categorie).toLowerCase());
    body.push(scores(r),
      ko.length || doubt.length ? h("div", { class: "criteres-carte" },
        ko.map((c) => h("span", { class: "crit ko", title: c.note }, `✕ ${c.critere}`)),
        doubt.map((c) => h("span", { class: "crit doute", title: c.note }, `? ${c.critere}`))) : null,
      h("p", { class: "resume-evaluation" }, r.resume),
      r.arbitrage ? h("p", { class: "petit" }, h("b", {}, a.divergence ? "Pour trancher : " : "En bref : "), r.arbitrage) : null,
      checks(r.pour, r.contre),
      cats.length ? h("div", { class: "chiffres", role: "list", "aria-label": "Adéquation par catégorie" }, cats.map((c) => {
        const gauge = h("i");
        gauge.style.width = `${c.note}%`;
        const lvl = scoreLevel(c.note);
        return h("div", { class: `chiffre ${lvl === "haute" ? "atteint" : lvl === "basse" ? "chaud" : ""}`.trim(), role: "listitem" },
          h("b", {}, String(c.note), h("small", {}, "/100")), h("span", {}, CATEGORY_LABELS[c.categorie]), h("div", { class: "jauge", "aria-hidden": "true" }, gauge));
      })) : null,
      without.length ? h("p", { class: "petit muet" }, `Rien d'exigé dans l'annonce pour : ${without.join(", ")}.`) : null,
      (r.alertes || []).length ? h("div", { class: "alertes", role: "note" }, h("b", {}, "⚠ Signaux à vérifier"),
        h("ul", {}, r.alertes.map((x) => h("li", { class: x.gravite }, x.signal, h("q", { lang: f.langue || null }, x.extrait))))) : null,
      h("p", { class: "petit muet ligne-carte" }, `Angle : ${r.angle} · évaluée le ${frenchDate(e.cree_le, true)}${f.texte_origine !== "plateforme" ? " · sur un résumé, pas l'original" : ""}`),
      cats.length ? h("details", {}, h("summary", { class: "petit" }, "Atouts et écarts par catégorie", icon("chevron", "icone chevron")),
        cats.map((c) => [h("h4", { class: "section-base" }, `${CATEGORY_LABELS[c.categorie]} · ${c.note}/100`), h("p", { class: "petit" }, c.synthese), checks(c.atouts, c.ecarts, ["Atout : ", "Écart : "])])) : null,
      (r.criteres || []).length || (r.exigences || []).length ? h("details", { class: "detail-criteres" },
        h("summary", { class: "petit" }, "Critères et exigences", icon("chevron", "icone chevron")),
        h("div", { class: "tableau" }, h("table", {}, h("tbody", {}, (r.criteres || []).map((c) => h("tr", {},
          h("td", { class: "petit" }, c.critere), h("td", {}, h("span", { class: `puce ${c.etat === "ko" ? "retard" : c.etat === "ok" ? "B" : ""}`.trim() }, c.etat)), h("td", { class: "petit" }, c.note)))))),
        h("div", { class: "tableau" }, h("table", {}, h("tbody", {}, (r.exigences || []).map((x) => h("tr", {},
          h("td", { class: "petit", lang: f.langue || null }, x.exigence), h("td", { class: "petit muet" }, CATEGORY_LABELS[x.categorie] || ""),
          h("td", {}, h("span", { class: `puce ${x.couverture === "oui" ? "B" : x.couverture === "non" ? "retard" : ""}`.trim() }, x.couverture)), h("td", { class: "petit" }, x.appui))))))) : null);
  }
  return h("section", { class: "carte", id: "evaluation", "aria-labelledby": "evaluation-titre" },
    h("div", { class: "tete" }, h("h2", { class: "titre-carte", id: "evaluation-titre" }, "Adéquation"), f.texte ? button : null),
    body);
}

/** The Dossier card: analysis, CV and letter, to read here and download as Word. */
function packageCard(f, ui) {
  const d = f.dossier;
  const inProgress = ui.occupe === `dossier:${f.empreinte}`;
  const title = h("h2", { class: "titre-carte", id: "dossier-titre" }, "Dossier de candidature");
  if (!d) {
    return h("section", { class: "carte", id: "dossier", "aria-labelledby": "dossier-titre" },
      h("div", { class: "tete" }, h("div", {}, title,
        h("p", { class: "meta" }, "L'IA écrit l'analyse de l'annonce, le CV adapté et la lettre, à partir de ta base « Ton parcours » seulement."))),
      inProgress ? h("p", { class: "muet", role: "status", "data-progres-dossier": "" }, "Préparation du dossier…")
        : h("div", { class: "boutons" }, h("button", { class: "bouton go", type: "button", "data-produire-dossier": f.empreinte, disabled: ui.occupe || !f.texte || null }, "Préparer le dossier")));
  }
  const piece = DOCUMENTS.some(([k]) => k === ui.piece) ? ui.piece : "cv";
  const link = (k, name) => h("a", { href: `#/annonce/${f.empreinte}`, class: k === piece ? "actif" : null, "aria-current": k === piece ? "true" : null, dataset: { piece: k } }, name);
  return h("section", { class: "carte fichiers-a-joindre", id: "dossier", "aria-labelledby": "dossier-titre" },
    h("div", { class: "tete" }, h("div", {}, title,
      h("p", { class: "meta" }, `Écrit le ${frenchDate(d.cree_le)}. Relis-le, télécharge le CV et la lettre en Word, puis joins-les au formulaire officiel.`))),
    h("ul", { class: "liste-fichiers" }, [["cv", "CV"], ["lettre", "Lettre"]].map(([k, name]) => h("li", {},
      icon("dossier"), h("span", { class: "nom-fichier" }, h("b", {}, name), h("span", { class: "puce" }, "DOCX")),
      h("button", { class: "bouton petit avec-icone", type: "button", dataset: { telechargerPiece: k, empreinte: f.empreinte }, "aria-label": `Télécharger ${name} en Word` }, icon("exporter"), h("span", {}, "Télécharger"))))),
    h("nav", { class: "onglets-docs", "aria-label": "Pièces du dossier" }, DOCUMENTS.map(([k, name]) => link(k, name))),
    h("div", { class: "texte-annonce", lang: piece === "analyse" ? null : f.langue || null }, formattedText(piece === "lettre" ? d.pieces.lettre.split("\n---").slice(-1)[0] : d.pieces[piece])),
    h("div", { class: "boutons" }, inProgress ? h("p", { class: "muet", role: "status", "data-progres-dossier": "" }, "Préparation du dossier…")
      : h("button", { class: "discret petit", type: "button", "data-produire-dossier": f.empreinte, disabled: ui.occupe || null }, "Refaire le dossier")));
}

/** The page of a listing (_annonce_detail.html): decision, fit, package, sources, text and log. */
export function listingView(data, fingerprintId, ui = {}) {
  const f = (data.annonces || []).find((x) => x.empreinte === fingerprintId);
  if (!f) {
    return [h("a", { class: "retour", href: "#/offres" }, icon("precedent"), " Offres"), h("h1", { tabindex: "-1" }, "Annonce introuvable"),
      h("p", { class: "muet" }, "Elle a peut-être été oubliée : les plus anciennes annonces écartées ne sont pas gardées.")];
  }
  const applyFor = f.url_postuler || f.url;
  const fields = [
    f.sources && f.sources.length ? ["Trouvée sur", f.sources.map(sourceName).join(", ")] : null,
    f.url ? ["Annonce", externalLink(f.url, "voir en ligne") || f.url] : null,
    f.url_postuler ? ["Postuler", externalLink(f.url_postuler, "formulaire officiel") || f.url_postuler] : null,
    f.publiee_le ? ["Publiée", frenchDate(f.publiee_le)] : null,
    f.fin_publication ? ["En ligne jusqu'au", frenchDate(f.fin_publication)] : null,
    f.taux_max ? ["Taux", f.taux_min && f.taux_min !== f.taux_max ? `${f.taux_min} – ${f.taux_max} %` : `${f.taux_max} %`] : null,
    f.motif ? ["Pré-tri", `${f.motif}${f.passe_ecart !== null && f.passe_ecart !== undefined ? ` (passe ${f.passe_ecart})` : ""}`] : null,
    f.postulee_le ? ["Envoyée", frenchDate(f.postulee_le)] : null,
    (f.raison_decision || []).length || f.raison_note ? ["Raisons", [(f.raison_decision || []).join(", "), f.raison_note].filter(Boolean).join(" · ")] : null,
  ].filter(Boolean);
  return [
    h("header", { class: "entete-page" },
      h("a", { class: "retour", href: "#/offres" }, icon("precedent"), h("span", {}, "Offres")),
      h("div", { class: "ligne-entete-page" },
        h("div", { class: "titre-entete-page" }, h("h1", { class: "titre-entete", tabindex: "-1" }, f.titre), h("p", { class: "sous-titre-entete" }, f.entreprise)),
        h("div", { class: "actions-entete" },
          applyFor && externalLink(applyFor) ? h("a", { class: "bouton avec-icone", href: applyFor, target: "_blank", rel: "noopener noreferrer" }, icon("externe"), h("span", {}, "Postuler sur le site")) : null,
          h("button", { class: "bouton discret avec-icone", type: "button", "data-oublier-annonce": f.empreinte }, icon("corbeille"), h("span", {}, "Oublier")))),
      h("p", { class: "meta-entete" }, meta(f), " · ", chip(f.statut)),
      decision(f)),
    h("div", { class: "pile" },
      ["retenue", "candidature", "entretien", "offre"].includes(f.statut) || f.dossier ? packageCard(f, ui) : null,
      fitCard(f, ui),
      h("div", { class: "carte" }, h("dl", { class: "champs" }, fields.map(([dt, dd]) => [h("dt", {}, dt), h("dd", {}, dd)]))),
      f.texte_origine !== "plateforme" && f.texte ? h("div", { class: "bandeau attention" }, h("span", { class: "point" }),
        h("span", {}, "Seul un extrait de l'annonce a été lu : l'original est sur le site.")) : null,
      f.texte ? h("div", { class: "texte-annonce", lang: f.langue || null }, formattedText(f.texte))
        : h("p", { class: "muet" }, DISMISSED.includes(f.statut) ? "Le texte d'une annonce écartée n'est pas gardé, pour alléger ton coffre." : "Pas de texte pour cette annonce."),
      (f.journal || []).length ? h("div", { class: "carte" }, h("h2", { class: "titre-carte" }, "Journal"),
        h("ul", { class: "journal" }, [...f.journal].reverse().map((j) => h("li", {}, h("time", { datetime: j.le }, frenchDate(j.le, true)), j.texte)))) : null),
  ];
}

/** Add a listing by hand (ajout.html): its pasted text, and its link if there is one. */
export function addListingView() {
  const field = (name, lib, attrs = {}) => h("div", { class: "champ" }, h("label", { for: `ajout-${name}` }, lib),
    h(attrs.textarea ? "textarea" : "input", { id: `ajout-${name}`, name: name, ...attrs, textarea: null }));
  return [
    ...header("Ajouter une annonce", "Une annonce vue ailleurs (le site d'un employeur, un journal, un message) : colle son texte, Piston la range avec les autres et lui applique le pré-tri.", ["#/offres", "Offres"]),
    h("form", { class: "carte formulaire", "data-ajout-annonce": "", novalidate: true },
      field("titre", "Intitulé du poste", { type: "text", required: true, maxlength: "200", autocomplete: "off" }),
      field("entreprise", "Employeur", { type: "text", required: true, maxlength: "200", autocomplete: "off" }),
      field("lieu", "Lieu", { type: "text", maxlength: "120", autocomplete: "off" }),
      field("url", "Lien de l'annonce (facultatif)", { type: "url", placeholder: "https://…", maxlength: "2000", autocomplete: "off" }),
      field("texte", "Texte de l'annonce", { textarea: true, rows: "12", maxlength: "30000" }),
      h("p", { class: "erreur", "data-erreur": "", role: "alert", hidden: true }),
      h("div", { class: "actions" }, h("button", { class: "go", type: "submit" }, "Ajouter"))),
  ];
}

/** The listing sources (sources.html, reduced to the sites the browser can read through the relay). */
export function sourcesView(data) {
  const enabled = new Set((data.recherche || {}).sources_actives || SOURCES.map((s) => s.id));
  return [
    ...header("Sources d'annonces", "Les sites d'emploi que Piston lit pour toi. Leurs pages publiques passent par le serveur de Piston, qui ne garde rien : ce que tu cherches et ce qui est trouvé reste chiffré dans ton coffre."),
    h("form", { class: "carte formulaire", "data-sources": "" },
      chipsField("sources", "Sites à lire", SOURCES.map((s) => [s.id, s.nom]), [...enabled], "sources"),
      h("ul", { class: "petit muet" }, SOURCES.map((s) => h("li", {}, `${s.nom} : ${s.nature}.`))),
      h("p", { class: "erreur", "data-erreur": "", role: "alert", hidden: true }),
      h("div", { class: "actions" }, h("button", { class: "go", type: "submit" }, "Enregistrer"))),
  ];
}
