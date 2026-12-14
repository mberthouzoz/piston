// The text of a CV, read in the browser: nothing goes to the Piston server (parcours.texte_du_fichier). PDF:
// pdf.js (vendor/pdfjs, Mozilla, Apache 2.0), its text layer; Word (.docx): the archive opened here
// (DecompressionStream), its document.xml read paragraph by paragraph; otherwise plain text.

export class ReadError extends Error {}

export const MAX_SIZE = 10 * 1024 * 1024;

// --- ZIP archive (Word) ----------------------------------------------------------------------------------

/** The files of a ZIP archive: { name: () => Promise<Uint8Array> } (stored or “deflate”). */
export function readZip(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (v.getUint32(i, true) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw new ReadError("archive illisible");
  const n = v.getUint16(end + 10, true);
  let p = v.getUint32(end + 16, true);
  const files = {};
  const offsetShift = new TextDecoder();
  for (let i = 0; i < n; i++) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new ReadError("archive illisible");
    const method = v.getUint16(p + 10, true);
    const size = v.getUint32(p + 20, true);
    const lNom = v.getUint16(p + 28, true);
    const lExtra = v.getUint16(p + 30, true);
    const lCom = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = offsetShift.decode(bytes.subarray(p + 46, p + 46 + lNom));
    files[name] = async () => {
      const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
      const raw = bytes.subarray(start, start + size);
      if (method === 0) return raw;
      if (method !== 8) throw new ReadError("archive illisible");
      const flux = new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      return new Uint8Array(await new Response(flux).arrayBuffer());
    };
    p += 46 + lNom + lExtra + lCom;
  }
  return files;
}

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

/** The text of a Word document.xml: one paragraph per line, tabs as spaces, bullets kept. */
export function wordXmlText(xml) {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.querySelector("parsererror")) throw new ReadError("document Word illisible");
  const lines = [];
  for (const p of doc.getElementsByTagNameNS(W, "p")) {
    let t = "";
    const works = (n) => {
      for (const c of n.childNodes) {
        if (c.namespaceURI === W && c.localName === "t") t += c.textContent;
        else if (c.namespaceURI === W && (c.localName === "tab")) t += " ";
        else if (c.namespaceURI === W && (c.localName === "br" || c.localName === "cr")) t += "\n";
        else if (c.nodeType === 1 && !(c.namespaceURI === W && c.localName === "p")) works(c);
      }
    };
    works(p);
    const list = p.getElementsByTagNameNS(W, "numPr").length > 0;
    if (t.trim()) lines.push((list ? "• " : "") + t.trim());
  }
  return lines.join("\n");
}

async function wordText(bytes) {
  const zip = readZip(bytes);
  if (!zip["word/document.xml"]) throw new ReadError("ce fichier Word n'a pas de texte");
  const xml = new TextDecoder().decode(await zip["word/document.xml"]());
  return wordXmlText(xml);
}

// --- PDF ---------------------------------------------------------------------------------------------------

let pdfjs = null;

async function pdfText(bytes) {
  if (!pdfjs) {
    pdfjs = await import("/vendor/pdfjs/pdf.min.mjs");
    pdfjs.GlobalWorkerOptions.workerSrc = "/vendor/pdfjs/pdf.worker.min.mjs";
  }
  const task = pdfjs.getDocument({ data: bytes, isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 });
  let doc;
  try {
    doc = await task.promise;
  } catch {
    await task.destroy();
    throw new ReadError("ce PDF n'a pas pu être ouvert (protégé ou abîmé)");
  }
  const pages = [];
  try {
    for (let i = 1; i <= Math.min(doc.numPages, 20); i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      let line = "";
      const lines = [];
      for (const x of content.items) {
        if (typeof x.str !== "string") continue;
        line += x.str;
        if (x.hasEOL) { lines.push(line); line = ""; }
      }
      if (line) lines.push(line);
      pages.push(lines.join("\n"));
    }
  } finally {
    await task.destroy();
  }
  return pages.join("\n\n");
}

// --- Entry point --------------------------------------------------------------------------------------------

/** The text of a file chosen by the person (File or Blob with `name`). */
export async function fileText(file) {
  if (!file || !file.size) throw new ReadError("le fichier est vide");
  if (file.size > MAX_SIZE) throw new ReadError("le fichier dépasse 10 Mo");
  const name = String(file.name || "").toLowerCase();
  const bytes = new Uint8Array(await file.arrayBuffer());
  let text;
  if (name.endsWith(".pdf") || (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46)) {
    text = await pdfText(bytes);
    if (text.replace(/\s/g, "").length < 40) {
      throw new ReadError("ce PDF ne contient pas de texte (c'est une image) : colle plutôt le texte de ton CV");
    }
  } else if (name.endsWith(".docx")) {
    text = await wordText(bytes);
  } else if (name.endsWith(".doc")) {
    throw new ReadError("l'ancien format Word (.doc) n'est pas lu : enregistre-le en .docx ou en PDF");
  } else if (/\.(txt|md|text)$/.test(name) || !name.includes(".")) {
    text = new TextDecoder().decode(bytes);
  } else {
    throw new ReadError("format non lu : PDF, Word (.docx) ou texte");
  }
  return text.replace(/\r\n?/g, "\n").replace(/[ \t ]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}
