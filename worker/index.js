// Serves the built site, and proxies Firebase Auth's helper pages (/__/auth/*,
// /__/firebase/*) so Google sign-in runs on sitescope.poschventures.com instead
// of the project's default sitescope-58fae.firebaseapp.com domain.
const FIREBASE_AUTH_HOST = 'sitescope-58fae.firebaseapp.com';

async function proxyToFirebase(request) {
  const url = new URL(request.url);
  url.protocol = 'https:';
  url.hostname = FIREBASE_AUTH_HOST;
  url.port = '';

  const headers = new Headers(request.headers);
  headers.delete('host');

  return fetch(url.toString(), {
    method: request.method,
    headers,
    body: ['GET', 'HEAD'].includes(request.method) ? undefined : request.body,
    redirect: 'manual',
  });
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith('/__/auth/') || pathname.startsWith('/__/firebase/')) {
      return proxyToFirebase(request);
    }

    const response = await env.ASSETS.fetch(request);

    // /app and /admin/* live inside the single-page app, so there is no file
    // for them. Hand back the app shell and let it draw the page.
    const isAppRoute = /^\/(app|admin)(\/|$)/.test(pathname);
    if (response.status === 404 && isAppRoute) {
      return env.ASSETS.fetch(new Request(new URL('/', request.url), request));
    }
    return response;
  },
};
