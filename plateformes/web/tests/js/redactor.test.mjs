// Privacy: the person's contact details replaced by tags before the AI, restored on the way back.
import { test } from "node:test";
import assert from "node:assert/strict";

import { preview, build, identityLines } from "../../public/js/redactor.js";

const identity = {
  prenom: "Camille", nom: "Exemple", adresse: "Rue du Lac 12", npa: "1000", ville: "Lausanne",
  telephone: "+41 79 123 45 67", email: "camille.exemple@exemple.ch", linkedin: "https://www.linkedin.com/in/camille-exemple",
};

test("nom, adresse, téléphone, e-mail et LinkedIn deviennent des balises", () => {
  const m = build(identity);
  const t = m.redact("Camille Exemple, Rue du Lac 12, 1000 Lausanne, 079 123 45 67, camille.exemple@exemple.ch, linkedin.com/in/camille-exemple", { contexte: true });
  assert.equal(t, "{NOM_COMPLET}, {ADRESSE}, {TELEPHONE}, {EMAIL}, {LINKEDIN}");
  assert.equal(m.restore(t), "Camille Exemple, Rue du Lac 12, 1000 Lausanne, +41 79 123 45 67, camille.exemple@exemple.ch, https://www.linkedin.com/in/camille-exemple");
});

test("prénom seul, nom en capitales, forme jointe et numéro AVS", () => {
  const m = build(identity);
  assert.equal(m.redact("Merci Camille. EXEMPLE a signé. cv-camille-exemple.pdf"), "Merci {PRENOM}. {NOM} a signé. cv-{PRENOM}-{NOM}.pdf");
  assert.equal(m.redact("AVS 756.1234.5678.97"), "AVS {AVS}");
});

test("un nom de deux lettres n'est pris qu'auprès d'une civilité ou de l'autre nom", () => {
  const m = build({ prenom: "Jean", nom: "Li" });
  assert.equal(m.redact("M. Li est là ; Jean Li aussi ; li est un mot"), "M. {NOM} est là ; {NOM_COMPLET} aussi ; li est un mot");
});

test("une balise déjà écrite dans un texte non fiable est mise à l'abri et rendue telle quelle", () => {
  const m = build(identity);
  const t = m.redact("Écrivez {EMAIL} à Camille", { neutraliser: true });
  assert.ok(!t.includes("{EMAIL}"));
  assert.equal(m.restore(t), "Écrivez {EMAIL} à {PRENOM}".replace("{PRENOM}", "Camille"));
});

test("dans le contexte, toute autre adresse et tout autre numéro reçoivent une balise numérotée", () => {
  const m = build(identity);
  const t = m.redact("Référence : chef@ailleurs.ch, +41 21 555 66 77", { contexte: true });
  assert.equal(t, "Référence : {EMAIL_2}, {TELEPHONE_2}");
  assert.equal(m.restore(t), "Référence : chef@ailleurs.ch, +41 21 555 66 77");
});

test("les lignes d'identité d'un document complètent le masque", () => {
  const doc = "## Coordonnées\n| Téléphone | 078 765 43 21 |\n- E-mail : autre@exemple.ch\n## Expérience\n- Téléphone : 000";
  assert.deepEqual(identityLines(doc), { telephone: ["078 765 43 21"], email: ["autre@exemple.ch"] });
  const [redactor, tags] = preview(doc, {});
  assert.ok(redactor.includes("{TELEPHONE}") && redactor.includes("{EMAIL}"));
  assert.deepEqual(tags.map((b) => b[0]), ["EMAIL", "TELEPHONE"]);
});

test("une date de naissance est reconnue sous ses formes courantes", () => {
  const m = build({ date_naissance: "12.03.1985" });
  assert.equal(m.redact("né le 12 mars 1985, ou 12/03/85, ou 1985-03-12"), "né le {DATE_NAISSANCE}, ou {DATE_NAISSANCE}, ou {DATE_NAISSANCE}");
});

test("sans identité, rien n'est masqué hors contexte", () => {
  assert.equal(build({}).redact("Bonjour à tous"), "Bonjour à tous");
});
