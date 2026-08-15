import { neon } from '@neondatabase/serverless';

// ─── Server-side visitor & event tracking ──────────────────
// POST /api/tracking — unauthenticated heartbeat/event log from the storefront.
// GET  /api/tracking?days=N — admin-authenticated analytics (live visitors + stats).
//
// This replaces the old localStorage-only tracking, which could never show
// visitors on other devices. All sessions/events are stored in the shared Neon DB.

// ─── Utilities ───────────────────────────────────────────

function getClientIP(req) {
    return req.headers['x-forwarded-for'] ||
           req.headers['x-real-ip'] ||
           req.connection?.remoteAddress ||
           'unknown';
}

function authorize(req) {
    const auth = req.headers['authorization'] || '';
    if (!auth.startsWith('Basic ')) {
        return { authorized: false, error: 'Missing or invalid authorization' };
    }
    try {
        const base64 = auth.slice(6);
        const decoded = Buffer.from(base64, 'base64').toString('utf-8');
        const colon = decoded.indexOf(':');
        if (colon === -1) return { authorized: false, error: 'Invalid authorization format' };
        const user = decoded.slice(0, colon);
        const pass = decoded.slice(colon + 1);

        const envUser = process.env.ADMIN_USERNAME;
        const envPass = process.env.ADMIN_PASSWORD;
        if (!envUser || !envPass) {
            return { authorized: false, error: 'Server admin credentials not configured' };
        }
        return user === envUser && pass === envPass
            ? { authorized: true }
            : { authorized: false, error: 'Invalid credentials' };
    } catch {
        return { authorized: false, error: 'Authorization error' };
    }
}

function setSecurityHeaders(res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-XSS-Protection', '1; mode=block');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
}

// ─── Rate limiter (in-memory) ────────────────────────────

const rateBuckets = new Map();
const RATE_WINDOW = 60 * 1000;
const RATE_MAX_GET = 60;
const RATE_MAX_POST = 120; // generous: heartbeat every 60s + a few events per user

function checkRateLimit(ip, isWrite) {
    const now = Date.now();
    const max = isWrite ? RATE_MAX_POST : RATE_MAX_GET;
    if (!rateBuckets.has(ip)) {
        rateBuckets.set(ip, { count: 1, windowStart: now });
        return true;
    }
    const bucket = rateBuckets.get(ip);
    if (now - bucket.windowStart > RATE_WINDOW) {
        bucket.count = 1;
        bucket.windowStart = now;
        return true;
    }
    bucket.count++;
    return bucket.count <= max;
}

setInterval(() => {
    const now = Date.now();
    for (const [ip, bucket] of rateBuckets) {
        if (now - bucket.windowStart > RATE_WINDOW * 2) rateBuckets.delete(ip);
    }
}, 60000);

// ─── Sanitization ────────────────────────────────────────

const clamp = (s, max) => (typeof s === 'string' ? s.replace(/[\u0000-\u001F\u007F]/g, '').slice(0, max) : '');
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Event types that get written to the tracking_events log.
// 'heartbeat' only refreshes the live session (keeps analytics counts clean).
const LOGGED_EVENT_TYPES = new Set([
    'page_view', 'signup', 'login', 'logout', 'add_to_cart', 'order_placed',
    'user_active', 'search', 'contact_message'
]);

