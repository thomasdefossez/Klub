import { getClientAssistant, num } from "@/lib/editor";
import { setAssistantQuota } from "@/lib/actions/assistant-settings";
import { Submit } from "@/components/Submit";

// Espace éditeur, fiche client : consommation et forfait de l'assistant IA. Affichée si le client a l'option.
export async function ClientAssistantCard({ id, locale }: { id: string; locale: string }) {
  const a = await getClientAssistant(id);
  if (!a.open) return null;
  return (
    <section className="box">
      <div className="row between"><h2>Son assistant IA</h2><span className={`tag ${a.enabled ? "active" : ""}`}>{a.enabled ? "Allumé" : "Éteint"}</span></div>
      <span>{`${num(a.used)} conversations ce mois-ci sur ${num(a.quota)} comprises.`}</span>
      <form action={setAssistantQuota} className="row">
        <input type="hidden" name="locale" value={locale} />
        <input type="hidden" name="id" value={id} />
        <label className="rate">Conversations comprises par mois<input type="text" name="quota" inputMode="numeric" pattern="[0-9]{1,6}" required maxLength={6} defaultValue={a.quota} key={a.quota} /></label>
        <Submit className="ghost">Enregistrer</Submit>
      </form>
      <span className="note">Une conversation = les questions d&apos;un même lecteur, espacées de moins de 30 minutes. Une fois le nombre atteint, l&apos;assistant disparaît jusqu&apos;au mois suivant.</span>
    </section>
  );
}
