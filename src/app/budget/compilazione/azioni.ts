"use server";
// Azioni della compilazione del piano (fase B2). Ogni azione ricontrolla sul server ruolo, PM e stato della versione:
// i campi nascosti del modulo non bastano a dare un permesso.
import { redirect } from "next/navigation";
import { auth, authSaltata } from "@/auth";
import { messaggioSicuro } from "@/lib/errori";
import { modificabile, vede, type Ruolo, type Utente } from "@/lib/piano/accesso";
import {
  creaOpportunita, dettaglioContratto, eliminaLinea, leggiImporto, salvaContratto, salvaLinea, storicoConsuntivo, utenteDa, versione,
  type DatiLinea, type Versione,
} from "@/lib/piano/compilazione";
import { mesiCambiati, riscontraLinee, situazione } from "@/lib/piano/linee";
import { mensilizzaCanone, ritoccaCanone } from "@/lib/piano/mensilizza";
import { anniDefault, profiloMensile, suggerisci, type SceltaStorico } from "@/lib/piano/suggerimenti";

const BASE = "/budget/compilazione";
const oggi = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
const mese = (anno: number, i: number) => `${anno}-${String(i + 1).padStart(2, "0")}-01`;
const t = (f: FormData, k: string) => { const s = String(f.get(k) ?? "").trim(); return s === "" ? null : s; };
const data = (f: FormData, k: string) => { const s = t(f, k); if (s && !/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new Error("data non valida"); return s; };

async function utente(): Promise<Utente & { firma: string }> {
  const s = await auth();
  const ruolo: Ruolo | null = s?.user?.ruolo ?? (authSaltata() ? "admin" : null);
  if (!ruolo) throw new Error("accesso richiesto");
  const email = s?.user?.email ?? null;
  return { ...(await utenteDa(email, ruolo)), firma: email ?? "sviluppo-locale" };
}

async function contesto(f: FormData) {
  const u = await utente();
  const v = await versione(Number(f.get("versione")));
  if (!v) throw new Error("versione non trovata");
  const d = await dettaglioContratto(v.id, Number(f.get("contratto")));
  if (!d || !vede(u, d.contratto)) throw new Error("contratto non trovato o non visibile");
  if (!modificabile(u, d.contratto, v.stato)) throw new Error("la versione non è in compilazione: non si modifica");
  return { u, v, d };
}

const pagina = (v: Versione, contrattoId: number, esito: string, errore = false, ancora?: string) =>
  `${BASE}/${v.id}/${contrattoId}?${errore ? "errore" : "esito"}=${encodeURIComponent(esito)}${ancora ? `#${ancora}` : ""}`;

function datiLinea(f: FormData): DatiLinea {
  const tv = t(f, "tipoVoce");
  if (tv !== "Ricavo" && tv !== "Costo") throw new Error("tipo voce: Ricavo o Costo");
  const tipologia = t(f, "tipologia");
  if (tipologia && !["Canone", "Corpo", "Consumo"].includes(tipologia)) throw new Error("tipologia non valida");
  const valore = leggiImporto(f.get("valore"));
  if (valore === "ERR") throw new Error("valore della linea non leggibile: scrivi per esempio 12.000,00");
  const progetti = (t(f, "storicoProgetti") ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  const anni = (t(f, "storicoAnni") ?? "").split(/[,\s]+/).map(Number).filter((x) => Number.isInteger(x) && x >= 2000 && x <= 2100);
  const storico: SceltaStorico | null = progetti.length || anni.length ? { ...(progetti.length ? { progetti } : {}), ...(anni.length ? { anni } : {}) } : null;
  // I costi si scrivono con il segno negativo, come nel foglio Costi/Ricavi: se il PM scrive un costo positivo lo si gira.
  const segno = (x: number | null) => (x === null ? null : tv === "Costo" ? -Math.abs(x) : x);
  return { tipoVoce: tv, lineaServizio: t(f, "lineaServizio"), dettaglio: t(f, "dettaglio"), tipologia, macroVoceCe: t(f, "macroVoceCe"), valore: segno(valore), storico };
}

function mesiDalModulo(f: FormData, anno: number, tipoVoce: string): Map<string, number> {
  const out = new Map<string, number>();
  for (let i = 0; i < 12; i++) {
    const x = leggiImporto(f.get(`m${i + 1}`));
    if (x === "ERR") throw new Error(`importo di ${mese(anno, i).slice(0, 7)} non leggibile`);
    out.set(mese(anno, i), x === null ? 0 : tipoVoce === "Costo" ? -Math.abs(x) : x);
  }
  return out;
}

export async function salvaLineaAzione(f: FormData) {
  let dest: string;
  try {
    dest = await elaboraLinea(f);
  } catch (e) {
    dest = `${BASE}/${Number(f.get("versione"))}/${Number(f.get("contratto"))}?errore=${encodeURIComponent(messaggioSicuro(e, 200))}`;
  }
  redirect(dest);
}

async function elaboraLinea(f: FormData): Promise<string> {
  const contrattoId = Number(f.get("contratto"));
  {
    const { u, v, d } = await contesto(f);
    const lineaId = t(f, "linea") ? Number(f.get("linea")) : null;
    const linea = lineaId === null ? null : d.linee.find((l) => l.id === lineaId);
    if (lineaId !== null && !linea) throw new Error("linea non trovata");
    const dati = datiLinea(f);
    const azione = String(f.get("azione") ?? "salva");
    const prima = new Map(d.mesi.filter((m) => m.lineaId === lineaId && m.mese.startsWith(`${v.anno}-`)).map((m) => [m.mese, m.importo]));
    let mesi = mesiDalModulo(f, v.anno, dati.tipoVoce);
    let esito = "Linea salvata.";
    const inizio = d.contratto.inizio, fine = d.contratto.fine;

    if (azione === "elimina") {
      if (lineaId === null) throw new Error("linea non ancora salvata");
      await eliminaLinea(v, d.contratto, lineaId, u.firma);
      return pagina(v, contrattoId, "Linea eliminata.");
    }

    const canone = dati.tipologia === "Canone";
    const vuota = [...mesi.values()].every((x) => x === 0);
    if (canone && (azione === "mensilizza" || (vuota && dati.valore !== null))) {
      // Mensilizzazione automatica (5.1): serve il valore e servono le date del contratto.
      if (dati.valore === null) throw new Error("per mensilizzare il canone serve il valore della linea");
      if (!inizio || !fine) throw new Error("per mensilizzare il canone servono le date di inizio e di fine del contratto");
      const { mesi: tutti } = mensilizzaCanone(dati.valore, inizio, fine);
      mesi = new Map([...mesi.keys()].map((m) => [m, tutti.find((x) => x.mese === m)?.importo ?? 0]));
      esito = "Canone mensilizzato sulla durata del contratto: nell'anno resta solo la quota dell'anno.";
    } else if (canone && azione === "salva" && linea && inizio && fine) {
      // Ritocco a mano di un canone (5.1): la differenza si ridistribuisce sui mesi successivi dell'anno, oppure resta.
      const cambiati = mesiCambiati(prima, mesi);
      if (cambiati.length && f.get("modo") === "ridistribuisci") {
        let cur = [...prima].map(([m, x]) => ({ mese: m, importo: x }));
        for (const m of cambiati) cur = ritoccaCanone(cur, m, mesi.get(m) ?? 0, "ridistribuisci", inizio, fine, cambiati.filter((x) => x !== m));
        mesi = new Map([...mesi.keys()].map((m) => [m, cur.find((x) => x.mese === m)?.importo ?? 0]));
        esito = "Linea salvata: la differenza dei mesi cambiati è ridistribuita sui mesi successivi dell'anno.";
      }
    } else if (azione === "suggerimento") {
      // «Applica il suggerimento» (5.2): riempie solo i mesi vuoti.
      if (dati.valore === null) throw new Error("per il suggerimento serve il valore della linea");
      if (dati.tipologia !== "Corpo" && dati.tipologia !== "Consumo") throw new Error("il suggerimento vale per le linee a corpo e a consumo");
      const anni = dati.storico?.anni?.length ? dati.storico.anni : anniDefault(v.anno);
      const profilo = profiloMensile(await storicoConsuntivo(anni, oggi()), { tipo: dati.tipoVoce, tipologia: dati.tipologia, anno: v.anno, scelta: dati.storico });
      if (!profilo) throw new Error("nessuno storico utile per questa tipologia");
      const chiave = { contratto: d.contratto.contratto, ...dati };
      const r = riscontraLinee([chiave], d.movimenti, v.anno).get(chiave)!;
      const altri = d.mesi.filter((m) => m.lineaId === lineaId && !m.mese.startsWith(`${v.anno}-`));
      const s = situazione(dati.valore, r.precedente, [...altri, ...[...mesi].map(([m, x]) => ({ mese: m, importo: x }))], v.anno);
      const compilati = new Set([...mesi].map(([, x], i) => (x !== 0 ? i : -1)).filter((i) => i >= 0));
      const sugg = suggerisci(s.nonCollocato ?? 0, profilo, v.anno, compilati, inizio, fine);
      mesi = new Map([...mesi].map(([m, x], i) => [m, x !== 0 ? x : sugg[i]]));
      esito = `Suggerimento applicato ai mesi vuoti (${profilo.origine}, anni ${profilo.anni.join(", ")}).`;
    }
    const id = await salvaLinea(v, d.contratto, lineaId, dati, mesi, u.firma);
    return pagina(v, contrattoId, esito, false, `linea-${id}`);
  }
}

const probabilitaDa = (f: FormData) => {
  const x = Number(String(f.get("probabilita") ?? "").replace(",", ".").replace("%", ""));
  if (!Number.isFinite(x) || x < 0 || x > 100) throw new Error("probabilità tra 0 e 100");
  return x / 100;
};
const statoDa = (f: FormData) => { const s = t(f, "stato"); if (s !== "pipeline" && s !== "target") throw new Error("stato: pipeline o target"); return s; };

export async function salvaContrattoAzione(f: FormData) {
  let dest: string;
  const contrattoId = Number(f.get("contratto"));
  try {
    const { u, v, d } = await contesto(f);
    if (d.contratto.genere === "bu" || d.contratto.stato === "contrattualizzato") throw new Error("per i contratti firmati e le voci di BU la probabilità resta al 100%");
    const opp = d.contratto.genere === "opportunita";
    await salvaContratto(v, d.contratto, {
      probabilita: probabilitaDa(f), inizio: opp ? data(f, "inizio") : null, fine: opp ? data(f, "fine") : null,
      progetto: opp ? t(f, "progetto") : null, stato: opp ? statoDa(f) : d.contratto.stato, pm: opp && u.ruolo === "admin" ? t(f, "pm") : null,
    }, u.firma);
    dest = pagina(v, contrattoId, "Contratto salvato.");
  } catch (e) {
    dest = `${BASE}/${Number(f.get("versione"))}/${contrattoId}?errore=${encodeURIComponent(messaggioSicuro(e, 200))}`;
  }
  redirect(dest);
}

export async function creaOpportunitaAzione(f: FormData) {
  let dest: string;
  const vid = Number(f.get("versione"));
  try {
    const u = await utente();
    const v = await versione(vid);
    if (!v) throw new Error("versione non trovata");
    if (v.stato !== "compilazione") throw new Error("la versione non è in compilazione");
    if (u.ruolo !== "admin" && u.ruolo !== "editor") throw new Error("permesso negato");
    // Il PM crea opportunità a proprio nome; l'Admin sceglie il PM.
    const pm = u.ruolo === "admin" ? t(f, "pm") : u.pm[0] ?? null;
    if (u.ruolo === "editor" && !pm) throw new Error("la tua email non è abbinata a un PM nella pagina Regole: chiedi all'amministratore");
    const nome = t(f, "nome");
    if (!nome) throw new Error("serve il nome dell'opportunità");
    const inizio = data(f, "inizio"), fine = data(f, "fine");
    if (!inizio || !fine) throw new Error("servono le date presunte di inizio e di fine");
    if (fine < inizio) throw new Error("la data di fine precede quella di inizio");
    const id = await creaOpportunita(v, { nome, stato: statoDa(f), probabilita: probabilitaDa(f), inizio, fine, progetto: t(f, "progetto"), pm }, u.firma);
    dest = `${BASE}/${v.id}/${id}?esito=${encodeURIComponent("Opportunità creata: aggiungi le linee.")}`;
  } catch (e) {
    dest = `${BASE}?v=${vid}&errore=${encodeURIComponent(messaggioSicuro(e, 200))}`;
  }
  redirect(dest);
}
