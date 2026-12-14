// The « Ton parcours » screen (parcours.html and reglages_parcours.html of the desktop app): CV import, interview
// one question at a time, then the base, each item expandable to be corrected or removed. All through the DOM
// (textContent): none of the person's data goes through innerHTML.

import { h, icon, header } from "./views.js";
import {
  tree, FRAMES, additionFields, inside, interviewState, KINDS, progress,
} from "./career.js";
import { ready } from "./engine.js";

const ORIGINS = { cv: "CV", entretien: "tes mots", saisie: "saisi", import: "importé" };
const frenchDate = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("fr-CH");
};

function noAiBanner() {
  return h("div", { class: "bandeau attention" }, h("span", { class: "point" }),
    h("span", {}, "L'import du CV et l'entretien demandent ta clé d'IA. ", h("a", { href: "#/cles-ia" }, "Ajouter ma clé")));
}

/** Composer (Nexus AIComposer): input, send, warning and waiting. */
function composer(placeholder, pending, detail, disabled) {
  return [
    h("div", { class: "compositeur" },
      h("label", { for: "reponse", class: "cache" }, "Ta réponse"),
      h("textarea", { id: "reponse", name: "reponse", rows: "3", required: true, disabled: disabled, placeholder,
        "aria-describedby": "reponse-raccourci reponse-avert" }),
      h("div", { class: "pied-compositeur" },
        h("div", { class: "gauche" }),
        h("div", { class: "droite" },
          h("span", { class: "raccourci", id: "reponse-raccourci" }, h("kbd", {}, "Ctrl"), h("kbd", {}, "↵"), " pour envoyer"),
          h("button", { class: "go envoyer", disabled: disabled }, "Répondre ", icon("envoyer"))))),
    h("p", { class: "avert-ia", id: "reponse-avert" }, "L'IA peut se tromper. Vérifie ce qu'elle range dans ta base."),
    h("div", { class: "statut-ia", "data-attente": true, role: "status", hidden: true },
      h("span", { class: "spinner", "aria-hidden": "true" }),
      h("div", {}, h("p", { class: "fort" }, pending), detail ? h("p", {}, detail) : null)),
  ];
}

/** The thread of exchanges (fil_entretien macro). */
function thread(exchanges) {
  return h("ol", { class: "fil", "aria-label": "Échanges de l'entretien" }, exchanges.map((x, i) => {
    const after = x.appui;
    const last = i === exchanges.length - 1 && x.reponse === null;
    return [
      h("li", { class: "message ia" + (last ? " courante" : "") },
        after && after.fixe ? h("span", { class: "badge-fixe" }, "Question de départ")
          : h("span", { class: "badge-ia" }, icon("modele"), "Question de l'IA"),
        h("p", {}, x.question),
        after ? h("details", { class: "appuis" },
          h("summary", {}, icon("info"), h("span", {}, "Sur quoi s'appuie cette question"), icon("chevron", "icone chevron")),
          h("div", { class: "corps-appuis" },
            after.pourquoi ? h("p", { class: "pourquoi" }, after.pourquoi) : null,
            after.appuis && after.appuis.length ? h("dl", {}, after.appuis.map((a) => h("div", {}, h("dt", {}, a.libelle), h("dd", {}, `« ${a.passage} »`))))
              : after.fixe ? null : h("p", { class: "sans-appui" }, "Aucun passage cité n'a pu être retrouvé mot pour mot : vérifie la question toi-même."))) : null),
      x.reponse ? h("li", { class: "message moi" }, h("span", { class: "cache" }, "Ta réponse : "), h("p", {}, x.reponse)) : null,
    ];
  }));
}

function field(id, caption, name, value, { long = false, exemple: example = "", requis: required = false } = {}) {
  return h("div", { class: "champ" },
    h("label", { for: id }, caption, required ? [" ", h("span", { class: "requis" }, "*")] : null),
    long ? h("textarea", { id, name: name, rows: "3", placeholder: example || null }, value || "")
      : h("input", { type: "text", id, name: name, value: value || "", placeholder: example || null, required: required || null }));
}

