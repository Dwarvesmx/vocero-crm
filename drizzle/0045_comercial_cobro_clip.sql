CREATE TABLE "comercial_cobro_clip" (
	"pedido_id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"intento_id" uuid NOT NULL,
	"clip_id" uuid,
	"url" text,
	"importe" integer NOT NULL,
	"moneda" text DEFAULT 'MXN' NOT NULL,
	"estado" text NOT NULL,
	"metodo" text,
	"recibo" text,
	"transaccion_id" uuid,
	"incidencia" text,
	"incidencia_id" uuid,
	"job_id" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"provider_updated_at" timestamp,
	"expires_at" timestamp,
	"verified_at" timestamp,
	"confirmed_at" timestamp,
	CONSTRAINT "comercial_cobro_clip_intento_id_unique" UNIQUE("intento_id"),
	CONSTRAINT "comercial_cobro_clip_clip_id_unique" UNIQUE("clip_id"),
	CONSTRAINT "comercial_cobro_clip_importe_check" CHECK ("comercial_cobro_clip"."importe" >= 100),
	CONSTRAINT "comercial_cobro_clip_moneda_check" CHECK ("comercial_cobro_clip"."moneda" = 'MXN'),
	CONSTRAINT "comercial_cobro_clip_estado_check" CHECK ("comercial_cobro_clip"."estado" IN ('creando','incierto','creacion_rechazada','generado','en_verificacion','pagado','vencido','cancelado'))
);
--> statement-breakpoint
ALTER TABLE "comercial_cobro_clip" ADD CONSTRAINT "comercial_cobro_clip_pedido_id_comercial_pedido_id_fk" FOREIGN KEY ("pedido_id") REFERENCES "public"."comercial_pedido"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comercial_cobro_clip" ADD CONSTRAINT "comercial_cobro_clip_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;