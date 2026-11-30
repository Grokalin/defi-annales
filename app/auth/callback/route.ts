import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

// Secours si un étudiant clique sur un lien plutôt que d'entrer le code
export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  if (code) {
    const supabase = await createClient();
    await supabase.auth.exchangeCodeForSession(code);
  }
  return NextResponse.redirect(new URL('/', url.origin));
}
