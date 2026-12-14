// The Word file of a CV or letter, built in the browser: the desktop app's template
// (src/jobsearch/modeles/CV.docx and Lettre.docx, copied into public/templates/) keeps its styles, and its body is
// replaced by the document's Markdown, line by line, like dossier.ecrire_docx: « # » Title, « ## » Heading 1
// (the first one, the job title, without rule or capitals), « ### » Heading 2, « - » Compact with a bullet, the
// rest Body Text, « **…** » in bold. Nothing goes over the network. No DOM.

import { readZip } from "./document_reader.js";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

const escapeXml = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  // Characters forbidden in XML 1.0 (the text comes from the AI).
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, "");

function runs(line, withoutCaps = false) {
  const rpr = (bold) => {
    const x = (bold ? "<w:b/>" : "") + (withoutCaps ? '<w:caps w:val="0"/><w:smallCaps w:val="0"/>' : "");
    return x ? `<w:rPr>${x}</w:rPr>` : "";
  };
  return line.split("**").map((m, i) => (m ? `<w:r>${rpr(i % 2 === 1)}<w:t xml:space="preserve">${escapeXml(m)}</w:t></w:r>` : "")).join("");
}

/** The Word body (sequence of <w:p>) of a Markdown document. `piece`: « cv » or « lettre ». */
export function wordBody(markdown, piece) {
  const text = piece === "lettre" && markdown.includes("\n---") ? markdown.split("\n---").slice(1).join("\n---") : markdown;
  const out = [];
  let sections = 0;
  for (const rawKey of text.split(/\r?\n/)) {
    let l = rawKey.trimEnd();
    if (!l.trim()) continue;
    let style = "BodyText";
    let ppr = "";
    let role = false;
    if (l.startsWith("# ")) {
      style = "Title";
      l = l.slice(2);
    } else if (l.startsWith("## ")) {
      sections += 1;
      role = piece === "cv" && sections === 1;
      style = "Heading1";
      l = l.slice(3);
      if (role) ppr = '<w:pBdr><w:bottom w:val="nil"/></w:pBdr>';
    } else if (l.startsWith("### ")) {
      style = "Heading2";
      l = l.slice(4);
    } else if (/^\s*[-*] /.test(l)) {
      style = "Compact";
      l = "• " + l.replace(/^\s*[-*] /, "");
    }
    out.push(`<w:p><w:pPr><w:pStyle w:val="${style}"/>${ppr}</w:pPr>${runs(l, role)}</w:p>`);
  }
  return out.join("");
}

// --- ZIP archive -------------------------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A ZIP archive: [[name, Uint8Array, compressed?], …] → Uint8Array. `compressed`: the same bytes passed through
 *  deflate-raw (deflate()), the CRC and original size remaining those of `data`. Without it, the entry is stored. */
export function writeZip(entries) {
  const enc = new TextEncoder();
  const localItems = [];
  const centralEntries = [];
  let offset = 0;
  for (const [name, data, compressed] of entries) {
    const n = enc.encode(name);
    const crc = crc32(data);
    const body = compressed || data;
    const method = compressed ? 8 : 0;
    const local = new Uint8Array(30 + n.length);
    const vl = new DataView(local.buffer);
    vl.setUint32(0, 0x04034b50, true);
    vl.setUint16(4, 20, true);
    vl.setUint16(6, 0x0800, true);                 // names in UTF-8
    vl.setUint16(8, method, true);
    vl.setUint32(14, crc, true);
    vl.setUint32(18, body.length, true);
    vl.setUint32(22, data.length, true);
    vl.setUint16(26, n.length, true);
    local.set(n, 30);
    const centralEntry = new Uint8Array(46 + n.length);
    const vc = new DataView(centralEntry.buffer);
    vc.setUint32(0, 0x02014b50, true);
    vc.setUint16(4, 20, true);
    vc.setUint16(6, 20, true);
    vc.setUint16(8, 0x0800, true);
    vc.setUint16(10, method, true);
    vc.setUint32(16, crc, true);
    vc.setUint32(20, body.length, true);
    vc.setUint32(24, data.length, true);
    vc.setUint16(28, n.length, true);
    vc.setUint32(42, offset, true);
    centralEntry.set(n, 46);
    localItems.push(local, body);
    centralEntries.push(centralEntry);
    offset += local.length + body.length;
  }
  const centralLength = centralEntries.reduce((s, c) => s + c.length, 0);
  const end = new Uint8Array(22);
  const vf = new DataView(end.buffer);
  vf.setUint32(0, 0x06054b50, true);
  vf.setUint16(8, entries.length, true);
  vf.setUint16(10, entries.length, true);
  vf.setUint32(12, centralLength, true);
  vf.setUint32(16, offset, true);
  const out = new Uint8Array(offset + centralLength + 22);
  let p = 0;
  for (const x of [...localItems, ...centralEntries, end]) {
    out.set(x, p);
    p += x.length;
  }
  return out;
}

/** The bytes passed through deflate-raw (ZIP method 8), by the browser. */
export async function deflate(bytes) {
  const flux = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(flux).arrayBuffer());
}

/** The template `model` (bytes of a .docx) filled with the document: the bytes of the .docx to download. */
export async function fillTemplate(model, markdown, piece) {
  const files = readZip(model);
  if (!files["word/document.xml"]) throw new Error("modèle Word sans document.xml");
  const offsetShift = new TextDecoder();
  const entries = [];
  for (const [name, read] of Object.entries(files)) {
    let bytes = await read();
    if (name === "word/document.xml") {
      const xml = offsetShift.decode(bytes);
      const start = xml.indexOf("<w:body>") + "<w:body>".length;
      const section = xml.lastIndexOf("<w:sectPr");
      if (start < 8 || section < start || !xml.includes(W)) throw new Error("modèle Word illisible");
      bytes = new TextEncoder().encode(xml.slice(0, start) + wordBody(markdown, piece) + xml.slice(section));
    }
    entries.push([name, bytes, await deflate(bytes)]);
  }
  // [Content_Types].xml first, as Word writes it.
  entries.sort((a, b) => (a[0] === "[Content_Types].xml" ? -1 : b[0] === "[Content_Types].xml" ? 1 : 0));
  return writeZip(entries);
}

/** « Prenom-Nom-CV-Employeur-Poste.docx », without accents (dossier.nom_fichier). */
export function fileName(identity, f, piece) {
  const flat = (t) => String(t || "").normalize("NFKD").replace(/\p{M}/gu, "");
  const short = (t) => flat(String(t || "").replace(/\b(SA|AG|Sàrl|SARL|GmbH|Ltd)\b/g, "")).replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  const name = [identity.prenom, identity.nom].filter(Boolean).join("-") || "Candidature";
  const prefix = flat(name).replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return `${prefix}${piece === "cv" ? "-CV" : "-Cover-Letter"}-${short(f.entreprise)}-${short(f.titre)}.docx`;
}
