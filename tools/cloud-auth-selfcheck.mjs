// Cuenta en la nube (src/game/cloud.js) sin red: qué enlaces del correo abren sesión, cuáles no y
// cómo se cambia la contraseña. Uso: node tools/cloud-auth-selfcheck.mjs
import assert from 'node:assert/strict';

const store = (init = {}) => { const m = new Map(Object.entries(init)); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const jwt = (id, email) => 'x.' + Buffer.from(JSON.stringify({ sub: id, email })).toString('base64url') + '.x';
const link = (type, id, email) => `#access_token=${jwt(id, email)}&refresh_token=r-${id}&expires_in=3600&type=${type}`;
const SES = 'kurei.cloud.session';
const session = (id, email) => ({ [SES]: JSON.stringify({ token: 't', refresh: 'r', until: Date.now() + 1e6, id, email }) });

let n = 0;
async function open({ hash = '', local = {}, tab = store(), answer = () => [200, {}] } = {}) {
  const calls = [];
  globalThis.localStorage = store(local);
  globalThis.sessionStorage = tab;
  globalThis.location = { hash, pathname: '/KureiChaosChess/', search: '' };
  globalThis.history = { replaceState: (a, b, url) => { location.hash = ''; calls.url = url; } };
  globalThis.fetch = async (url, o) => {
    const path = url.replace(/^https:\/\/[^/]+/, '');
    calls.push({ path, method: o.method, body: o.body && JSON.parse(o.body), auth: o.headers.Authorization });
    const [status, data] = answer(path, o);
    return { ok: status < 400, status, json: async () => data };
  };
  return { cloud: await import('../src/game/cloud.js?' + ++n), calls, tab };
}

// Confirmar una cuenta nueva abre sesión, pero no si ya había otra.
{
  const { cloud, calls } = await open({ hash: link('signup', 'a', 'ana@x.py') });
  assert.equal(cloud.cloudUser(), 'ana@x.py');
  assert.equal(calls.url, '/KureiChaosChess/');
  assert.equal((await open({ hash: link('signup', 'b', 'otro@x.py'), local: session('a', 'ana@x.py') })).cloud.cloudUser(), 'ana@x.py');
}
// El de recuperar no abre sesión solo, sale de la URL y aguanta una recarga.
{
  const first = await open({ hash: link('recovery', 'a', 'ana@x.py') });
  assert.equal(first.cloud.cloudUser(), null);
  assert.equal(first.cloud.recoveryEmail(), 'ana@x.py');
  assert.equal(location.hash, '');
  const { cloud, calls, tab } = await open({ tab: first.tab });
  assert.equal(cloud.recoveryEmail(), 'ana@x.py');
  assert.equal(await cloud.setNewPassword('clave-nueva'), 'in');
  assert.deepEqual([calls[0].method, calls[0].path, calls[0].body], ['PUT', '/auth/v1/user', { password: 'clave-nueva' }]);
  assert.equal(calls[0].auth, 'Bearer ' + jwt('a', 'ana@x.py'));
  assert.equal(cloud.cloudUser(), 'ana@x.py');
  assert.equal(cloud.recoveryEmail(), null);
  assert.equal((await open({ tab })).cloud.recoveryEmail(), null);
}
// Con otra cuenta abierta, cambia la contraseña y no toca la sesión.
{
  const { cloud } = await open({ hash: link('recovery', 'b', 'otro@x.py'), local: session('a', 'ana@x.py') });
  assert.equal(cloud.cloudUser(), 'ana@x.py');
  assert.equal(await cloud.setNewPassword('clave-nueva'), 'kept');
  assert.equal(cloud.cloudUser(), 'ana@x.py');
}
// Rechazada por repetida: el enlace sigue sirviendo. Vencido: se suelta.
{
  let reply = [422, { error_code: 'same_password' }];
  const { cloud } = await open({ hash: link('recovery', 'a', 'ana@x.py'), answer: () => reply });
  await assert.rejects(cloud.setNewPassword('la-de-antes'), { code: 'same_password' });
  assert.equal(cloud.recoveryEmail(), 'ana@x.py');
  reply = [403, { error_code: 'session_not_found' }];
  await assert.rejects(cloud.setNewPassword('clave-nueva'), { code: 'otp_expired' });
  assert.equal(cloud.recoveryEmail(), null);
  assert.equal(cloud.cloudUser(), null);
}
// Cancelar cierra solo esa sesión, no las de los demás aparatos.
{
  const { cloud, calls } = await open({ hash: link('recovery', 'a', 'ana@x.py') });
  cloud.cancelRecovery();
  assert.equal(cloud.recoveryEmail(), null);
  assert.equal(calls[0].path, '/auth/v1/logout?scope=local');
}
// Enlace vencido y pedidos de correo, que vuelven siempre a la web.
{
  const { cloud, calls } = await open({ hash: '#error=access_denied&error_code=otp_expired&error_description=x' });
  assert.equal(cloud.cloudLinkError(), 'otp_expired');
  assert.equal(location.hash, '');
  const back = '?redirect_to=' + encodeURIComponent('https://yosoymitxel.github.io/KureiChaosChess/');
  await cloud.askRecovery('ana@x.py');
  await cloud.resendConfirm('ana@x.py');
  assert.deepEqual(calls.map((c) => [c.path, c.body]), [['/auth/v1/recover' + back, { email: 'ana@x.py' }], ['/auth/v1/resend' + back, { type: 'signup', email: 'ana@x.py' }]]);
}
console.log('cuenta en la nube ok: enlaces, contraseña nueva y correos');
