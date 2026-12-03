export const spring = { type: "spring", duration: 0.4, bounce: 0.12 } as const;
export const fade = { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 }, transition: spring };
