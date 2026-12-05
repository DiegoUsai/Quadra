// Copia una versione del piano in una nuova versione in compilazione (contratti, linee e mesi). L'originale non si tocca.
//   npm run piano:copia -- --anno 2027 --da 0.2 --versione 0.9 --descrizione "Prova di compilazione B2"
// Stampa solo conteggi, mai importi (CLAUDE.md).
import { config } from "dotenv";
config({ path: ".env.local" });
const a = process.argv.slice(2);
const arg = (n: string) => { const i = a.indexOf("--" + n); return i >= 0 ? a[i + 1] : undefined; };
const uso = 'uso: npm run piano:copia -- --anno 2027 --da 0.2 --versione 0.9 --descrizione "Testo"';
const anno = Number(arg("anno"));
const { leggiNumeroVersione } = await import("../src/lib/piano/componi");
const da = leggiNumeroVersione(arg("da") ?? ""), nuova = leggiNumeroVersione(arg("versione") ?? ""), descrizione = arg("descrizione");
if (!anno || !da || !nuova || !descrizione) { console.log(uso); process.exit(1); }
const { and, eq } = await import("drizzle-orm");
const { getDb } = await import("../src/db");
const { pianoVersione } = await import("../src/db/schema");
const [v] = await getDb().select({ id: pianoVersione.id }).from(pianoVersione).where(and(eq(pianoVersione.anno, anno), eq(pianoVersione.maggiore, da.maggiore), eq(pianoVersione.minore, da.minore)));
// Niente process.exit() dopo l'uso del database (vedi piano-importa.ts): il processo finisce da sé.
if (!v) { console.log(`versione ${arg("da")} del ${anno} non trovata`); process.exitCode = 1; }
else {
  const { copiaVersionePiano } = await import("../src/lib/piano/versioni");
  const r = await copiaVersionePiano(v.id, nuova, descrizione, "script");
  console.log(`creata la versione ${r.etichetta} del piano ${anno} (id ${r.id}): ${r.contratti} contratti, ${r.linee} linee, ${r.righe} righe, in compilazione`);
}
