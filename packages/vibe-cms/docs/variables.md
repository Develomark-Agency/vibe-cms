# Variables

Site-wide variables: typed values declared once in the config, set in one place in the editor, and used in any text, rich text or whole field. Change one and every use follows, with nothing to re-publish.

Phone numbers, opening hours, prices and the copyright year otherwise get retyped across dozens of documents and go stale. A variable is declared in code, given a value on the editor's Variables page, and used in content in one of two ways:

- **In text**: inline in any text field or rich text field, with optional formatters (`$89`, `+1 555 0142`).
- **Bound to a whole field**: a field of a matching type follows the variable, so it can be a number, an image, a date, a reference.

```ts
import { defineConfig } from "vibe-cms";
import { image } from "vibe-cms/media";
import v from "vibe-cms/schema";

export default defineConfig({
  formatting: { currency: "USD", timeZone: "America/New_York" },
  variables: {
    phone: v.text({ label: "Phone" }),
    foundedYear: v.number(),
    pricingFrom: v.number({ label: "Starting price" }),
    saleEnds: v.date(),
    logo: image(),
    office: v.object({
      address: v.object({ line1: v.text(), city: v.text() }),
      hours: v.object({ weekday: v.text(), weekend: v.text() })
    })
  },
  collections: { /* … */ }
});
```

## Declaring variables

