// Lettura e scrittura della compilazione del piano (fase B2). Ogni scrittura riguarda una sola linea o un solo contratto,
// si fa in un'unica transazione (batch) e lascia una traccia nell'audit senza importi.
import { and, asc, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { auditLog, mappaUtente, pianoContratto, pianoLinea, pianoRiga, pianoVersione, rigaCorrente, storicoDettaglio } from "@/db/schema";
import { parseEuro } from "@/lib/scadenzario/valori";
import { pmDiEmail, type Ruolo, type Utente } from "./accesso";
import type { Movimento } from "./linee";
import { integraStorico, type SceltaStorico, type Storico } from "./suggerimenti";

export type Versione = typeof pianoVersione.$inferSelect;
export type Contratto = Omit<typeof pianoContratto.$inferSelect, "probabilita"> & { probabilita: number };
export type Linea = Omit<typeof pianoLinea.$inferSelect, "valore" | "storico"> & { valore: number | null; storico: SceltaStorico | null };
export type Mese = { id: number; lineaId: number | null; mese: string; importo: number };
export type Anagrafica = { progetto: string | null; nomeProgetto: string | null; cliente: string | null; importo: number | null };

const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));
const txt = (v: unknown) => (v === null || v === undefined || String(v).trim() === "" ? null : String(v).trim());

// Importo scritto dal PM: formato italiano (1.234,56), con o senza €, oppure con il punto decimale (1234.56). Vuoto = null.
export function leggiImporto(s: FormDataEntryValue | null): number | null | "ERR" {
  const t = String(s ?? "").trim();
  if (t === "") return null;
  if (/^-?\d+\.\d{1,2}$/.test(t)) return Number(t);
  return parseEuro(t);
}

export async function utenteDa(email: string | null, ruolo: Ruolo): Promise<Utente> {
  if (ruolo !== "editor") return { email, ruolo, pm: [] };
  const mappa = await getDb().select({ pmNome: mappaUtente.pmNome, email: mappaUtente.email }).from(mappaUtente);
  return { email, ruolo, pm: pmDiEmail(email, mappa) };
}

export async function versioni(): Promise<Versione[]> {
  return getDb().select().from(pianoVersione).orderBy(asc(pianoVersione.anno), asc(pianoVersione.maggiore), asc(pianoVersione.minore));
}

export async function versione(id: number): Promise<Versione | null> {
  const [v] = await getDb().select().from(pianoVersione).where(eq(pianoVersione.id, id));
  return v ?? null;
}

const contrattoDa = (c: typeof pianoContratto.$inferSelect): Contratto => ({ ...c, probabilita: Number(c.probabilita) });
const lineaDa = (l: typeof pianoLinea.$inferSelect): Linea => ({ ...l, valore: num(l.valore), storico: (l.storico as SceltaStorico | null) ?? null });

// Contratti della versione con i totali dell'anno (pieno) per tipo voce.
export async function contrattiVersione(v: Versione) {
  const db = getDb();
  const [cc, tot, nLinee] = await Promise.all([
    db.select().from(pianoContratto).where(eq(pianoContratto.versioneId, v.id)).orderBy(asc(pianoContratto.contratto)),
    db.select({ contrattoId: pianoRiga.contrattoId, tipoVoce: pianoRiga.tipoVoce, importo: sql<string>`sum(${pianoRiga.importo})` }).from(pianoRiga)
      .where(and(eq(pianoRiga.versioneId, v.id), gte(pianoRiga.mese, `${v.anno}-01-01`), lte(pianoRiga.mese, `${v.anno}-12-01`)))
      .groupBy(pianoRiga.contrattoId, pianoRiga.tipoVoce),
    db.select({ contrattoId: pianoLinea.contrattoId, n: sql<number>`count(*)::int`, daConfermare: sql<number>`count(*) filter (where ${pianoLinea.valore} is null)::int` })
      .from(pianoLinea).where(eq(pianoLinea.versioneId, v.id)).groupBy(pianoLinea.contrattoId),
  ]);
  const totali = new Map<number, { ricavi: number; costi: number }>();
  for (const t of tot) {
    const x = totali.get(t.contrattoId) ?? { ricavi: 0, costi: 0 };
    if (t.tipoVoce === "Ricavo") x.ricavi += Number(t.importo); else x.costi += Number(t.importo);
    totali.set(t.contrattoId, x);
  }
  const linee = new Map(nLinee.map((x) => [x.contrattoId, x]));
  return cc.map(contrattoDa).map((c) => ({ ...c, ...(totali.get(c.id) ?? { ricavi: 0, costi: 0 }), linee: linee.get(c.id)?.n ?? 0, daConfermare: linee.get(c.id)?.daConfermare ?? 0 }));
}

