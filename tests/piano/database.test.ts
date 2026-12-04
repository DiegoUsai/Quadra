// Prova delle letture e scritture della compilazione su un PostgreSQL in memoria (PGlite) con le migrazioni vere.
// Dati inventati. Il batch di Neon (una transazione) si simula eseguendo le istruzioni in ordine dentro una transazione.
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { beforeAll, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";

const pg = new PGlite();
const db = Object.assign(drizzle(pg, { schema }), {
  batch: async (ops: PromiseLike<unknown>[]) => { const out = []; for (const o of ops) out.push(await o); return out; },
});
vi.mock("@/db", () => ({ getDb: () => db }));

const { componiVersione } = await import("@/lib/piano/componi");
const { creaVersionePiano, copiaVersionePiano } = await import("@/lib/piano/versioni");
const C = await import("@/lib/piano/compilazione");

beforeAll(async () => {
  const dir = path.resolve(__dirname, "../../src/db/migrations");
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".sql")).sort())
    for (const st of fs.readFileSync(path.join(dir, f), "utf8").split("--> statement-breakpoint")) if (st.trim()) await pg.exec(st);
  await db.insert(schema.rigaCorrente).values([
    { foglio: "Contratti Attivi", chiave: "CTR_A", hash: "h", ultimoSnapshotId: 1, dati: { id_contratto: "CTR_A", id_progetto: "ALFA", stato: "Contrattualizzato", pm: "Rossi Mario", data_inizio: "2027-03-16", data_fine: "2029-03-15", importo: 100000 } },
    { foglio: "Costi/Ricavi", chiave: "1", hash: "h", ultimoSnapshotId: 1, dati: { anno_mese: "2026-05-01", id_contratto: "CTR_A", tipo_voce: "Ricavo", spec_voce: "MEV", dettaglio: null, tipo_servizio: "Corpo", importo: 4000, progetto: "ALFA" } },
    { foglio: "Costi/Ricavi", chiave: "2", hash: "h", ultimoSnapshotId: 1, dati: { anno_mese: "2026-11-01", id_contratto: "CTR_A", tipo_voce: "Ricavo", spec_voce: "MEV", dettaglio: null, tipo_servizio: "Corpo", importo: 6000, progetto: "ALFA" } },
    { foglio: "Costi/Ricavi", chiave: "3", hash: "h", ultimoSnapshotId: 1, dati: { anno_mese: "2027-06-01", id_contratto: "CTR_A", tipo_voce: "Ricavo", spec_voce: "MEV", dettaglio: null, tipo_servizio: "Corpo", importo: 50000, progetto: "ALFA" } },
    { foglio: "Lookup", chiave: "l1", hash: "h", ultimoSnapshotId: 1, dati: { campo: "linee_servizio", valore: "MEV" } },
  ]);
  await db.insert(schema.storicoDettaglio).values([1, 2, 3].map((mese) => ({ fonte: "consuntivo", anno: 2026, mese, tipo: "Ricavo", gruppo: "Variabile", classe: "Corpo", progetto: "ALFA", contratto: "CTR_A", importo: "1000", importoPesato: "1000", trimestre: 1 })));
});

