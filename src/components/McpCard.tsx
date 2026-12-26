import { getFormatter, getTranslations } from "next-intl/server";
import type { Locale } from "@/i18n/routing";
import { Copy } from "@/components/DomainCard";
import { McpRemove, McpSwitch } from "@/components/McpForms";
import { mcpUrl } from "@/lib/mcp";
import { CLIENTS, type ClientKey } from "@/lib/mcp-rules";
import { createClient } from "@/lib/supabase/server";

type Person = { email: string; first_name: string | null };
const who = (p: Person | Person[] | null) => { const x = Array.isArray(p) ? p[0] : p; return x?.first_name || x?.email || "?"; };

/** « Mon compte » : relier Claude ou ChatGPT au média, voir ce qui est relié, tout couper. Chacun voit les siens, propriétaire et admins voient tout. */
export async function McpCard({ tenantId, manage, locale }: { tenantId: string; manage: boolean; locale: Locale }) {
  const supabase = await createClient();
  const [t, f, tenantQ, linksQ, callsQ] = await Promise.all([
    getTranslations({ locale, namespace: "mcp" }),
    getFormatter({ locale }),
    supabase.from("tenants").select("mcp_enabled").eq("id", tenantId).maybeSingle(),
    supabase.from("mcp_connections").select("id, client, people, last_used_at, memberships(profiles(email, first_name))").eq("tenant_id", tenantId).not("activated_at", "is", null).order("created_at"),
    supabase.from("mcp_calls").select("id, client, tool, at, profiles(email, first_name)").eq("tenant_id", tenantId).order("at", { ascending: false }).limit(10),
  ]);
  if (tenantQ.error) return null; // migration pas encore appliquée
  const on = tenantQ.data?.mcp_enabled === true;
  const links = linksQ.data ?? [];
  const calls = callsQ.data ?? [];
  const at = (iso: string) => f.dateTime(new Date(iso), { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Paris" });
  return (
    <section className="box" id="mcp">
      <div className="row between"><h2>{t("title")}</h2><span className={`tag ${on ? "active" : ""}`}>{t(on ? "on" : "off")}</span></div>
      <p className="hint">{t("lead")}</p>
      {on && (
        <>
          <div className="row" style={{ gap: 8 }}><code className="key">{mcpUrl()}</code><Copy text={mcpUrl()} /></div>
          <p className="hint">{t("how")}</p>
          {links.length > 0 && (
            <div className="list">
              {links.map((c) => {
                const name = CLIENTS[c.client as ClientKey].name;
                const m = (Array.isArray(c.memberships) ? c.memberships[0] : c.memberships) as { profiles: Person | Person[] | null } | null;
                return (
                  <div className="li" key={c.id}>
                    <span style={{ flex: 1 }}><b>{name} · {who(m?.profiles ?? null)}</b><br /><span className="s">{t(c.people ? "scopeBoth" : "scopeStatsOnly")} · {c.last_used_at ? t("lastUsed", { date: at(c.last_used_at) }) : t("neverUsed")}</span></span>
                    <McpRemove id={c.id} name={name} />
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
      {calls.length > 0 && (
        <details>
          <summary>{t("log")}</summary>
          <div className="list">
            {calls.map((c) => <div className="li" key={c.id}><span style={{ flex: 1 }}>{t(`tool.${c.tool}`)}<br /><span className="s">{CLIENTS[c.client as ClientKey].name} · {who(c.profiles as Person | Person[] | null)}</span></span><span className="s">{at(c.at)}</span></div>)}
          </div>
        </details>
      )}
      {manage ? <McpSwitch on={on} linked={links.length} /> : !on && <p className="note">{t("ask")}</p>}
    </section>
  );
}
