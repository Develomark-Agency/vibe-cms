import { useQuery } from "@tanstack/react-query";
import { CalendarClockIcon, XIcon } from "lucide-react";
import type { DocumentState } from "../../../handler/engine/index.ts";
import { Button } from "../../components/ui/button.tsx";
import { collectionSchema, formatDate, formatRelative, humanize, useAdmin } from "../context.tsx";
import { askConfirm } from "../confirm.tsx";
import { Link } from "../router.tsx";

/**
 * What's scheduled for this document, above the form: when, which fields the publish carries (it was
 * captured when it was scheduled), and whether there are newer edits that aren't in it.
 */
export function ScheduleBanner({ type, id, doc, onChange }: { type: string, id: string, doc: DocumentState, onChange(doc: DocumentState): void }) {
  const { cms, config, locale } = useAdmin();
  const schema = collectionSchema(config, type);
  const publish = doc.schedules.find(item => item.action === "publish");
  // The captured version, to say what it changes against live.
  const captured = useQuery({
    queryKey: ["scheduled-version", type, id, locale, publish?.ver],
    enabled: publish?.ver != null,
    queryFn: () => cms.actions.documents.version({ type, id, locale, ver: publish!.ver! }),
    staleTime: 60_000
  });
  const fields = captured.data
    ? Object.keys(schema.shape).filter(key => JSON.stringify(captured.data!.data[key]) !== JSON.stringify(doc.published?.[key])).map(key => schema.shape[key]!.label ?? humanize(key))
    : null;
  // Anyone's edits saved after it was captured aren't in it.
  const newer = captured.data?.createdAt ? doc.pending.some(person => person.updatedAt > captured.data!.createdAt!) : false;
  return (
    <section className="flex flex-col gap-2 rounded-[16px] bg-violet-500/8 p-4 shadow-[inset_0_0_0_1px] shadow-violet-500/20" aria-label="Scheduled">
      {doc.schedules.map(item => (
        <div key={item.action} className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <p className="flex min-w-0 flex-1 items-center gap-2 text-sm">
            <CalendarClockIcon className="size-4 shrink-0 text-violet-700 dark:text-violet-300" />
            <span className="font-medium text-violet-700 dark:text-violet-300">
              Scheduled to {item.action === "publish" ? "publish" : "unpublish"} {formatDate(item.runAt)}
            </span>
            <span className="text-muted-foreground">{formatRelative(item.runAt)}</span>
          </p>
          <div className="flex items-center gap-1">
            {item.action === "publish" && (
              <Button variant="ghost" size="xs" nativeButton={false} render={<Link to={`/content/${type}/${id}/review${location.search}`} />}>Change…</Button>
            )}
            <Button variant="ghost" size="xs" onClick={async () => {
              const publishing = item.action === "publish";
              const ok = await askConfirm({
                title: `Cancel the scheduled ${publishing ? "publish" : "unpublish"}?`,
                description: publishing
                  ? `${fields?.length ? `${fields.join(", ")} won't` : "These changes won't"} go live on ${formatDate(item.runAt)}${item.redirect ? ", and the redirect won't be added" : ""}. Everyone's changes stay saved as unpublished changes, and you can schedule again from the review page.`
                  : `The page stays published on ${formatDate(item.runAt)}. You can schedule again from the ⋯ menu.`,
                action: "Cancel schedule",
                cancel: "Keep schedule",
                destructive: true
              });
              if(!ok) return;
              try {
                onChange(await cms.actions.documents.unschedule({ type, id, locale, action: item.action }));
                cms.toast("Schedule cancelled", { type: "success" });
              } catch (error) {
                cms.toast((error as Error).message, { type: "error" });
              }
            }}><XIcon /> Cancel schedule</Button>
          </div>
        </div>
      ))}
      {publish && fields && fields.length > 0 && <p className="text-sm text-muted-foreground">Publishes changes to {fields.join(", ")}.</p>}
      {publish?.redirect && <p className="text-sm text-muted-foreground">Also redirects the page's old address to its new one when it publishes.</p>}
      {publish && newer && <p className="text-sm text-amber-700 dark:text-amber-400">There are newer edits that aren't included. Change the schedule to capture them.</p>}
    </section>
  );
}
