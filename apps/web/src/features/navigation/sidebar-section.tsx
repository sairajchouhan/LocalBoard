import { useEffect, useRef, useState, type ReactNode } from "react";
import { SECTION_SPRING } from "../../lib/spring";
import { Button, Disclosure, DisclosurePanel } from "react-aria-components";

/**
 * Linear's sidebar section ("Your teams", "Favorites"): a 28px header whose wrapper takes the row hover fill, a 12px label
 * then a trailing triangle that turns 90° when open (`transform .15s`), and a section action (+, …) that shows on hover or
 * focus. React Aria's Disclosure gives the header `aria-expanded` and `aria-controls`; rows mount only while it is open.
 * Alt+click on a header opens or closes every section at once (`onToggleAll`). The body opens and closes on Linear's section
 * spring (tension 2000, friction 100) through React Aria's `--disclosure-panel-height`; its rows stay mounted until it shuts.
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
  const [closing, setClosing] = useState(false);
  const [wasExpanded, setWasExpanded] = useState(expanded);
  if (wasExpanded !== expanded) {
    setWasExpanded(expanded);
    setClosing(!expanded);
  }
  useEffect(() => {
    if (!closing) return;
    const timer = setTimeout(() => setClosing(false), SECTION_SPRING.duration);
    return () => clearTimeout(timer);
  }, [closing]);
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
      <DisclosurePanel
        className="sidebar-section-body"
        style={{ transitionDuration: `${SECTION_SPRING.duration}ms`, transitionTimingFunction: SECTION_SPRING.easing }}
      >
        {(expanded || closing) && <div className="sidebar-section-rows">{children}</div>}
      </DisclosurePanel>
    </Disclosure>
  );
}
