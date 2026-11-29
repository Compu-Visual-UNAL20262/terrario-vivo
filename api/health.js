// @owner Ángel
// GET /api/health
// Health check endpoint. Always responds without touching the database so
// `vercel dev` and the frontend can confirm serverless functions are live.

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
  const aiEnabled = Boolean(process.env.GEMINI_API_KEY || process.env.OPENAI_API_KEY);

  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(
    JSON.stringify({
      ok: true,
      service: 'terrario-vivo',
      dbConfigured: hasDatabase,
      features: {
        gallery: true,
        aiSpecies: aiEnabled
      },
      time: new Date().toISOString()
    })
  );
}
