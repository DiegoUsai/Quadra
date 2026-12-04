import { auth, authSaltata } from "@/auth";
import { eur } from "@/lib/cgd/confronto";
import { modificabile, vede, type Ruolo } from "@/lib/piano/accesso";
import { anagrafiche, dettaglioContratto, progettiStorico, storicoConsuntivo, utenteDa, valoriAmmessi, versione, type Linea } from "@/lib/piano/compilazione";
import { etichettaVersione } from "@/lib/piano/componi";
import { riscontraLinee, situazione } from "@/lib/piano/linee";
import { mensilizzaCanone, quotePerAnno } from "@/lib/piano/mensilizza";
import { anniDefault, profiloMensile, suggerisci } from "@/lib/piano/suggerimenti";
import Barra from "../../../../Barra";
import { salvaContrattoAzione, salvaLineaAzione } from "../../azioni";

export const dynamic = "force-dynamic";
const PAGINA = "/budget/compilazione";
const MESI = ["Gen", "Feb", "Mar", "Apr", "Mag", "Giu", "Lug", "Ago", "Set", "Ott", "Nov", "Dic"];
const STATI: Record<string, string> = { contrattualizzato: "Contrattualizzato", pipeline: "Pipeline", target: "Target", bu: "Voce di BU" };
const num: React.CSSProperties = { textAlign: "right", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" };
const data = (iso: string | null) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "—");
// Valore da mettere in un campo: virgola decimale, senza ",00". I costi senza segno (si salvano sempre negativi);
// i ricavi con il loro segno, così uno storno negativo resta tale.
const campo = (x: number | null | undefined, costo = false) => (x === null || x === undefined || x === 0 ? "" : (costo ? Math.abs(x) : x).toFixed(2).replace(".", ",").replace(/,00$/, ""));
const oggi = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });

export default async function ContrattoPiano({ params, searchParams }: { params: Promise<{ versione: string; contratto: string }>; searchParams: Promise<{ esito?: string; errore?: string }> }) {
  const [p, q, s] = await Promise.all([params, searchParams, auth()]);
  const ruolo: Ruolo | null = s?.user?.ruolo ?? (authSaltata() ? "admin" : null);
  const nega = (msg: string) => (<><Barra corrente={PAGINA} /><main className="pagina"><h1>Compilazione del budget</h1><p className="nota">{msg}</p><p><a href={PAGINA}>Torna all&apos;elenco</a></p></main></>);
  if (ruolo !== "admin" && ruolo !== "editor") return nega("La compilazione è riservata ai PM (Editor) e all'amministratore.");
  const [u, v] = await Promise.all([utenteDa(s?.user?.email ?? null, ruolo), versione(Number(p.versione))]);
  const d = v ? await dettaglioContratto(v.id, Number(p.contratto)) : null;
  if (!v || !d || !vede(u, d.contratto)) return nega("Contratto non trovato, oppure non è tra i tuoi.");

  const c = d.contratto;
  const puo = modificabile(u, c, v.stato);
  const anniStorico = [...new Set([...anniDefault(v.anno), ...d.linee.flatMap((l) => l.storico?.anni ?? [])])];
  const servonoSugg = d.linee.some((l) => l.tipologia === "Corpo" || l.tipologia === "Consumo");
  const [ana, ammessi, storico, progetti] = await Promise.all([
    anagrafiche(), valoriAmmessi(), servonoSugg ? storicoConsuntivo(anniStorico, oggi()) : Promise.resolve([]), progettiStorico(),
  ]);
  const a = ana.get(c.contratto.toLowerCase());
  const progettoContratto = a?.progetto ?? c.progetto;
  const riscontri = riscontraLinee(d.linee.map((l) => ({ ...l, contratto: c.contratto })), d.movimenti, v.anno);
  const rLinea = new Map([...riscontri].map(([k, r]) => [k.id, r]));
  const mesiDi = (l: Linea) => d.mesi.filter((m) => m.lineaId === l.id);
  const annoDi = (l: Linea) => Array.from({ length: 12 }, (_, i) => mesiDi(l).find((m) => m.mese === `${v.anno}-${String(i + 1).padStart(2, "0")}-01`)?.importo ?? 0);
  const totAnno = (tv: string) => d.linee.filter((l) => l.tipoVoce === tv).reduce((sum, l) => sum + annoDi(l).reduce((x, y) => x + y, 0), 0);
  const ricavi = totAnno("Ricavo"), costi = totAnno("Costo");

  return (
    <>
      <Barra corrente={PAGINA} />
      <main className="pagina">
        <p><a href={`${PAGINA}?v=${v.id}`}>← Contratti della versione {v.anno} {etichettaVersione(v.maggiore, v.minore)}</a></p>
        <h1>{c.contratto}</h1>
        <p className="sottotitolo">
          {c.genere === "opportunita" ? "Opportunità" : c.genere === "bu" ? "Voce di BU" : "Contratto"} · {c.stato ? STATI[c.stato] : `senza stato (${c.statoScadenzario ?? "non nello scadenzario"})`} · probabilità {Math.round(c.probabilita * 100)}%
          {" · "}PM {c.pm ?? "—"} · dal {data(c.inizio)} al {data(c.fine)}{progettoContratto ? ` · progetto ${progettoContratto}` : ""}{a?.cliente ? ` · ${a.cliente}` : ""}{a?.importo != null ? ` · importo complessivo ${eur(a.importo)}` : ""}
        </p>
        {q.esito && <p role="status" style={{ fontWeight: 600 }}>{q.esito}</p>}
        {q.errore && <p role="alert" style={{ color: "var(--color-danger, #b3261e)", fontWeight: 600 }}>{q.errore}</p>}
        {!puo && <p className="nota"><strong>Sola lettura:</strong> {v.stato !== "compilazione" ? "la versione non è in compilazione." : "non puoi modificare questo contratto."}</p>}

        <div className="conteggi" role="group" aria-label={`Totali ${v.anno}`} style={{ display: "flex", gap: 24, flexWrap: "wrap", margin: "8px 0 16px" }}>
          <div><strong style={num}>{eur(ricavi)}</strong><div className="muto">ricavi {v.anno}</div></div>
          <div><strong style={num}>{eur(costi)}</strong><div className="muto">costi {v.anno}</div></div>
          <div><strong style={num}>{eur(ricavi + costi)}</strong><div className="muto">margine {v.anno}</div></div>
          <div><strong style={num}>{eur((ricavi + costi) * c.probabilita)}</strong><div className="muto">margine pesato</div></div>
        </div>

        {puo && c.genere !== "bu" && c.stato !== "contrattualizzato" && (
          <form action={salvaContrattoAzione} className="riquadro riga-campi">
            <input type="hidden" name="versione" value={v.id} /><input type="hidden" name="contratto" value={c.id} />
            {c.genere === "opportunita" && <>
              <label>Stato<select name="stato" className="campo" defaultValue={c.stato ?? "pipeline"}><option value="pipeline">Pipeline (20-80%)</option><option value="target">Target (0-10%)</option></select></label>
              <label>Inizio presunto<input type="date" name="inizio" className="campo" defaultValue={c.inizio ?? ""} required /></label>
              <label>Fine presunta<input type="date" name="fine" className="campo" defaultValue={c.fine ?? ""} required /></label>
              <label>Progetto<input name="progetto" className="campo" defaultValue={c.progetto ?? ""} /></label>
              {u.ruolo === "admin" && <label>PM<input name="pm" className="campo" defaultValue={c.pm ?? ""} /></label>}
            </>}
            <label>Probabilità %<input name="probabilita" className="campo" inputMode="numeric" size={4} defaultValue={Math.round(c.probabilita * 100)} required /></label>
            <button type="submit" className="btn">Salva il contratto</button>
          </form>
        )}

        <datalist id="linee-servizio">{ammessi.lineeServizio.map((x) => <option key={x} value={x} />)}</datalist>
        <datalist id="macro-voci">{ammessi.macroVociCe.map((x) => <option key={x} value={x} />)}</datalist>
        <datalist id="progetti">{progetti.map((x) => <option key={x} value={x} />)}</datalist>

        <h2>Linee</h2>
        <p className="nota">Scrivi i costi senza segno: si salvano negativi, come nel foglio Costi/Ricavi. Il valore della linea è sull&apos;intera durata; se non è ancora confermato, il campo propone la somma della linea sul foglio Costi/Ricavi di tutti gli anni. Il non collocato è il valore meno il lavorato degli anni prima del {v.anno} (foglio Costi/Ricavi), meno quanto è nel {v.anno} e negli anni successivi.</p>
        {d.linee.length === 0 && <p className="muto">Nessuna linea.</p>}

        {d.linee.map((l) => {
          const r = rLinea.get(l.id)!;
          const mesi = annoDi(l);
          const valore = l.valore ?? (r.righe ? r.totale : null);
          const futuri = mesiDi(l).filter((m) => Number(m.mese.slice(0, 4)) > v.anno);
          // Canone: senza righe negli anni successivi, la quota futura si calcola dalla mensilizzazione.
          let successiviCalcolati = 0;
          if (l.tipologia === "Canone" && valore !== null && c.inizio && c.fine && !futuri.length && c.inizio <= c.fine)
            successiviCalcolati = Object.entries(quotePerAnno(mensilizzaCanone(valore, c.inizio, c.fine).mesi)).filter(([y]) => Number(y) > v.anno).reduce((x, [, y]) => x + y, 0);
          const sit = situazione(valore, r.precedente, mesiDi(l), v.anno, successiviCalcolati);
          const variabile = l.tipologia === "Corpo" || l.tipologia === "Consumo";
          const profilo = variabile && l.tipologia ? profiloMensile(storico, { tipo: l.tipoVoce, tipologia: l.tipologia, anno: v.anno, scelta: l.storico }) : null;
          const compilati = new Set(mesi.map((x, i) => (x !== 0 ? i : -1)).filter((i) => i >= 0));
          const sugg = profilo && sit.nonCollocato ? suggerisci(sit.nonCollocato, profilo, v.anno, compilati, c.inizio, c.fine) : null;
          const f = `linea-${l.id}`;
          return (
            <section key={l.id} id={f} className="riquadro">
              <form id={`f-${l.id}`} action={salvaLineaAzione}>
                <input type="hidden" name="versione" value={v.id} /><input type="hidden" name="contratto" value={c.id} /><input type="hidden" name="linea" value={l.id} />
                <fieldset disabled={!puo} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
                  <div className="riga-campi" style={{ marginTop: 0 }}>
                    <label>Tipo<select name="tipoVoce" className="campo" defaultValue={l.tipoVoce}><option>Ricavo</option><option>Costo</option></select></label>
                    <label>Linea di servizio<input name="lineaServizio" list="linee-servizio" className="campo" defaultValue={l.lineaServizio ?? ""} /></label>
                    <label>Dettaglio<input name="dettaglio" className="campo" defaultValue={l.dettaglio ?? ""} /></label>
                    <label>Tipologia<select name="tipologia" className="campo" defaultValue={l.tipologia ?? ""}><option value="">—</option><option>Canone</option><option>Corpo</option><option>Consumo</option></select></label>
                    <label>Macro voce CE<input name="macroVoceCe" list="macro-voci" className="campo" defaultValue={l.macroVoceCe ?? ""} /></label>
                    <label>Valore della linea €<input name="valore" className="campo" inputMode="decimal" size={10} defaultValue={campo(valore, l.tipoVoce === "Costo")} />
                      <span className="muto" style={{ fontWeight: 400 }}>{l.valore !== null ? "confermato" : r.righe ? `proposto dal foglio (${r.righe} righe${r.abbinamento === "senza dettaglio" ? ", abbinate senza dettaglio" : ""}): salva per confermare` : "nessuna riga nel foglio: da scrivere"}</span></label>
                  </div>
                  {variabile && (
                    <div className="riga-campi">
                      <label>Storico: progetti simili (separati da virgola)<input name="storicoProgetti" list="progetti" className="campo" size={32} defaultValue={l.storico?.progetti?.join(", ") ?? ""} placeholder={progettoContratto ? `per esempio ${progettoContratto}` : "vuoto = storico della BU"} /></label>
                      <label>Anni dello storico<input name="storicoAnni" className="campo" size={20} defaultValue={l.storico?.anni?.join(", ") ?? ""} placeholder={anniDefault(v.anno).join(", ")} /></label>
                      <span className="muto">{profilo ? `Suggerimento: ${profilo.origine}, anni ${profilo.anni.join(", ")}` : "Nessuno storico utile per questa tipologia"}</span>
                    </div>
                  )}
                  <div className="scorri">
                    <table>
                      <thead><tr><th scope="col">{v.anno}</th>{MESI.map((m) => <th key={m} scope="col" style={{ ...num, padding: ".4rem .3rem" }}>{m}</th>)}<th scope="col" style={num}>Anno</th></tr></thead>
                      <tbody>
                        <tr><th scope="row">Budget</th>{mesi.map((x, i) => (
                          <td key={i} style={{ padding: ".25rem .15rem" }}><input name={`m${i + 1}`} className="campo" inputMode="decimal" defaultValue={campo(x, l.tipoVoce === "Costo")} aria-label={`${MESI[i]} ${v.anno}`} style={{ width: "4.9rem", textAlign: "right", padding: ".3rem .35rem", fontSize: "var(--cds-font-size-caption)" }} /></td>
                        ))}<td style={num}>{eur(sit.anno)}</td></tr>
                        {sugg && sugg.some((x) => x !== 0) && <tr className="muto"><th scope="row">Suggerito</th>{sugg.map((x, i) => <td key={i} style={num}>{compilati.has(i) ? "" : x ? eur(x) : ""}</td>)}<td style={num}>{eur(sugg.reduce((x, y) => x + y, 0))}</td></tr>}
                      </tbody>
                    </table>
                  </div>
                  <p className="muto" style={{ margin: ".5rem 0" }}>
                    Valore {eur(sit.valore)} · lavorato fino al {v.anno - 1} {eur(sit.precedente)} · nel {v.anno} {eur(sit.anno)} · anni successivi {eur(sit.successivi)}{successiviCalcolati ? " (dalla mensilizzazione)" : ""} · <strong>non collocato {eur(sit.nonCollocato)}</strong>
                  </p>
                  {puo && (
                    <div className="riga-campi" style={{ marginBottom: 0 }}>
                      {l.tipologia === "Canone" && (
                        <label>Se cambi un mese<select name="modo" className="campo" defaultValue="ridistribuisci"><option value="ridistribuisci">ridistribuisci la differenza sui mesi successivi</option><option value="lascia">lascia lo scostamento</option></select></label>
                      )}
                      <button type="submit" name="azione" value="salva" className="btn primary">Salva</button>
                      {l.tipologia === "Canone" && <button type="submit" name="azione" value="mensilizza" className="btn">Ricalcola la mensilizzazione</button>}
                      {variabile && <button type="submit" name="azione" value="suggerimento" className="btn">Applica il suggerimento ai mesi vuoti</button>}
                      <button type="submit" name="azione" value="elimina" className="btn" formNoValidate>Elimina la linea</button>
                    </div>
                  )}
                </fieldset>
              </form>
            </section>
          );
        })}

        {puo && (
          <section className="riquadro">
            <h3 style={{ marginTop: 0 }}>Nuova linea</h3>
            <form action={salvaLineaAzione}>
              <input type="hidden" name="versione" value={v.id} /><input type="hidden" name="contratto" value={c.id} /><input type="hidden" name="linea" value="" />
              <div className="riga-campi" style={{ marginTop: 0 }}>
                <label>Tipo<select name="tipoVoce" className="campo" defaultValue="Ricavo"><option>Ricavo</option><option>Costo</option></select></label>
                <label>Linea di servizio<input name="lineaServizio" list="linee-servizio" className="campo" required /></label>
                <label>Dettaglio<input name="dettaglio" className="campo" /></label>
                <label>Tipologia<select name="tipologia" className="campo" defaultValue={c.genere === "bu" ? "" : "Canone"}><option value="">—</option><option>Canone</option><option>Corpo</option><option>Consumo</option></select></label>
                <label>Macro voce CE<input name="macroVoceCe" list="macro-voci" className="campo" /></label>
                <label>Valore della linea €<input name="valore" className="campo" inputMode="decimal" size={10} /></label>
                <button type="submit" name="azione" value="salva" className="btn primary">Aggiungi</button>
              </div>
              <p className="muto" style={{ margin: 0 }}>Una linea a canone con valore e date del contratto si mensilizza da sola al primo salvataggio.</p>
            </form>
          </section>
        )}
      </main>
    </>
  );
}
