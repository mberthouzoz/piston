// The screens of the open application, drawn with the Nexus components of the desktop app: same classes and same
// HTML structure as the templates (_menu_lateral.html, profil_etapes.html, profil.html, _champs_profil.html,
// _questions_criteres.html, macros ligne_lien, champ_puces, champ_lignes, etat_vide). Everything is built through
// the DOM (textContent): none of the person's data goes through innerHTML.

import DEF from "./definitions.js";
import { step, stepsToComplete, fieldValue, splitPhone } from "./profile.js";
import { PROVIDERS, STATES, maskKey } from "./ai.js";

const SVG = "http://www.w3.org/2000/svg";

/** The Lucide icon `name` (icone() macro): the path comes from definitions.js, generated from _macros.html. */
export function icon(name, cssClass = "icone") {
  const s = document.createElementNS(SVG, "svg");
  for (const [k, v] of Object.entries({
    class: cssClass, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "2",
    "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true",
  })) s.setAttribute(k, v);
  s.innerHTML = DEF.icones[name] || "";   // constant path of the application, never user input
  return s;
}

/** An element: h("div", {class: "champ"}, child, "text", …). Attributes set to `false`/`null` are omitted. */
export function h(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v === null || v === undefined) continue;
    if (k === "dataset") Object.assign(e.dataset, v);
    else if (k === "texte") e.textContent = v;
    else e.setAttribute(k, v === true ? "" : String(v));
  }
  for (const x of children.flat(Infinity)) {
    if (x === null || x === undefined || x === false) continue;
    e.append(x instanceof Node ? x : document.createTextNode(String(x)));
  }
  return e;
}

/** Icons placed in static HTML: <span data-icone="name"></span> becomes the icon. */
export function placeIcons(root = document) {
  for (const p of root.querySelectorAll("[data-icone]")) {
    p.replaceWith(icon(p.dataset.icone, p.dataset.classe || "icone"));
  }
}

// --- Components -------------------------------------------------------------------------------

/** Header of a settings page (entete_reglage macro); `goBack`: [href, caption] (.retour link). */
export function header(title, intro, goBack = null) {
  return [
    goBack ? h("a", { class: "retour", href: goBack[0] }, icon("precedent"), " ", goBack[1]) : null,
    h("h1", { tabindex: "-1" }, title),
    intro ? h("p", { class: "muet" }, intro) : null,
  ];
}

/** Settings row that opens a page (ligne_lien macro). */
export function linkLine(href, name, iconName, descriptionText, toComplete = false, status = null) {
  return h("li", {}, h("a", { class: "reglage-ligne", href },
    icon(iconName),
    h("span", { class: "texte" },
      h("span", { class: "titre" }, name,
        toComplete ? [" ", h("span", { class: "puce nouvelle" }, "à compléter")] : null,
        status ? [" ", h("span", { class: `puce ${status[0]}` }, status[1])] : null),
      h("span", { class: "description" }, descriptionText)),
    icon("suivant")));
}

/** Empty state (etat_vide macro). */
export function emptyState(iconName, title, descriptionText, ...actions) {
  return h("div", { class: "etat-vide" },
    h("div", { class: "pastille-vide", "aria-hidden": "true" }, icon(iconName)),
    h("h2", { class: "titre-vide" }, title),
    descriptionText ? h("p", {}, descriptionText) : null,
    actions.length ? h("div", { class: "actions-vide" }, actions) : null);
}

// --- Fields (champ_puces, champ_lignes macros and _champs_profil.html) --------------------------

export function chipsField(name, caption, options, checked, id, { multiple = true, aide: help = "", ajout: addition = false, exemple: example = "", requis: required = false } = {}) {
  return h("div", { class: "champ large" },
    h("fieldset", { class: "champ-puces", "aria-describedby": help ? `${id}-aide` : null },
      h("legend", {}, caption, required ? [" ", h("span", { class: "requis" }, "*")] : null),
      options.length ? h("div", { class: "puces-cantons" }, options.map(([v, lib]) =>
        h("label", { class: "puce-canton" },
          h("input", { type: multiple ? "checkbox" : "radio", name: name, value: v, checked: checked.includes(v) }),
          h("span", {}, lib)))) : null,
      addition ? [
        h("label", { class: "cache", for: `${id}-ajout` }, `Ajouter à « ${caption} »`),
        h("input", { type: "text", class: "ajout-puces", id: `${id}-ajout`, name: `${name}.ajout`, placeholder: example || "ajouter" }),
      ] : null),
    help ? h("span", { class: "aide", id: `${id}-aide` }, help) : null);
}

