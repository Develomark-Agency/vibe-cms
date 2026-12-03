import type { KeyboardEvent } from "react";
import { cn } from "../../lib/utils.ts";

/** The host the site is served at, shown before paths so they read as addresses. */
function siteHost(): string {
  return typeof location === "undefined" ? "" : location.host;
}

/** The input both the field and the dialog use: the site's host, then the path in mono. */
export function AddressInput({ value, onChange, onBlur, onKeyDown, onFocus, invalid, readOnly, id, inputRef, ...aria }: {
  value: string,
  onChange(value: string): void,
  onBlur?(): void,
  onFocus?(): void,
  onKeyDown?(event: KeyboardEvent<HTMLInputElement>): void,
  invalid: boolean,
  readOnly?: boolean,
  id?: string,
  inputRef?: React.Ref<HTMLInputElement>,
  "aria-controls"?: string,
  "aria-expanded"?: boolean,
  "aria-activedescendant"?: string,
  "aria-label"?: string
}) {
  const host = siteHost();
  return (
    <div
      className={cn(
        "flex h-8 w-full min-w-0 items-center rounded-[10px] border border-transparent well px-2.5 font-mono text-[13px] transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50",
        invalid && "border-destructive ring-3 ring-destructive/20 dark:border-destructive/50 dark:ring-destructive/40",
        readOnly && "bg-muted/40 text-muted-foreground"
      )}
      onMouseDown={event => {
        // Clicking the host puts the caret in the path.
        if(event.target === event.currentTarget || (event.target as HTMLElement).dataset.host !== undefined) {
          event.preventDefault();
          (event.currentTarget.querySelector("input") as HTMLInputElement | null)?.focus();
        }
      }}
    >
      {/* On a phone the path needs the room more than the host does. */}
      {host && <span data-host className="hidden shrink-0 cursor-text text-muted-foreground select-none sm:inline">{host}</span>}
      <input
        ref={inputRef}
        id={id}
        value={value}
        readOnly={readOnly}
        spellCheck={false}
        autoComplete="off"
        autoCapitalize="off"
        role="combobox"
        aria-autocomplete="list"
        aria-invalid={invalid || undefined}
        {...aria}
        placeholder="/about"
        onChange={event => onChange(event.target.value)}
        onBlur={onBlur}
        onFocus={onFocus}
        onKeyDown={onKeyDown}
        className="h-full min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground/60"
      />
    </div>
  );
}
