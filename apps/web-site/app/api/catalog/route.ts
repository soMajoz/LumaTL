import { publicCatalogRequest } from "../../../lib/account-proxy";

export const dynamic = "force-dynamic";

export function GET() {
  return publicCatalogRequest();
}