/** columns: [{cle, libelle, exemple, choix?, recherche?}]; lines: [[value, …]]. */
function linesField(name, caption, columns, lines, id, { aide: help = "", requis: required = false, ajout: addition = "Ajouter une ligne", apres: afterwards = "" } = {}) {
  const classList = ["champ-lignes"];
  if (columns.length === 1) classList.push("une-colonne");
  if (columns.length === 3) classList.push("trois-colonnes");
  if (columns[columns.length - 1].cle === "date") classList.push("date-fin");
  const allItems = lines.concat([columns.map(() => "")]);
  return h("div", { class: "champ large", dataset: { champLignes: "" } },
    h("fieldset", { class: classList.join(" "), "aria-describedby": help ? `${id}-aide` : null },
      h("legend", {}, caption, required ? [" ", h("span", { class: "requis" }, "*")] : null),
      h("div", { class: "lignes", dataset: { lignes: "" } },
        columns.length > 1 ? h("div", { class: "ligne-entete", "aria-hidden": "true" }, columns.map((c) => h("span", {}, c.libelle))) : null,
        allItems.map((values, i) => {
          const empty = i === allItems.length - 1;
          return h("div", { class: "ligne-champs", dataset: { ligne: "" } },
            columns.map((column, j) => {
              const v = values[j] || "";
              const fieldName = name + (column.cle ? "." + column.cle : "");
              if (column.choix) {
                return h("select", { name: fieldName, "aria-label": column.libelle, "data-liste-recherche": column.recherche || null },
                  h("option", { value: "", selected: !v }, column.exemple),
                  column.choix.map((o) => h("option", { selected: o === v }, o)),
                  v && !column.choix.includes(v) ? h("option", { selected: true }, v) : null);
              }
              return h("input", {
                type: "text", name: fieldName, value: v, "aria-label": column.libelle, placeholder: empty ? column.exemple : null,
                inputmode: column.cle === "date" ? "numeric" : null, spellcheck: "false",
              });
            }),
            h("button", { type: "button", class: "retirer-ligne", "data-retirer-ligne": true, "aria-label": "Retirer cette ligne" }, icon("fermer")));
        })),
      h("button", { type: "button", class: "discret petit ajouter-ligne", "data-ajouter-ligne": true, hidden: true }, icon("plus"), h("span", {}, addition))),
    help ? h("span", { class: "aide", id: `${id}-aide` }, help) : null,
    afterwards ? h("span", { class: "aide" }, afterwards) : null);
}

const AUTOCOMPLETE = {
  "identite.prenom": "given-name", "identite.nom": "family-name", "identite.adresse": "street-address",
  "identite.npa": "postal-code", "identite.ville": "address-level2", "identite.pays": "country-name",
  "identite.telephone": "tel", "identite.email": "email", "identite.site": "url", "identite.civilite": "honorific-prefix",
};
const KEYBOARD = { email: "email", tel: "tel", url: "url", nombre: "numeric" };
const ADDITIONS = {
  "dossier.formations": "Ajouter un diplôme", "dossier.certifications": "Ajouter une certification",
  "dossier.langues": "Ajouter une langue", "recherche.entreprises": "Ajouter une entreprise",
};

function label(c) {
  return h("label", { for: c.cle }, c.libelle, c.requis ? [" ", h("span", { class: "requis", title: "obligatoire" }, "*")] : null);
}