describe("compilazione su database", () => {
  let vid = 0, cid = 0;
  it("l'importazione crea le linee e le collega alle righe", async () => {
    const riga = (mese: string, importo: number, tipologia: "Canone" | "Corpo") => ({ riga: 1, mese, contratto: "CTR_A", tipoVoce: "Ricavo" as const, lineaServizio: tipologia === "Canone" ? "MAC/MAD/Assistenza" : "MEV", dettaglio: null, tipologia, macroVoceCe: "Principali", importo, confidenza: 1, nota: null });
    const comp = componiVersione(2027, [riga("2027-04-01", 2000, "Canone"), riga("2027-05-01", 2000, "Canone"), riga("2027-06-01", 9000, "Corpo")], [{ idContratto: "CTR_A", stato: "Contrattualizzato", pm: "Rossi Mario", inizio: "2027-03-16", fine: "2029-03-15" }]);
    const v = await creaVersionePiano(2027, { maggiore: 0, minore: 2 }, comp, "prova", "prova.tsv", "test");
    const linee = await db.select().from(schema.pianoLinea);
    expect(linee).toHaveLength(2);
    expect((await db.select().from(schema.pianoRiga)).every((r) => r.lineaId !== null)).toBe(true);
    vid = v.id;
  });

  it("la copia in una nuova versione porta contratti, linee e mesi e lascia l'originale", async () => {
    const r = await copiaVersionePiano(vid, { maggiore: 0, minore: 9 }, "prova B2", "test");
    expect(r).toMatchObject({ contratti: 1, linee: 2, righe: 3 });
    await expect(copiaVersionePiano(vid, { maggiore: 0, minore: 9 }, "di nuovo", "test")).rejects.toThrow(/esiste già/);
    const v = (await C.versione(r.id))!;
    expect(v.partenzaId).toBe(vid);
    const cc = await C.contrattiVersione(v);
    expect(cc[0]).toMatchObject({ ricavi: 13000, costi: 0, linee: 2, daConfermare: 2 });
    cid = cc[0].id; vid = v.id;
  });

  it("dettaglio, riscontro con il foglio, storico e valori ammessi", async () => {
    const d = (await C.dettaglioContratto(vid, cid))!;
    expect(d.linee).toHaveLength(2);
    expect(d.movimenti).toHaveLength(3);
    expect(d.mesi.every((m) => m.lineaId !== null)).toBe(true);
    const st = await C.storicoConsuntivo([2026], "2026-12-04");
    expect(st.map((x) => x.mese).sort((a, b) => a - b)).toEqual([1, 2, 3, 5, 11]); // seed gennaio-marzo, foglio maggio e novembre
    expect((await C.valoriAmmessi()).lineeServizio).toEqual(["MEV"]);
    expect((await C.anagrafiche()).get("ctr_a")?.progetto).toBe("ALFA");
  });

  it("salvare una linea sostituisce i mesi dell'anno e riporta i campi sulle righe", async () => {
    const v = (await C.versione(vid))!;
    const d = (await C.dettaglioContratto(vid, cid))!;
    const mev = d.linee.find((l) => l.tipologia === "Corpo")!;
    const mesi = new Map(Array.from({ length: 12 }, (_, i) => [`2027-${String(i + 1).padStart(2, "0")}-01`, i === 8 ? 7000 : 0]));
    await C.salvaLinea(v, d.contratto, mev.id, { tipoVoce: "Ricavo", lineaServizio: "MEV", dettaglio: "Rilascio", tipologia: "Corpo", macroVoceCe: "Principali", valore: 60000, storico: { progetti: ["ALFA"] } }, mesi, "test");
    const dopo = (await C.dettaglioContratto(vid, cid))!;
    const righe = dopo.mesi.filter((m) => m.lineaId === mev.id);
    expect(righe).toEqual([expect.objectContaining({ mese: "2027-09-01", importo: 7000 })]);
    const l = dopo.linee.find((x) => x.id === mev.id)!;
    expect(l).toMatchObject({ valore: 60000, dettaglio: "Rilascio", storico: { progetti: ["ALFA"] } });
    // nuova linea ed eliminazione
    const nuova = await C.salvaLinea(v, d.contratto, null, { tipoVoce: "Costo", lineaServizio: "Outsourcing", dettaglio: null, tipologia: "Canone", macroVoceCe: "Servizi Tecnici", valore: -1200, storico: null }, new Map([["2027-01-01", -100]]), "test");
    expect((await C.dettaglioContratto(vid, cid))!.linee).toHaveLength(3);
    await C.eliminaLinea(v, d.contratto, nuova, "test");
    const fine = (await C.dettaglioContratto(vid, cid))!;
    expect(fine.linee).toHaveLength(2);
    expect(fine.mesi.some((m) => m.lineaId === nuova)).toBe(false);
    // la versione di partenza non è cambiata
    expect((await db.select().from(schema.pianoRiga)).filter((r) => r.versioneId !== vid)).toHaveLength(3);
  });

  it("opportunità: creazione, nome unico nella versione, salvataggio", async () => {
    const v = (await C.versione(vid))!;
    const id = await C.creaOpportunita(v, { nome: "Gara nuova", stato: "pipeline", probabilita: 0.3, inizio: "2027-04-01", fine: "2030-03-31", progetto: "ALFA", pm: "Rossi Mario" }, "pm@esempio.it");
    await expect(C.creaOpportunita(v, { nome: "gara NUOVA", stato: "target", probabilita: 0.05, inizio: null, fine: null, progetto: null, pm: null }, "x")).rejects.toThrow(/c'è già/);
    const d = (await C.dettaglioContratto(vid, id))!;
    expect(d.contratto).toMatchObject({ genere: "opportunita", stato: "pipeline", probabilita: 0.3, creatoDa: "pm@esempio.it" });
    await C.salvaContratto(v, d.contratto, { probabilita: 0.6, inizio: "2027-05-01", fine: "2030-04-30", progetto: "ALFA", stato: "pipeline", pm: null }, "pm@esempio.it");
    expect((await C.dettaglioContratto(vid, id))!.contratto).toMatchObject({ probabilita: 0.6, inizio: "2027-05-01", pm: "Rossi Mario" });
  });
});
