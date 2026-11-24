CREATE TABLE "comercial_aviso_pago" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"pedido_id" text NOT NULL,
	"evento_id" text NOT NULL,
	"tipo" text NOT NULL,
	"conversacion_id" text NOT NULL,
	"administrador" text,
	"texto" text NOT NULL,
	"parametros" jsonb NOT NULL,
	"job_id" text,
	"motivo" text,
	"revisar_at" timestamp DEFAULT now() NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "comercial_aviso_pago_job_id_unique" UNIQUE("job_id"),
	CONSTRAINT "comercial_aviso_pago_organization_id_evento_id_conversacion_id_unique" UNIQUE("organization_id","evento_id","conversacion_id")
);
--> statement-breakpoint
CREATE TABLE "comercial_comprobante" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"pedido_id" text NOT NULL,
	"mensaje_id" text NOT NULL,
	"asset_id" text NOT NULL,
	"huella" text NOT NULL,
	"importe_declarado" integer,
	"estado" text DEFAULT 'recibido' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "comercial_comprobante_organization_id_pedido_id_huella_unique" UNIQUE("organization_id","pedido_id","huella"),
	CONSTRAINT "comercial_comprobante_estado_ck" CHECK ("comercial_comprobante"."estado" in ('recibido','en_revision','conciliado','incidencia'))
);
--> statement-breakpoint
CREATE TABLE "comercial_ingreso" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"pedido_id" text NOT NULL,
	"proveedor" text NOT NULL,
	"referencia" text NOT NULL,
	"importe" integer NOT NULL,
	"aplicado" integer NOT NULL,
	"evidencia" jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "comercial_ingreso_organization_id_proveedor_referencia_unique" UNIQUE("organization_id","proveedor","referencia"),
	CONSTRAINT "comercial_ingreso_importe_ck" CHECK ("comercial_ingreso"."importe">0 and "comercial_ingreso"."aplicado" between 0 and "comercial_ingreso"."importe")
);
--> statement-breakpoint
CREATE TABLE "comercial_oferta_pago" (
	"pedido_id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"importe" integer NOT NULL,
	"job_id" text,
	"incluye_clip" boolean DEFAULT false NOT NULL,
	"incluye_spei" boolean DEFAULT false NOT NULL,
	CONSTRAINT "comercial_oferta_pago_job_id_unique" UNIQUE("job_id")
);
--> statement-breakpoint
ALTER TABLE "comercial_aviso_pago" ADD CONSTRAINT "comercial_aviso_pago_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comercial_aviso_pago" ADD CONSTRAINT "comercial_aviso_pago_pedido_id_comercial_pedido_id_fk" FOREIGN KEY ("pedido_id") REFERENCES "public"."comercial_pedido"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comercial_comprobante" ADD CONSTRAINT "comercial_comprobante_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comercial_comprobante" ADD CONSTRAINT "comercial_comprobante_pedido_id_comercial_pedido_id_fk" FOREIGN KEY ("pedido_id") REFERENCES "public"."comercial_pedido"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comercial_ingreso" ADD CONSTRAINT "comercial_ingreso_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comercial_ingreso" ADD CONSTRAINT "comercial_ingreso_pedido_id_comercial_pedido_id_fk" FOREIGN KEY ("pedido_id") REFERENCES "public"."comercial_pedido"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comercial_oferta_pago" ADD CONSTRAINT "comercial_oferta_pago_pedido_id_comercial_pedido_id_fk" FOREIGN KEY ("pedido_id") REFERENCES "public"."comercial_pedido"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comercial_oferta_pago" ADD CONSTRAINT "comercial_oferta_pago_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "comercial_aviso_pago_pedido_idx" ON "comercial_aviso_pago" USING btree ("pedido_id");--> statement-breakpoint
CREATE INDEX "comercial_comprobante_pedido_idx" ON "comercial_comprobante" USING btree ("pedido_id");--> statement-breakpoint
CREATE INDEX "comercial_ingreso_pedido_idx" ON "comercial_ingreso" USING btree ("pedido_id");--> statement-breakpoint
ALTER TABLE "comercial_cobro_spei" ALTER COLUMN "job_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "comercial_cobro_spei" ALTER COLUMN "mensaje_id" DROP NOT NULL;--> statement-breakpoint
