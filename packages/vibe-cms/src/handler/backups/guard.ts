import { require } from "../auth.ts";
import type { Engine } from "../engine/index.ts";

export function guard(engine: Engine, action: "read" | "write") {
  if(engine.scope.trusted && !engine.scope.session) return;
  require(engine.state, engine.scope.session, { action, scope: "backups" });
}
