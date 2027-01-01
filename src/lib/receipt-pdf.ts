import { PDFDocument, StandardFonts, degrees, rgb, type PDFFont } from "pdf-lib";
import { amountInWords, receiptNumber, type Issuer } from "./receipt-rules.ts";

// Reçu fiscal en PDF, avec les mentions du modèle 2041-RD (Cerfa 11580) pour un don d'argent par un particulier.
// Toujours en français : il est destiné à l'administration française. Refait à l'identique depuis le registre.
export type Receipt = {
  year: number; seq: number; donor_name: string; donor_address: string; amount_cents: number; paid_at: string; issued_at: string;
  livemode: boolean; cancelled_at: string | null; issuer: Issuer & { signature: string }; replaces?: { year: number; seq: number } | null;
};

const CATEGORY = { oig: "Œuvre ou organisme d’intérêt général", rup: "Association ou fondation reconnue d’utilité publique", other: "Autre organisme" };
const day = (iso: string) => new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeZone: "Europe/Paris" }).format(new Date(iso));
const W = 595.28, H = 841.89, M = 50;
const INK = rgb(0.1, 0.1, 0.12), SOFT = rgb(0.38, 0.38, 0.42), LINE = rgb(0.8, 0.8, 0.84), RED = rgb(0.75, 0.1, 0.15);

/** Les polices du PDF ne connaissent que l'alphabet latin occidental : « Ł » devient « L », le reste « ? ». */
function printable(font: PDFFont, s: string) {
  const ok = (c: string) => { try { font.encodeText(c); return true; } catch { return false; } };
  const plain: Record<string, string> = { "ł": "l", "Ł": "L", "đ": "d", "Đ": "D", "ı": "i", "\u202f": " ", "\u00a0": " " };
  return [...s.normalize("NFC")].map((c) => {
    if (ok(c)) return c;
    const base = plain[c] ?? c.normalize("NFD").replace(/\p{M}/gu, "");
    return base && ok(base) ? base : "?";
  }).join("");
}

export async function receiptPdf(r: Receipt): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const number = receiptNumber(r);
  pdf.setTitle(`Reçu fiscal ${number}`);
  pdf.setAuthor(r.issuer.legal_name);
  pdf.setProducer("Klubo");
  pdf.setCreationDate(new Date(r.issued_at));
  pdf.setModificationDate(new Date(r.cancelled_at ?? r.issued_at));
  let page = pdf.addPage([W, H]);
  const [regular, bold] = [await pdf.embedFont(StandardFonts.Helvetica), await pdf.embedFont(StandardFonts.HelveticaBold)];
  let y = H - M;

  const text = (s: string, o: { x?: number; size?: number; font?: PDFFont; color?: typeof INK; width?: number } = {}) => {
    const { x = M, size = 10.5, font = regular, color = INK, width = W - M - x } = o;
    for (const part of s.split("\n")) {
      let line = "";
      const flush = () => { page.drawText(line, { x, y: y - size, size, font, color }); y -= size * 1.4; line = ""; };
      for (let word of printable(font, part).split(" ")) {
        const fits = (v: string) => font.widthOfTextAtSize(v, size) <= width;
        if (line && !fits(`${line} ${word}`)) flush();
        while (!fits(word)) { // mot plus long que la ligne
          let n = word.length;
          while (!fits(word.slice(0, n))) n--;
          line = word.slice(0, n);
          flush();
          word = word.slice(n);
        }
        line = line ? `${line} ${word}` : word;
      }
      flush();
    }
  };
  /** Passe à la page suivante si ce bloc n'a plus la place : rare, pour des textes très longs. */
  const room = (height: number) => {
    if (y - height >= M) return;
    page = pdf.addPage([W, H]);
    y = H - M;
    text(`Reçu n° ${number}, suite`, { color: SOFT });
    y -= 6;
  };
  const height = (s: string, width: number) => s.split("\n").reduce((n, p) => n + Math.ceil((bold.widthOfTextAtSize(printable(bold, p), 10.5) * 1.15) / width), 0) * 14.7;
  const section = (title: string) => {
    room(70);
    y -= 12;
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.8, color: LINE });
    y -= 10;
    text(title, { font: bold, size: 12 });
    y -= 3;
  };
  const row = (label: string, value: string, font = regular) => {
    room(height(value, W - 2 * M - 155) + 4);
    const top = y;
    text(label, { color: SOFT, width: 145 });
    const after = y;
    y = top;
    text(value, { x: M + 155, font });
    y = Math.min(y, after) - 2;
  };

  if (!r.livemode) { text("SPÉCIMEN, SANS VALEUR FISCALE : don fait avec Stripe en mode test.", { font: bold, color: RED }); y -= 6; }
  if (r.cancelled_at) { text(`REÇU ANNULÉ le ${day(r.cancelled_at)}`, { font: bold, color: RED }); y -= 6; }
  const top = y;
  text("Reçu au titre des dons à certains organismes d’intérêt général", { font: bold, size: 15, width: 330 });
  text("Article 200 du code général des impôts (CGI)", { color: SOFT });
  const after = y;
  y = top;
  text("Numéro d’ordre du reçu", { x: W - M - 125, color: SOFT, size: 9 });
  text(number, { x: W - M - 125, font: bold, size: 15 });
  y = Math.min(y, after);
  if (r.replaces) text(`Ce reçu annule et remplace le reçu n° ${receiptNumber(r.replaces)}.`);

  const i = r.issuer;
  section("Bénéficiaire des versements");
  row("Nom ou dénomination", i.legal_name, bold);
  row(i.identifier.startsWith("W") ? "Numéro RNA" : "Numéro SIREN", i.identifier);
  row("Adresse", `${i.address}\n${i.postcode} ${i.city}`);
  row("Objet", i.object);
  row("Qualité", CATEGORY[i.category] + (i.category_detail ? ` : ${i.category_detail}` : ""));

  section("Donateur");
  row("Nom et prénom", r.donor_name, bold);
  row("Adresse", r.donor_address);

  section("Don");
  text("Le bénéficiaire reconnaît avoir reçu au titre des dons et versements ouvrant droit à réduction d’impôt la somme de :");
  y -= 4;
  row("Montant", new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(r.amount_cents / 100), bold);
  row("En toutes lettres", amountInWords(r.amount_cents));
  row("Date du versement", day(r.paid_at));
  row("Forme du don", "Déclaration de don manuel");
  row("Nature du don", "Numéraire");
  row("Mode de versement", "Carte bancaire");
  y -= 6;
  room(40);
  text("Le bénéficiaire certifie sur l’honneur que les dons et versements qu’il reçoit ouvrent droit à la réduction d’impôt prévue à l’article 200 du CGI.");

  room(165);
  section("Date et signature");
  text(`Le ${day(r.issued_at)}`);
  text(`${i.signer_name}, ${i.signer_role}`);
  const image = Buffer.from(i.signature.slice(i.signature.indexOf(",") + 1), "base64");
  const sign = i.signature.startsWith("data:image/png") ? await pdf.embedPng(image) : await pdf.embedJpg(image);
  const size = sign.scaleToFit(190, 75);
  page.drawImage(sign, { x: M, y: y - 6 - size.height, ...size });

  if (!r.livemode || r.cancelled_at) for (const p of pdf.getPages()) p.drawText(r.livemode ? "ANNULÉ" : "SPÉCIMEN", { x: 110, y: 250, size: 90, font: bold, color: RED, opacity: 0.12, rotate: degrees(45) });
  return pdf.save();
}