function simpleControl(c, v) {
  const help = c.aide ? `${c.cle}-aide` : null;
  if (c.type === "choix") {
    const option = (o) => h("option", { selected: o === v }, o);
    return h("select", { id: c.cle, name: c.cle, autocomplete: AUTOCOMPLETE[c.cle] || null, required: c.requis || null, "aria-describedby": help },
      h("option", { value: "", selected: !v }, c.vide || "—"),
      c.en_tete ? [
        h("optgroup", { label: "Les plus fréquentes" }, c.en_tete.map(option)),
        h("optgroup", { label: "Tous les pays" }, c.choix.map((o) => h("option", { selected: o === v && !c.en_tete.includes(o) }, o))),
      ] : c.choix.map(option),
      v && !c.choix.includes(v) ? h("option", { selected: true }, v) : null);
  }
  if (c.type === "tel") {
    // PhoneField (Nexus): dialling code on the left, formatted number on the right (champs.js).
    const { pays: countryList, numero: number } = splitPhone(v);
    return h("div", { class: "telephone", dataset: { telephone: "" } },
      h("div", { class: "indicatif" },
        h("span", { class: "iso", "aria-hidden": "true" }, countryList),
        h("span", { class: "code", "aria-hidden": "true" }, "+" + DEF.indicatifs[countryList]),
        icon("chevron", "chevron"),
        h("select", { id: `${c.cle}-pays`, name: `${c.cle}_pays`, "aria-label": "Indicatif du pays" },
          Object.entries(DEF.indicatifs).map(([code, countryCode]) =>
            h("option", { value: code, "data-indicatif": countryCode, selected: code === countryList }, `${code} (+${countryCode})`)))),
      h("input", { type: "tel", id: c.cle, inputmode: "tel", autocomplete: "tel-national", value: number, "aria-describedby": help }),
      h("input", { type: "hidden", name: c.cle, value: v }));
  }
  if (c.prefixe) {
    return h("div", { class: "avec-prefixe" },
      h("span", { class: "prefixe", "aria-hidden": "true" }, c.prefixe.replace("https://www.", "")),
      h("input", {
        type: "text", id: c.cle, name: c.cle, value: v, placeholder: c.exemple || null, inputmode: "url", spellcheck: "false",
        autocapitalize: "off", "aria-label": `${c.libelle} (après ${c.prefixe})`, "aria-describedby": help,
      }));
  }
  return h("input", {
    type: "text", id: c.cle, name: c.cle, value: v, placeholder: c.exemple || null, inputmode: KEYBOARD[c.type] || null,
    autocomplete: AUTOCOMPLETE[c.cle] || null, spellcheck: ["email", "url", "nombre"].includes(c.type) ? "false" : null,
    autocapitalize: ["email", "url", "nombre"].includes(c.type) ? "off" : null, required: c.requis || null, "aria-describedby": help,
  });
}

/** The non-negotiable criteria (champs_criteres macro of _questions_criteres.html). */
function criteriaFields(v, id = "profil") {
  return h("div", { class: "grille-champs" }, DEF.criteres.map((c) => {
    const val = v && c.cle in v ? v[c.cle] : null;
    const title = c.section ? h("h3", { class: "section-base" }, c.section) : null;
    let field;
    if (c.type === "un") {
      field = chipsField(`critere.${c.cle}`, c.libelle, [["", c.vide]].concat(c.choix), [val === null ? "" : String(val)],
        `${id}-${c.cle}`, { multiple: false, aide: c.aide || "" });
    } else if (c.type === "plusieurs") {
      field = chipsField(`critere.${c.cle}`, c.libelle, c.choix, val || [], `${id}-${c.cle}`, { aide: c.aide || "" });
    } else if (c.type === "liste") {
      const items = (typeof val === "string" ? val.split("\n") : val || []).filter(Boolean);
      field = chipsField(`critere.${c.cle}`, c.libelle, items.map((x) => [x, x]), items, `${id}-${c.cle}`,
        { aide: c.aide || "", ajout: true, exemple: c.exemple });
    } else {
      const wide = c.type === "texte" && !c.cle.endsWith("_depuis");
      field = h("div", { class: "champ" + (wide ? " large" : "") },
        h("label", { for: `${id}-${c.cle}` }, c.libelle),
        h("input", {
          type: "text", id: `${id}-${c.cle}`, name: `critere.${c.cle}`, value: val === null ? "" : val, placeholder: c.exemple || null,
          inputmode: c.type === "nombre" ? "numeric" : null, spellcheck: c.type === "nombre" ? "false" : null,
          "aria-describedby": c.aide ? `${id}-${c.cle}-aide` : null,
        }),
        c.aide ? h("span", { class: "aide", id: `${id}-${c.cle}-aide` }, c.aide) : null);
    }
    return [title, field];
  }));
}

