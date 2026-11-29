import styles from "./agriscope-wordmark.module.css";

export function AgriScopeWordmark() {
  return <span className={styles.brand} lang="en"><span className={styles.mark} aria-hidden="true" />AgriScope</span>;
}
