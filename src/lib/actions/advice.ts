"use server";
import { revalidatePath } from "next/cache";
import { isLocale } from "@/i18n/routing";
import { setAdviceEmail } from "@/lib/advice";
import { canManageTeam, getMembership, getUser } from "@/lib/dal";

// Reçoit ou non le conseil du lundi : chacun pour soi, sur le média affiché.
export async function switchAdvice(fd: FormData) {
  const locale = fd.get("locale");
  if (!isLocale(locale)) return;
  const [user, m] = await Promise.all([getUser(), getMembership()]);
  if (!user || !m || !canManageTeam(m.role)) return;
  await setAdviceEmail(m.tenant.id, user.id, fd.get("on") === "1");
  revalidatePath(`/${locale}/app/account`);
}