/** A profile field, with its value in `p`. */
export function profileInput(c, p) {
  const v = fieldValue(p, c);
  const title = c.section ? h("h3", { class: "section-base" }, c.section) : null;
  let body;
  if (c.type === "liste_choix") {
    body = chipsField(c.cle, c.libelle, v.map((x) => [x, x]), v, c.cle, { aide: c.aide, ajout: true, exemple: c.exemple, requis: c.requis });
  } else if (c.type === "cantons") {
    body = chipsField(c.cle, c.libelle, DEF.cantons, v, c.cle, { aide: c.aide, requis: c.requis });
  } else if (c.type === "postes") {
    body = linesField(c.cle, c.libelle, [
      { cle: "intitule", libelle: "Intitulé", exemple: "Chef de projet" },
      { cle: "variantes", libelle: "Autres intitulés, séparés par des virgules", exemple: "Responsable de projet, Project manager" },
    ], v.map((x) => [x.intitule, x.variantes.join(", ")]), c.cle, { aide: c.aide, requis: c.requis, ajout: "Ajouter un poste" });
  } else if (c.type === "lignes") {
    body = linesField(c.cle, c.libelle, c.colonnes, v, c.cle, { aide: c.aide, requis: c.requis, ajout: ADDITIONS[c.cle] || "Ajouter une ligne" });
  } else if (c.type === "liste") {
    body = linesField(c.cle, c.libelle, [{ cle: "", libelle: c.libelle, exemple: c.exemple }], v.map((x) => [x]), c.cle,
      { aide: c.aide, requis: c.requis, ajout: ADDITIONS[c.cle] || "Ajouter une ligne" });
  } else if (c.type === "criteres") {
    body = [c.aide ? h("p", { class: "champ-intro" }, c.aide) : null, criteriaFields(v)];
  } else if (c.type === "regles") {
    // One rule per pill, one field per group (Language, Level, Contract…): _champs_profil.html.
    body = [h("p", { class: "champ-intro" }, `${c.libelle}. ${c.aide || ""}`),
      DEF.pretri.au_choix.map(([group, rs], i) => chipsField(c.cle, group,
        rs.map(([id, caption, limit]) => [id, caption + (limit ? " · limite" : "")]), v, `${c.cle}-${i + 1}`))];
  } else {
    body = h("div", { class: "champ" + (c.large ? " large" : "") },
      label(c), simpleControl(c, v),
      c.aide ? h("div", { class: "aide", id: `${c.cle}-aide` }, c.aide) : null);
  }
  return [title, body];
}

// --- Views -------------------------------------------------------------------------------------

/** Aujourd'hui: the « Bien démarrer » checklist while something remains to be done, then the empty state of the
 *  listings. */
