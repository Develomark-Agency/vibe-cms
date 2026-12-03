import { Skeleton } from "../../admin/components/ui/skeleton.tsx";

/**
 * What the editor looks like before it has loaded: its menu bar and the page it
 * opens on, in skeleton form, drawn the moment the frame starts loading so the
 * panel never shows an empty body. Not wrapped in `Delayed`: the editor takes
 * long enough to arrive that this is always worth showing.
 */
export function EditorShell({ dashboard }: { dashboard: boolean }) {
  return (
    <div aria-hidden className="absolute inset-0 overflow-hidden bg-background">
      <div className="flex h-14 items-center gap-2 px-4">
        <Skeleton className="h-8 w-32 rounded-[10px]" />
        <Skeleton className="h-8 w-24 rounded-[10px]" />
        <Skeleton className="h-8 w-20 rounded-[10px]" />
        <Skeleton className="ml-3 h-8 w-20 rounded-[10px]" />
        <Skeleton className="h-8 w-20 rounded-[10px]" />
        <Skeleton className="h-8 w-16 rounded-[10px]" />
      </div>
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-10 px-4 py-6 md:px-8">
        <div className="flex flex-col gap-3 pt-6">
          <Skeleton className="h-3 w-28" />
          <Skeleton className="h-9 w-72 max-w-full" />
          <Skeleton className="h-4 w-40" />
        </div>
        {dashboard ? (
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
            {Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-[6.25rem] rounded-[16px]" />)}
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {Array.from({ length: 7 }, (_, i) => <Skeleton key={i} className="h-11 rounded-[12px]" />)}
          </div>
        )}
      </div>
    </div>
  );
}
