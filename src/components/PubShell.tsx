import type { ReactNode } from "react";
import { brandStyle, type Brand } from "@/lib/brand";
import { brandFontVars } from "@/lib/brand-fonts";

// Cadre de la page publique aux couleurs du client. Utilisé par la vraie page et par l'aperçu du back-office.
// Aucune mention de Klubo ni d'un prestataire : la page appartient au client.
export function PubShell({ brand, name, logo, aside, children, preview }: { brand: Brand; name: string; logo: string | null; aside?: ReactNode; children: ReactNode; preview?: boolean }) {
  return (
    <div className={`pub ${brandFontVars}${preview ? " pub-preview" : ""}`} style={brandStyle(brand)}>
      <div className="pub-in">
        <header className="pub-top">
          {logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img className="pub-logo" src={logo} alt={name} />
          ) : (
            <span className="pub-name">{name}</span>
          )}
          {aside}
        </header>
        <main className="pub-main">{children}</main>
      </div>
    </div>
  );
}
