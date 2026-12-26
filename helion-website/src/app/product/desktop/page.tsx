import { DesktopSection } from '@/components/sections/desktop';
import { Atlas } from '@/components/atlas';
import { ArchitectureSection } from '@/components/sections/architecture';
import { DocsSection } from '@/components/sections/docs';
import { CTASection } from '@/components/sections/cta';

export default function ProductPage() {
  return (
    <>
      <Atlas>
        <DesktopSection detail />
      </Atlas>
      <ArchitectureSection product="Desktop" />
      <DocsSection />
      <CTASection initial="Desktop" />
    </>
  );
}