// Anagrafica dallo scadenzario (foglio Contratti Attivi), per Id Contratto.
export async function anagrafiche(): Promise<Map<string, Anagrafica>> {
  const righe = await getDb().select({ dati: rigaCorrente.dati }).from(rigaCorrente).where(eq(rigaCorrente.foglio, "Contratti Attivi"));
  return new Map(righe.map((r) => r.dati as Record<string, unknown>).filter((d) => txt(d.id_contratto)).map((d) => [
    String(d.id_contratto).trim().toLowerCase(),
    { progetto: txt(d.id_progetto), nomeProgetto: txt(d.nome_progetto), cliente: txt(d.cliente_fornitore), importo: typeof d.importo === "number" ? d.importo : null },
  ]));
}

export async function dettaglioContratto(versioneId: number, contrattoId: number) {
  const db = getDb();
  const [c] = await db.select().from(pianoContratto).where(and(eq(pianoContratto.id, contrattoId), eq(pianoContratto.versioneId, versioneId)));
  if (!c) return null;
  const [linee, mesi, mov] = await Promise.all([
    db.select().from(pianoLinea).where(eq(pianoLinea.contrattoId, c.id)).orderBy(desc(pianoLinea.tipoVoce), asc(pianoLinea.id)), // prima i ricavi
    db.select({ id: pianoRiga.id, lineaId: pianoRiga.lineaId, mese: pianoRiga.mese, importo: pianoRiga.importo }).from(pianoRiga).where(eq(pianoRiga.contrattoId, c.id)).orderBy(asc(pianoRiga.mese)),
    db.select({ dati: rigaCorrente.dati }).from(rigaCorrente)
      .where(and(eq(rigaCorrente.foglio, "Costi/Ricavi"), sql`lower(trim(${rigaCorrente.dati}->>'id_contratto')) = ${c.contratto.trim().toLowerCase()}`)),
  ]);
  const movimenti: Movimento[] = mov.map((r) => r.dati as Record<string, unknown>).filter((d) => typeof d.importo === "number" && /^\d{4}-/.test(String(d.anno_mese ?? "")))
    .map((d) => ({ contratto: c.contratto, tipoVoce: txt(d.tipo_voce) ?? "", lineaServizio: txt(d.spec_voce), dettaglio: txt(d.dettaglio), tipologia: txt(d.tipo_servizio), anno: Number(String(d.anno_mese).slice(0, 4)), importo: d.importo as number }));
  return { contratto: contrattoDa(c), linee: linee.map(lineaDa), mesi: mesi.map((m) => ({ ...m, importo: Number(m.importo) })), movimenti };
}