/** A node of the tree: expandable, editable, removable. */
function node(n) {
  const end = n.fin ? ` – ${n.fin}` : n.debut && FRAMES.includes(n.genre) ? " – aujourd'hui" : "";
  const meta = [n.organisation, n.debut ? n.debut + end : ""].filter(Boolean).join(" · ");
  const id = n.id;
  return h("li", { class: `noeud ${n.genre}`, id: `element-${id}` },
    h("details", {},
      h("summary", {},
        h("span", { class: "genre" }, KINDS[n.genre]),
        h("span", { class: "titre-el" }, n.titre),
        meta ? h("span", { class: "meta" }, meta) : null,
        h("span", { class: `origine ${n.origine}` }, ORIGINS[n.origine] || n.origine),
        FRAMES.includes(n.genre) && n.approfondi ? h("span", { class: "approfondi", title: "Entretien fait" }, icon("fin")) : null),
      h("div", { class: "corps-el" },
        n.detail ? h("p", { class: "detail" }, n.detail) : null,
        n.resultat ? h("p", {}, h("b", {}, "Résultat :"), " ", n.resultat) : null,
        n.citation && n.origine !== "saisie" && n.citation !== n.titre ? h("blockquote", {}, `« ${n.citation} »`) : null,
        h("form", { class: "edition", dataset: { modifierElement: String(id) } },
          field(`t${id}`, "Intitulé", "titre", n.titre, { requis: true }),
          FRAMES.includes(n.genre) || n.genre === "formation" || n.genre === "certification"
            ? [field(`o${id}`, "Organisation", "organisation", n.organisation), field(`l${id}`, "Lieu", "lieu", n.lieu)] : null,
          n.genre !== "competence" && n.genre !== "langue" ? h("div", { class: "deux" },
            field(`d${id}`, "Début", "debut", n.debut, { exemple: "MM.AAAA" }),
            field(`f${id}`, "Fin", "fin", n.fin, { exemple: "vide : en cours" })) : null,
          n.genre !== "formation" ? field(`x${id}`, n.genre === "langue" ? "Niveau" : "Description", "detail", n.detail, { long: n.genre !== "langue" }) : null,
          n.genre === "realisation" ? field(`r${id}`, "Résultat", "resultat", n.resultat) : null,
          h("div", { class: "actions-el" },
            h("button", { class: "go" }, "Enregistrer"),
            FRAMES.includes(n.genre) && n.approfondi ? h("button", { type: "button", class: "lien-neutre", dataset: { reprendreElement: String(id) } }, "Reprendre l'entretien") : null,
            h("button", { type: "button", class: "lien-danger", dataset: { retirerElement: String(id), titre: n.titre, enfants: n.enfants.length ? "1" : "" } }, "Retirer"))))),
    n.enfants.length ? h("ul", {}, n.enfants.map(node)) : null);
}

/** The add form: the kind, then its fields; a role or engagement can enter the interview. */
function additionForm(pc, kind) {
  const parentItems = [];
  const browse = (n, depth) => {
    if (n.genre === "formation" || !(FRAMES.includes(n.genre) || n.genre === "projet")) return;
    parentItems.push([n.id, `${"— ".repeat(depth)}${KINDS[n.genre]} : ${n.titre}`]);
    for (const x of n.enfants) browse(x, depth + 1);
  };
  for (const [, , ns] of tree(pc)) for (const n of ns) browse(n, 0);
  const subFrame = ["projet", "realisation", "competence"].includes(kind);
  return h("form", { class: "edition", dataset: { ajoutElement: "" } },
    h("div", { class: "champ" },
      h("label", { for: "ajout-genre" }, "Genre"),
      h("select", { id: "ajout-genre", name: "genre", dataset: { genreAjout: "" } },
        Object.entries(KINDS).map(([g, lib]) => h("option", { value: g, selected: g === kind,
          disabled: (g === "projet" || g === "realisation") && !parentItems.length ? true : null }, lib)))),
    subFrame ? h("div", { class: "champ" },
      h("label", { for: "ajout-parent" }, "Rangé sous"),
      h("select", { id: "ajout-parent", name: "parent", required: kind !== "competence" || null },
        kind === "competence" ? h("option", { value: "" }, "Aucun : compétence générale") : null,
        parentItems.map(([id, lib]) => h("option", { value: String(id) }, lib)))) : null,
    additionFields(kind).map((c) => field(`ajout-${c.nom}`, c.libelle, c.nom, "", { long: c.long, exemple: c.exemple, requis: c.requis })),
    FRAMES.includes(kind) ? h("label", { class: "petit" }, h("input", { type: "checkbox", name: "entretien", value: "oui", checked: true }),
      " Approfondir ensuite en entretien avec l'IA") : null,
    h("div", { class: "flash ko", "data-erreur": true, role: "alert", hidden: true }),
    h("div", { class: "actions-el" }, h("button", { class: "go" }, "Ajouter à ma base")));
}