export function todayView(data) {
  const missingItems = stepsToComplete(data.profil);
  const aiKey = Object.values(data.cles_ia || {}).some((x) => x && x.cle && x.etat !== "refusee");
  const tasks = [
    ["recherche", "Remplir « Ma recherche »", "Les postes, les cantons et ce qui compte pour toi : ce que l'application cherche et note.", "5 min", "#/recherche", !missingItems.length],
    ["ia", "Ajouter ta clé d'IA", "Claude, ChatGPT, Gemini ou Grok : l'IA note les annonces et prépare tes dossiers, à tes frais, sans abonnement ici.", "2 min", "#/cles-ia", aiKey],
    ["parcours", "Importer ton CV", "L'IA le range dans ta base d'expérience, puis te pose quelques questions : c'est la matière de tes dossiers.", "5 min", "#/parcours", Boolean(data.parcours && data.parcours.elements.length)],
  ];
  const facts = tasks.filter((t) => t[5]).length;
  const progress = h("i");
  progress.style.width = `${Math.round((100 * facts) / tasks.length)}%`;
  return [
    h("h1", { tabindex: "-1" }, "Aujourd'hui"),
    facts < tasks.length ? h("section", { class: "carte premiers-pas", "aria-labelledby": "premiers-pas-titre" },
      h("div", { class: "tete" }, h("div", {},
        h("h2", { id: "premiers-pas-titre" }, "Bien démarrer"),
        h("p", { class: "muet petit" }, `${facts} sur ${tasks.length} fait${facts > 1 ? "s" : ""}. Le reste rend la note des annonces et tes dossiers plus justes.`))),
      h("div", { class: "progression", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": String(tasks.length), "aria-valuenow": String(facts), "aria-label": "Bien démarrer" }, progress),
      h("ul", { class: "checklist" }, tasks.map(([id, caption, why, duration, link, done]) =>
        h("li", { class: done ? "fait" : null, dataset: { tache: id } },
          h("span", { class: "coche", "aria-hidden": "true" }, done ? icon("coche") : null),
          h("span", { class: "texte" },
            h("span", { class: "libelle" }, caption, done ? h("span", { class: "cache" }, " (fait)") : null),
            h("span", { class: "pourquoi" }, why)),
          done ? null : [h("span", { class: "duree" }, duration), h("a", { class: "bouton petit", href: link }, "Commencer")])))) : null,
    listingsSummary(data),
  ];
}

/** The listings to decide and the current yes ones, or the invitation to start a search. */
function listingsSummary(data) {
  const list = data.annonces || [];
  const account = (statuses) => list.filter((f) => statuses.includes(f.statut)).length;
  const toDecide = account(["nouvelle", "A"]);
  const yes = account(["retenue"]);
  if (!list.length) {
    return emptyState("recherche", "Pas encore d'annonce", "Lance une recherche dans Offres : Piston lit les sites d'emploi pour tes postes et tes cantons.",
      h("a", { class: "bouton go", href: "#/offres" }, "Aller aux offres"));
  }
  const line = (n, un, several, filterValue) => h("li", {}, h("a", { class: "reglage-ligne", href: "#/offres", dataset: { filtreStatut: filterValue } },
    icon("recherche"), h("span", { class: "texte" }, h("span", { class: "titre" }, `${n} ${n > 1 ? several : un}`)), icon("suivant")));
  return h("section", { class: "carte", "aria-labelledby": "annonces-titre" },
    h("h2", { class: "titre-carte", id: "annonces-titre" }, "Tes annonces"),
    toDecide || yes ? h("ul", { class: "reglages-liste" },
      toDecide ? line(toDecide, "annonce à trancher", "annonces à trancher", "nouvelle") : null,
      yes ? line(yes, "oui à préparer", "oui à préparer", "retenue") : null)
      : h("p", { class: "muet" }, "Rien à trancher pour l'instant. Une nouvelle recherche, dans Offres, en trouvera peut-être d'autres."));
}

/** Ma recherche: its steps as settings rows (profil_etapes.html). */
export function searchView(data) {
  const missingItems = stepsToComplete(data.profil);
  return [
    ...header("Ma recherche", "Ce que l'application sait de toi pour chercher, trier et écrire tes dossiers ; chiffré dans ton coffre."),
    h("ul", { class: "reglages-liste" }, DEF.etapes.map((e) =>
      linkLine(`#/recherche/${e.id}`, e.titre, e.id, e.resume, missingItems.includes(e.id)))),
  ];
}

/** A step of « Ma recherche » (profil.html). */
export function stepView(id, data) {
  const e = step(id);
  if (!e) return null;
  return [
    ...header(e.titre, e.intro, id === "pretri" ? null : ["#/recherche", "Ma recherche"]),   // pre-sorting has its own menu entry
    h("form", { class: "carte profil", autocomplete: "on", novalidate: true, dataset: { etape: id } },
      h("div", { class: "flash ko", "data-erreur": true, role: "alert", hidden: true }),
      h("div", { class: "grille-champs" }, e.champs.map((c) => profileInput(c, data.profil || {}))),
      h("div", { class: "boutons pied" }, h("button", { class: "go" }, "Enregistrer"))),
  ];
}

const siteLink = (url, text) => h("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, text);

/** What an AI key is, why a subscription is not enough, what it costs and how to get one. */
function aiKeysHelp(isOpen) {
  return h("details", { class: "carte", open: isOpen || null },
    h("summary", {}, h("span", { class: "titre-carte" }, "Comment ça marche, et combien ça coûte"), icon("chevron", "icone chevron")),
    h("h3", { class: "section-base" }, "Pourquoi une clé"),
    h("p", { class: "petit" }, "Piston est gratuit et n'a pas d'abonnement. L'IA (lire ton CV, noter les annonces, écrire tes dossiers) "
      + "tourne avec ta propre clé : ton fournisseur te facture directement ce que tu utilises, sans intermédiaire ni marge."),
    h("h3", { class: "section-base" }, "Un abonnement ne suffit pas"),
    h("p", { class: "petit" }, "Les abonnements (", PROVIDERS.map((f) => f.abonnement).join(", "), ") valent pour le site et "
      + "les applications du fournisseur, pas pour les autres applications. Une clé d'API se paie à part, avec du crédit acheté "
      + "d'avance sur la console du fournisseur. Les fournisseurs ne permettent pas à un site comme Piston d'utiliser ton "
      + "abonnement à ta place."),
    h("h3", { class: "section-base" }, "Ce que ça coûte"),
    h("p", { class: "petit" }, "Quelques centimes par CV lu ou par dossier écrit, souvent moins d'un centime par annonce notée. "
      + "Quelques francs de crédit suffisent pour des semaines de recherche. Pour dépenser moins, choisis un modèle plus léger "
      + "dans la liste de ta clé (", PROVIDERS.map((f) => `${f.nom} : ${f.econome}`).join(" ; "), "). "
      + "Le détail de tes appels est dans « Consommation de l'IA »."),
    h("h3", { class: "section-base" }, "Obtenir une clé, en quatre étapes"),
    h("ol", { class: "petit" },
      h("li", {}, "Ouvre la console du fournisseur (lien « créer une clé » ci-dessous). Tu peux t'y connecter avec la même adresse que ton abonnement, mais sa facturation est séparée."),
      h("li", {}, "Ajoute du crédit dans sa page de facturation, et fixe si tu veux une limite de dépense mensuelle."),
      h("li", {}, "Crée une clé d'API et copie-la (elle ne se montre qu'une fois)."),
      h("li", {}, "Ici, « Ajouter » sur la ligne du fournisseur : la clé est testée, puis chiffrée dans ton coffre.")),
    h("ul", { class: "petit" }, PROVIDERS.map((f) => h("li", {}, h("b", {}, `${f.nom} (${f.editeur}) : `),
      siteLink(f.facturation, "facturation"), " · ", siteLink(f.ou, "créer une clé"),
      f.gratuit ? " · offre gratuite avec des limites ; sur cette offre, Google peut se servir de ce que tu envoies pour améliorer ses produits." : null))),
    h("p", { class: "petit muet" }, "Avant l'envoi, ton nom et tes coordonnées sont remplacés par des balises ; ton parcours et le texte "
      + "des annonces partent chez le fournisseur choisi, selon ses propres conditions."));
}

/** AI keys: one row per provider, and the explanation (open while no key has been added). */
export function aiKeysView(data) {
  const keyList = data.cles_ia || {};
  const chosen = (data.ia || {}).fournisseur;
  return [
    ...header("Clés d'IA", "Ta clé reste chiffrée dans ton coffre : le serveur de Piston ne la voit jamais, seul ton fournisseur la reçoit."),
    aiKeysHelp(!Object.keys(keyList).length),
    h("ul", { class: "reglages-liste" }, PROVIDERS.map((f) => {
      const k = keyList[f.id];
      const state = k && STATES[k.etat];
      const used = k && (chosen === f.id || (!chosen && Object.keys(keyList)[0] === f.id));
      return h("li", { dataset: { fournisseur: f.id } }, h("div", { class: "reglage-ligne" },
        icon("ia"),
        h("span", { class: "texte" },
          h("span", { class: "titre" }, f.nom,
            state ? [" ", h("span", { class: `puce ${state.puce}` }, state.texte)] : [" ", h("span", { class: "puce" }, "absente")],
            used ? [" ", h("span", { class: "puce B" }, "utilisée")] : null),
          h("span", { class: "description" }, k ? `${f.editeur} · ${maskKey(k.cle)}${k.modele ? ` · ${k.modele}` : " · modèle inconnu : teste la clé"}` : `${f.editeur} · pas de clé`)),
        k ? h("div", { class: "boutons" },
          k.modeles && k.modeles.length > 1 ? [
            h("label", { class: "cache", for: `modele-${f.id}` }, `Modèle ${f.nom}`),
            h("select", { id: `modele-${f.id}`, "aria-label": `Modèle ${f.nom}`, dataset: { modeleIa: f.id } }, k.modeles.map((m) => h("option", { selected: m === k.modele }, m))),
          ] : null,
          used ? null : h("button", { type: "button", class: "lien-neutre petit", dataset: { utiliserIa: f.id } }, "Utiliser"),
          h("button", { type: "button", class: "petit", dataset: { testerIa: f.id } }, "Tester"),
          h("button", { type: "button", class: "lien-danger petit", dataset: { retirerIa: f.id } }, "Retirer"))
          : h("button", { type: "button", class: "petit", dataset: { ajouterIa: f.id } }, "Ajouter")));
    })),
  ];
}
