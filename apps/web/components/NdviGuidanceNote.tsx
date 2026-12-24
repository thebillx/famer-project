import type { NdviGuidance } from "../lib/types";
import styles from "./ndvi-guidance.module.css";

/**
 * Server-chosen guidance for one NDVI value or one comparison, in plain words for farmers.
 * The text comes from the API as is; this component only lays it out.
 */
export function NdviGuidanceNote({
  guidance,
  heading,
  showCaution = true,
  actionsOnly = false
}: {
  guidance: NdviGuidance | null | undefined;
  heading: string;
  showCaution?: boolean;
  /** Only the next steps, for places where a headline already says what happened. */
  actionsOnly?: boolean;
}) {
  if (!guidance) return null;
  return <section className={styles.guidance} data-tone={guidance.tone} data-guidance-code={guidance.code} aria-label={`${heading}: ${guidance.title}`}>
    <small>{heading}</small>
    {actionsOnly ? null : <><h4>{guidance.title}</h4><p>{guidance.meaning}</p></>}
    <ul>{guidance.actions.map((action) => <li key={action}>{action}</li>)}</ul>
    {showCaution && !actionsOnly ? <p className={styles.caution}>{guidance.caution}</p> : null}
  </section>;
}