function importForm(ia, title = "Importer mon CV") {
  return h("form", { class: "formulaire-import", dataset: { importCv: "" } },
    h("label", { class: "depot" },
      h("input", { type: "file", name: "fichier", accept: ".pdf,.docx,.txt,.md,application/pdf", dataset: { fichier: "" } }),
      icon("dossier"),
      h("span", {}, h("b", { dataset: { nomFichier: "" } }, "Choisir mon CV"), h("span", { class: "muet petit" }, "PDF, Word (.docx) ou texte : lu dans ton navigateur"))),
    h("details", { class: "coller" },
      h("summary", {}, "Ou colle le texte de ton CV", icon("chevron", "icone chevron")),
      h("textarea", { name: "texte", rows: "10", "aria-label": "Texte du CV" })),
    h("div", { class: "etat-tache", "data-attente": true, hidden: true },
      h("span", { class: "spinner", "aria-hidden": "true" }),
      h("div", {}, h("p", { class: "fort" }, "L'IA range ton CV…"), h("p", {}, "Une à deux minutes. Garde cette page ouverte."))),
    h("div", { class: "flash ko", "data-erreur": true, role: "alert", hidden: true }),
    h("div", { class: "actions-accueil" }, h("span", {}), h("button", { class: "go grand", disabled: !ia }, title)));
}

