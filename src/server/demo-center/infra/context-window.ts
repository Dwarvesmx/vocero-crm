import type { SimulatorMessage } from "../domain/simulator";
import type { Quote } from "./openrouter";
import { SimulatorError } from "./simulator";

/** Conserva instrucciones, conocimiento y el mensaje actual. La ventana física depende del modelo. */
export function verificarContextoDemo(messages: SimulatorMessage[], quote: Quote, commercial: boolean, base: number) {
  const bytes = (message: SimulatorMessage) => Buffer.byteLength(message.content, "utf8") + 256;
  let used = messages.reduce((total, message) => total + bytes(message), 256 + quote.output);
  let first = base;
  if (commercial) {
    while (used > quote.context && first + 1 < messages.length - 1) {
      used -= bytes(messages[first]!) + bytes(messages[first + 1]!);
      first += 2;
    }
  }
  if (used > quote.context) throw new SimulatorError("context_too_large", 422);
  if (first > base) messages.splice(base, first - base);
}
