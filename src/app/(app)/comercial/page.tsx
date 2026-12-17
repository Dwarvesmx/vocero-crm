import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSession } from "@/lib/auth/session";
import { canConfigure } from "@/lib/auth/roles";
import { comercialEnabled } from "@/server/comercial/service";
import { businessTimezone } from "@/server/analytics/period";
import { ComercialPanel } from "@/components/comercial/panel";
export const dynamic = "force-dynamic";
export default async function ComercialPage({searchParams}: {searchParams: Promise<{pedido?: string}>}) {
  const session = await requireSession();
  if (!comercialEnabled() || !canConfigure(session.role)) notFound();
  return <>
    <Link href="/comercial/pendientes" className="mx-6 inline-block pt-4 text-sm underline">Pendientes administrativos</Link>
    <ComercialPanel pedidoInicial={(await searchParams).pedido} timezone={await businessTimezone(session.organizationId)} />
  </>;
}
