// ─── Admin authentication endpoint ────────────────────────
// Validates the admin credentials against the ADMIN_USERNAME and
// ADMIN_PASSWORD environment variables. On success returns a token
// (base64 "user:pass") that the client reuses as Basic auth for the
// /api/products write endpoints.

function setSecurityHeaders(res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-XSS-Protection', '1; mode=block');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
}

function checkRateLimit(ip) {
    const now = Date.now();
    if (!checkRateLimit.buckets) checkRateLimit.buckets = new Map();
    const bucket = checkRateLimit.buckets.get(ip);
    if (!bucket || now - bucket.windowStart > 60 * 1000) {
        checkRateLimit.buckets.set(ip, { count: 1, windowStart: now });
        return true;
    }
    bucket.count++;
    return bucket.count <= 20;
}

function getClientIP(req) {
    return req.headers['x-forwarded-for'] ||
           req.headers['x-real-ip'] ||
           req.connection?.remoteAddress ||
           'unknown';
}

export default async function handler(req, res) {
    setSecurityHeaders(res);

    const origin = req.headers.origin || '';
    const allowedOrigins = [
        process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : null,
        process.env.BASE_URL || null,
        'http://localhost:3000',
        'http://localhost:8080'
    ].filter(Boolean);
    if (allowedOrigins.includes(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
    }
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

    if (req.method === 'OPTIONS') {
        return res.status(204).end();
    }

    if (req.method !== 'POST') {
        return res.status(405).json({ error: 'Method not allowed' });
    }

    if (!checkRateLimit(getClientIP(req))) {
        return res.status(429).json({ error: 'Too many requests. Please try again later.' });
    }

    const envUser = process.env.ADMIN_USERNAME;
    const envPass = process.env.ADMIN_PASSWORD;
    const accessToken = process.env.ADMIN_ACCESS_TOKEN;

    // Secret-token login (unique admin link): POST { token }
    // Validates against ADMIN_ACCESS_TOKEN and returns a Basic auth token for
    // subsequent /api/products calls.
    if (accessToken) {
        let body = null;
        try {
            body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || null);
        } catch {
            body = null;
        }
        if (body && typeof body.token === 'string' && body.token) {
            if (!envUser || !envPass) {
                return res.status(503).json({ error: 'Server admin credentials not configured' });
            }
            if (body.token === accessToken) {
                const basic = Buffer.from(envUser + ':' + envPass).toString('base64');
                return res.status(200).json({ authorized: true, token: basic });
            }
            return res.status(401).json({ authorized: false, error: 'Invalid credentials' });
        }
    }

    const auth = req.headers['authorization'] || '';
    if (!auth.startsWith('Basic ')) {
        return res.status(401).json({ error: 'Missing or invalid authorization' });
    }

    if (!envUser || !envPass) {
        return res.status(503).json({ error: 'Server admin credentials not configured' });
    }

    try {
        const base64 = auth.slice(6);
        const decoded = Buffer.from(base64, 'base64').toString('utf-8');
        const colon = decoded.indexOf(':');
        if (colon === -1) {
            return res.status(401).json({ error: 'Invalid authorization format' });
        }
        const user = decoded.slice(0, colon);
        const pass = decoded.slice(colon + 1);

        if (user === envUser && pass === envPass) {
            return res.status(200).json({ authorized: true, token: base64 });
        }
        return res.status(401).json({ authorized: false, error: 'Invalid credentials' });
    } catch {
        return res.status(401).json({ error: 'Authorization error' });
    }
}
