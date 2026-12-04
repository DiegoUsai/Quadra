import { describe, expect, it } from "vitest";
import { modificabile, pmDiEmail, vede, type Utente } from "@/lib/piano/accesso";
import { leggiImporto } from "@/lib/piano/compilazione";
import { mesiCambiati, riscontraLinee, situazione, type Movimento } from "@/lib/piano/linee";
import { integraStorico, profiloMensile, suggerisci, type Storico } from "@/lib/piano/suggerimenti";

// Dati inventati.
describe("accesso alla compilazione", () => {
  const mappa = [{ pmNome: "Rossi Mario", email: "m.rossi@esempio.it" }, { pmNome: "Bianchi", email: null }];
  const pm: Utente = { email: "m.rossi@esempio.it", ruolo: "editor", pm: pmDiEmail("M.Rossi@esempio.it ", mappa) };
  it("abbina l'email al nome della colonna PM", () => expect(pm.pm).toEqual(["Rossi Mario"]));
  it("il PM vede solo i suoi contratti, mai le voci di BU", () => {
    expect(vede(pm, { genere: "contratto", pm: "rossi  mario" })).toBe(true);
    expect(vede(pm, { genere: "contratto", pm: "Bianchi" })).toBe(false);
    expect(vede(pm, { genere: "bu", pm: "Rossi Mario" })).toBe(false);
  });
  it("un Editor non abbinato non vede nulla; l'Admin vede tutto; il Viewer niente", () => {
    expect(vede({ email: "x@esempio.it", ruolo: "editor", pm: [] }, { genere: "contratto", pm: null })).toBe(false);
    expect(vede({ email: "a@esempio.it", ruolo: "admin", pm: [] }, { genere: "bu", pm: null })).toBe(true);
    expect(vede({ email: "v@esempio.it", ruolo: "viewer", pm: ["Rossi Mario"] }, { genere: "contratto", pm: "Rossi Mario" })).toBe(false);
  });
  it("si modifica solo una versione in compilazione", () => {
    expect(modificabile(pm, { genere: "contratto", pm: "Rossi Mario" }, "compilazione")).toBe(true);
    expect(modificabile(pm, { genere: "contratto", pm: "Rossi Mario" }, "review")).toBe(false);
  });
});

describe("importi scritti dal PM", () => {
  it("formato italiano, con il punto decimale, vuoti ed errori", () => {
    expect(leggiImporto("1.234,56")).toBe(1234.56);
    expect(leggiImporto("€ 2.000")).toBe(2000);
    expect(leggiImporto("1234.5")).toBe(1234.5);
    expect(leggiImporto("")).toBeNull();
    expect(leggiImporto("dodici")).toBe("ERR");
  });
});

describe("riscontro delle linee con il foglio Costi/Ricavi", () => {
  const mov = (anno: number, importo: number, dettaglio: string | null = null, lineaServizio = "MEV"): Movimento =>
    ({ contratto: "CTR_PROVA", tipoVoce: "Ricavo", lineaServizio, dettaglio, tipologia: "Corpo", anno, importo });
  const movimenti = [mov(2025, 10000), mov(2026, 15000), mov(2027, 5000), mov(2027, 999, null, "Licenze")];
  it("proposta del valore = tutti gli anni; lavorato = anni prima della versione", () => {
    const l = { contratto: "ctr_prova", tipoVoce: "Ricavo", lineaServizio: "mev", dettaglio: null, tipologia: "Corpo" };
    expect(riscontraLinee([l], movimenti, 2027).get(l)).toEqual({ totale: 30000, precedente: 25000, righe: 3, abbinamento: "esatto" });
  });
  it("senza dettaglio nel foglio si abbina solo se la linea è l'unica con quella voce", () => {
    const a = { contratto: "CTR_PROVA", tipoVoce: "Ricavo", lineaServizio: "MEV", dettaglio: "Rilascio 1", tipologia: "Corpo" };
    expect(riscontraLinee([a], movimenti, 2027).get(a)?.abbinamento).toBe("senza dettaglio");
    const b = { ...a, dettaglio: "Rilascio 2" };
    const r = riscontraLinee([a, b], movimenti, 2027);
    expect(r.get(a)?.abbinamento).toBe("nessuno");
    expect(r.get(b)?.righe).toBe(0);
  });
  it("situazione: il non collocato toglie lavorato, anno e anni successivi; le righe degli anni passati non contano", () => {
    const s = situazione(60000, 25000, [{ mese: "2026-12-01", importo: 7 }, { mese: "2027-03-01", importo: 10000 }, { mese: "2028-01-01", importo: 5000 }], 2027);
    expect(s).toEqual({ valore: 60000, precedente: 25000, anno: 10000, successivi: 5000, nonCollocato: 20000 });
    expect(situazione(null, 0, [], 2027).nonCollocato).toBeNull();
  });
  it("mesi cambiati al centesimo", () => {
    expect(mesiCambiati(new Map([["2027-01-01", 100], ["2027-02-01", 100]]), new Map([["2027-01-01", 100.001], ["2027-02-01", 50], ["2027-03-01", 0]]))).toEqual(["2027-02-01"]);
  });
});

