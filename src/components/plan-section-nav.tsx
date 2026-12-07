import { sectionNavModel, type NavSectionInput } from "@/lib/plan/section-nav";
import { SectionNavController } from "./plan-section-nav-client";

/**
 * The plan's section navigator, server-rendered from the page's section data:
 * a sticky right column on wide screens, a sticky "Section N of M" bar with a
 * disclosure list on narrow ones. Each entry links to the card's
 * id="section-<key>" anchor. The client controller adds only scroll-spy,
 * jump-and-focus, and the narrow-screen disclosure.
 */
/** The id of the plan's main content, the target of the navigator's skip link. */
export const PLAN_CONTENT_ID = "plan-content";

export function PlanSectionNav({ sections }: { sections: NavSectionInput[] }) {
  const m = sectionNavModel(sections);
  return (
    <nav aria-label="Plan sections" className="plan-nav" data-testid="plan-nav">
      {/* The column comes before the plan in the DOM so the phone bar sits on top:
          let keyboard users past its links on wide screens. */}
      <a href={`#${PLAN_CONTENT_ID}`} className="plan-nav-skip" data-testid="plan-nav-skip">
        Skip to plan content
      </a>
      <SectionNavController sections={m.items.map((i) => ({ key: i.key, title: i.title }))}>
        <div className="plan-nav-summary">
          <strong data-testid="plan-nav-summary">{m.summary}</strong>
          {m.next ? (
            <a
              href={`#section-${m.next.key}`}
              data-nav-key={m.next.key}
              className="plan-nav-next"
              data-testid="plan-nav-next"
            >
              Next section to review: {m.next.label}
            </a>
          ) : (
            <span className="muted">Every section is approved.</span>
          )}
        </div>
        <ol className="plan-nav-list">
          {m.items.map((i) => (
            <li key={i.key}>
              <a href={`#section-${i.key}`} data-nav-key={i.key} data-testid={`nav-item-${i.key}`}>
                <span className="plan-nav-title">{i.label}</span>{" "}
                <span className="plan-nav-markers">
                  {i.markers.map((mk) => (
                    <span key={mk.text} className={`badge ${mk.cls}`}>
                      {mk.icon && <span aria-hidden="true">{mk.icon}</span>}
                      {mk.text}{" "}
                    </span>
                  ))}
                </span>
              </a>
            </li>
          ))}
        </ol>
      </SectionNavController>
    </nav>
  );
}