// ─── Handler ─────────────────────────────────────────────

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
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

    if (req.method === 'OPTIONS') {
        return res.status(204).end();
    }

    const clientIP = getClientIP(req);
    const isWrite = req.method === 'POST';
    if (!checkRateLimit(clientIP, isWrite)) {
        return res.status(429).json({ error: 'Too many requests. Please try again later.' });
    }

    const dbUrl = process.env.DATABASE_URL || process.env.NEON_DATABASE_URL;
    if (!dbUrl) {
        if (req.method === 'GET') {
            return res.status(200).json({ active: 0, visitors: [], stats: null, dailyViews: [], source: 'fallback' });
        }
        return res.status(503).json({ error: 'Database not configured.' });
    }

    try {
        const sql = neon(dbUrl);

        await sql`CREATE TABLE IF NOT EXISTS visitor_sessions (
            session_id VARCHAR(255) PRIMARY KEY,
            last_active TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
            first_seen TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
            page VARCHAR(500),
            user_agent VARCHAR(500),
            ip VARCHAR(100),
            referrer VARCHAR(1000),
            user_email VARCHAR(255)
        )`;

        await sql`CREATE TABLE IF NOT EXISTS tracking_events (
            id BIGSERIAL PRIMARY KEY,
            session_id VARCHAR(255),
            event_type VARCHAR(50) DEFAULT 'page_view',
            page VARCHAR(500),
            user_agent VARCHAR(500),
            ip VARCHAR(100),
            referrer VARCHAR(1000),
            user_email VARCHAR(255),
            created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
        )`;

        await sql`CREATE INDEX IF NOT EXISTS idx_tracking_events_created ON tracking_events (created_at)`;
        await sql`CREATE INDEX IF NOT EXISTS idx_tracking_events_session ON tracking_events (session_id)`;
        await sql`CREATE INDEX IF NOT EXISTS idx_visitor_sessions_last ON visitor_sessions (last_active)`;

        // ── GET: live visitors + analytics (admin only) ──

        if (req.method === 'GET') {
            const authResult = authorize(req);
            if (!authResult.authorized) {
                return res.status(401).json({ error: authResult.error || 'Unauthorized' });
            }

            const days = Math.max(1, Math.min(90, parseInt(req.query?.days, 10) || 30));

            const [activeRows, totals, viewCounts, sessionRows, daily, eventCounts] = await Promise.all([
                sql`SELECT session_id, page, user_agent, last_active, user_email
                    FROM visitor_sessions WHERE last_active > NOW() - INTERVAL '5 minutes'
                    ORDER BY last_active DESC`,
                sql`SELECT COUNT(*)::int AS total_events, COUNT(DISTINCT session_id)::int AS unique_visitors
                    FROM tracking_events WHERE created_at >= NOW() - make_interval(days => ${days})`,
                sql`SELECT COUNT(*)::int AS n FROM tracking_events
                    WHERE event_type = 'page_view' AND created_at >= NOW() - make_interval(days => ${days})`,
                sql`SELECT COUNT(*)::int AS events, COUNT(DISTINCT page)::int AS pages,
                           MIN(created_at) AS first_seen, MAX(created_at) AS last_seen
                    FROM tracking_events WHERE created_at >= NOW() - make_interval(days => ${days})
                    GROUP BY session_id`,
                sql`SELECT DATE(created_at) AS d, COUNT(*)::int AS views FROM tracking_events
                    WHERE event_type = 'page_view' AND created_at >= NOW() - make_interval(days => ${days})
                    GROUP BY DATE(created_at) ORDER BY d`,
                sql`SELECT event_type, COUNT(*)::int AS n FROM tracking_events
                    WHERE created_at >= NOW() - make_interval(days => ${days})
                    GROUP BY event_type`
            ]);

            const totalSessions = sessionRows.length;
            const returning = sessionRows.filter(r => r.events > 1).length;
            const bounced = sessionRows.filter(r => r.events === 1).length;
            const durationTotalSec = sessionRows.reduce((sum, r) => {
                const diff = (new Date(r.last_seen) - new Date(r.first_seen)) / 1000;
                return sum + (diff > 0 ? diff : 0);
            }, 0);
            const pagesTotal = sessionRows.reduce((sum, r) => sum + (r.pages || 0), 0);

            const activeSessions = activeRows.map(r => ({
                page: r.page || '/',
                lastActive: r.last_active,
                userAgent: r.user_agent || '',
                userEmail: r.user_email || ''
            }));
            const activeUserEmails = activeSessions.filter(v => v.userEmail).map(v => v.userEmail);
            const activeLoggedIn = new Set(activeUserEmails).size;

            return res.status(200).json({
                active: activeSessions.length,
                visitors: activeSessions,
                period: { days },
                stats: {
                    uniqueVisitors: totals[0].unique_visitors,
                    totalViews: viewCounts[0].n,
                    totalSessions,
                    returningVisitors: returning,
                    bounceRate: totalSessions > 0 ? Number(((bounced / totalSessions) * 100).toFixed(1)) : 0,
                    avgSessionDurationSec: totalSessions > 0 ? Math.round(durationTotalSec / totalSessions) : 0,
                    avgPagesPerSession: totalSessions > 0 ? Number((pagesTotal / totalSessions).toFixed(1)) : 0,
                    activeUsers: activeLoggedIn,
                    activeUserEmails: [...activeUserEmails]
                },
                dailyViews: daily.map(r => ({
                    date: r.d instanceof Date ? r.d.toISOString().slice(0, 10) : String(r.d),
                    views: r.views
                })),
                eventCounts: Object.fromEntries(eventCounts.map(r => [r.event_type, r.n])),
                source: 'database'
            });
        }

        // ── POST: heartbeat / event log (storefront) ──

        if (req.method === 'POST') {
            let body;
            try {
                body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
            } catch {
                return res.status(400).json({ error: 'Invalid JSON in request body' });
            }

            const sid = clamp(body.sessionId, 255);
            if (!sid) {
                return res.status(400).json({ error: 'Missing sessionId' });
            }

            let eventType = clamp(body.eventType, 50) || 'page_view';
            if (!LOGGED_EVENT_TYPES.has(eventType)) eventType = 'page_view';

            const page = clamp(body.page, 500) || '/';
            const ua = clamp(body.userAgent, 500);
            const referrer = clamp(body.referrer, 1000);
            let email = clamp(body.userEmail, 255).toLowerCase();
            if (email && !EMAIL_RE.test(email)) email = '';

            await sql`INSERT INTO visitor_sessions (session_id, last_active, page, user_agent, ip, referrer, user_email)
                      VALUES (${sid}, NOW(), ${page}, ${ua}, ${clientIP}, ${referrer}, ${email})
                      ON CONFLICT (session_id) DO UPDATE SET
                          last_active = NOW(),
                          page = EXCLUDED.page,
                          user_agent = EXCLUDED.user_agent,
                          ip = EXCLUDED.ip,
                          referrer = EXCLUDED.referrer,
                          user_email = CASE
                              WHEN EXCLUDED.user_email <> '' THEN EXCLUDED.user_email
                              ELSE visitor_sessions.user_email
                          END`;

            if (eventType !== 'heartbeat') {
                await sql`INSERT INTO tracking_events (session_id, event_type, page, user_agent, ip, referrer, user_email)
                          VALUES (${sid}, ${eventType}, ${page}, ${ua}, ${clientIP}, ${referrer}, ${email})`;
            }

            // Occasional cleanup so the log doesn't grow forever
            if (Math.random() < 0.05) {
                await sql`DELETE FROM tracking_events WHERE created_at < NOW() - INTERVAL '90 days'`;
            }

            return res.status(200).json({ ok: true });
        }

        return res.status(405).json({ error: 'Method not allowed' });
    } catch (error) {
        console.error(`Tracking API error (IP: ${clientIP}):`, error.message);
        if (req.method === 'GET') {
            return res.status(200).json({ active: 0, visitors: [], stats: null, dailyViews: [], source: 'error_fallback' });
        }
        return res.status(500).json({ error: 'Internal server error' });
    }
}
