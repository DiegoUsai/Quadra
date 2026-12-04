// Linee di servizio del piano e loro confronto con il foglio Costi/Ricavi (fase B2; specifiche del modulo, 4.1 e 5.2).
// Decisioni del 04/12/2026: il valore della linea è un campo del PM, proposto dalla somma della linea su tutti gli anni del
// foglio Costi/Ricavi; il lavorato degli anni chiusi viene dalle righe degli anni precedenti dello stesso foglio, linea per linea.

export type ChiaveLinea = { contratto: string; tipoVoce: string; lineaServizio: string | null; dettaglio: string | null; tipologia: string | null };
export type Movimento = ChiaveLinea & { anno: number; importo: number }; // riga del foglio Costi/Ricavi

const n = (s: string | null | undefined) => (s ?? "").normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();
const cent = (x: number) => Math.round(x * 100) / 100;
export const chiave4 = (l: ChiaveLinea) => [l.contratto, l.tipoVoce, l.lineaServizio, l.tipologia].map(n).join("|");
export const chiave5 = (l: ChiaveLinea) => `${chiave4(l)}|${n(l.dettaglio)}`;

export type Riscontro = { totale: number; precedente: number; righe: number; abbinamento: "esatto" | "senza dettaglio" | "nessuno" };

// Per ogni linea del piano: somma di tutte le righe del foglio (proposta del valore) e somma delle righe degli anni prima
// della versione (lavorato degli anni chiusi). Abbinamento sul dettaglio quando c'è; se non trova nulla e la linea è
// l'unica del contratto con quel tipo voce, linea di servizio e tipologia, si abbina senza il dettaglio.
export function riscontraLinee<L extends ChiaveLinea>(linee: L[], movimenti: Movimento[], anno: number): Map<L, Riscontro> {
  const per5 = new Map<string, Movimento[]>(), per4 = new Map<string, Movimento[]>();
  for (const m of movimenti) {
    per5.set(chiave5(m), [...(per5.get(chiave5(m)) ?? []), m]);
    per4.set(chiave4(m), [...(per4.get(chiave4(m)) ?? []), m]);
  }
  const linee4 = new Map<string, number>();
  for (const l of linee) linee4.set(chiave4(l), (linee4.get(chiave4(l)) ?? 0) + 1);
  const out = new Map<L, Riscontro>();
  for (const l of linee) {
    let mm = per5.get(chiave5(l)), abbinamento: Riscontro["abbinamento"] = "esatto";
    if (!mm?.length) { mm = linee4.get(chiave4(l)) === 1 ? per4.get(chiave4(l)) : undefined; abbinamento = "senza dettaglio"; }
    if (!mm?.length) { out.set(l, { totale: 0, precedente: 0, righe: 0, abbinamento: "nessuno" }); continue; }
    out.set(l, {
      totale: cent(mm.reduce((s, x) => s + x.importo, 0)),
      precedente: cent(mm.filter((x) => x.anno < anno).reduce((s, x) => s + x.importo, 0)),
      righe: mm.length, abbinamento,
    });
  }
  return out;
}

// Situazione della linea nell'anno della versione. Le righe del piano in anni precedenti (arrivate con l'importazione)
// non contano: per quegli anni vale il lavorato del foglio.
export type Situazione = { valore: number | null; precedente: number; anno: number; successivi: number; nonCollocato: number | null };
export function situazione(valore: number | null, precedente: number, mesi: { mese: string; importo: number }[], anno: number, successiviCalcolati = 0): Situazione {
  const a = (m: string) => Number(m.slice(0, 4));
  const nellAnno = cent(mesi.filter((x) => a(x.mese) === anno).reduce((s, x) => s + x.importo, 0));
  const successivi = cent(mesi.filter((x) => a(x.mese) > anno).reduce((s, x) => s + x.importo, 0) + successiviCalcolati);
  return { valore, precedente, anno: nellAnno, successivi, nonCollocato: valore === null ? null : cent(valore - precedente - nellAnno - successivi) };
}

// Mesi dell'anno modificati a mano rispetto a quelli salvati (al centesimo).
export function mesiCambiati(prima: Map<string, number>, dopo: Map<string, number>): string[] {
  const tutti = new Set([...prima.keys(), ...dopo.keys()]);
  return [...tutti].filter((m) => cent(prima.get(m) ?? 0) !== cent(dopo.get(m) ?? 0)).sort();
}