// Consuntivo storico per i suggerimenti: il seed (storico_dettaglio) integrato con i mesi chiusi del foglio Costi/Ricavi
// che il seed non ha ancora (integraStorico).
export async function storicoConsuntivo(anni: number[], oggi: string): Promise<Storico[]> {
  if (!anni.length) return [];
  const db = getDb();
  const [seed, foglio] = await Promise.all([
    db.select({ anno: storicoDettaglio.anno, mese: storicoDettaglio.mese, progetto: storicoDettaglio.progetto, tipo: storicoDettaglio.tipo, classe: storicoDettaglio.classe, importo: storicoDettaglio.importo })
      .from(storicoDettaglio).where(and(eq(storicoDettaglio.fonte, "consuntivo"), inArray(storicoDettaglio.anno, anni))),
    db.select({ dati: rigaCorrente.dati }).from(rigaCorrente)
      .where(and(eq(rigaCorrente.foglio, "Costi/Ricavi"), inArray(sql`substr(${rigaCorrente.dati}->>'anno_mese', 1, 4)`, anni.map(String)))),
  ]);
  const daFoglio = foglio.map((r) => r.dati as Record<string, unknown>).filter((d) => typeof d.importo === "number" && /^\d{4}-\d{2}/.test(String(d.anno_mese ?? "")))
    .map((d) => ({ anno: Number(String(d.anno_mese).slice(0, 4)), mese: Number(String(d.anno_mese).slice(5, 7)), progetto: txt(d.progetto) ?? "", tipo: txt(d.tipo_voce) ?? "", classe: txt(d.tipo_servizio) ?? "", importo: d.importo as number }));
  return integraStorico(seed.map((r) => ({ ...r, importo: Number(r.importo) })), daFoglio, oggi);
}

export async function progettiStorico(): Promise<string[]> {
  const r = await getDb().selectDistinct({ p: storicoDettaglio.progetto }).from(storicoDettaglio).where(eq(storicoDettaglio.fonte, "consuntivo"));
  return r.map((x) => x.p).filter(Boolean).sort((a, b) => a.localeCompare(b));
}

// Valori ammessi per le nuove linee: linee di servizio dal Lookup, macro voci CE già usate nelle versioni del piano.
export async function valoriAmmessi() {
  const db = getDb();
  const [ls, ce] = await Promise.all([
    db.select({ v: sql<string>`${rigaCorrente.dati}->>'valore'` }).from(rigaCorrente).where(and(eq(rigaCorrente.foglio, "Lookup"), sql`${rigaCorrente.dati}->>'campo' = 'linee_servizio'`)),
    db.selectDistinct({ v: pianoRiga.macroVoceCe }).from(pianoRiga),
  ]);
  const u = (x: (string | null)[]) => [...new Set(x.filter((y): y is string => !!y))].sort((a, b) => a.localeCompare(b));
  return { lineeServizio: u(ls.map((x) => x.v)), macroVociCe: u(ce.map((x) => x.v)) };
}

const audit = (utente: string, azione: string, entita: string, dopo: Record<string, unknown>) =>
  getDb().insert(auditLog).values({ utente, azione, entita, primaJson: null, dopoJson: dopo });

export type DatiLinea = { tipoVoce: "Ricavo" | "Costo"; lineaServizio: string | null; dettaglio: string | null; tipologia: string | null; macroVoceCe: string | null; valore: number | null; storico: SceltaStorico | null };

