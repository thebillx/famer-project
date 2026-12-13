import Link from "next/link";
import type { Farm } from "../../lib/types";
import styles from "./FarmCollection.module.css";

const thaiDate = new Intl.DateTimeFormat("th-TH", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC"
});

function updatedLabel(value: string): string {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? "ไม่พบวันที่แก้ไข" : thaiDate.format(parsed);
}

function FarmMetadata({ farm, organizationName }: { farm: Farm; organizationName?: string }) {
  return (
    <dl className={styles.metadata}>
      <div>
        <dt>จังหวัด</dt>
        <dd>{farm.province ?? "ยังไม่ได้ระบุ"}</dd>
      </div>
      <div>
        <dt>องค์กร</dt>
        <dd>{organizationName ?? "ยังไม่พบชื่อองค์กร"}</dd>
      </div>
      <div>
        <dt>อัปเดตล่าสุด</dt>
        <dd>
          <time dateTime={farm.updated_at}>{updatedLabel(farm.updated_at)}</time>
        </dd>
      </div>
    </dl>
  );
}

export function FarmCollection({
  farms,
  organizationNames
}: {
  farms: Farm[];
  organizationNames: Record<string, string>;
}) {
  return (
    <section className={styles.collection} aria-labelledby="farm-collection-heading">
      <h2 id="farm-collection-heading" className={styles.visuallyHidden}>
        รายการฟาร์ม
      </h2>

      <ul className={styles.cards} aria-label="รายการฟาร์ม">
        {farms.map((farm) => (
          <li key={farm.id}>
            <Link
              href={`/farms/${farm.id}`}
              className={styles.card}
              aria-label={`เปิดฟาร์ม ${farm.name}`}
            >
              <div className={styles.cardTopline}>
                <span className={styles.openLabel}>
                  เปิดฟาร์ม
                  <span aria-hidden="true">→</span>
                </span>
              </div>
              <h3 className={styles.cardName}>{farm.name}</h3>
              <FarmMetadata farm={farm} organizationName={organizationNames[farm.organization_id]} />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