describe("suggerimenti per corpo e consumo (5.2)", () => {
  // BU: consuntivo di consumo con un picco a ottobre; il 2026 si ferma a ottobre nel seed.
  const riga = (anno: number, mese: number, importo: number, progetto = "ALFA", classe = "Consumo"): Storico => ({ anno, mese, progetto, tipo: "Ricavo", classe, importo });
  const seed: Storico[] = [];
  for (const anno of [2023, 2024, 2025]) for (let m = 1; m <= 12; m++) seed.push(riga(anno, m, m === 10 ? 3000 : 1000));
  for (let m = 1; m <= 10; m++) seed.push(riga(2026, m, m === 10 ? 3000 : 1000));
  seed.push(riga(2025, 3, 5000, "BETA"));

  it("integra i mesi chiusi del foglio che il seed non ha, mai quelli futuri", () => {
    const foglio = [riga(2026, 10, 99999), riga(2026, 11, 1000), riga(2026, 12, 1000)];
    const s = integraStorico(seed, foglio, "2026-12-04");
    expect(s.filter((r) => r.anno === 2026 && r.mese === 11)).toHaveLength(1);
    expect(s.some((r) => r.mese === 12 && r.anno === 2026)).toBe(false); // dicembre non è chiuso
    expect(s.some((r) => r.importo === 99999)).toBe(false); // ottobre c'è già nel seed
  });

  it("profilo della BU: i mesi mancanti di un anno non abbassano il profilo", () => {
    const p = profiloMensile(seed.filter((r) => r.progetto === "ALFA"), { tipo: "Ricavo", tipologia: "Consumo", anno: 2027 })!;
    expect(p.origine).toBe("storico della BU");
    expect(p.anni).toEqual([2023, 2024, 2025, 2026]);
    expect(p.pesi[10]).toBeCloseTo(p.pesi[0]); // novembre pesa come gennaio anche se il 2026 non lo ha
    expect(p.pesi[9]).toBeCloseTo(3 * p.pesi[0]);
    expect(p.pesi.reduce((a, b) => a + b, 0)).toBeCloseTo(1);
  });

  it("profilo dei progetti scelti, con ritorno alla BU se non hanno storico", () => {
    expect(profiloMensile(seed, { tipo: "Ricavo", tipologia: "Consumo", anno: 2027, scelta: { progetti: ["beta"] } })!.pesi[2]).toBeCloseTo(1);
    expect(profiloMensile(seed, { tipo: "Ricavo", tipologia: "Consumo", anno: 2027, scelta: { progetti: ["GAMMA"] } })!.origine).toMatch(/storico della BU/);
    expect(profiloMensile(seed, { tipo: "Ricavo", tipologia: "Corpo", anno: 2027 })).toBeNull();
  });

  it("spalma il residuo sui mesi vuoti fino alla fine del contratto e tiene la quota dell'anno", () => {
    const piatto = { pesi: Array(12).fill(1 / 12), origine: "prova", anni: [] };
    // Contratto da luglio 2027 a giugno 2028: metà del residuo nel 2027, sei mesi da 1.000 €.
    const s = suggerisci(12000, piatto, 2027, new Set(), "2027-07-01", "2028-06-30");
    expect(s.slice(0, 6).every((x) => x === 0)).toBe(true);
    expect(s.slice(6)).toEqual([1000, 1000, 1000, 1000, 1000, 1000]);
    // I mesi già compilati non si toccano e il residuo va sugli altri.
    const t = suggerisci(1100, piatto, 2027, new Set([0]), null, null);
    expect(t[0]).toBe(0);
    expect(t.reduce((a, b) => a + b, 0)).toBeCloseTo(1100);
  });

  it("segue il picco del profilo e funziona anche per i costi (negativi)", () => {
    const p = profiloMensile(seed.filter((r) => r.progetto === "ALFA"), { tipo: "Ricavo", tipologia: "Consumo", anno: 2027 })!;
    const s = suggerisci(-14000, p, 2027, new Set(), "2027-01-01", "2027-12-31");
    expect(s[9]).toBeCloseTo(3 * s[0], 0);
    expect(s.reduce((a, b) => a + b, 0)).toBeCloseTo(-14000);
  });
});
