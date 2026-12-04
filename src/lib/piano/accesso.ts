// Chi vede e chi modifica che cosa nella compilazione del piano (specifiche del modulo, 9 «I ruoli»; decisioni del 04/12/2026).
// - Admin: tutti i contratti, le opportunità e le voci di BU.
// - Editor (il PM): solo i contratti e le opportunità il cui PM è abbinato alla sua email nella tabella PM-Slack della pagina
//   Regole (mappa_utente); un Editor non abbinato non vede nulla. Le voci di BU sono solo dell'Admin.
// - Viewer: nessun accesso alla compilazione.
// Si modifica solo una versione in compilazione.

export type Ruolo = "admin" | "editor" | "viewer";
export type Utente = { email: string | null; ruolo: Ruolo; pm: string[] }; // pm: nomi della colonna PM abbinati all'email

export const normPm = (s: string | null | undefined) => (s ?? "").normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();

export function pmDiEmail(email: string | null, mappa: { pmNome: string; email: string | null }[]): string[] {
  const e = (email ?? "").trim().toLowerCase();
  if (!e) return [];
  return mappa.filter((m) => (m.email ?? "").trim().toLowerCase() === e).map((m) => m.pmNome);
}

export function vede(u: Utente, c: { genere: string; pm: string | null }): boolean {
  if (u.ruolo === "admin") return true;
  if (u.ruolo !== "editor" || c.genere === "bu") return false;
  const pm = normPm(c.pm);
  return !!pm && u.pm.some((p) => normPm(p) === pm);
}

export const modificabile = (u: Utente, c: { genere: string; pm: string | null }, statoVersione: string) => statoVersione === "compilazione" && vede(u, c);
