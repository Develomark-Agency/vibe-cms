export function relative(time: number | null): string {
  if(!time) return "";
  const days = Math.round((Date.now() - time) / 86_400_000);
  if(days <= 0) return "today";
  if(days === 1) return "yesterday";
  if(days < 14) return `${days} days ago`;
  return new Date(time).toLocaleDateString();
}
