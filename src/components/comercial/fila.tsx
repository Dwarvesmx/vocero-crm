import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";

type FilaProps = {
  titulo: string;
  cliente: string;
  referencia: string;
  estado: ReactNode;
  children: ReactNode;
  abrir: () => void;
  accion: string;
};

export function FilaComercial({ titulo, cliente, referencia, estado, children, abrir, accion }: FilaProps) {
  return <button type="button" onClick={abrir}
    className="group grid w-full min-w-0 grid-cols-[1fr_auto] items-center gap-x-2 gap-y-1 px-3 py-3 text-left text-sm hover:bg-muted/60 focus-visible:outline-primary lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_12rem_auto] lg:gap-4">
    <span className="min-w-0">
      <span className="block truncate font-semibold">{titulo}</span>
      <span className="block truncate text-muted-foreground">{cliente}</span>
      <span className="block text-xs tabular-nums text-muted-foreground">{referencia}</span>
    </span>
    <span className="col-span-2 min-w-0 text-sm tabular-nums lg:col-span-1">{children}</span>
    <span className="col-span-2 flex flex-wrap items-center gap-1 lg:col-span-1">{estado}</span>
    <span className="col-start-2 row-start-1 text-primary lg:col-start-4">
      <span className="sr-only">{accion}</span><ChevronRight aria-hidden className="size-5"/>
    </span>
  </button>;
}
