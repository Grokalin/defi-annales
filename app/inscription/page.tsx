import { redirect } from 'next/navigation';

// L'inscription se fait maintenant directement depuis la connexion (compte créé au premier code)
export default function Page() {
  redirect('/connexion');
}