/** Ton parcours. `ui`: { ajout: kind | null } (screen state kept by app.js). */
export function careerView(data, ui = {}) {
  const pc = inside(data);
  const ia = ready(data);
  const empty = pc.elements.length === 0;
  const state = empty ? { element: null } : interviewState(pc);
  const e = state.element;
  const n = pc.elements.length;
  const head = header("Ton parcours", empty
    ? "L'IA range ton CV, puis te pose des questions, expérience après expérience, pour faire ressortir tes réalisations. Cette base, avec tes mots, sert ensuite à noter les annonces et à écrire tes CV et tes lettres."
    : "");

  const addition = ui.ajout ? h("section", { class: "carte", "aria-labelledby": "ajout-titre" },
    h("h2", { id: "ajout-titre" }, "Ajouter un élément"), additionForm(pc, ui.ajout),
    h("p", {}, h("button", { type: "button", class: "lien-neutre", dataset: { fermerAjout: "" } }, "Annuler"))) : null;

  if (empty) {
    return [h("div", { class: "parcours-page centree" }, head, ia ? null : noAiBanner(),
      addition || h("section", { class: "carte-accueil import-cv", "aria-labelledby": "import-titre" },
        h("h2", { id: "import-titre" }, "Importe ton CV"),
        h("p", { class: "intro" }, "Rien n'est résumé : chaque puce devient une réalisation, mot pour mot. Tes formations restent une ligne : intitulé, école, dates. Ton CV ne passe pas par le serveur de Piston : ton navigateur le lit, puis l'envoie à ton IA, coordonnées masquées."),
        importForm(ia),
        h("div", { class: "plus-tard" },
          h("p", { class: "fort" }, "Pas de CV ?"),
          h("p", {}, "Construis ta base en conversation : tu ajoutes tes expériences une à une, et l'IA te pose ses questions sur chacune."),
          h("p", {}, h("button", { type: "button", class: "bouton", dataset: { ouvrirAjout: "poste" } }, "Construire ma base en conversation")))))];
  }

  const [facts, total] = progress(pc);
  const bar = h("i");
  bar.style.width = `${total ? Math.round((100 * facts) / total) : 0}%`;
  const interview = e ? h("section", { class: "carte", "aria-labelledby": "entretien-titre" },
    h("div", { class: "tete-entretien" }, h("div", {},
      h("p", { class: "surtitre" }, `Entretien · ${KINDS[e.genre].toLowerCase()} ${state.rang} sur ${state.total}`),
      h("h2", { id: "entretien-titre" }, e.titre, e.organisation ? [" ", h("span", { class: "muet" }, `· ${e.organisation}`)] : null))),
    h("div", { class: "progression", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": String(total), "aria-valuenow": String(facts), "aria-label": "Entretien" }, bar),
    thread(state.echanges),
    ia ? null : noAiBanner(),
    h("form", { dataset: { repondre: "" } },
      composer("Réponds avec tes mots : ils sont gardés tels quels.", "L'IA range ta réponse…", "Et prépare la question suivante.", !ia),
      h("div", { class: "flash ko", "data-erreur": true, role: "alert", hidden: true }),
      h("div", { class: "actions-entretien" }, h("button", { type: "button", class: "lien-neutre petit", dataset: { passerEntretien: "" } }, "Passer à l'expérience suivante")))) : null;

  return [h("div", { class: "parcours-page centree" }, head, interview, addition,
    h("section", { class: "base-page", id: "base", "aria-labelledby": "base-titre" },
      h("div", { class: "tete-entretien" }, h("h2", { id: "base-titre" }, "Ta base"),
        h("span", { class: "compte-volet" }, `${n} élément${n > 1 ? "s" : ""}`)),
      h("p", { class: "petit muet" }, "Ce qui est rangé, et d'où ça vient : ", h("span", { class: "origine cv" }, "CV"), " ton CV, ",
        h("span", { class: "origine entretien" }, "tes mots"), " tes réponses, ", h("span", { class: "origine saisie" }, "saisi"),
        " ajouté à la main. Corrige ou retire ce qui n'est pas juste."),
      ui.ajout ? null : h("button", { type: "button", class: "bouton discret petit bouton-ajout", dataset: { ouvrirAjout: "poste" } }, icon("plus"), h("span", {}, "Ajouter un élément")),
      tree(pc).map(([, title, nodes]) => [h("h3", { class: "section-base" }, title), h("ul", { class: "arbre" }, nodes.map(node))]),
      pc.documents.length ? h("details", { class: "ajout-base" },
        h("summary", {}, `CV d'origine${pc.documents.length > 1 ? `s (${pc.documents.length})` : ""}`, icon("chevron", "icone chevron")),
        pc.documents.map((d) => [h("p", { class: "petit muet" }, `${d.nom}, importé le ${frenchDate(d.importe_le)}`), h("pre", { class: "cv-origine" }, d.texte)])) : null,
      h("details", { class: "ajout-base" },
        h("summary", {}, "Importer un autre CV", icon("chevron", "icone chevron")),
        h("p", { class: "petit muet" }, "Ce qui est déjà dans ta base n'est pas ajouté une deuxième fois."),
        importForm(ia, "Importer ce CV")),
      h("details", { class: "ajout-base" },
        h("summary", {}, "Exporter ou importer un fichier", icon("chevron", "icone chevron")),
        h("p", { class: "petit" }, "Un fichier JSON avec tes éléments, tes entretiens et ton CV d'origine, à garder ou à reprendre ailleurs."),
        h("div", { class: "actions-el" },
          h("button", { type: "button", class: "bouton petit", dataset: { exporterParcours: "" } }, icon("exporter"), " Exporter"),
          h("label", { class: "bouton petit" }, icon("importer"), " Importer un fichier",
            h("input", { type: "file", class: "cache", accept: ".json,application/json", dataset: { importerParcours: "" } })))),
      h("details", { class: "ajout-base" },
        h("summary", {}, "Repartir de zéro", icon("chevron", "icone chevron")),
        h("form", { class: "edition", dataset: { viderParcours: "" } },
          h("p", { class: "petit" }, "Retire toute la base, l'entretien et le CV importé. Rien ne se récupère ensuite."),
          h("label", { class: "petit" }, h("input", { type: "checkbox", name: "confirmer", value: "oui", required: true }), " Je veux vider mon parcours"),
          h("div", { class: "actions-el" }, h("button", { class: "lien-danger" }, "Vider le parcours")))))) ];
}

/** AI usage: tokens by task and by model (reglages_consommation.html). */
export function usageView(data) {
  const list = data.consommation || [];
  const NAMES = { "parcours-import": "Import du CV", "parcours-entretien": "Entretien", evaluation: "Note d'annonce",
    dossier: "Dossier de candidature", "postes-proposes": "Postes proposés" };
  const byTask = new Map();
  for (const x of list) {
    const k = `${NAMES[x.tache] || x.tache}\u0000${x.modele || x.fournisseur}`;
    const v = byTask.get(k) || { appels: 0, entree: 0, sortie: 0 };
    v.appels++;
    v.entree += x.entree || 0;
    v.sortie += x.sortie || 0;
    byTask.set(k, v);
  }
  const count = (n) => n.toLocaleString("fr-CH");
  return [
    ...header("Consommation de l'IA", "Les jetons que ton IA a utilisés pour toi, par tâche et par modèle. Ton fournisseur te les facture sur ton compte chez lui ; Piston ne voit rien de cette facture."),
    list.length ? h("div", {}, h("div", { class: "tableau" }, h("table", {},
      h("thead", {}, h("tr", {}, ["Tâche", "Modèle", "Appels", "Jetons lus", "Jetons écrits"].map((t) => h("th", { scope: "col" }, t)))),
      h("tbody", {}, [...byTask].map(([k, v]) => {
        const [task, model] = k.split("\u0000");
        return h("tr", {}, h("td", {}, task), h("td", {}, model), h("td", {}, count(v.appels)), h("td", {}, count(v.entree)), h("td", {}, count(v.sortie)));
      })))),
    h("p", { class: "petit muet" }, `Les ${count(list.length)} derniers appels, depuis le ${frenchDate(list[0].le)}.`))
      : h("p", { class: "muet" }, "Aucun appel à l'IA pour l'instant."),
  ];
}
