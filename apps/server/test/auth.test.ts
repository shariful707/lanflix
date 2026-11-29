import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LOCAL, REMOTE, cookieFrom, insertMovie, testApp } from './helpers.js';

let t: Awaited<ReturnType<typeof testApp>>;
beforeEach(async () => {
  t = await testApp();
});
afterEach(async () => {
  await t.cleanup();
});

const setup = () =>
  t.app.inject({
    method: 'POST',
    url: '/api/admin/setup',
    remoteAddress: LOCAL,
    payload: { password: 'hunter22' },
  });

describe('admin protection', () => {
  it('rejects admin routes without a session (401) from localhost', async () => {
    const r = await t.app.inject({ method: 'GET', url: '/api/admin/dashboard', remoteAddress: LOCAL });
    expect(r.statusCode).toBe(401);
  });

  it('rejects admin routes from a LAN address (403), before auth', async () => {
    for (const url of [
      '/api/admin/dashboard',
      '/api/admin/settings',
      '/api/admin/movies',
      '/api/admin/status',
    ]) {
      const r = await t.app.inject({ method: 'GET', url, remoteAddress: REMOTE });
      expect(r.statusCode, url).toBe(403);
    }
    const s = await t.app.inject({
      method: 'POST',
      url: '/api/admin/setup',
      remoteAddress: REMOTE,
      payload: { password: 'hunter22' },
    });
    expect(s.statusCode).toBe(403);
    const l = await t.app.inject({
      method: 'POST',
      url: '/api/admin/login',
      remoteAddress: REMOTE,
      payload: { password: 'x' },
    });
    expect(l.statusCode).toBe(403);
  });

  it('setup works once, then is refused', async () => {
    const r = await setup();
    expect(r.statusCode).toBe(200);
    expect(cookieFrom(r)).toMatch(/^lanflix_admin=/);
    const again = await setup();
    expect(again.statusCode).toBe(409);
  });

  it('login with wrong password fails, right password gives an httpOnly SameSite=Strict cookie', async () => {
    await setup();
    const bad = await t.app.inject({
      method: 'POST',
      url: '/api/admin/login',
      remoteAddress: LOCAL,
      payload: { password: 'nope' },
    });
    expect(bad.statusCode).toBe(401);
    const ok = await t.app.inject({
      method: 'POST',
      url: '/api/admin/login',
      remoteAddress: LOCAL,
      payload: { password: 'hunter22' },
    });
    expect(ok.statusCode).toBe(200);
    const raw = String(ok.headers['set-cookie']);
    expect(raw).toMatch(/HttpOnly/i);
    expect(raw).toMatch(/SameSite=Strict/i);
    const dash = await t.app.inject({
      method: 'GET',
      url: '/api/admin/dashboard',
      remoteAddress: LOCAL,
      headers: { cookie: cookieFrom(ok) },
    });
    expect(dash.statusCode).toBe(200);
  });

  it('a valid session from a non-local IP is still refused while "admin only from this PC" is on', async () => {
    const c = cookieFrom(await setup());
    const r = await t.app.inject({
      method: 'GET',
      url: '/api/admin/dashboard',
      remoteAddress: REMOTE,
      headers: { cookie: c },
    });
    expect(r.statusCode).toBe(403);
  });

  it('with local-only off, LAN access still requires the password', async () => {
    const c = cookieFrom(await setup());
    await t.app.inject({
      method: 'PATCH',
      url: '/api/admin/settings',
      remoteAddress: LOCAL,
      headers: { cookie: c },
      payload: { adminLocalOnly: false },
    });
    const no = await t.app.inject({ method: 'GET', url: '/api/admin/dashboard', remoteAddress: REMOTE });
    expect(no.statusCode).toBe(401);
    const yes = await t.app.inject({
      method: 'GET',
      url: '/api/admin/dashboard',
      remoteAddress: REMOTE,
      headers: { cookie: c },
    });
    expect(yes.statusCode).toBe(200);
  });

  it('folder browser works during first-run setup only (and only locally)', async () => {
    const pre = await t.app.inject({ method: 'GET', url: '/api/admin/fs/browse', remoteAddress: LOCAL });
    expect(pre.statusCode).toBe(200);
    const preRemote = await t.app.inject({
      method: 'GET',
      url: '/api/admin/fs/browse',
      remoteAddress: REMOTE,
    });
    expect(preRemote.statusCode).toBe(403);
    await setup();
    const post = await t.app.inject({ method: 'GET', url: '/api/admin/fs/browse', remoteAddress: LOCAL });
    expect(post.statusCode).toBe(401);
  });

  it('rejects tampered / forged cookies', async () => {
    await setup();
    const forged = await t.app.inject({
      method: 'GET',
      url: '/api/admin/dashboard',
      remoteAddress: LOCAL,
      headers: { cookie: 'lanflix_admin=deadbeef.forgedsignature' },
    });
    expect(forged.statusCode).toBe(401);
  });

  it('logout invalidates the session', async () => {
    const c = cookieFrom(await setup());
    const out = await t.app.inject({
      method: 'POST',
      url: '/api/admin/logout',
      remoteAddress: LOCAL,
      headers: { cookie: c },
    });
    expect(out.statusCode).toBe(200);
    const r = await t.app.inject({
      method: 'GET',
      url: '/api/admin/dashboard',
      remoteAddress: LOCAL,
      headers: { cookie: c },
    });
    expect(r.statusCode).toBe(401);
  });

  it('rate-limits login to 5 per minute', async () => {
    await setup();
    const codes: number[] = [];
    for (let i = 0; i < 7; i++) {
      const r = await t.app.inject({
        method: 'POST',
        url: '/api/admin/login',
        remoteAddress: LOCAL,
        payload: { password: 'wrong' },
      });
      codes.push(r.statusCode);
    }
    expect(codes.slice(0, 5).every((c) => c === 401)).toBe(true);
    expect(codes[6]).toBe(429);
  });

  it('treats IPv4-mapped addresses correctly (dual-stack listener)', async () => {
    const lan = await t.app.inject({
      method: 'GET',
      url: '/api/admin/status',
      remoteAddress: '::ffff:192.168.1.50',
    });
    expect(lan.statusCode).toBe(403);
    const local = await t.app.inject({
      method: 'GET',
      url: '/api/admin/status',
      remoteAddress: '::ffff:127.0.0.1',
    });
    expect(local.statusCode).toBe(200);
    const v6 = await t.app.inject({ method: 'GET', url: '/api/admin/status', remoteAddress: '::1' });
    expect(v6.statusCode).toBe(200);
  });

  it('blocks DNS-rebinding: admin requests must be addressed to this PC by name', async () => {
    const evil = await t.app.inject({
      method: 'POST',
      url: '/api/admin/setup',
      remoteAddress: LOCAL,
      headers: { host: 'evil.example.com:8080' },
      payload: { password: 'hunter22' },
    });
    expect(evil.statusCode).toBe(403);
    for (const host of ['localhost:8080', '127.0.0.1:8080', '[::1]:8080', 'lanflix.local:8080']) {
      const ok = await t.app.inject({
        method: 'GET',
        url: '/api/admin/status',
        remoteAddress: LOCAL,
        headers: { host },
      });
      expect(ok.statusCode, host).toBe(200);
    }
  });

  it('X-Forwarded-For cannot spoof localhost', async () => {
    const r = await t.app.inject({
      method: 'GET',
      url: '/api/admin/dashboard',
      remoteAddress: REMOTE,
      headers: { 'x-forwarded-for': '127.0.0.1' },
    });
    expect(r.statusCode).toBe(403);
  });
});

