import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { GROWER_COOKIE, readGrowerSession } from '@/lib/grower-session';
import { loadAxtellSoilModel } from '@/lib/supabase/soil-public';
import { staffMetadata } from '@/lib/site-metadata';
import SoilView from './SoilView';

export const metadata = staffMetadata('growerSoil');
export const dynamic = 'force-dynamic';

export default async function GrowerSoilPage() {
  const session = await readGrowerSession((await cookies()).get(GROWER_COOKIE)?.value);
  if (!session) redirect('/grower/login?callbackUrl=/grower/soil');

  let model = null;
  let loadError = false;
  try {
    model = await loadAxtellSoilModel();
  } catch {
    loadError = true;
  }

  return <SoilView model={model} loadError={loadError} />;
}
