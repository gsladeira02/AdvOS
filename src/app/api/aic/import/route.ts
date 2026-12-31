import { getCurrentAdminProfile } from '@/lib/current';
import { asaasProgressResponse } from '@/lib/asaasProgress';
import { importAic } from '@/lib/aicImportServer';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;
export async function POST(req: Request) {
  const context = await getCurrentAdminProfile();
  return asaasProgressResponse(req, report => importAic(req, context, report));
}