describe('guest safety', () => {
  it('never exposes file paths and hides unpublished movies', async () => {
    const pub = insertMovie(t.ctx, { title: 'Visible' });
    const hidden = insertMovie(t.ctx, { title: 'Hidden', published: 0 });
    const d = await t.app.inject({ method: 'GET', url: `/api/movies/${pub}`, remoteAddress: REMOTE });
    expect(d.statusCode).toBe(200);
    expect(d.body).not.toContain('secret');
    expect(d.body).not.toMatch(/file_?path/i);
    const h = await t.app.inject({ method: 'GET', url: `/api/movies/${hidden}`, remoteAddress: REMOTE });
    expect(h.statusCode).toBe(404);
    const list = await t.app.inject({ method: 'GET', url: '/api/movies', remoteAddress: REMOTE });
    expect(list.json().map((m: { title: string }) => m.title)).toEqual(['Visible']);
    const direct = await t.app.inject({
      method: 'GET',
      url: `/api/stream/direct/${hidden}`,
      remoteAddress: REMOTE,
    });
    expect(direct.statusCode).toBe(404);
  });

  it('blocks path traversal on image routes', async () => {
    for (const url of [
      '/api/images/..%2F..%2Flanflix.db',
      '/api/images/..%5Clanflix.db',
      '/api/images/%2E%2E%2Fx',
    ]) {
      const r = await t.app.inject({ method: 'GET', url, remoteAddress: REMOTE });
      expect([400, 404]).toContain(r.statusCode);
    }
  });

  it('shows the cinema-closed state to guests', async () => {
    t.ctx.settings.patch({ cinemaOpen: false });
    const info = await t.app.inject({ method: 'GET', url: '/api/server-info', remoteAddress: REMOTE });
    expect(info.json().open).toBe(false);
    const home = await t.app.inject({ method: 'GET', url: '/api/home', remoteAddress: REMOTE });
    expect(home.statusCode).toBe(503);
  });
});

describe('tray endpoint /api/local/now-watching', () => {
  it('answers on the host PC only', async () => {
    const ok = await t.app.inject({
      method: 'GET',
      url: '/api/local/now-watching',
      remoteAddress: LOCAL,
      headers: { host: 'localhost:8080' },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ streams: [] });
    const lan = await t.app.inject({
      method: 'GET',
      url: '/api/local/now-watching',
      remoteAddress: REMOTE,
      headers: { host: 'localhost:8080' },
    });
    expect(lan.statusCode).toBe(403);
    const rebind = await t.app.inject({
      method: 'GET',
      url: '/api/local/now-watching',
      remoteAddress: LOCAL,
      headers: { host: 'evil.example.com' },
    });
    expect(rebind.statusCode).toBe(403);
  });
});
