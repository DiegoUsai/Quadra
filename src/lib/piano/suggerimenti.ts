// Suggerimenti per le linee a corpo e a consumo (specifiche del modulo, 5.2; decisione B10).
// Il profilo mensile viene dal consuntivo storico (storico_dettaglio): dei progetti scelti dal PM, oppure dell'intera BU,
// per la stessa tipologia (classe Corpo o Consumo) e lo stesso tipo (ricavo o costo). Gli anni sono quelli scelti dal PM;
// per default i quattro anni prima della versione, 2026 compreso anche se ha il consuntivo solo fino a ottobre
// (decisione del 04/12/2026): il peso di ogni mese è la media sugli anni che hanno quel mese, così i mesi mancanti
// di un anno non abbassano il profilo.

export type Storico = { anno: number; mese: number; progetto: string; tipo: string; classe: string; importo: number };
export type SceltaStorico = { progetti?: string[]; anni?: number[] };
export type Profilo = { pesi: number[]; origine: string; anni: number[] }; // pesi[0..11], somma 1

const n = (s: string) => s.normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();
const cent = (x: number) => Math.round(x * 100) / 100;
export const anniDefault = (anno: number) => [anno - 4, anno - 3, anno - 2, anno - 1];

// Il consuntivo storico (seed) arriva a ottobre 2026; i mesi successivi già chiusi si prendono dal foglio Costi/Ricavi
// dello scadenzario (Diego, 04/12/2026: novembre è già lì). Si aggiungono solo i mesi che il seed non ha e che sono
// prima del mese corrente (`oggi` = AAAA-MM-GG): quelli futuri del foglio sono previsioni, non consuntivo.
export function integraStorico(seed: Storico[], foglio: Storico[], oggi: string): Storico[] {
  const presenti = new Set(seed.map((r) => `${r.anno}-${r.mese}`));
  const limite = Number(oggi.slice(0, 4)) * 12 + Number(oggi.slice(5, 7)) - 1;
  return [...seed, ...foglio.filter((r) => !presenti.has(`${r.anno}-${r.mese}`) && r.anno * 12 + r.mese - 1 < limite)];
}

export function profiloMensile(storico: Storico[], filtro: { tipo: string; tipologia: string; anno: number; scelta?: SceltaStorico | null }): Profilo | null {
  const anni = filtro.scelta?.anni?.length ? filtro.scelta.anni : anniDefault(filtro.anno);
  // Mesi coperti da consuntivo in ciascun anno, guardando tutta la BU: un mese senza alcuna riga non è ancora chiuso.
  const coperti = new Set(storico.filter((r) => anni.includes(r.anno)).map((r) => `${r.anno}-${r.mese}`));
  const calcola = (righe: Storico[]) => {
    const somme = new Map<string, number>();
    for (const r of righe) somme.set(`${r.anno}-${r.mese}`, (somme.get(`${r.anno}-${r.mese}`) ?? 0) + Math.abs(r.importo));
    const medie = Array.from({ length: 12 }, (_, i) => {
      const anniMese = anni.filter((a) => coperti.has(`${a}-${i + 1}`));
      return anniMese.length ? anniMese.reduce((s, a) => s + (somme.get(`${a}-${i + 1}`) ?? 0), 0) / anniMese.length : 0;
    });
    const tot = medie.reduce((s, x) => s + x, 0);
    return tot > 0 ? medie.map((x) => x / tot) : null;
  };
  const base = storico.filter((r) => anni.includes(r.anno) && n(r.tipo) === n(filtro.tipo) && n(r.classe) === n(filtro.tipologia));
  const progetti = (filtro.scelta?.progetti ?? []).map(n).filter(Boolean);
  if (progetti.length) {
    const pesi = calcola(base.filter((r) => progetti.includes(n(r.progetto))));
    if (pesi) return { pesi, origine: `storico di ${filtro.scelta!.progetti!.join(", ")}`, anni };
  }
  const pesi = calcola(base);
  if (!pesi) return null;
  return { pesi, origine: progetti.length ? "storico della BU (i progetti scelti non hanno consuntivo di questa tipologia)" : "storico della BU", anni };
}

// Distribuisce sui mesi vuoti dell'anno la parte del residuo che spetta all'anno. `disponibile` è il valore della linea
// meno il lavorato degli anni chiusi, gli importi degli anni successivi e i mesi dell'anno già compilati. Il residuo si
// spalma sui mesi vuoti dell'anno e su quelli degli anni successivi fino alla fine del contratto, secondo il profilo:
// all'anno va la sua quota. Senza date si usano i soli mesi dell'anno.
export function suggerisci(disponibile: number, profilo: Profilo, anno: number, compilati: Set<number>, inizio: string | null, fine: string | null): number[] {
  const out = Array(12).fill(0) as number[];
  if (!disponibile) return out;
  const ym = (d: string) => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7)) - 1;
  const da = Math.max(anno * 12, inizio ? ym(inizio) : anno * 12);
  const a = fine ? ym(fine) : anno * 12 + 11;
  const pesiAnno: { i: number; p: number }[] = [];
  let totale = 0;
  for (let k = da; k <= a; k++) {
    const m = k % 12, y = Math.floor(k / 12);
    if (y === anno && compilati.has(m)) continue;
    totale += profilo.pesi[m];
    if (y === anno) pesiAnno.push({ i: m, p: profilo.pesi[m] });
  }
  if (totale <= 0 || !pesiAnno.length) return out;
  const sommaP = pesiAnno.reduce((s, x) => s + x.p, 0);
  if (sommaP <= 0) return out;
  const quota = cent((disponibile * sommaP) / totale);
  let dato = 0;
  pesiAnno.forEach((x, k) => {
    const v = k === pesiAnno.length - 1 ? cent(quota - dato) : cent((quota * x.p) / sommaP);
    out[x.i] = v; dato = cent(dato + v);
  });
  return out;
}
