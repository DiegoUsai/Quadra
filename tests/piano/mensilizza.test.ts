import { describe, expect, it } from "vitest";
import { frazioniMesi, mensilizzaCanone, mesiEquivalenti, quotePerAnno, ritoccaCanone } from "@/lib/piano/mensilizza";

const somma = (m: { importo: number }[]) => Math.round(m.reduce((s, x) => s + x.importo, 0) * 100) / 100;

describe("mensilizzazione dei canoni (paragrafo 5.1, importi inventati)", () => {
  it("esempio delle specifiche: 48.000 € dal 16/03/2027 al 15/03/2029", () => {
    const { rata, mesi } = mensilizzaCanone(48000, "2027-03-16", "2029-03-15");
    expect(rata).toBe(2000);
    expect(mesi).toHaveLength(25);
    expect(mesi[0]).toEqual({ mese: "2027-03-01", importo: 1032.26 });
    expect(mesi[1].importo).toBe(2000);
    expect(quotePerAnno(mesi)).toEqual({ 2027: 19032.26, 2028: 24000, 2029: 4967.74 });
    expect(somma(mesi)).toBe(48000);
  });

  it("mesi interi senza pro rata", () => {
    expect(mesiEquivalenti("2027-01-01", "2027-12-31")).toBe(12);
    const { mesi } = mensilizzaCanone(12000, "2027-01-01", "2027-12-31");
    expect(mesi.every((x) => x.importo === 1000)).toBe(true);
  });

  it("la somma torna al centesimo anche con valori non divisibili", () => {
    const { mesi } = mensilizzaCanone(10000, "2027-02-10", "2027-11-20");
    expect(somma(mesi)).toBe(10000);
  });

  it("un solo mese, anche parziale, prende tutto il valore", () => {
    expect(mensilizzaCanone(500, "2027-05-10", "2027-05-20").mesi).toEqual([{ mese: "2027-05-01", importo: 500 }]);
  });

  it("anni bisestili: febbraio 2028 ha 29 giorni", () => {
    expect(frazioniMesi("2028-02-15", "2028-02-29")[0].frazione).toBeCloseTo(15 / 29);
  });

  it("rifiuta una fine prima dell'inizio", () => {
    expect(() => mensilizzaCanone(100, "2027-05-01", "2027-04-30")).toThrow();
  });
});

describe("ritocco di un mese del canone", () => {
  const base = mensilizzaCanone(12000, "2027-01-01", "2027-12-31").mesi;

  it("ridistribuisce la differenza sui mesi successivi e il totale non cambia", () => {
    const r = ritoccaCanone(base, "2027-03-01", 0, "ridistribuisci", "2027-01-01", "2027-12-31");
    expect(r.find((x) => x.mese === "2027-03-01")?.importo).toBe(0);
    expect(r.find((x) => x.mese === "2027-01-01")?.importo).toBe(1000); // i mesi prima non si toccano
    expect(r.find((x) => x.mese === "2027-04-01")?.importo).toBeCloseTo(1111.11, 2);
    expect(somma(r)).toBe(12000);
  });

  it("lascia lo scostamento quando il PM lo chiede", () => {
    const r = ritoccaCanone(base, "2027-03-01", 500, "lascia", "2027-01-01", "2027-12-31");
    expect(somma(r)).toBe(11500);
  });

  it("non spalma sui mesi bloccati", () => {
    const r = ritoccaCanone(base, "2027-10-01", 0, "ridistribuisci", "2027-01-01", "2027-12-31", ["2027-12-01"]);
    expect(r.find((x) => x.mese === "2027-12-01")?.importo).toBe(1000);
    expect(r.find((x) => x.mese === "2027-11-01")?.importo).toBe(2000);
  });
});
