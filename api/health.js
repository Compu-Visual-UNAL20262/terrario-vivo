// @owner Ángel
// GET /api/health
// Endpoint de salud. Siempre responde sin tocar la base de datos para que
// `vercel dev` confirme que las funciones serverless están activas.

/**
 * @param {import('http').IncomingMessage & { method?: string }} req
 * @param {import('http').ServerResponse} res
 */
export default function handler(req, res) {
  if (req.method !== 'GET') {
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ ok: false, error: 'Method Not Allowed' }));
    return;
  }

  const hasDatabase = Boolean(process.env.DATABASE_URL);
  const aiEnabled = Boolean(process.env.AI_PROVIDER_API_KEY);

  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(
    JSON.stringify({
      ok: true,
      service: 'terrario-vivo',
      features: {
        gallery: hasDatabase,
        aiSpecies: aiEnabled,
        database: hasDatabase ? 'configured' : 'not-configured'
      },
      time: new Date().toISOString()
    })
  );
}
