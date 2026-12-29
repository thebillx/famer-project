import styles from "./sample-answer.module.css";

/** Fills its positioned parent. The photo is simulated: call it an example next to it. */
export function SampleFieldPhoto({ alt, loading = "lazy" }: { alt: string; loading?: "lazy" | "eager" }) {
  return <img className={styles.photo} src="/product/sample-field.webp" width={502} height={365} loading={loading} alt={alt} />;
}

/** The same answer the signed-in map gives, on the simulated field. */
export function SampleAnswer({ loading }: { loading?: "lazy" | "eager" }) {
  return (
    <>
      <SampleFieldPhoto loading={loading} alt="ภาพจำลองแปลงนา ส่วนด้านเหนือของแปลงระบายสีส้ม" />
      <svg className={styles.changed} viewBox="0 0 502 365" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
        <polygon points="125,134 322,51 464,119 445,165 143,165" />
      </svg>
      <div className={styles.answer}>
        <strong>ไปดูด้านเหนือของแปลง</strong>
        <span>ส่วนสีส้มเขียวน้อยลง ประมาณครึ่งแปลง</span>
      </div>
    </>
  );
}
