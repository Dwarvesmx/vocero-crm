ALTER TABLE "comercial_cotizacion"
  DROP CONSTRAINT "comercial_cotizacion_estado_ck",
  ADD CONSTRAINT "comercial_cotizacion_estado_ck"
  CHECK ("estado" IN ('pendiente','aprobada','rechazada','aceptada','pospuesta'));