// Salva i campi della linea e, se `mesiAnno` è dato, sostituisce i mesi dell'anno della versione (i mesi a zero non si scrivono).
// I campi descrittivi si riportano anche sulle righe degli altri anni, così linea e righe restano coerenti.
export async function salvaLinea(v: Versione, contratto: Contratto, lineaId: number | null, dati: DatiLinea, mesiAnno: Map<string, number> | null, utente: string) {
  const db = getDb();
  const campi = { tipoVoce: dati.tipoVoce, lineaServizio: dati.lineaServizio, dettaglio: dati.dettaglio, tipologia: dati.tipologia, macroVoceCe: dati.macroVoceCe };
  let id = lineaId;
  if (id === null) {
    const [n] = await db.insert(pianoLinea).values({ versioneId: v.id, contrattoId: contratto.id, ...campi, valore: dati.valore?.toFixed(2) ?? null, storico: dati.storico, modificataIl: new Date(), modificataDa: utente }).returning({ id: pianoLinea.id });
    id = n.id;
  }
  const ops: unknown[] = [
    db.update(pianoLinea).set({ ...campi, valore: dati.valore?.toFixed(2) ?? null, storico: dati.storico, modificataIl: new Date(), modificataDa: utente })
      .where(and(eq(pianoLinea.id, id), eq(pianoLinea.contrattoId, contratto.id))),
    db.update(pianoRiga).set(campi).where(eq(pianoRiga.lineaId, id)),
  ];
  if (mesiAnno) {
    ops.push(db.delete(pianoRiga).where(and(eq(pianoRiga.lineaId, id), gte(pianoRiga.mese, `${v.anno}-01-01`), lte(pianoRiga.mese, `${v.anno}-12-01`))));
    const nuove = [...mesiAnno].filter(([, x]) => Math.round(x * 100) !== 0)
      .map(([mese, x]) => ({ versioneId: v.id, contrattoId: contratto.id, lineaId: id!, mese, ...campi, importo: x.toFixed(2) }));
    if (nuove.length) ops.push(db.insert(pianoRiga).values(nuove));
  }
  ops.push(audit(utente, lineaId === null ? "piano.aggiungi_linea" : "piano.salva_linea", `piano:${v.id}:${contratto.contratto}`, { linea: id, mesi: mesiAnno ? mesiAnno.size : null }));
  await db.batch(ops as unknown as Parameters<typeof db.batch>[0]);
  return id;
}

export async function eliminaLinea(v: Versione, contratto: Contratto, lineaId: number, utente: string) {
  const db = getDb();
  await db.batch([
    db.delete(pianoRiga).where(and(eq(pianoRiga.lineaId, lineaId), eq(pianoRiga.contrattoId, contratto.id))),
    db.delete(pianoLinea).where(and(eq(pianoLinea.id, lineaId), eq(pianoLinea.contrattoId, contratto.id))),
    audit(utente, "piano.elimina_linea", `piano:${v.id}:${contratto.contratto}`, { linea: lineaId }),
  ]);
}

export type DatiContratto = { probabilita: number; inizio: string | null; fine: string | null; progetto: string | null; stato: string | null; pm: string | null };

// Contratti: si cambia solo la probabilità (pipeline e target). Opportunità create nel modulo: anche stato, date, progetto e PM.
export async function salvaContratto(v: Versione, c: Contratto, d: DatiContratto, utente: string) {
  const db = getDb();
  const set = c.genere === "opportunita"
    ? { probabilita: d.probabilita.toFixed(4), inizio: d.inizio, fine: d.fine, progetto: d.progetto, stato: d.stato, ...(d.pm !== null ? { pm: d.pm } : {}) }
    : { probabilita: d.probabilita.toFixed(4) };
  await db.batch([
    db.update(pianoContratto).set(set).where(and(eq(pianoContratto.id, c.id), eq(pianoContratto.versioneId, v.id))),
    audit(utente, "piano.salva_contratto", `piano:${v.id}:${c.contratto}`, { campi: Object.keys(set) }),
  ]);
}

export async function creaOpportunita(v: Versione, d: DatiContratto & { nome: string }, utente: string) {
  const db = getDb();
  const [esiste] = await db.select({ id: pianoContratto.id }).from(pianoContratto).where(and(eq(pianoContratto.versioneId, v.id), sql`lower(${pianoContratto.contratto}) = ${d.nome.toLowerCase()}`));
  if (esiste) throw new Error(`nella versione c'è già un contratto o un'opportunità «${d.nome}»`);
  const [c] = await db.insert(pianoContratto).values({
    versioneId: v.id, contratto: d.nome, genere: "opportunita", stato: d.stato, statoScadenzario: null, probabilita: d.probabilita.toFixed(4),
    incluso: true, pm: d.pm, inizio: d.inizio, fine: d.fine, progetto: d.progetto, creatoDa: utente,
  }).returning({ id: pianoContratto.id });
  await audit(utente, "piano.crea_opportunita", `piano:${v.id}:${d.nome}`, { stato: d.stato });
  return c.id;
}
