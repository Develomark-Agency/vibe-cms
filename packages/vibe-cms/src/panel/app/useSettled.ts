import { useEffect, useState } from "react";

/**
 * Whether the first checks have come back, or waiting for them has gone on long enough. Sites are
 * ordered by name and health, both known only after a check, so cards shown before then would
 * rise in one order and then shuffle into another.
 */
export function useSettled(pending: boolean, ms = 800): boolean {
  const [settled, setSettled] = useState(!pending);
  useEffect(() => {
    if(settled) return;
    if(!pending) return setSettled(true);
    const timer = setTimeout(() => setSettled(true), ms);
    return () => clearTimeout(timer);
  }, [pending, settled, ms]);
  return settled || !pending;
}
