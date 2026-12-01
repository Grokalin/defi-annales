import type { Metadata, Viewport } from 'next';
import SoonLinks from '@/components/intra/SoonLinks';

export const metadata: Metadata = { title: 'Intra · DFGSO3', robots: { index: false, follow: false } };
export const viewport: Viewport = { themeColor: '#06182B' };

export default function IntraLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <style>{'html,body{background:#06182B}'}</style>
      {children}
      <SoonLinks />
    </>
  );
}
