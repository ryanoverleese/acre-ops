import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { GROWER_COOKIE, readGrowerSession } from '@/lib/grower-session';
import { staffMetadata } from '@/lib/site-metadata';
import PumpCostClient from './PumpCostClient';

export const metadata = staffMetadata('growerPump');
export const dynamic = 'force-dynamic';

export default async function GrowerPumpCostPage() {
  const session = await readGrowerSession((await cookies()).get(GROWER_COOKIE)?.value);
  if (!session) redirect('/grower/login?callbackUrl=/grower/pump-cost');
  return <PumpCostClient />;
}
