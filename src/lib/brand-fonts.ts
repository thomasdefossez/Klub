// Polices proposées pour la page publique (auto-hébergées par Next, aucune requête vers Google côté visiteur).
import { Space_Grotesk, Inter, Fraunces, Lora, Source_Sans_3 } from "next/font/google";

const modernD = Space_Grotesk({ subsets: ["latin"], weight: ["500", "700"], variable: "--f-modern-d" });
const modernB = Inter({ subsets: ["latin"], weight: ["400", "600"], variable: "--f-modern-b" });
const editorialD = Fraunces({ subsets: ["latin"], weight: ["600", "800"], variable: "--f-editorial-d" });
const editorialB = Inter({ subsets: ["latin"], weight: ["400", "600"], variable: "--f-editorial-b" });
const classicD = Lora({ subsets: ["latin"], weight: ["600", "700"], variable: "--f-classic-d" });
const classicB = Source_Sans_3({ subsets: ["latin"], weight: ["400", "600"], variable: "--f-classic-b" });

export const brandFontVars = [modernD, modernB, editorialD, editorialB, classicD, classicB].map((f) => f.variable).join(" ");
