import { resourceMetadata } from "@/lib/mcp";

export const dynamic = "force-dynamic";
export const GET = () => Response.json(resourceMetadata());
