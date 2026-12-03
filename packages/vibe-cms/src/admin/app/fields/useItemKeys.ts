import { useRef } from "react";

/** Stable React keys for array items across add / remove / move. */
export function useItemKeys(length: number) {
  const keys = useRef<string[]>([]);
  const counter = useRef(0);
  while(keys.current.length < length) keys.current.push(`k${counter.current++}`);
  if(keys.current.length > length) keys.current.length = length;
  return {
    keys: keys.current,
    insert(at: number) {
      keys.current.splice(at, 0, `k${counter.current++}`);
    },
    remove(at: number) {
      keys.current.splice(at, 1);
    },
    move(from: number, to: number) {
      const [key] = keys.current.splice(from, 1);
      keys.current.splice(to, 0, key!);
    }
  };
}
