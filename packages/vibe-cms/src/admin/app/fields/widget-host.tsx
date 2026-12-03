import { useEffect, useRef, useState } from "react";
import { IMPL, loadLazy, type WidgetDescriptor } from "../../../descriptor.ts";
import type { JsonValue } from "../../../schema/types.ts";
import type { FieldDescriptor, WidgetContext, WidgetImpl } from "../../index.ts";
import { useAdmin } from "../context.tsx";

const widgetCache = new Map<string, Promise<WidgetImpl>>();

function loadWidget(descriptor: WidgetDescriptor): Promise<WidgetImpl> {
  let promise = widgetCache.get(descriptor.id);
  if(!promise) {
    promise = loadLazy(descriptor[IMPL].admin) as Promise<WidgetImpl>;
    widgetCache.set(descriptor.id, promise);
  }
  return promise;
}

export function WidgetHost({ descriptor, field, value, onChange }: {
  descriptor: WidgetDescriptor,
  field: FieldDescriptor,
  value: JsonValue | undefined,
  onChange(value: JsonValue | undefined): void
}) {
  const { cms } = useAdmin();
  const [impl, setImpl] = useState<WidgetImpl | Error | null>(null);
  useEffect(() => {
    let cancelled = false;
    loadWidget(descriptor).then(
      loaded => !cancelled && setImpl(loaded),
      error => !cancelled && setImpl(error instanceof Error ? error : new Error(String(error)))
    );
    return () => {
      cancelled = true;
    };
  }, [descriptor]);
  const ctx: WidgetContext = { value, onChange, options: descriptor.options, field, cms };
  if(impl instanceof Error) {
    return <div className="rounded-[10px] bg-destructive/8 p-3 text-sm text-destructive shadow-[inset_0_0_0_1px] shadow-destructive/25">Widget “{descriptor.id}” failed to load: {impl.message}</div>;
  }
  if(!impl) return <div className="h-9 animate-pulse rounded-[10px] well" />;
  if(impl.react) {
    const Component = impl.react;
    return <Component {...ctx} />;
  }
  return <MountedWidget impl={impl} ctx={ctx} />;
}

/** Hosts a framework-neutral widget through its `mount` contract. */
function MountedWidget({ impl, ctx }: { impl: WidgetImpl, ctx: WidgetContext }) {
  const ref = useRef<HTMLDivElement>(null);
  const mounted = useRef<ReturnType<WidgetImpl["mount"]> | null>(null);
  useEffect(() => {
    mounted.current = impl.mount(ref.current!, ctx);
    return () => {
      mounted.current?.unmount();
      mounted.current = null;
    };
    // Mount once per implementation; updates flow through `update`.
  }, [impl]);
  useEffect(() => {
    mounted.current?.update(ctx);
  });
  return <div ref={ref} />;
}
