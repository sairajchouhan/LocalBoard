import { useRef, type ReactNode } from "react";
import { Button, Disclosure, DisclosurePanel } from "react-aria-components";

/**
 * Linear's sidebar section ("Your teams", "Favorites"): a 28px header whose wrapper takes the row hover fill, a 12px label
 * then a trailing triangle that turns 90° when open (`transform .15s`), and a section action (+, …) that shows on hover or
 * focus. React Aria's Disclosure gives the header `aria-expanded` and `aria-controls`; rows mount only while it is open.
 * Alt+click on a header opens or closes every section at once (`onToggleAll`).
 */
export function SidebarSection({
  label,
  expanded,
  onToggle,
  onToggleAll,
  action,
  children,
}: {
  label: string;
  expanded: boolean;
  onToggle: () => void;
  onToggleAll?: (expand: boolean) => void;
  action?: ReactNode;
  children: ReactNode;
}) {
  const alt = useRef(false);
  return (
    <Disclosure
      isExpanded={expanded}
      onExpandedChange={() => (alt.current && onToggleAll ? onToggleAll(!expanded) : onToggle())}
      className="sidebar-section"
    >
      <div className="sidebar-section-header">
        <Button
          slot="trigger"
          aria-label={`${expanded ? "Collapse" : "Expand"} ${label.toLowerCase()} section`}
          className="sidebar-section-trigger"
          onPressStart={(e) => {
            alt.current = e.altKey;
          }}
        >
          <span>{label}</span>
          <svg aria-hidden viewBox="0 0 16 16" data-expanded={expanded || undefined} className="sidebar-section-caret">
            <path d="M6 4.75v6.5a.5.5 0 0 0 .8.4l4.33-3.25a.5.5 0 0 0 0-.8L6.8 4.35a.5.5 0 0 0-.8.4Z" fill="currentColor" />
          </svg>
        </Button>
        {action && <span className="sidebar-section-action">{action}</span>}
      </div>
      <DisclosurePanel className="sidebar-section-body">{expanded && children}</DisclosurePanel>
    </Disclosure>
  );
}
