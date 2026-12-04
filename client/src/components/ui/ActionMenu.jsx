import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { MoreHorizontal } from "lucide-react";

const VARIANT_CLASSES = {
  default: "text-text-muted hover:bg-bg-hover hover:text-text-primary",
  warning: "text-accent-amber hover:bg-accent-amber/10",
  success: "text-accent-green hover:bg-accent-green/10",
  danger: "text-accent-red hover:bg-accent-red/10",
};

function ActionMenu({
  label = "Actions",
  items,
  align = "end",
  trigger,
  open,
  onOpenChange,
  footer,
  header,
}) {
  return (
    <DropdownMenu.Root open={open} onOpenChange={onOpenChange}>
      <DropdownMenu.Trigger asChild>
        {trigger ?? (
          <button
            type="button"
            aria-label={label}
            className="w-8 h-8 rounded-md flex items-center justify-center text-text-muted hover:bg-bg-hover hover:text-text-primary transition-colors outline-none focus-visible:outline-2 focus-visible:outline-accent-blue focus-visible:outline-offset-2 data-[state=open]:bg-bg-hover data-[state=open]:text-text-primary"
          >
            <MoreHorizontal size={18} />
          </button>
        )}
      </DropdownMenu.Trigger>

      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align={align}
          sideOffset={6}
          className="min-w-[160px] w-max p-1 bg-bg-panel border border-border-muted rounded-[10px] shadow-[0_8px_24px_rgba(1,4,9,0.55),0_1px_3px_rgba(1,4,9,0.4)] z-50"
        >
          {header && (
            <p className="m-0 px-2.5 pt-2 pb-1.5 text-sm font-semibold text-text-primary truncate">{header}</p>
          )}
          {items.map((item, index) =>
            item.type === "separator" ? (
              <DropdownMenu.Separator
                key={index}
                className="h-px bg-border-muted my-1"
              />
            ) : (
              <DropdownMenu.Item
                key={item.label}
                disabled={item.disabled}
                title={item.title}
                onSelect={() => {
                  // Deferred: if item.onClick causes the trigger element
                  // itself to unmount (e.g. deleting the row this menu
                  // belongs to), doing it synchronously here can race
                  // Radix's own close/cleanup — it sometimes never gets to
                  // restore the `pointer-events: none` it sets on <body>
                  // while the menu is open, leaving the whole page
                  // unclickable. Letting Radix finish closing first avoids it.
                  setTimeout(() => item.onClick?.(), 0);
                }}
                className={`flex items-center gap-2.5 w-full px-2.5 py-2 rounded-md text-[13px] font-medium cursor-pointer outline-none transition-colors ${
                  item.disabled
                    ? "opacity-45 cursor-not-allowed text-text-muted"
                    : (VARIANT_CLASSES[item.variant] || VARIANT_CLASSES.default)
                }`}
              >
                {item.icon && <item.icon size={16} />}
                <span className="flex-1">{item.label}</span>
                {item.dot && <span aria-label="New" className="h-2 w-2 flex-none rounded-full bg-[#f85149]" />}
                {item.hint && <span className="text-xs tabular-nums text-text-muted">{item.hint}</span>}
              </DropdownMenu.Item>
            ),
          )}
          {footer && (
            <p className="mt-1 px-2.5 pt-2 pb-1.5 border-t border-border-muted text-xs text-text-muted">
              {footer}
            </p>
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

export default ActionMenu;

// Reusable dropdown menu (wraps Radix UI's DropdownMenu). Takes `items`: an
// array of { label, icon, onClick, variant, disabled } objects, or
// { type: "separator" } to insert a divider. `variant` can be
// "default" | "warning" | "danger" for color-coded actions (e.g. Delete).
// `header` (optional) is a plain line of text at the top of the menu (no border), for example
// the signed-in user's name; `footer` is a note below the items, after a border.
// Defaults to a "⋯" icon-button trigger; pass a custom `trigger` element
// (e.g. a user avatar) to use something else — it gets Radix's asChild
// click/keyboard wiring either way. `open`/`onOpenChange` (optional) make
// it a controlled menu — pass these when the page needs to force-close
// this specific menu itself (e.g. PlaylistRow: closing it explicitly when
// a different playlist is selected, rather than relying solely on Radix's
// own outside-click dismissal, which was unreliable in a list where
// clicking elsewhere can also trigger a layout change). Omit both to stay
// uncontrolled (Radix manages open state internally) — the default for
// every other usage.
// Dropdown content is a fixed 160px wide, regardless of screen size.
// Used by: components/AssignmentCard.jsx, components/PlaylistRow.jsx
// (default trigger).
