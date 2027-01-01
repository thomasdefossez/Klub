import { getTranslations } from "next-intl/server";

/** Affiché dès le clic, le temps que la page lise ses données. Le menu, lui, reste utilisable. */
export async function PageSkeleton() {
  const t = await getTranslations("common");
  return (
    <div className="skel" data-skel="" role="status">
      <span className="sr">{t("loading")}</span>
      <i className="skel-h" />
      <div className="box">{[72, 90, 84, 60].map((w) => <i key={w} style={{ width: `${w}%` }} />)}</div>
      <div className="box">{[56, 80].map((w) => <i key={w} style={{ width: `${w}%` }} />)}</div>
    </div>
  );
}