- Variables are declared in code only. Editors set values; developers add and remove variables. Types come from `typeof config`, as for collections.
- Any `v.*` type works: text, numbers, dates, booleans, enums, objects, images and other assets (`vibe-cms docs media`), references (`vibe-cms docs references`), lists, rich text.
- Names are letters, digits and `_`, starting with a letter. `defineConfig` throws for anything else.
- **Nested keys**: content reaches into object variables with dot paths, `office.address.city`. Every key of an object variable is a variable of its own in the editor's menus.
- **Built-ins** live under `global`, which is reserved: `global.site.name` (the name on the Site page), `global.year` (the year when the content is read, in the site's time zone) and `global.locale` (the language the content is read in). They're read only, and every site has them, with or without `variables`.

| Option | Default | What |
|---|---|---|
| `variables` | none | Name → schema. |
| `formatting.currency` | `"USD"` | ISO code the `currency` formatter uses when a use doesn't name one. |
| `formatting.timeZone` | UTC | IANA time zone for `date`, `time` and `global.year` when a use doesn't name one. |

## Where values live

Values are stored as one document of a reserved content type, `$variables` (document ID `variables`), synthesized from the config. So everything documents have, variables have too:

- **Drafts and review.** Setting a value saves to your own copy (`vibe-cms docs publishing`); it reaches the site when the variables document is published, through the same review screen as any document. The review says how many live documents the change shows in.
- **Versions, scheduling, trash, the activity log, backups and export** work as for any document.
- **Locales.** Values are per locale. Every variable is optional in storage, and a translation fills what it leaves unset from the default locale **key by key**: set only `office.address.city` in French and everything else stays shared. In the editor, an unset value shows the default locale's.

The `$variables` type doesn't appear as a content type (in navigation, on the Roles page, in `schema.list`); the editor shows it as the Variables page under Settings.

## Using variables in text

Text fields store a string, so a variable is a token inside it:

```
Call {{phone}} today. Plans from {{pricingFrom | currency:USD,0 ?? "$79"}}.
```

- `{{key}}`: the variable's value. Numbers and booleans are written plainly; use a formatter to shape them.
- `| name:arg,arg`: a formatter, chainable (`| currency | upper`). Arguments go by position in the order the formatter declares them, or by name (`truncate:length=40`). Quote values that hold spaces, commas or `|` with JSON string syntax (`plural:"# year","# years"`).
- `?? "text"`: the fallback, shown when the variable is empty. Nothing by default.
- `\{{` writes the characters `{{` literally. In the editor it's ordinary text.
- A plugin's formatters are named `<plugin>:<name>` (`{{phone | phone:intl:44}}`).
- `{{…}}` without a valid key (`{{ not a key }}`) is left as text.

This syntax is the interchange format for the REST API, CLI, MCP and agents. Editors never see it: the editor parses it into chips and writes it back on save.

Every text field reads variables. Turn it off for code, or text in another templating language, with `v.text({ variables: false })`; `{{` is then just text, and the field isn't scanned for unknown variables.

### In rich text

Rich text stores a structured inline node, so there's nothing to mistype, and it keeps its marks and can sit inside a link (`vibe-cms docs rich-text`):

```json
{ "kind": "var", "key": "pricingFrom",
  "format": [{ "name": "currency", "args": { "currency": "USD", "decimals": 0 } }],
  "fallback": "from $79", "marks": ["bold"] }
```

`{{` typed in rich text's own text is just text.

### Objects, images and other non-text values

Anything that resolves to text, a number, a date, a boolean or an enum can go in text. Objects, images, references, lists and rich text can only be bound to a whole field.

## Binding a whole field

A field stores a marker instead of its value, and queries return the variable's value in its place, so consumers receive the field's normal type:

```json
{ "title": "About us", "since": { "$var": "foundedYear" }, "cover": { "$var": "logo" } }
```

- The variable must fit the field: the same type (an enum fits a text field), the same reference target, an object with the field's required keys. An image variable bound to an image field is resolved with a URL like any image.
- Fields with `indexed` or `unique` can't be bound: filtering would run against the marker.
- A bound field whose variable is unset reads as missing.

## In the editor

- In any text field or rich text, a variable is a **chip** showing its value (`$89`), never braces. Hover for its name and formatters. An unknown variable is a red chip with the missing name.
- **Insert** with `@` at the start of a word (so `a@b.com` doesn't trigger it), or the **@ Variable** button. The menu lists every variable with its current value; typing filters by label or key. Esc keeps the `@` as typed.
- **Click a chip** to edit it: a chain of formatters, each offering only those that take the previous step's output, with a form for each one's arguments; the fallback; and a preview in each of the site's languages.
- **Use variable…** on a field binds it to a variable of a matching type.
- **The Variables page** (Settings → Variables) edits every variable in one place, nested keys inline, with each one's key, type and how many documents use it. Built-ins are listed read only.
- **The dashboard** warns when content uses variables that don't exist ("3 unknown variables in 2 documents"), linking to each document and field with a "Did you mean…?".

## How values are read

- Variables are resolved **at read time** in the query layer, where `with:` expansion happens, so publishing a variable changes every use without touching the documents. Published reads use the live values; draft reads (`drafts: true`, the editor's preview) use the reader's own working copy of the variables (`vibe-cms docs queries`).
- Rich text `var` nodes come back as plain `text` nodes with their marks, so `renderRichText` and `toPlainText` need nothing.
- Values are text like any other and escaped when rendered. There are no raw HTML variables.
- An unknown variable, or a formatter that's unknown or can't take the value, renders the use's fallback or nothing. Reads never fail because of a variable.
- `content.read` hooks (`vibe-cms docs server-hooks`) see resolved values. The editor's document form and `documents.get` / `documents.list` return what's stored, tokens included.

## Validation

On every write, and before publishing:

- Unknown keys are refused, with "Did you mean…?" when one is close.
- Formatter chains are checked: each formatter must exist and take the previous step's output, and its arguments must fit its schema.
- Bindings must fit their field, and not be on an indexed or unique field.
- A text field's `min`, `max`, `format` and `pattern` are checked on the **resolved** text, using the writer's draft values: `{{site}}/contact` is a URL when `site` is one.

As for any document, drafts save with their `issues` and publishing refuses until they're fixed (`vibe-cms docs schemas`). If a variable's value later makes a live field invalid, `variables.usage` reports it in `problems` and reads carry on.

## Formatters

Formatters turn a value into the text shown. Built-ins use `Intl` in the locale being read, so `{{price | currency:USD,2}}` reads `$1,234.50` in `en` and `1 234,50 $US` in `fr`.

| Formatter | Takes → gives | Arguments |
|---|---|---|
| `currency` | number → text | `currency` (the site's by default), `decimals`, `show` (`symbol`, `code`, `name`), `compact` |
| `percent` | number → text | `decimals`, `scale` (`fraction`: 0–1, the default; `whole`: 0–100) |
| `number` | number → text | `decimals`, `compact`, `unit` (an `Intl` unit like `kilometer`, or any text to put after it) |
| `date` | date → text | `style` (`short`, `medium`, `long`, `full`) or `pattern` (`yyyy`, `MM`, `MMM`, `MMMM`, `dd`, `EEE`, `EEEE`, `HH`, `mm`), `timeZone` |
| `time` | date → text | `style`, `timeZone` |
| `relative` | date → text | `style` (`long`, `short`, `narrow`): "in 3 days", "2 months ago" |
| `upper`, `lower`, `title` | text → text | none |
| `truncate` | text → text | `length` (required, ellipsis included), `ellipsis` (`…` by default) |
| `plural` | number → text | `one`, `other`, with `#` for the number: `plural:"# year","# years"` |

A date without a time is that day everywhere: it's never shifted into another time zone.

### Formatters from plugins

A plugin adds formatters in its descriptor's `formatters` (`vibe-cms docs plugins`). Each declares the kinds of value it takes and gives, its arguments with `v` (the editor builds the argument form from them, and writes are checked against them), and a `format` function:

```ts
import { definePlugin } from "vibe-cms";
import v from "vibe-cms/schema";
import { defineFormatter } from "vibe-cms/variables";

export const PhonePlugin = definePlugin()(() => ({
  name: "phone",
  options: {},
  formatters: [
    defineFormatter({
      name: "intl",
      label: "International",
      input: "text",
      output: "text",
      args: v.object({ country: v.optional(v.text({ label: "Country code" })) }),
      format: (value: string, args) => `${args.country ? `+${args.country} ` : ""}${value.replace(/\D/g, "")}`
    })
  ]
}));
```

Content names it `phone:intl`, and the editor's picker labels it with the plugin. `format` runs on every read, in the Worker and in the editor's previews, so it must be **synchronous, pure and cheap**. A formatter that throws leaves the value as it was.

## Actions

Everything the editor does goes through actions, so the CLI, MCP, REST and agents can do the same (`vibe-cms docs agents`):

| Action | What |
|---|---|
| `variables.list` | Every variable (and each key of an object variable) with its type, JSON schema, your working copy's `value`, the live `published` one and `text` (how `{{key}}` reads); `inherited` in a non-default locale; and the formatters with their arguments. |
| `variables.get` | One variable by key. |
| `variables.set` | Sets values in your copy of the variables document: `{ values: { "office.address.city": "Paris" }, locale, publish }`. `null` unsets a value. |
| `variables.usage` | How many documents use each variable, every use, uses of unknown variables with a `suggestion`, and `problems`. With `keys`, `affected` lists the live documents a change to them shows in. |
| `variables.resolve` | Fills in a string's variables, live or with `drafts`: for checking a use before writing it. |
| `variables.rename` | Changes every use of one key to another, after a rename in the config, and moves the stored value: `{ from, to, dryRun }`. Lists what it `changed` and what it `skipped` (documents you can't edit, and other people's unpublished changes). |

From the CLI: `bunx vibe-cms variables set --values '{"phone":"+1 555 0142"}' --publish --site …` (`vibe-cms docs cli`). Over MCP they're `variables_list`, `variables_set` and so on.

## Permissions

A role sets and publishes variables with `variables: true` (`vibe-cms docs permissions`). It's separate from `siteSettings` and isn't covered by `"*"`, so a client can change prices without touching other settings or content. Anyone who can read any content type can read variables. The Admin and Editor presets include it.

## Things to know

- **Filtering and sorting** use what's stored, not the resolved value: `where: like(page.title, "%555%")` doesn't find `Call {{phone}}`.
- **Search** in the editor indexes stored text, tokens included: searching for a phone number doesn't find pages that show it through `{{phone}}`.
- **Derived fields** computed on write (a plugin's excerpt or search text in `content.beforeWrite`) would bake in the values of the moment. Read the document with its variables filled in through the plugin context's `variables` (`vibe-cms docs server-hooks`), and re-derive when values change in `variables.afterPublish`. Or compute them in `content.read`, which sees resolved values on every read.

  ```ts
  export default defineServer(({ variables }) => ({
    "content.beforeWrite": async (input, output) => {
      const doc = await variables.document(input.type, output.doc, { locale: input.locale, drafts: input.action !== "publish" });
      output.doc.excerpt = toPlainText(doc.body).slice(0, 160);
    }
  }));
  ```

- **Cached and static sites** need a rebuild or purge when the variables are published. `variables.afterPublish` runs after the live values change, with the keys that changed and every live document that shows one, with its page's URL:

  ```ts
  "variables.afterPublish": async ({ affected }) => {
    const urls = affected.flatMap(doc => (doc.url ? [new URL(doc.url, options.origin).href] : []));
    if(urls.length) await purge(urls);
  }
  ```

  It only runs when a value that's live actually changed: saving a draft of the variables, or publishing without changes, doesn't call it. A rebuild-everything site can ignore `affected` and trigger its deploy hook.

- **Renaming a variable** in the config breaks every use of the old key: they read as their fallback, and writes refuse them until they're fixed. `variables.usage` (and the dashboard) lists them, with the new name suggested when it's close. `variables.rename` fixes them all: `bunx vibe-cms variables rename --from phoneNumber --to phone --dry-run --site …`, then again without `--dry-run`. Each document is saved like an edit and republished only if it was live with no unpublished changes; the old key's stored value moves to the new one. The dashboard offers it as **Change** next to each suggestion.
- **Where variables are used** is kept in an index that's updated as documents are written, and rebuilt when the config changes (a variable removed or retyped, a formatter added), so "used in", the review's blast radius and the unknown-variable warning don't read every document.
