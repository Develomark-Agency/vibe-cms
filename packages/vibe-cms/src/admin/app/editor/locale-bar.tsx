import type { DocumentState } from "../../../handler/engine/index.ts";
import { localeName, useAdmin } from "../context.tsx";
import { Segmented } from "../segmented.tsx";
import { StatusDot } from "../status.tsx";

export function LocaleBar({ type, id, doc }: { type: string, id: string, doc: DocumentState | undefined }) {
  const { config, locale, setLocale } = useAdmin();
  return (
    <Segmented
      label={`Language of this ${type} (${id})`}
      value={locale}
      onChange={setLocale}
      options={config.locales!.map(l => {
        const version = doc?.locales.find(v => v.locale === l);
        return {
          value: l,
          label: (
            <>
              {version ? <StatusDot status={version.status} /> : <span className="size-2 rounded-full border border-dashed border-muted-foreground/60" />}
              {localeName(l)}
              {l === config.defaultLocale && <span className="text-[11px] font-normal text-muted-foreground">default</span>}
            </>
          )
        };
      })}
    />
  );
}
