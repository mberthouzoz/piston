"""Exports the profile definition of the desktop app (profil.ETAPES, profil.CRITERES, the lists of countries,
cantons and dialling codes) and the Lucide icons of _macros.html (ICONES) to public/js/definitions.js, which the
web version reads to draw « Ma recherche » and its screens.

A single definition for both: same keys, same types, same choices, so a profile moves from one to the other
without conversion. The texts that mention the computer, the virtual machine or the morning run are replaced here
by their web equivalent (WEB_TEXTS); the steps and fields that make no sense on the web are removed (REMOVED).

    uv run python plateformes/web/tools/export_profile.py            # writes the file
    uv run python plateformes/web/tools/export_profile.py --verifier # fails if it is out of date
"""
import json
import re
import sys
from pathlib import Path

import jinja2

from jobsearch import config, pays, profil, telephone

TARGET = Path(__file__).resolve().parents[1] / "public" / "js" / "definitions.js"
TEMPLATES = Path(profil.__file__).resolve().parent / "web" / "templates"

# Nationality and date of birth only serve to pre-fill employers' forms through Chrome, which does not exist on
# the web: we do not ask for them (data minimisation).
REMOVED = {"identite.nationalite", "identite.date_naissance"}

# (step or field key, attribute) → web text.
WEB_TEXTS = {
    ("identite", "intro"): "Ce qui figure en tête de tes CV et de tes lettres ; chiffré dans ton navigateur, "
                           "le serveur ne le lit jamais.",
    ("identite.pays", "aide"): "",
    ("recherche", "intro"): "Ce que la recherche d'annonces cherche, et ce que le pré-tri écarte d'office.",
    ("recherche.niveau", "aide"): "Repris dans la consigne de notation de l'IA.",
    ("recherche.cantons", "aide"): "Chaque site d'emploi cherche dans ces cantons ; une annonce hors de ces "
                                   "cantons est écartée.",
    ("recherche.postes", "aide"): "Un poste par ligne, avec les autres intitulés sous lesquels il est publié. "
                                  "Chaque intitulé est cherché sur chaque site d'emploi ; une annonce dont le "
                                  "titre ne contient aucun de leurs mots est écartée.",
    ("formation", "intro"): "Tes diplômes, tels qu'ils figureront dans chaque CV.",
    ("certifications", "intro"): "Tes certifications, telles qu'elles figureront dans chaque CV.",
    ("langues", "intro"): "Les langues que tu parles et ton niveau, tels qu'ils figureront dans chaque CV.",
    ("objectifs", "intro"): "Le rythme de postulation à tenir, par semaine, par mois, ou les deux ; vide : "
                            "pas de suivi.",
    ("dossier.formations", "aide"): "Une ligne par diplôme : son titre, l'établissement qui l'a délivré et "
                                    "l'année où tu l'as obtenu (AAAA, ou MM.AAAA). Laisse l'année vide pour une "
                                    "formation en cours.",
    ("dossier.certifications", "aide"): "Une ligne par certification : son titre, l'organisme qui l'a délivrée "
                                        "et le mois où tu l'as obtenue (MM.AAAA, ou l'année seule).",
    ("dossier.langues", "aide"): "Le niveau est ton estimation, sur l'échelle européenne : pas besoin d'un "
                                 "certificat pour le choisir. Si un diplôme ou un test l'atteste, indique-le.",
    ("critere.taux_min", "aide"): "Sous 100 %, le pré-tri garde aussi les annonces à temps partiel.",
    ("critere.contrats", "aide"): "Aucune ou toutes cochées : pas de critère. Sans CDD ni mission, le pré-tri "
                                  "les écarte d'office.",
    ("critere.langues", "aide"): "Sans l'allemand, le pré-tri écarte les annonces en allemand.",
    ("exclusions.regles", "aide"): "« limite » : écartée, à revoir dans Offres pour vérifier le filtre.",
}

# What the two definitions carry that the web uses.
KEPT_FIELDS = ("cle", "libelle", "type", "requis", "aide", "exemple", "choix", "prefixe", "en_tete", "vide",
                 "virgules", "large", "colonnes", "section")


def web_text(key, attribute, fallback):
    return WEB_TEXTS.get((key, attribute), fallback)


def column(col):
    """(sub-key, label, example[, choices[, "recherche"]]) → object."""
    o = {"cle": col[0], "libelle": col[1], "exemple": col[2]}
    if len(col) > 3:
        o["choix"] = list(col[3])
    if len(col) > 4:
        o["recherche"] = True
    return o


