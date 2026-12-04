CREATE TABLE "piano_linea" (
	"id" serial PRIMARY KEY NOT NULL,
	"versione_id" integer NOT NULL,
	"contratto_id" integer NOT NULL,
	"tipo_voce" text NOT NULL,
	"linea_servizio" text,
	"dettaglio" text,
	"tipologia" text,
	"macro_voce_ce" text,
	"valore" numeric(14, 2),
	"storico" jsonb,
	"modificata_il" timestamp with time zone,
	"modificata_da" text
);
--> statement-breakpoint
ALTER TABLE "piano_contratto" ADD COLUMN "progetto" text;--> statement-breakpoint
ALTER TABLE "piano_contratto" ADD COLUMN "creato_da" text;--> statement-breakpoint
ALTER TABLE "piano_riga" ADD COLUMN "linea_id" integer;--> statement-breakpoint
CREATE INDEX "piano_linea_contratto" ON "piano_linea" USING btree ("contratto_id");--> statement-breakpoint
CREATE INDEX "piano_riga_linea" ON "piano_riga" USING btree ("linea_id");--> statement-breakpoint
-- Le righe importate in fase B1 non hanno una linea: se ne crea una per ogni combinazione di contratto, tipo voce,
-- linea di servizio, dettaglio, tipologia e macro voce CE, con il valore ancora da confermare (null).
INSERT INTO "piano_linea" ("versione_id", "contratto_id", "tipo_voce", "linea_servizio", "dettaglio", "tipologia", "macro_voce_ce")
SELECT DISTINCT "versione_id", "contratto_id", "tipo_voce", "linea_servizio", "dettaglio", "tipologia", "macro_voce_ce" FROM "piano_riga";--> statement-breakpoint
UPDATE "piano_riga" r SET "linea_id" = l."id" FROM "piano_linea" l
WHERE l."versione_id" = r."versione_id" AND l."contratto_id" = r."contratto_id" AND l."tipo_voce" = r."tipo_voce"
  AND l."linea_servizio" IS NOT DISTINCT FROM r."linea_servizio" AND l."dettaglio" IS NOT DISTINCT FROM r."dettaglio"
  AND l."tipologia" IS NOT DISTINCT FROM r."tipologia" AND l."macro_voce_ce" IS NOT DISTINCT FROM r."macro_voce_ce";
