import { LOCALE_COOKIE } from '@arena/shared';
import { NextResponse, type NextRequest } from 'next/server';
import {
  isProtectedPath,
  localizedPath,
  loginPathFor,
  preferredLocale,
  splitLocale,
} from '@/lib/routes';
import { updateSession } from '@/lib/supabase/proxy';

const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const { locale, path } = splitLocale(pathname);

  // Every page lives under /hi or /en; this also turns unknown locales into normal 404s.
  if (!locale) {
    const target = request.nextUrl.clone();
    target.pathname = localizedPath(
      preferredLocale(request.cookies.get(LOCALE_COOKIE)?.value),
      pathname,
    );
    return NextResponse.redirect(target);
  }

  const { response, userId } = await updateSession(request);

  // Optimistic check only; pages and RLS still authorise every data read.
  if (!userId && isProtectedPath(path)) {
    return NextResponse.redirect(new URL(loginPathFor(locale, pathname + search), request.url));
  }

  if (request.cookies.get(LOCALE_COOKIE)?.value !== locale) {
    response.cookies.set(LOCALE_COOKIE, locale, {
      path: '/',
      maxAge: ONE_YEAR_SECONDS,
      sameSite: 'lax',
    });
  }
  return response;
}

export const config = {
  // Skip Next internals and any file with an extension (icons, manifest, fonts).
  matcher: ['/((?!_next/static|_next/image|.*\\..*).*)'],
};
