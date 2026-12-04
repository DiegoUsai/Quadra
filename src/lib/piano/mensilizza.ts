// Mensilizzazione automatica delle linee a canone (specifiche del modulo, paragrafo 5.1; decisione B7).
// Rata uniforme con pro rata sui giorni del primo e dell'ultimo mese: la durata si misura in «mesi equivalenti»
// (mesi pieni più le frazioni del primo e dell'ultimo), la rata è il valore diviso per quei mesi, e ogni mese prende
// la rata per la sua frazione. La somma dei mesi torna sempre al centesimo con il valore della linea: l'arrotondamento
// residuo va sull'ultimo mese. Un contratto a cavallo di più anni produce i mesi di tutti gli anni; il chiamante
// tiene quelli dell'anno della versione.

export type QuotaMese = { mese: string; importo: number }; // mese = AAAA-MM-01

const giorniNelMese = (a: number, m: number) => new Date(Date.UTC(a, m, 0)).getUTCDate(); // m da 1 a 12
const leggi = (d: string) => { const [a, m, g] = d.slice(0, 10).split("-").map(Number); return { a, m, g }; };
const chiave = (a: number, m: number) => `${a}-${String(m).padStart(2, "0")}-01`;
const cent = (x: number) => Math.round(x * 100) / 100;

// Frazione di ogni mese coperta dall'intervallo [inizio, fine], estremi compresi.
export function frazioniMesi(inizio: string, fine: string): { mese: string; frazione: number }[] {
  const i = leggi(inizio), f = leggi(fine);
  if ([i.a, i.m, i.g, f.a, f.m, f.g].some((x) => !Number.isFinite(x))) throw new Error("date non valide");
  if (f.a * 10000 + f.m * 100 + f.g < i.a * 10000 + i.m * 100 + i.g) throw new Error("la data di fine precede quella di inizio");
  const out: { mese: string; frazione: number }[] = [];
  for (let a = i.a, m = i.m; a < f.a || (a === f.a && m <= f.m); m === 12 ? (a++, m = 1) : m++) {
    const gm = giorniNelMese(a, m);
    const dal = a === i.a && m === i.m ? i.g : 1;
    const al = a === f.a && m === f.m ? Math.min(f.g, gm) : gm;
    out.push({ mese: chiave(a, m), frazione: (al - dal + 1) / gm });
  }
  return out;
}

// Mesi equivalenti della durata: 16 marzo 2027 - 15 marzo 2029 vale 16/31 + 23 + 15/31 = 24.
export const mesiEquivalenti = (inizio: string, fine: string) => frazioniMesi(inizio, fine).reduce((s, x) => s + x.frazione, 0);

export function mensilizzaCanone(valore: number, inizio: string, fine: string): { rata: number; mesi: QuotaMese[] } {
  const fr = frazioniMesi(inizio, fine);
  const tot = fr.reduce((s, x) => s + x.frazione, 0);
  const rata = valore / tot;
  const mesi = fr.map((x) => ({ mese: x.mese, importo: cent(rata * x.frazione) }));
  const resto = cent(valore - mesi.reduce((s, x) => s + x.importo, 0));
  if (mesi.length) mesi[mesi.length - 1].importo = cent(mesi[mesi.length - 1].importo + resto);
  return { rata: cent(rata), mesi };
}

// Il PM cambia a mano un mese del canone: o la differenza si ridistribuisce sui mesi successivi della durata, in
// proporzione alla loro frazione, oppure resta come scostamento (lo segnalerà il warning W05 nella fase B3).
// `mesi` sono i mesi correnti della linea; quelli già passati o bloccati non si toccano.
export function ritoccaCanone(
  mesi: QuotaMese[], mese: string, nuovo: number, modo: "ridistribuisci" | "lascia", inizio: string, fine: string, bloccati: string[] = [],
): QuotaMese[] {
  const out = mesi.map((x) => ({ ...x }));
  const i = out.findIndex((x) => x.mese === mese);
  if (i < 0) out.push({ mese, importo: cent(nuovo) });
  const prima = i >= 0 ? out[i].importo : 0;
  if (i >= 0) out[i].importo = cent(nuovo);
  if (modo === "lascia") return out.sort((a, b) => a.mese.localeCompare(b.mese));
  const fr = new Map(frazioniMesi(inizio, fine).map((x) => [x.mese, x.frazione]));
  const dopo = out.filter((x) => x.mese > mese && fr.has(x.mese) && !bloccati.includes(x.mese));
  const peso = dopo.reduce((s, x) => s + (fr.get(x.mese) ?? 0), 0);
  if (!dopo.length || peso === 0) return out.sort((a, b) => a.mese.localeCompare(b.mese)); // niente su cui spalmare
  const diff = prima - nuovo;
  let distribuito = 0;
  dopo.forEach((x, k) => {
    const q = k === dopo.length - 1 ? cent(diff - distribuito) : cent((diff * (fr.get(x.mese) ?? 0)) / peso);
    x.importo = cent(x.importo + q); distribuito = cent(distribuito + q);
  });
  return out.sort((a, b) => a.mese.localeCompare(b.mese));
}

// Quote per anno, per mostrare quanto del canone cade nella versione e quanto negli anni dopo.
export function quotePerAnno(mesi: QuotaMese[]): Record<number, number> {
  const out: Record<number, number> = {};
  for (const x of mesi) { const a = Number(x.mese.slice(0, 4)); out[a] = cent((out[a] ?? 0) + x.importo); }
  return out;
}
