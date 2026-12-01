import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

const PUBLIC_PATHS = ['/inscription', '/connexion', '/auth', '/intra/connexion'];

export async function middleware(request: NextRequest) {
  let response = NextResponse.next({ request });
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (list) => {
          list.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          list.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        },
      },
    },
  );

  const path = request.nextUrl.pathname;
  // Aperçu local de l'intranet sans compte (npm run dev avec INTRA_DEMO=1), jamais en production
  if (process.env.NODE_ENV !== 'production' && process.env.INTRA_DEMO === '1' && path.startsWith('/intra')) return response;
  const { data: { user } } = await supabase.auth.getUser();
  const isPublic = PUBLIC_PATHS.some((p) => path.startsWith(p));

  if (!user && !isPublic) {
    const url = request.nextUrl.clone();
    url.pathname = path.startsWith('/intra') ? '/intra/connexion' : '/inscription';
    return NextResponse.redirect(url);
  }
  if (user && path === '/intra/connexion') {
    const url = request.nextUrl.clone();
    url.pathname = '/intra';
    return NextResponse.redirect(url);
  }
  if (user && (path === '/inscription' || path === '/connexion')) {
    const url = request.nextUrl.clone();
    url.pathname = '/';
    return NextResponse.redirect(url);
  }
  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|icon.svg).*)'],
};
