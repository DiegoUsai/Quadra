import Form from "next/form";
import { auth, authSaltata } from "@/auth";
import { vede, type Ruolo } from "@/lib/piano/accesso";
import { anagrafiche, contrattiVersione, utenteDa, versioni } from "@/lib/piano/compilazione";
import { etichettaVersione } from "@/lib/piano/componi";
import { eur } from "@/lib/cgd/confronto";
import Barra from "../../Barra";
import { creaOpportunitaAzione } from "./azioni";

export const dynamic = "force-dynamic";
const PAGINA = "/budget/compilazione";
const STATI: Record<string, string> = { contrattualizzato: "Contrattualizzato", pipeline: "Pipeline", target: "Target", bu: "Voce di BU" };
const num: React.CSSProperties = { textAlign: "right", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" };
const data = (iso: string | null) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "—");
const pct = (x: number) => `${Math.round(x * 100)}%`;

// Compilazione del budget (modulo di budget e review, fase B2): elenco dei contratti della versione visibili all'utente.
export default async function Compilazione({ searchParams }: { searchParams: Promise<{ v?: string; stato?: string; esito?: string; errore?: string }> }) {
  const q = await searchParams;
  const s = await auth();
  const ruolo: Ruolo | null = s?.user?.ruolo ?? (authSaltata() ? "admin" : null);
  if (ruolo !== "admin" && ruolo !== "editor")
    return (<><Barra corrente={PAGINA} /><main className="pagina"><h1>Compilazione del budget</h1><p className="nota">La compilazione è riservata ai PM (Editor) e all&apos;amministratore.</p></main></>);

  const [u, elenco] = await Promise.all([utenteDa(s?.user?.email ?? null, ruolo), versioni()]);
  // Per default la più recente in compilazione, altrimenti la più recente.
  const v = elenco.find((x) => String(x.id) === q.v) ?? [...elenco].reverse().find((x) => x.stato === "compilazione") ?? elenco.at(-1);
  const [contratti, ana] = v ? await Promise.all([contrattiVersione(v), anagrafiche()]) : [[], new Map()];
  const visibili = contratti.filter((c) => vede(u, c));
  const filtrati = visibili.filter((c) => !q.stato || (q.stato === "nessuno" ? !c.stato : c.stato === q.stato));
  const tot = filtrati.reduce((a, c) => ({ ricavi: a.ricavi + c.ricavi, costi: a.costi + c.costi, pesati: a.pesati + c.ricavi * c.probabilita }), { ricavi: 0, costi: 0, pesati: 0 });

  return (
    <>
      <Barra corrente={PAGINA} />
      <main className="pagina">
        <h1>Compilazione del budget</h1>
        <p className="sottotitolo">I contratti della versione, uno per riga. Apri un contratto per confermare il valore delle linee, mensilizzare i canoni e collocare le linee a corpo e a consumo con l&apos;aiuto dello storico. Gli importi sono quelli dell&apos;anno della versione; i costi sono negativi.</p>
        {q.esito && <p role="status" style={{ fontWeight: 600 }}>{q.esito}</p>}
        {q.errore && <p role="alert" style={{ color: "var(--color-danger, #b3261e)", fontWeight: 600 }}>{q.errore}</p>}

        {!v ? <p>Nessuna versione del piano: si importa con <code>npm run piano:importa</code>.</p> : (<>
          <Form action={PAGINA} className="riga-campi">
            <label>Versione
              <select name="v" defaultValue={String(v.id)} className="campo">
                {elenco.map((x) => <option key={x.id} value={x.id}>{x.anno} · {etichettaVersione(x.maggiore, x.minore)} · {x.descrizione} ({x.stato})</option>)}
              </select></label>
            <label>Stato
              <select name="stato" defaultValue={q.stato ?? ""} className="campo">
                <option value="">Tutti</option>
                {Object.entries(STATI).map(([k, et]) => <option key={k} value={k}>{et}</option>)}
                <option value="nessuno">Senza stato</option>
              </select></label>
            <button type="submit" className="btn">Mostra</button>
          </Form>

          {v.stato !== "compilazione" && <p className="nota"><strong>La versione è {v.stato === "chiusa" ? "chiusa" : "in review"}:</strong> si consulta ma non si modifica.</p>}
          {ruolo === "editor" && !u.pm.length && <p role="alert" className="nota"><strong>La tua email non è abbinata a nessun PM</strong> nella tabella PM-Slack della pagina Regole, quindi non vedi contratti. Chiedi all&apos;amministratore di aggiungerla.</p>}
          {ruolo === "editor" && u.pm.length > 0 && <p className="nota">Vedi i contratti di {u.pm.join(", ")}.</p>}

          <section>
            <table>
              <thead><tr>{["Contratto", "Progetto", "Stato", "Probabilità", "PM", "Durata", "Linee", "Ricavi", "Costi", "Margine", "Ricavi pesati"].map((h, i) => <th key={h} scope="col" style={i >= 7 ? num : undefined}>{h}</th>)}</tr></thead>
              <tbody>
                {filtrati.map((c) => {
                  const a = ana.get(c.contratto.toLowerCase());
                  return (
                    <tr key={c.id}>
                      <td><a href={`${PAGINA}/${v.id}/${c.id}`}>{c.contratto}</a>{c.genere === "opportunita" && <div className="muto">opportunità</div>}</td>
                      <td>{a?.progetto ?? c.progetto ?? "—"}</td>
                      <td>{c.stato ? STATI[c.stato] : <span className="muto">senza stato ({c.statoScadenzario ?? "non nello scadenzario"})</span>}</td>
                      <td style={num}>{pct(c.probabilita)}</td>
                      <td>{c.pm ?? "—"}</td>
                      <td style={{ whiteSpace: "nowrap" }}>{data(c.inizio)} – {data(c.fine)}</td>
                      <td>{c.linee}{c.daConfermare > 0 && <div className="muto">{c.daConfermare} da confermare</div>}</td>
                      <td style={num}>{eur(c.ricavi)}</td><td style={num}>{eur(c.costi)}</td><td style={num}>{eur(c.ricavi + c.costi)}</td><td style={num}>{eur(c.ricavi * c.probabilita)}</td>
                    </tr>
                  );
                })}
                <tr style={{ fontWeight: 700 }}>
                  <td colSpan={7}>Totale ({filtrati.length} {filtrati.length === 1 ? "contratto" : "contratti"})</td>
                  <td style={num}>{eur(tot.ricavi)}</td><td style={num}>{eur(tot.costi)}</td><td style={num}>{eur(tot.ricavi + tot.costi)}</td><td style={num}>{eur(tot.pesati)}</td>
                </tr>
              </tbody>
            </table>
          </section>

          {v.stato === "compilazione" && (ruolo === "admin" || u.pm.length > 0) && (
            <section className="riquadro" style={{ marginTop: "var(--cds-gap-md)" }}>
              <h2 style={{ marginTop: 0 }}>Nuova opportunità</h2>
              <p className="nota">Un contratto non ancora firmato, con valore e date presunti. Non scrive nulla sullo scadenzario. Le linee si aggiungono dopo, nella pagina dell&apos;opportunità.</p>
              <form action={creaOpportunitaAzione} className="riga-campi">
                <input type="hidden" name="versione" value={v.id} />
                <label>Nome<input name="nome" className="campo" required maxLength={120} /></label>
                <label>Progetto<input name="progetto" className="campo" maxLength={80} /></label>
                <label>Stato<select name="stato" className="campo" defaultValue="pipeline"><option value="pipeline">Pipeline (20-80%)</option><option value="target">Target (0-10%)</option></select></label>
                <label>Probabilità %<input name="probabilita" className="campo" inputMode="numeric" defaultValue="50" size={4} required /></label>
                <label>Inizio presunto<input type="date" name="inizio" className="campo" required /></label>
                <label>Fine presunta<input type="date" name="fine" className="campo" required /></label>
                {ruolo === "admin" && <label>PM<input name="pm" className="campo" placeholder="come nella colonna PM" /></label>}
                <button type="submit" className="btn primary">Crea</button>
              </form>
            </section>
          )}
        </>)}
      </main>
    </>
  );
}
