CREATE TABLE "comercial_cobro_spei" (
	"pedido_id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"importe" integer NOT NULL,
	"referencia" text NOT NULL,
	"job_id" text NOT NULL,
	"mensaje_id" text NOT NULL,
	"comprobante_id" text,
	"rastreo" text,
	"verificado_por" text,
	"conciliado_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "comercial_cobro_spei_referencia_unique" UNIQUE("referencia"),
	CONSTRAINT "comercial_cobro_spei_job_id_unique" UNIQUE("job_id"),
	CONSTRAINT "comercial_cobro_spei_organization_id_rastreo_unique" UNIQUE("organization_id","rastreo"),
	CONSTRAINT "comercial_spei_importe_ck" CHECK ("comercial_cobro_spei"."importe" >= 100)
);
--> statement-breakpoint
ALTER TABLE "comercial_cobro_clip" ADD COLUMN "metodo_solicitado" text;--> statement-breakpoint
ALTER TABLE "comercial_cobro_spei" ADD CONSTRAINT "comercial_cobro_spei_pedido_id_comercial_pedido_id_fk" FOREIGN KEY ("pedido_id") REFERENCES "public"."comercial_pedido"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comercial_cobro_spei" ADD CONSTRAINT "comercial_cobro_spei_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comercial_cobro_clip" ADD CONSTRAINT "comercial_clip_metodo_solicitado_ck" CHECK ("comercial_cobro_clip"."metodo_solicitado" in ('tarjeta','oxxo'));