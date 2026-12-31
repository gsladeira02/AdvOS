// Keep the AIC body limit aligned at the middleware and route boundaries.
export const AIC_MAX_FILE_BYTES = 4 * 1024 * 1024;
export const AIC_MAX_REQUEST_BYTES = AIC_MAX_FILE_BYTES + 64 * 1024;

export function maxMutationBodyBytes(pathname: string) {
  if (pathname === '/api/client-files/upload') return 251 * 1024 * 1024;
  if (pathname === '/api/whatsapp/send-media') return 18 * 1024 * 1024;
  if (pathname === '/api/asaas/import') return 12 * 1024 * 1024;
  if (pathname === '/api/aic/import') return AIC_MAX_REQUEST_BYTES;
  return 2 * 1024 * 1024;
}
