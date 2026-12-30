// Preserve normal form redirects; enhanced forms receive real server-side progress.
export type AsaasProgress = { stage: string; completed?: number; total?: number };
export type ReportAsaasProgress = (progress: AsaasProgress) => void;
export function asaasProgressResponse(req: Request, work: (report: ReportAsaasProgress) => Promise<Response>): Promise<Response> | Response {
  if (!req.headers.get('accept')?.includes('application/x-ndjson')) return work(() => {});
  const encoder = new TextEncoder();
  let disconnected = false;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (value: object) => {
        if (disconnected) return;
        try { controller.enqueue(encoder.encode(JSON.stringify(value) + '\n')); } catch { disconnected = true; }
      };
      let lastStage = '', lastTime = 0;
      try {
        const response = await work(progress => {
          const now = Date.now();
          if (progress.stage !== lastStage || now - lastTime >= 100 || progress.completed === progress.total) {
            send({ type: 'progress', ...progress });
            lastStage = progress.stage;
            lastTime = now;
          }
        });
        const location = response.headers.get('location');
        if (!location) throw new Error('Resultado da operação indisponível.');
        const target = new URL(location, req.url);
        send({ type: 'result', location: target.pathname + target.search });
      } catch {
        send({ type: 'error', message: 'A operação não pôde ser concluída. Confira o histórico antes de tentar novamente.' });
      } finally {
        if (!disconnected) controller.close();
      }
    },
    cancel() { disconnected = true; },
  });
  return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' } });
}
