import styles from "./agriscope-wordmark.module.css";

const darkInk = "/brand/agriscope-logo.svg";
const lightInk = "/brand/agriscope-logo-reverse.svg";

export function AgriScopeWordmark({ reverse = false }: { reverse?: boolean }) {
  return (
    <picture className={styles.brand} lang="en">
      <source media="(forced-colors: active) and (prefers-color-scheme: dark)" srcSet={lightInk} />
      <source media="(forced-colors: active)" srcSet={darkInk} />
      <img src={reverse ? lightInk : darkInk} width={324} height={64} alt="AgriScope" />
    </picture>
  );
}