def field(c):
    o = {k: c[k] for k in KEPT_FIELDS if c.get(k) not in (None, "", [], False)}
    o["aide"] = web_text(c["cle"], "aide", c.get("aide", ""))
    if not o["aide"]:
        del o["aide"]
    if "colonnes" in o:
        o["colonnes"] = [column(col) for col in c["colonnes"]]
    return o


def criterion(c):
    o = {k: v for k, v in c.items() if v not in (None, "", [])}
    if "choix" in o:
        o["choix"] = [list(x) for x in o["choix"]]
    help_text = web_text("critere." + c["cle"], "aide", c.get("aide", ""))
    if help_text:
        o["aide"] = help_text
    return o


def definition():
    steps = []
    for e in profil.ETAPES:
        if e["id"] in REMOVED:
            continue
        steps.append({"id": e["id"], "titre": e["titre"], "resume": e["resume"],
                       "intro": web_text(e["id"], "intro", e["intro"]),
                       "champs": [field(c) for c in e["champs"] if c["cle"] not in REMOVED]})
    return {
        "etapes": steps,
        "criteres": [criterion(c) for c in profil.CRITERES],
        "cantons": sorted(([k, v] for k, v in pays.CANTONS.items()), key=lambda x: x[1]),
        "indicatifs": dict(sorted(telephone.INDICATIFS.items())),
        "indicatif_defaut": "CH",
        "icones": icons(),
        "pretri": presort(),
        "dossier": package_prompts(),
    }


def package_prompts():
    """The application package prompts (dossier.py) and the « Candidature ciblée » method: the web version writes
    the analysis, the CV and the letter with the same words. Python-style templates (« %(cle)s », « %% »).
    Without the send sheet (form and salary expectations: specific to the Chrome run)."""
    from jobsearch import dossier, modeles
    return {
        "regles": dossier.REGLES,
        "accords": dict(dossier.ACCORDS),
        "pieces": {k: v for k, v in dossier.PIECES.items() if k != "envoi"},
        "methode": modeles.methode(),
        "nom_methode": dossier.NOM_METHODE,
        "pages_cv": dossier.PAGES_CV,
        "mots_par_page": dossier.MOTS_PAR_PAGE,
    }


def pattern(m):
    """The pattern as prefilter._compiler reads it (folded YAML blocks insert spaces around the « | »)."""
    return re.sub(r"\s*\|\s*", "|", str(m).strip())


def presort():
    """The pre-sorting rules (config/criteres.yaml) and what the profile derives from them (profil.appliquer): the
    web version applies them as is, in the browser (prefilter.evaluer). No amount appears in them."""
    c = config.lire_yaml("criteres.yaml")
    rules = []
    for r in c.get("regles") or []:
        o = {k: r[k] for k in ("id", "passe", "champ", "motif") if k in r}
        o["regex"] = pattern(r["regex"])
        if r.get("limite"):
            o["limite"] = True
        if r.get("sauf"):
            o["sauf"] = pattern(r["sauf"])
        if r.get("sauf_champ"):
            o["sauf_champ"] = r["sauf_champ"]
        rules.append(o)
    return {
        "regles": rules,
        "au_choix": [[g, [list(x) for x in rs]] for g, rs in profil.regles_au_choix()],
        "regle_mots": profil.REGLE_MOTS,
        "mots_fonction": sorted(profil.MOTS_FONCTION),
        "mots_vides": sorted(profil.MOTS_VIDES),
        "flexion": profil._FLEXION,
        "raisons": c.get("raisons") or {},
    }


def icons():
    """The ICONES dictionary of _macros.html: the Lucide path of each icon (the content of the <svg>)."""
    source = (TEMPLATES / "_macros.html").read_text(encoding="utf-8")
    start = source.index("{% set ICONES")
    block = source[start:source.index("%}", source.index("} %}", start)) + 2]
    return dict(sorted(jinja2.Environment().from_string(block).module.ICONES.items()))


def render():
    return ("// Generated by plateformes/web/tools/export_profile.py from src/jobsearch/profil.py: do not edit "
            "by hand.\n"
            "export default " + json.dumps(definition(), ensure_ascii=False, indent=1) + ";\n")


def main():
    expected = render()
    if "--verifier" in sys.argv:
        if not TARGET.exists() or TARGET.read_text(encoding="utf-8") != expected:
            print("definitions.js n'est plus à jour : relance tools/export_profile.py", file=sys.stderr)
            return 1
        print("definitions.js est à jour.")
        return 0
    TARGET.write_text(expected, encoding="utf-8", newline="\n")
    print("Écrit :", TARGET)
    return 0


if __name__ == "__main__":
    sys.exit(main())
