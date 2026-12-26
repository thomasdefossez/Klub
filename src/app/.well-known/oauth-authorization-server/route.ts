import { serverMetadata } from "@/lib/mcp";

export const dynamic = "force-dynamic";
export const GET = () => Response.json(serverMetadata());
